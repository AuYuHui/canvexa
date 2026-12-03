import { point } from './math.js';
import type { PreparedShapeShader } from './shader-effect.js';
import type { JsonValue, ShapeEffects } from './types.js';
import { CanvasError, check, color, copyJson, integer, isObject } from './validation.js';

export const EFFECT_PLUGIN_OPTION_LIMIT = 4096;
export type EffectPluginKey = `${string}.${string}`;

export interface ElementEffect {
  readonly key: EffectPluginKey;
  readonly version: number;
  readonly options: JsonValue;
  /** Defaults to the drawable's authored effects. An empty descriptor clears those effects. */
  readonly fallback?: ShapeEffects;
}

export interface EffectPluginDefinition<P extends JsonValue> {
  readonly key: EffectPluginKey;
  readonly version: number;
  readonly schema: (value: JsonValue) => value is P;
  readonly prepare: (options: P) => ShapeEffects;
}

export interface RegisteredEffectPlugin {
  readonly key: EffectPluginKey;
  readonly version: number;
  prepareEffect(reference: ElementEffect): PreparedEffect;
}

type PreparedEffect = { readonly effects: ShapeEffects } | { readonly shader: PreparedShapeShader };

function identity(key: unknown, version: unknown) {
  check(typeof key === 'string' && key.length <= 96 && /^[\w-]+(?:\.[\w-]+)+$/.test(key),
    'INVALID_EFFECT_PLUGIN', 'Expected a namespaced effect plugin key');
  integer(version, 1, 'effect plugin version');
  return { key: key as EffectPluginKey, version };
}

export function normalizeShapeEffects(value: unknown, strict = false): ShapeEffects {
  check(isObject(value), 'INVALID_DEFINITION', 'Invalid shape effects');
  if (strict) check(Object.keys(value).every((key) => ['blur', 'shadow', 'filter', 'colorMatrix', 'blend'].includes(key)),
    'INVALID_EFFECT_RESULT', 'Unknown property in effect descriptor');
  const { blur, shadow, filter, colorMatrix, blend } = value;
  check(blur === undefined || (typeof blur === 'number' && blur > 0 && blur <= 36), 'INVALID_DEFINITION', 'Invalid shape blur');
  check(filter === undefined || filter === 'grayscale' || filter === 'invert', 'INVALID_DEFINITION', 'Invalid color filter');
  check(blend === undefined || blend === 'multiply' || blend === 'screen', 'INVALID_DEFINITION', 'Invalid shape blend mode');
  let matrix: readonly number[] | undefined;
  if (colorMatrix !== undefined) {
    check(filter === undefined && Array.isArray(colorMatrix) && colorMatrix.length === 20,
      'INVALID_DEFINITION', 'Expected one 4 × 5 color matrix or a preset filter');
    const coefficients: unknown[] = Array.from(colorMatrix);
    check(coefficients.every((entry): entry is number => typeof entry === 'number' && Math.abs(entry) <= 4)
      && coefficients.slice(15).every((entry, index) => entry === (index === 3 ? 1 : 0)),
    'INVALID_DEFINITION', 'Color matrix coefficients must stay within bounds and preserve alpha');
    matrix = Object.freeze(coefficients);
  }
  let normalizedShadow: ShapeEffects['shadow'];
  if (shadow !== undefined) {
    check(isObject(shadow) && typeof shadow.sigma === 'number' && shadow.sigma >= 0 && shadow.sigma <= 36,
      'INVALID_DEFINITION', 'Invalid shadow blur');
    const offset = point(shadow.offset, 'shadow offset');
    check(Math.max(Math.abs(offset[0]), Math.abs(offset[1])) <= 256, 'INVALID_DEFINITION', 'Shadow offset exceeds the supported range');
    normalizedShadow = Object.freeze({ sigma: shadow.sigma, offset, color: color(shadow.color) });
  }
  return Object.freeze({ ...(blur === undefined ? {} : { blur }), ...(normalizedShadow ? { shadow: normalizedShadow } : {}),
    ...(filter === undefined ? {} : { filter }), ...(matrix ? { colorMatrix: matrix } : {}), ...(blend === undefined ? {} : { blend }) });
}

export function readElementEffect(value: unknown): ElementEffect | undefined {
  if (value === undefined) return undefined;
  check(isObject(value) && Object.keys(value).every((key) => ['key', 'version', 'options', 'fallback'].includes(key)),
    'INVALID_EFFECT_PLUGIN', 'Expected an effect plugin reference');
  const options = copyJson(value.options);
  check(JSON.stringify(options).length <= EFFECT_PLUGIN_OPTION_LIMIT, 'EFFECT_PLUGIN_OPTIONS_LIMIT', 'Effect plugin options are too large');
  return Object.freeze({ ...identity(value.key, value.version), options,
    ...(value.fallback === undefined ? {} : { fallback: normalizeShapeEffects(value.fallback, true) }) });
}

export function prepareEffectPlugin<P extends JsonValue>(definition: EffectPluginDefinition<P>): RegisteredEffectPlugin {
  return prepareEffectRegistration(definition, (result) => Object.freeze({ effects: normalizeShapeEffects(result, true) }));
}

export function prepareEffectRegistration<P extends JsonValue>(definition: Omit<EffectPluginDefinition<P>, 'prepare'> & {
  readonly prepare: (options: P) => unknown;
}, normalize: (result: unknown) => PreparedEffect): RegisteredEffectPlugin {
  const { key, version } = identity(definition.key, definition.version);
  const { schema, prepare } = definition;
  check(typeof schema === 'function' && schema.constructor?.name !== 'AsyncFunction'
    && typeof prepare === 'function' && prepare.constructor?.name !== 'AsyncFunction', 'INVALID_EFFECT_PLUGIN',
  'Effect plugin schema and preparation must be synchronous functions');
  const prepared = new WeakMap<ElementEffect, PreparedEffect>();
  return Object.freeze({ key, version, prepareEffect(reference: ElementEffect) {
    const retained = prepared.get(reference);
    if (retained) return retained;
    const { options } = reference;
    let result: unknown;
    try {
      check(schema(options) === true, 'INVALID_EFFECT_PLUGIN_OPTIONS', `Options failed the schema for effect plugin ${key}`);
      result = prepare(options);
    } catch (error) {
      if (error instanceof CanvasError && error.code === 'INVALID_EFFECT_PLUGIN_OPTIONS') throw error;
      throw new CanvasError('EFFECT_PLUGIN_FAILED', `Effect plugin ${key} failed while preparing paint`);
    }
    if (result instanceof Promise) void result.catch(() => {});
    const effect = normalize(result);
    prepared.set(reference, effect);
    return effect;
  } });
}
