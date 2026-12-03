import type { RegisteredEffectPlugin } from './effect-plugin.js';
import { layoutPluginIdentity, readLayoutPluginOptions, type LayoutPluginItem, type RegisteredLayoutPlugin } from './layout-plugin.js';
import { identity, point } from './math.js';
import { prepareRecord, type Definitions } from './registry.js';
import type { BuiltinContainerFlow, ContainerFlow, ElementLayout, ElementMeasurement, ElementRecord, LayoutAlignment,
  LayoutAxis, Matrix2D, PluginContainerFlow, Point, Rect } from './types.js';
import { check, compareKeys, isJsonObject, isObject } from './validation.js';

function readAxis(value: unknown): LayoutAxis | undefined {
  if (value === undefined) return undefined;
  check(isObject(value) && Object.keys(value).every((key) => key === 'anchor' || key === 'offset'),
    'INVALID_LAYOUT', 'Expected a layout axis');
  const { anchor } = value;
  check(anchor === 'absolute' || anchor === 'start' || anchor === 'center' || anchor === 'end',
    'INVALID_LAYOUT', 'Unknown layout anchor');
  const [offset] = point([value.offset === undefined ? 0 : value.offset, 0], 'layout offset');
  return Object.freeze({ anchor, offset });
}

export function readLayout(value: unknown): ElementLayout | undefined {
  if (value === undefined) return undefined;
  check(isObject(value) && Object.keys(value).every((key) => ['x', 'y', 'placement', 'flow'].includes(key)),
    'INVALID_LAYOUT', 'Expected layout axes, placement or a flow');
  const x = readAxis(value.x);
  const y = readAxis(value.y);
  const { placement } = value;
  check(placement === undefined || placement === 'absolute', 'INVALID_LAYOUT', 'Unknown layout placement');
  const flow = value.flow === undefined ? undefined : readFlow(value.flow);
  return x || y || placement || flow ? Object.freeze({
    ...(x ? { x } : {}), ...(y ? { y } : {}), ...(placement ? { placement } : {}), ...(flow ? { flow } : {}),
  }) : undefined;
}

type Padding = readonly [number, number, number, number];
type FlowRule = BuiltinContainerFlow & { readonly padding: Padding; readonly gap: Point; readonly align: LayoutAlignment };

function spacing(value: unknown, arity: number): number[] {
  const values: unknown[] = typeof value === 'number' ? Array(arity).fill(value) : Array.isArray(value) ? Array.from(value) : [];
  check(values.length === arity && values.every((v) => typeof v === 'number' && v >= 0 && v <= 1_000_000),
    'INVALID_LAYOUT', 'Layout spacing must be finite and nonnegative');
  return values as number[];
}

function isAlignment(value: unknown): value is LayoutAlignment {
  return value === 'start' || value === 'center' || value === 'end';
}

function readFlowPolicy({ autoSize, drag }: Record<string, unknown>): Pick<ContainerFlow, 'autoSize' | 'drag'> {
  check((autoSize === undefined || autoSize === 'width' || autoSize === 'height' || autoSize === 'both')
    && (drag === undefined || drag === 'offset' || drag === 'fixed'), 'INVALID_LAYOUT', 'Unsupported flow sizing or drag policy');
  return { ...(autoSize ? { autoSize } : {}), ...(drag === 'fixed' ? { drag } : {}) };
}

function readFlow(value: unknown): FlowRule | PluginContainerFlow {
  if (!isObject(value) || value.mode !== 'plugin') return readBuiltinFlow(value);
  check(Object.keys(value).every((key) => ['mode', 'key', 'version', 'options', 'fallback', 'autoSize', 'drag'].includes(key))
    && isObject(value.fallback) && !Object.hasOwn(value.fallback, 'autoSize') && !Object.hasOwn(value.fallback, 'drag'),
  'INVALID_LAYOUT', 'Layout plugins require a built-in fallback and a shared sizing and drag policy');
  return Object.freeze({ mode: 'plugin', ...layoutPluginIdentity(value.key, value.version), ...readFlowPolicy(value),
    options: readLayoutPluginOptions(value.options), fallback: readBuiltinFlow(value.fallback) });
}

