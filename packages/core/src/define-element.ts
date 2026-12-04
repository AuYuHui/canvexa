import { normalizeRuntimeHit, type RuntimeHitDescriptor } from './definition-install.js';
import type { CanvasInspectorDefinition } from './inspector.js';
import type { CanvasChild } from './jsx-runtime.js';
import { normalizeNativeInput, type NativeInputDescriptor } from './native-input.js';
import type { PathControlDefinition } from './path-edit.js';
import type {
  CanvasRenderPolicy, CompositeElementDefinition, DrawInstruction, ElementCapabilities, ElementDefinition,
  ElementExportPolicy, ElementRenderMode, ElementSemantics, JsonValue, NativeMountPolicy, PortDefinition,
  PreparationContext, PreparedCostEnvelope, PreparedElement,
} from './types.js';
import { CanvasError, check, copyJson, id, integer, isObject } from './validation.js';

export const COST_ENVELOPE_LIMITS = Object.freeze({
  maxPathPoints: 2048,
  maxSubtreeNodes: 512,
  maxHitPrimitives: 64,
  maxResources: 32,
  maxRealtimeDurationMs: 4,
});

const CAPABILITY_KEYS = new Set<string>([
  'selectable', 'draggable', 'resizable', 'rotatable', 'connectable', 'editable', 'groupable', 'exportable',
]);
const NATIVE_MOUNTS = new Set<string>(['always', 'visible', 'selected', 'editing', 'manual']);
const EXPORT_POLICIES = new Set<string>(['skia-fallback', 'export-renderer', 'unsupported']);
const RENDER_MODES = new Set<string>(['skia', 'native', 'hybrid']);

export interface RenderDefinitionPolicy<P extends JsonValue> extends CanvasRenderPolicy<P> {
  readonly nativeMount?: NativeMountPolicy;
  readonly priority?: number;
}

export interface SkiaRenderSpec<P extends JsonValue> {
  readonly prepare?: (props: P, context: PreparationContext) => PreparedElement;
  readonly compose?: (props: P, context: PreparationContext) => CanvasChild;
  readonly geometry?: (props: P, context: PreparationContext) => Omit<PreparedElement, 'draw'>;
}

export interface NativeFallbackSpec<P extends JsonValue> {
  readonly prepare: (props: P, context: PreparationContext) => PreparedElement;
}

export type RenderDefinition<P extends JsonValue> =
  | {
    readonly mode: 'skia';
    readonly skia?: SkiaRenderSpec<P>;
    readonly policy?: RenderDefinitionPolicy<P>;
    readonly exportPolicy?: ElementExportPolicy;
  }
  | {
    readonly mode: 'native';
    readonly native: NativeInputDescriptor;
    readonly fallback?: ((props: P, context: PreparationContext) => PreparedElement) | NativeFallbackSpec<P>;
    readonly policy?: RenderDefinitionPolicy<P>;
    readonly exportPolicy?: ElementExportPolicy;
  }
  | {
    readonly mode: 'hybrid';
    readonly skia?: SkiaRenderSpec<P>;
    readonly native: NativeInputDescriptor;
    readonly fallback?: ((props: P, context: PreparationContext) => PreparedElement) | NativeFallbackSpec<P>;
    readonly policy?: RenderDefinitionPolicy<P>;
    readonly exportPolicy?: ElementExportPolicy;
  };

export interface DefineElementBase<P extends JsonValue> {
  readonly type: string;
  readonly version: number;
  readonly defaults: P;
  readonly schema: (value: JsonValue) => value is P;
  readonly capabilities?: ElementCapabilities;
  readonly render?: RenderDefinition<P>;
  readonly renderMode?: ElementRenderMode;
  readonly nativeMount?: NativeMountPolicy;
  readonly exportPolicy?: ElementExportPolicy;
  readonly cost?: PreparedCostEnvelope;
  readonly renderPolicy?: CanvasRenderPolicy<P>;
  readonly inspector?: CanvasInspectorDefinition<Extract<keyof P, string>>;
  readonly migrate?: (props: JsonValue, fromVersion: number) => P;
  readonly textProperty?: string;
  readonly textSpansProperty?: string;
  readonly runtimeHit?: RuntimeHitDescriptor;
  readonly nativeInput?: NativeInputDescriptor;
  readonly pathControls?: readonly PathControlDefinition[];
  readonly ports?: (props: P, context: PreparationContext) => readonly PortDefinition[];
  readonly semantics?: (props: P, context: PreparationContext) => ElementSemantics;
}

