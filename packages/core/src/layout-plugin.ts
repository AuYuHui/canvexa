import { point } from './math.js';
import type { JsonValue, PluginContainerFlow, Point, Rect } from './types.js';
import { CanvasError, check, copyJson, integer, isObject } from './validation.js';

export const LAYOUT_PLUGIN_LIMITS = Object.freeze({ items: 256, optionCharacters: 4096 });
export type LayoutPluginKey = `${string}.${string}`;

export interface LayoutPluginItem {
  readonly id: string;
  readonly bounds: Rect;
}

export interface LayoutPluginInput<P extends JsonValue> {
  readonly options: P;
  readonly baseSize: Point;
  /** Direct flow children in sibling order, before author transforms. */
  readonly items: readonly LayoutPluginItem[];
}

export interface LayoutPluginResult {
  /** Natural size, used only on the axes declared as automatic. */
  readonly size: Point;
  /** Top-left position for each child's intrinsic bounds, in input order. */
  readonly positions: readonly Point[];
}

export interface LayoutPluginDefinition<P extends JsonValue> {
  readonly key: LayoutPluginKey;
  readonly version: number;
  readonly schema: (value: JsonValue) => value is P;
  readonly layout: (input: LayoutPluginInput<P>) => LayoutPluginResult;
}

export interface RegisteredLayoutPlugin {
  readonly key: LayoutPluginKey;
  readonly version: number;
  place(rule: PluginContainerFlow, baseSize: Point, items: readonly LayoutPluginItem[]): LayoutPluginResult;
}

export function layoutPluginIdentity(key: unknown, version: unknown) {
  check(typeof key === 'string' && key.length <= 96 && /^[\w-]+(?:\.[\w-]+)+$/.test(key),
    'INVALID_LAYOUT_PLUGIN', 'Expected a namespaced layout plugin key');
  integer(version, 1, 'layout plugin version');
  return { key: key as LayoutPluginKey, version };
}

export function readLayoutPluginOptions(value: unknown): JsonValue {
  const options = copyJson(value);
  check(JSON.stringify(options).length <= LAYOUT_PLUGIN_LIMITS.optionCharacters, 'LAYOUT_PLUGIN_OPTIONS_LIMIT',
    'Layout plugin options are too large');
  return options;
}

export function prepareLayoutPlugin<P extends JsonValue>(definition: LayoutPluginDefinition<P>): RegisteredLayoutPlugin {
  const { key, version } = layoutPluginIdentity(definition.key, definition.version);
  const { schema, layout } = definition;
  check(typeof schema === 'function' && schema.constructor?.name !== 'AsyncFunction'
    && typeof layout === 'function' && layout.constructor?.name !== 'AsyncFunction', 'INVALID_LAYOUT_PLUGIN',
  'Layout plugin schema and placement must be synchronous functions');

  return Object.freeze({ key, version, place(rule: PluginContainerFlow, baseSize: Point, items: readonly LayoutPluginItem[]) {
    check(items.length <= LAYOUT_PLUGIN_LIMITS.items, 'LAYOUT_PLUGIN_ITEM_LIMIT', `Too many children for layout plugin ${key}`);
    const options = rule.options;
    let result: unknown;
    try {
      check(schema(options) === true, 'INVALID_LAYOUT_PLUGIN_OPTIONS', `Options failed the schema for layout plugin ${key}`);
      result = layout(Object.freeze({ options, baseSize, items }));
    } catch (error) {
      if (error instanceof CanvasError && error.code === 'INVALID_LAYOUT_PLUGIN_OPTIONS') throw error;
      throw new CanvasError('LAYOUT_PLUGIN_FAILED', `Layout plugin ${key} failed while computing placement`);
    }
    if (result instanceof Promise) void result.catch(() => {});
    check(isObject(result) && Array.isArray(result.positions) && result.positions.length === items.length,
      'INVALID_LAYOUT_PLUGIN_RESULT', `Layout plugin ${key} must return one position per child`);
    const size = point(result.size, 'layout plugin size');
    check(size[0] >= 0 && size[1] >= 0, 'INVALID_LAYOUT_PLUGIN_RESULT', `Layout plugin ${key} returned a negative size`);
    return { size, positions: Array.from(result.positions, (position) => point(position, 'layout plugin position')) };
  } });
}