function readBuiltinFlow(value: unknown): FlowRule {
  check(isObject(value) && Object.keys(value).every((key) =>
    ['mode', 'direction', 'columns', 'padding', 'gap', 'autoSize', 'align', 'justify', 'drag'].includes(key)),
  'INVALID_LAYOUT', 'Expected a supported container flow');
  const { mode, columns, direction = 'row', align = 'start', justify = 'start' } = value;
  check(isAlignment(align), 'INVALID_LAYOUT', 'Unsupported flow alignment');
  const [top, right, bottom, left] = spacing(value.padding === undefined ? 0 : value.padding, 4);
  const [columnGap, rowGap] = spacing(value.gap === undefined ? 0 : value.gap, 2);
  const common: Pick<FlowRule, 'align' | 'padding' | 'gap' | 'autoSize' | 'drag'> = {
    align, padding: Object.freeze([top, right, bottom, left] as const), gap: Object.freeze([columnGap, rowGap] as const),
    ...readFlowPolicy(value),
  };
  if (mode === 'grid') {
    check(value.direction === undefined && value.justify === undefined && typeof columns === 'number'
      && Number.isInteger(columns) && columns >= 1 && columns <= 64, 'INVALID_LAYOUT', 'Grid requires 1 to 64 columns');
    return Object.freeze({ ...common, mode, columns });
  }
  check((mode === 'flex' || mode === 'wrap') && columns === undefined && (direction === 'row' || direction === 'column')
    && (isAlignment(justify) || justify === 'space-between'), 'INVALID_LAYOUT', 'Invalid flex or wrap flow');
  return Object.freeze({ ...common, mode, direction, justify });
}

export function flowsIn(record: ElementRecord, parent?: ElementRecord): boolean {
  const layout = record.layout;
  return !!parent?.layout?.flow && !layout?.x && !layout?.y && layout?.placement !== 'absolute';
}

export function usesAnchors(layout: ElementLayout): boolean {
  return (!!layout.x && layout.x.anchor !== 'absolute') || (!!layout.y && layout.y.anchor !== 'absolute');
}

function axisTranslation(rule: LayoutAxis | undefined, index: 0 | 1, element: Rect | null, parent: Rect | null): number {
  if (!rule) return 0;
  const offset = rule.offset ?? 0;
  if (rule.anchor === 'absolute') return offset;
  check(element && parent, 'INVALID_LAYOUT', 'Anchors require bounded element and parent geometry');
  const extent = index === 0 ? 2 : 3;
  const difference = parent[extent] - element[extent];
  const position = rule.anchor === 'start' ? 0 : rule.anchor === 'center' ? difference / 2 : difference;
  return parent[index] - element[index] + position + offset;
}

export function resolveLayoutMatrix(layout: ElementLayout | undefined, element: Rect | null, parent: Rect | null): Matrix2D {
  if (!layout) return identity;
  const [x, y] = point([axisTranslation(layout.x, 0, element, parent), axisTranslation(layout.y, 1, element, parent)], 'layout translation');
  return Object.freeze([1, 0, 0, 1, x, y]);
}

interface Placement {
  readonly size: Point;
  readonly slots: ReadonlyMap<string, Point>;
  readonly fallback?: true;
}

function autoAxis(rule: ContainerFlow, axis: 'width' | 'height'): boolean {
  return rule.autoSize === axis || rule.autoSize === 'both';
}

function aligned(space: number, alignment: LayoutAlignment | 'space-between'): number {
  return alignment === 'end' ? space : alignment === 'center' ? space / 2 : 0;
}