export type DefineElementInput<P extends JsonValue> = DefineElementBase<P> & (
  | { readonly prepare: (props: P, context: PreparationContext) => PreparedElement; readonly compose?: never; readonly geometry?: never }
  | {
    readonly compose: (props: P, context: PreparationContext) => CanvasChild;
    readonly geometry: (props: P, context: PreparationContext) => Omit<PreparedElement, 'draw'>;
    readonly prepare?: never;
  }
  | {
    readonly render: RenderDefinition<P>;
    readonly geometry?: (props: P, context: PreparationContext) => Omit<PreparedElement, 'draw'>;
    readonly prepare?: (props: P, context: PreparationContext) => PreparedElement;
    readonly compose?: (props: P, context: PreparationContext) => CanvasChild;
  }
);

export function normalizeCapabilities(value: unknown): ElementCapabilities {
  check(isObject(value), 'INVALID_DEFINITION', 'Expected an element capabilities object');
  const out: Record<string, boolean> = {};
  for (const [key, flag] of Object.entries(value)) {
    check(CAPABILITY_KEYS.has(key) && typeof flag === 'boolean', 'INVALID_DEFINITION', `Invalid capability '${key}'`);
    out[key] = flag;
  }
  return Object.freeze(out) as ElementCapabilities;
}

export function normalizeCostEnvelope(value: unknown): PreparedCostEnvelope {
  check(isObject(value), 'INVALID_DEFINITION', 'Expected a PreparedCostEnvelope object');
  const out: Record<string, number> = {};
  const checkInt = (field: keyof typeof COST_ENVELOPE_LIMITS, min: number) => {
    const raw = value[field];
    if (raw === undefined) return;
    integer(raw, min, `cost.${field}`);
    check(raw <= COST_ENVELOPE_LIMITS[field], 'COST_ENVELOPE_EXCEEDED', `cost.${field} exceeds limit`);
    out[field] = raw;
  };
  checkInt('maxPathPoints', 1);
  checkInt('maxSubtreeNodes', 1);
  checkInt('maxHitPrimitives', 1);
  checkInt('maxResources', 0);
  if (value.maxRealtimeDurationMs !== undefined) {
    const ms = value.maxRealtimeDurationMs;
    check(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0.1 && ms <= COST_ENVELOPE_LIMITS.maxRealtimeDurationMs,
      'COST_ENVELOPE_EXCEEDED', 'cost.maxRealtimeDurationMs must be within 0.1–4 ms');
    out.maxRealtimeDurationMs = ms;
  }
  for (const key of Object.keys(value)) {
    check(Object.hasOwn(COST_ENVELOPE_LIMITS, key), 'INVALID_DEFINITION', `Unknown cost envelope field '${key}'`);
  }
  return Object.freeze(out) as PreparedCostEnvelope;
}

export function normalizeExportPolicy(value: unknown): ElementExportPolicy {
  check(typeof value === 'string' && EXPORT_POLICIES.has(value), 'INVALID_DEFINITION',
    'Expected exportPolicy to be skia-fallback, export-renderer, or unsupported');
  return value as ElementExportPolicy;
}

export function normalizeNativeMount(value: unknown): NativeMountPolicy {
  check(typeof value === 'string' && NATIVE_MOUNTS.has(value), 'INVALID_DEFINITION',
    'Expected nativeMount to be always, visible, selected, editing, or manual');
  return value as NativeMountPolicy;
}

export function normalizeRenderMode(value: unknown): ElementRenderMode {
  check(typeof value === 'string' && RENDER_MODES.has(value), 'INVALID_DEFINITION',
    'Expected render mode to be skia, native, or hybrid');
  return value as ElementRenderMode;
}

function countDrawPathPoints(draw: readonly DrawInstruction[]): number {
  let count = 0;
  for (const item of draw) {
    if (item.kind === 'line') count += 2;
    else if (item.kind === 'path') count += 1 + item.segments.length;
    else if (item.kind === 'shape') {
      for (const contour of [...item.contours, ...(item.mask?.contours ?? []), ...(item.strokeContours ?? [])]) {
        count += 1 + contour.segments.length;
      }
    }
  }
  return count;
}

function countDrawResources(prepared: PreparedElement): number {
  const assets = new Set<string>();
  if (prepared.media) assets.add(prepared.media.assetId);
  for (const item of prepared.draw) {
    if (item.kind === 'image') assets.add(item.assetId);
    if (item.kind === 'shape' && item.imageFill) assets.add(item.imageFill.assetId);
  }
  return assets.size;
}

export function enforceCostEnvelope(
  prepared: PreparedElement & { readonly visualKeys?: readonly string[]; readonly visualHits?: readonly unknown[] },
  cost: PreparedCostEnvelope,
): void {
  if (cost.maxPathPoints !== undefined) {
    check(countDrawPathPoints(prepared.draw) <= cost.maxPathPoints, 'COST_ENVELOPE_EXCEEDED',
      'Prepared element exceeds declared maxPathPoints budget');
  }
  if (cost.maxSubtreeNodes !== undefined && prepared.visualKeys) {
    check(prepared.visualKeys.length <= cost.maxSubtreeNodes, 'COST_ENVELOPE_EXCEEDED',
      'Prepared element exceeds declared maxSubtreeNodes budget');
  }
  if (cost.maxHitPrimitives !== undefined && prepared.visualHits) {
    check(prepared.visualHits.length <= cost.maxHitPrimitives, 'COST_ENVELOPE_EXCEEDED',
      'Prepared element exceeds declared maxHitPrimitives budget');
  }
  if (cost.maxResources !== undefined) {
    check(countDrawResources(prepared) <= cost.maxResources, 'COST_ENVELOPE_EXCEEDED',
      'Prepared element exceeds declared maxResources budget');
  }
}

function resolveFallbackFn<P extends JsonValue>(
  fallback: ((props: P, context: PreparationContext) => PreparedElement) | NativeFallbackSpec<P> | undefined,
): ((props: P, context: PreparationContext) => PreparedElement) | undefined {
  if (fallback === undefined) return undefined;
  if (typeof fallback === 'function') return fallback;
  check(isObject(fallback) && typeof fallback.prepare === 'function', 'INVALID_DEFINITION',
    'Expected fallback to be a prepare function or { prepare } descriptor');
  return fallback.prepare;
}

/**
 * Validated factory for defining custom Draw, Composite, Native, or Hybrid elements (§6.1, §13.1).
 * Returns an immutable ElementDefinition or CompositeElementDefinition ready for engine.register().
 */