function flowLines(rule: Extract<FlowRule, { mode: 'flex' | 'wrap' }>, items: readonly LayoutPluginItem[], base: Point): Placement {
  const [top, right, bottom, left] = rule.padding;
  const main = rule.direction === 'column' ? 1 : 0;
  const cross = main === 0 ? 1 : 0;
  const before = [left, top];
  const padding = [left + right, top + bottom];
  const gap = rule.gap[main], lineGap = rule.gap[cross];
  const limit = Math.max(0, base[main] - padding[main]);
  const lines: { items: LayoutPluginItem[]; length: number; thickness: number }[] = [];
  for (const item of items) {
    const length = item.bounds[2 + main], thickness = item.bounds[2 + cross];
    let line = lines.at(-1);
    if (!line || (rule.mode === 'wrap' && line.length + gap + length > limit)) {
      line = { items: [], length: 0, thickness: 0 };
      lines.push(line);
    }
    line.length += (line.items.length ? gap : 0) + length;
    line.thickness = Math.max(line.thickness, thickness);
    line.items.push(item);
  }
  let length = 0, thickness = Math.max(0, lines.length - 1) * lineGap;
  for (const line of lines) {
    length = Math.max(length, line.length);
    thickness += line.thickness;
  }
  const natural = main === 0 ? [length, thickness] : [thickness, length];
  const size: Point = [autoAxis(rule, 'width') ? Math.max(1, natural[0] + padding[0]) : base[0],
    autoAxis(rule, 'height') ? Math.max(1, natural[1] + padding[1]) : base[1]];
  const slots = new Map<string, Point>();
  let crossStart = before[cross];
  for (const line of lines) {
    const usable = Math.max(0, size[main] - padding[main] - line.length);
    const crossSize = rule.mode === 'flex' ? Math.max(line.thickness, size[cross] - padding[cross]) : line.thickness;
    const justify = rule.justify ?? 'start';
    const extraGap = justify === 'space-between' && line.items.length > 1 ? usable / (line.items.length - 1) : 0;
    let mainStart = before[main] + aligned(usable, justify);
    for (const item of line.items) {
      const crossPosition = crossStart + aligned(crossSize - item.bounds[2 + cross], rule.align);
      slots.set(item.id, main === 0 ? [mainStart, crossPosition] : [crossPosition, mainStart]);
      mainStart += item.bounds[2 + main] + gap + extraGap;
    }
    crossStart += line.thickness + lineGap;
  }
  return { size, slots };
}

function trackStarts(sizes: readonly number[], padding: number, gap: number, extra: number) {
  let next = padding;
  return sizes.map((size) => {
    const current = next;
    next += size + gap + extra;
    return current;
  });
}

function flowGrid(rule: Extract<FlowRule, { mode: 'grid' }>, items: readonly LayoutPluginItem[], base: Point): Placement {
  const [top, right, bottom, left] = rule.padding;
  const [columnGap, rowGap] = rule.gap;
  const columns = Math.min(items.length, rule.columns);
  const widths = Array<number>(columns).fill(0);
  const heights = Array<number>(Math.ceil(items.length / rule.columns)).fill(0);
  for (const [i, item] of items.entries()) {
    const column = i % columns, row = Math.floor(i / columns);
    widths[column] = Math.max(widths[column], item.bounds[2]);
    heights[row] = Math.max(heights[row], item.bounds[3]);
  }
  const width = widths.reduce((sum, w) => sum + w, left + right + Math.max(0, columns - 1) * columnGap);
  const height = heights.reduce((sum, h) => sum + h, top + bottom + Math.max(0, heights.length - 1) * rowGap);
  const size: Point = [autoAxis(rule, 'width') ? Math.max(1, width) : base[0],
    autoAxis(rule, 'height') ? Math.max(1, height) : base[1]];
  const extraX = columns ? Math.max(0, size[0] - width) / columns : 0;
  const extraY = heights.length ? Math.max(0, size[1] - height) / heights.length : 0;
  const columnStarts = trackStarts(widths, left, columnGap, extraX);
  const rowStarts = trackStarts(heights, top, rowGap, extraY);
  const slots = new Map<string, Point>();
  for (const [i, item] of items.entries()) {
    const column = i % columns, row = Math.floor(i / columns);
    slots.set(item.id, [columnStarts[column] + aligned(widths[column] + extraX - item.bounds[2], rule.align),
      rowStarts[row] + aligned(heights[row] + extraY - item.bounds[3], rule.align)]);
  }
  return { size, slots };
}

function placeFlow(rule: ContainerFlow, items: readonly LayoutPluginItem[], base: Point,
  plugin: RegisteredLayoutPlugin | undefined, knownContainer: boolean): Placement {
  if (rule.mode === 'plugin' && knownContainer && plugin?.version === rule.version) {
    const { size, positions } = plugin.place(rule, Object.freeze(base), Object.freeze(items.map((item) => Object.freeze(item))));
    return {
      size: [autoAxis(rule, 'width') ? Math.max(1, size[0]) : base[0], autoAxis(rule, 'height') ? Math.max(1, size[1]) : base[1]],
      slots: new Map(items.map(({ id }, index) => [id, positions[index]])),
    };
  }
  // readFlow normalizes scalar spacing before either rule reaches the resolver.
  const builtIn = (rule.mode === 'plugin' ? rule.fallback : rule) as FlowRule;
  const supported = { ...builtIn, autoSize: knownContainer ? rule.autoSize : undefined };
  const placement = supported.mode === 'grid' ? flowGrid(supported, items, base) : flowLines(supported, items, base);
  return rule.mode === 'plugin' ? { ...placement, fallback: true } : placement;
}