export function defineElement<P extends JsonValue>(
  definition: DefineElementInput<P>,
): ElementDefinition<P> | CompositeElementDefinition<P> {
  check(isObject(definition), 'INVALID_DEFINITION', 'Expected an element definition object');
  id(definition.type, 'element type');
  integer(definition.version, 1, 'element schema version');
  check(typeof definition.schema === 'function', 'INVALID_DEFINITION', 'Element definition requires a schema guard function');
  check(definition.migrate === undefined || typeof definition.migrate === 'function', 'INVALID_DEFINITION', 'Invalid migrate callback');
  check(definition.ports === undefined || typeof definition.ports === 'function', 'INVALID_DEFINITION', 'Invalid ports callback');
  check(definition.semantics === undefined || typeof definition.semantics === 'function', 'INVALID_DEFINITION', 'Invalid semantics callback');

  const defaults = copyJson(definition.defaults);
  check(definition.schema(defaults) === true, 'INVALID_PROPS', 'Element defaults failed schema validation for ' + definition.type);

  const capabilities = definition.capabilities === undefined ? undefined : normalizeCapabilities(definition.capabilities);
  const cost = definition.cost === undefined ? undefined : normalizeCostEnvelope(definition.cost);
  const runtimeHit = definition.runtimeHit === undefined ? undefined : normalizeRuntimeHit(definition.runtimeHit);

  let renderMode: ElementRenderMode | undefined = definition.renderMode === undefined
    ? undefined : normalizeRenderMode(definition.renderMode);
  let nativeMount: NativeMountPolicy | undefined = definition.nativeMount === undefined
    ? undefined : normalizeNativeMount(definition.nativeMount);
  let exportPolicy: ElementExportPolicy | undefined = definition.exportPolicy === undefined
    ? undefined : normalizeExportPolicy(definition.exportPolicy);
  let nativeInput: NativeInputDescriptor | undefined = definition.nativeInput === undefined
    ? undefined : normalizeNativeInput(definition.nativeInput);
  let renderPolicy: CanvasRenderPolicy<P> | undefined = definition.renderPolicy;

  let prepareFn = definition.prepare;
  let composeFn = definition.compose;
  let geometryFn = definition.geometry;

  if (definition.render !== undefined) {
    const renderSpec = definition.render;
    check(isObject(renderSpec), 'INVALID_DEFINITION', 'Expected a render definition object');
    const mode = normalizeRenderMode(renderSpec.mode);
    check(!renderMode || renderMode === mode, 'INVALID_DEFINITION', 'Conflicting renderMode and render.mode');
    renderMode = mode;

    if (renderSpec.exportPolicy !== undefined) {
      const rp = normalizeExportPolicy(renderSpec.exportPolicy);
      check(!exportPolicy || exportPolicy === rp, 'INVALID_DEFINITION', 'Conflicting exportPolicy declarations');
      exportPolicy = rp;
    }

    if (renderSpec.policy !== undefined) {
      const policy = renderSpec.policy;
      check(isObject(policy), 'INVALID_RENDER_POLICY', 'Expected render.policy object');
      const typedPolicy = policy as RenderDefinitionPolicy<P>;
      if (typedPolicy.nativeMount !== undefined) {
        const nm = normalizeNativeMount(typedPolicy.nativeMount);
        check(!nativeMount || nativeMount === nm, 'INVALID_DEFINITION', 'Conflicting nativeMount declarations');
        nativeMount = nm;
      }
      if (typedPolicy.priority !== undefined) {
        check(typeof typedPolicy.priority === 'number' && Number.isFinite(typedPolicy.priority), 'INVALID_RENDER_POLICY', 'Invalid render priority');
      }
      if (typedPolicy.cache !== undefined || typedPolicy.lod !== undefined) {
        check(!renderPolicy, 'INVALID_RENDER_POLICY', 'Specify cache/lod in either renderPolicy or render.policy, not both');
        renderPolicy = Object.freeze({
          ...(typedPolicy.cache === undefined ? {} : { cache: typedPolicy.cache }),
          ...(typedPolicy.lod === undefined ? {} : { lod: typedPolicy.lod }),
        });
      }
    }

    if (renderSpec.mode === 'native' || renderSpec.mode === 'hybrid') {
      const normalizedNative = normalizeNativeInput(renderSpec.native);
      check(!nativeInput || JSON.stringify(nativeInput) === JSON.stringify(normalizedNative),
        'INVALID_NATIVE_INPUT', 'Conflicting nativeInput and render.native declarations');
      nativeInput = normalizedNative;
    }

    if (renderSpec.mode === 'skia' || renderSpec.mode === 'hybrid') {
      const skia = renderSpec.skia;
      if (skia !== undefined) {
        check(isObject(skia), 'INVALID_DEFINITION', 'Expected render.skia object');
        const typedSkia = skia as SkiaRenderSpec<P>;
        if (typedSkia.prepare !== undefined) {
          check(!prepareFn, 'INVALID_DEFINITION', 'Specify prepare in one place');
          prepareFn = typedSkia.prepare;
        }
        if (typedSkia.compose !== undefined) {
          check(!composeFn, 'INVALID_DEFINITION', 'Specify compose in one place');
          composeFn = typedSkia.compose;
        }
        if (typedSkia.geometry !== undefined) {
          check(!geometryFn, 'INVALID_DEFINITION', 'Specify geometry in one place');
          geometryFn = typedSkia.geometry;
        }
      }
    }

    if (renderSpec.mode === 'hybrid') {
      const fallbackFn = resolveFallbackFn(renderSpec.fallback);
      if (fallbackFn && !prepareFn && !composeFn) prepareFn = fallbackFn;
      if (prepareFn || composeFn || fallbackFn) exportPolicy ??= 'skia-fallback';
    }

    if (renderSpec.mode === 'native') {
      check(!composeFn, 'INVALID_DEFINITION', 'Native-mode elements use fallback or prepare, not compose');
      const fallbackFn = resolveFallbackFn(renderSpec.fallback);
      if (fallbackFn) {
        check(!prepareFn, 'INVALID_DEFINITION', 'Specify either prepare or render.fallback for native elements');
        prepareFn = fallbackFn;
      } else if (!prepareFn) {
        if (geometryFn) {
          const measure = geometryFn;
          prepareFn = (props, context) => ({ ...measure(props, context), draw: [] });
        } else {
          prepareFn = () => ({ bounds: null, draw: [] });
        }
      }
      exportPolicy ??= fallbackFn ? 'skia-fallback' : 'unsupported';
    }
  }

  const wrapPrepared = (base: PreparedElement, props: P, context: PreparationContext): PreparedElement => {
    const ports = definition.ports ? definition.ports(props, context) : base.ports;
    const semantics = definition.semantics ? definition.semantics(props, context) : base.semantics;
    if (ports === base.ports && semantics === base.semantics) return base;
    return { ...base, ...(ports ? { ports } : {}), ...(semantics ? { semantics } : {}) };
  };

  const shared = {
    type: definition.type,
    version: definition.version,
    defaults: defaults as P,
    schema: definition.schema,
    ...(capabilities ? { capabilities } : {}),
    ...(renderMode ? { renderMode } : {}),
    ...(nativeMount ? { nativeMount } : {}),
    ...(exportPolicy ? { exportPolicy } : {}),
    ...(cost ? { cost } : {}),
    ...(renderPolicy ? { renderPolicy } : {}),
    ...(definition.inspector ? { inspector: definition.inspector } : {}),
    ...(definition.migrate ? { migrate: definition.migrate } : {}),
    ...(definition.textProperty !== undefined ? { textProperty: definition.textProperty } : {}),
    ...(definition.textSpansProperty !== undefined ? { textSpansProperty: definition.textSpansProperty } : {}),
    ...(runtimeHit ? { runtimeHit } : {}),
    ...(nativeInput ? { nativeInput } : {}),
  };

  if (composeFn) {
    check(!prepareFn, 'INVALID_DEFINITION', 'An element cannot declare both prepare and compose');
    check(typeof geometryFn === 'function', 'INVALID_DEFINITION', 'Composite elements require a geometry callback');
    check(!definition.pathControls, 'INVALID_PATH_CONTROLS', 'Path controls require a Draw definition');
    const measure = geometryFn;
    const wrappedGeometry: CompositeElementDefinition<P>['geometry'] = (props, context) => {
      const base = measure(props, context);
      const ports = definition.ports ? definition.ports(props, context) : base.ports;
      const semantics = definition.semantics ? definition.semantics(props, context) : base.semantics;
      if (ports === base.ports && semantics === base.semantics) return base;
      return { ...base, ...(ports ? { ports } : {}), ...(semantics ? { semantics } : {}) };
    };
    return Object.freeze<CompositeElementDefinition<P>>({
      ...shared,
      geometry: wrappedGeometry,
      compose: composeFn,
    });
  }

  if (typeof prepareFn !== 'function') {
    throw new CanvasError('INVALID_DEFINITION', 'Element definition requires prepare, compose+geometry, or native render');
  }

  const rawPrepare = prepareFn;
  const wrappedPrepare: ElementDefinition<P>['prepare'] = (props, context) =>
    wrapPrepared(rawPrepare(props, context), props, context);

  return Object.freeze<ElementDefinition<P>>({
    ...shared,
    ...(definition.pathControls ? { pathControls: definition.pathControls } : {}),
    prepare: wrappedPrepare,
  });
}