export interface LayoutRegistry {
  readonly definitions: Definitions;
  readonly layoutPlugins: ReadonlyMap<string, RegisteredLayoutPlugin>;
  readonly effectPlugins: ReadonlyMap<string, RegisteredEffectPlugin>;
}

/** A single snapshot resolver supplies both scene projection and transaction coordinate conversions. */
export function createLayoutResolver(elements: Readonly<Record<string, ElementRecord>>, { definitions, layoutPlugins, effectPlugins }: LayoutRegistry,
  measurementOf: (record: ElementRecord) => ElementMeasurement | undefined, maxDepth: number,
  suppliedChildren?: ReadonlyMap<string | null, readonly ElementRecord[]>) {
  let children = suppliedChildren;
  const prepared = new Map<string, ReturnType<typeof prepareRecord>>();
  const placements = new Map<string, Placement>();
  const active = new Set<string>();
  function childrenOf(id: string): readonly ElementRecord[] {
    if (!children) {
      const index = new Map<string, ElementRecord[]>();
      for (const record of Object.values(elements)) {
        if (record.parentId === null) continue;
        const list = index.get(record.parentId);
        if (list) list.push(record);
        else index.set(record.parentId, [record]);
      }
      for (const list of index.values()) list.sort((a, b) => compareKeys(a.order, b.order));
      children = index;
    }
    return children.get(id) ?? [];
  }
  function geometry(record: ElementRecord): ReturnType<typeof prepareRecord> {
    const cached = prepared.get(record.id);
    if (cached) return cached;
    const definition = definitions.get(record.type);
    const measurement = measurementOf(record);
    let result = prepareRecord(record, definition, measurement, effectPlugins);
    if (record.layout?.flow) {
      const rule = record.layout.flow;
      check((record.type === 'frame' || record.type === 'box') && result.bounds && isJsonObject(record.props),
        'INVALID_LAYOUT', 'Flow requires a bounded Frame or Box');
      check(!active.has(record.id) && active.size < maxDepth, 'INVALID_TREE', 'Invalid flow ancestry');
      active.add(record.id);
      try {
        const items: LayoutPluginItem[] = [];
        for (const child of childrenOf(record.id)) {
          if (!flowsIn(child, record)) continue;
          const bounds = geometry(child).bounds;
          check(bounds, 'INVALID_LAYOUT', 'Flow items require bounded geometry');
          items.push({ id: child.id, bounds });
        }
        const base: Point = [result.bounds[2], result.bounds[3]];
        const plugin = rule.mode === 'plugin' ? layoutPlugins.get(rule.key) : undefined;
        const placement = placeFlow(rule, items, base, plugin, definition?.version === record.version);
        const [width, height] = placement.size;
        if (width !== base[0] || height !== base[1]) {
          check(width <= 1_000_000 && height <= 1_000_000, 'INVALID_LAYOUT', 'Computed flow dimensions exceed the supported range');
          result = prepareRecord({ ...record, props: { ...record.props, width, height } }, definition, measurement, effectPlugins);
        }
        placements.set(record.id, placement);
      } finally {
        active.delete(record.id);
      }
    }
    prepared.set(record.id, result);
    return result;
  }
  function matrix(record: ElementRecord): Matrix2D | undefined {
    const parent = record.parentId === null ? undefined : elements[record.parentId];
    if (parent && flowsIn(record, parent)) {
      geometry(parent);
      const slot = placements.get(parent.id)?.slots.get(record.id);
      const bounds = geometry(record).bounds;
      check(slot && bounds, 'INVALID_LAYOUT', 'Flow item has no placement');
      const [x, y] = point([slot[0] - bounds[0], slot[1] - bounds[1]], 'flow translation');
      return Object.freeze([1, 0, 0, 1, x, y]);
    }
    const { layout } = record;
    if (!layout || (!layout.x && !layout.y)) return undefined;
    const anchors = usesAnchors(layout);
    return resolveLayoutMatrix(layout, anchors ? geometry(record).bounds : null, anchors && parent ? geometry(parent).bounds : null);
  }
  return { geometry, matrix, childrenOf, usedFallback: (id: string) => placements.get(id)?.fallback === true };
}
