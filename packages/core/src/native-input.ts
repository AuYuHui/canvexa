import { canProjectAffine } from './math.js';
import type { Matrix2D } from './types.js';
import { check, id, integer, isObject } from './validation.js';

export type NativeInputMode = 'screen' | 'in-place';
export type NativeComponentKind = 'rn-core' | 'rngh-wrapped' | 'custom-native';
export type InputPolicy = 'engine' | 'native' | 'passthrough' | 'disabled';
export type NativeTransformCapability = 'screen' | 'translate' | 'uniform-scale';
export type NativeClipCapability = 'none' | 'axis-aligned-rect';
export type NativeGestureBindingKey = 'screen-modal' | 'in-place-static-camera';

const COMPONENT_KINDS = new Set<string>(['rn-core', 'rngh-wrapped', 'custom-native']);
const INPUT_POLICIES = new Set<string>(['engine', 'native', 'passthrough', 'disabled']);
const IN_PLACE_TRANSFORMS = new Set<string>(['translate', 'uniform-scale']);
const IN_PLACE_CLIPS = new Set<string>(['none', 'axis-aligned-rect']);
const EPSILON = 1e-6;

export interface NativeInputDescriptor {
  readonly componentKey: string;
  readonly inputAdapterKey: string;
  readonly regionKey: string;
  readonly mode: NativeInputMode;
  readonly inputKind?: 'text' | 'panel';
  readonly policy?: InputPolicy;
}

export interface NativeInputAdapterManifest {
  readonly adapterKey: string;
  readonly adapterVersion: number;
  readonly componentKey: string;
  readonly regionKey: string;
  readonly inputKind?: 'text' | 'panel';
  readonly mode?: NativeInputMode;
  readonly componentKind: NativeComponentKind;
  readonly regionModel: 'native-child-rect';
  readonly gestureBindingKey: NativeGestureBindingKey;
  readonly supportedTransforms: readonly NativeTransformCapability[];
  readonly supportedClips: readonly NativeClipCapability[];
  readonly supportedPolicies?: readonly InputPolicy[];
  readonly supportsOriginalTouchStream: true;
  readonly supportEvidenceId: string;
}

export interface NativeInPlaceEligibilityInput {
  readonly worldMatrix: Matrix2D;
  readonly hasClipShape?: boolean;
  readonly hasRoundedClip?: boolean;
  readonly hasRotatedOrSkewedClip?: boolean;
  readonly clipChainCount?: number;
  readonly effectiveOpacity?: number;
}

export type NativeInPlaceRejectionReason =
  | 'INVALID_TRANSFORM'
  | 'MIRROR_UNSUPPORTED'
  | 'SKEW_UNSUPPORTED'
  | 'ROTATION_UNSUPPORTED'
  | 'NON_UNIFORM_SCALE_UNSUPPORTED'
  | 'CLIP_SHAPE_UNSUPPORTED'
  | 'OPACITY_UNSUPPORTED'
  | 'ADAPTER_CAPABILITY_MISMATCH';

export interface NativeInPlaceEligibility {
  readonly eligible: boolean;
  readonly reason?: NativeInPlaceRejectionReason;
  readonly fallbackMode?: 'screen';
}

function isInputPolicy(value: unknown): value is InputPolicy {
  return typeof value === 'string' && INPUT_POLICIES.has(value);
}

function uniqueStringList(value: unknown, code: string, message: string): readonly string[] {
  check(Array.isArray(value) && value.length > 0, code, message);
  const items: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    check(typeof entry === 'string' && !seen.has(entry), code, message);
    seen.add(entry);
    items.push(entry);
  }
  return Object.freeze(items);
}

export function resolveNativeAdapterMode(manifest: Pick<NativeInputAdapterManifest, 'mode' | 'gestureBindingKey'>): NativeInputMode {
  return manifest.mode ?? (manifest.gestureBindingKey === 'in-place-static-camera' ? 'in-place' : 'screen');
}

export function normalizeNativeInput(value: unknown): NativeInputDescriptor {
  check(isObject(value), 'INVALID_NATIVE_INPUT', 'Expected a Native input descriptor');
  id(value.componentKey, 'native component key');
  id(value.inputAdapterKey, 'native input adapter key');
  id(value.regionKey, 'native input region key');
  const { mode, inputKind, policy } = value;
  check(mode === 'screen' || mode === 'in-place', 'UNSUPPORTED_NATIVE_MODE', 'Native input mode requires a verified adapter');
  check(inputKind === undefined || inputKind === 'text' || inputKind === 'panel', 'INVALID_NATIVE_INPUT', 'Unsupported native input kind');
  check(!(mode === 'in-place' && inputKind === 'panel'), 'UNSUPPORTED_NATIVE_MODE',
    'In-place native input only supports text controls in P0');
  check(policy === undefined || isInputPolicy(policy), 'INVALID_NATIVE_INPUT', 'Unsupported native input policy');
  return Object.freeze({
    componentKey: value.componentKey,
    inputAdapterKey: value.inputAdapterKey,
    regionKey: value.regionKey,
    mode,
    ...(inputKind ? { inputKind } : {}),
    ...(policy ? { policy } : {}),
  });
}

export function normalizeNativeInputAdapter(value: unknown): NativeInputAdapterManifest {
  check(isObject(value), 'INVALID_NATIVE_ADAPTER', 'Expected a Native adapter manifest');
  id(value.adapterKey, 'native adapter key');
  id(value.componentKey, 'native component key');
  id(value.regionKey, 'native region key');
  id(value.supportEvidenceId, 'native support evidence ID');
  integer(value.adapterVersion, 1, 'native adapter version');
  const { inputKind, componentKind, regionModel, gestureBindingKey, supportsOriginalTouchStream, mode, supportedPolicies } = value;
  check(inputKind === undefined || inputKind === 'text' || inputKind === 'panel', 'INVALID_NATIVE_ADAPTER', 'Unsupported native input kind');
  check(typeof componentKind === 'string' && COMPONENT_KINDS.has(componentKind),
    'UNSUPPORTED_NATIVE_ADAPTER', 'Unsupported native component kind');
  check(regionModel === 'native-child-rect' && supportsOriginalTouchStream === true,
    'UNSUPPORTED_NATIVE_ADAPTER', 'Expected a rectangular native region with original touch stream');
  check(mode === undefined || mode === 'screen' || mode === 'in-place',
    'UNSUPPORTED_NATIVE_MODE', 'Unsupported native adapter mode');

  const resolvedMode: NativeInputMode = mode ?? (gestureBindingKey === 'in-place-static-camera' ? 'in-place' : 'screen');
  const transforms = uniqueStringList(value.supportedTransforms, 'UNSUPPORTED_NATIVE_ADAPTER', 'Invalid supportedTransforms list');
  const clips = uniqueStringList(value.supportedClips, 'UNSUPPORTED_NATIVE_ADAPTER', 'Invalid supportedClips list');

  let normalizedPolicies: readonly InputPolicy[] | undefined;
  if (supportedPolicies !== undefined) {
    const rawPolicies = uniqueStringList(supportedPolicies, 'INVALID_NATIVE_ADAPTER', 'Invalid supportedPolicies list');
    check(rawPolicies.every(isInputPolicy), 'INVALID_NATIVE_ADAPTER', 'Unsupported native input policy in manifest');
    normalizedPolicies = rawPolicies as readonly InputPolicy[];
  }

  if (resolvedMode === 'screen') {
    check(gestureBindingKey === 'screen-modal'
      && transforms.length === 1 && transforms[0] === 'screen'
      && clips.length === 1 && clips[0] === 'none',
    'UNSUPPORTED_NATIVE_ADAPTER', 'Expected a screen adapter with one native rectangular input');
    return Object.freeze({
      adapterKey: value.adapterKey, adapterVersion: value.adapterVersion, componentKey: value.componentKey, regionKey: value.regionKey,
      componentKind: componentKind as NativeComponentKind, regionModel, gestureBindingKey,
      supportedTransforms: Object.freeze(['screen'] as const), supportedClips: Object.freeze(['none'] as const),
      supportsOriginalTouchStream, supportEvidenceId: value.supportEvidenceId,
      ...(mode ? { mode } : {}),
      ...(inputKind ? { inputKind } : {}),
      ...(normalizedPolicies ? { supportedPolicies: normalizedPolicies } : {}),
    });
  }

  check(inputKind === undefined || inputKind === 'text', 'UNSUPPORTED_NATIVE_MODE',
    'In-place native adapter only supports text input in P0');
  check(gestureBindingKey === 'in-place-static-camera', 'UNSUPPORTED_NATIVE_ADAPTER',
    'In-place native adapter requires in-place-static-camera gesture binding');
  check(transforms.every((entry) => IN_PLACE_TRANSFORMS.has(entry)), 'UNSUPPORTED_NATIVE_TRANSFORM',
    'In-place native adapter only supports translate and uniform-scale transforms');
  check(clips.every((entry) => IN_PLACE_CLIPS.has(entry)), 'UNSUPPORTED_NATIVE_CLIP',
    'In-place native adapter only supports none or axis-aligned-rect clips');

  return Object.freeze({
    adapterKey: value.adapterKey, adapterVersion: value.adapterVersion, componentKey: value.componentKey, regionKey: value.regionKey,
    mode: 'in-place',
    componentKind: componentKind as NativeComponentKind, regionModel, gestureBindingKey,
    supportedTransforms: transforms as readonly NativeTransformCapability[],
    supportedClips: clips as readonly NativeClipCapability[],
    supportsOriginalTouchStream, supportEvidenceId: value.supportEvidenceId,
    ...(inputKind ? { inputKind } : {}),
    ...(normalizedPolicies ? { supportedPolicies: normalizedPolicies } : {}),
  });
}

export function matchesNativeInput(descriptor: NativeInputDescriptor, manifest: NativeInputAdapterManifest | undefined): boolean {
  if (!manifest) return false;
  const manifestMode = resolveNativeAdapterMode(manifest);
  if (descriptor.mode !== manifestMode) return false;
  if (descriptor.inputAdapterKey !== manifest.adapterKey || descriptor.componentKey !== manifest.componentKey
    || descriptor.regionKey !== manifest.regionKey) return false;
  if ((descriptor.inputKind ?? 'text') !== (manifest.inputKind ?? 'text')) return false;
  if (descriptor.policy && manifest.supportedPolicies && !manifest.supportedPolicies.includes(descriptor.policy)) return false;
  return true;
}

/**
 * Runtime P0 in-place eligibility check (§7.5, §12.2).
 * Rejects rotation, skew, mirror, non-uniform scale, rounded/path clips, and translucent blending.
 */
export function validateInPlaceNativeEligibility(
  descriptor: NativeInputDescriptor,
  manifest: NativeInputAdapterManifest | undefined,
  geometry: NativeInPlaceEligibilityInput,
): NativeInPlaceEligibility {
  const reject = (reason: NativeInPlaceRejectionReason): NativeInPlaceEligibility =>
    Object.freeze({ eligible: false, reason, fallbackMode: 'screen' as const });

  if (descriptor.mode !== 'in-place' || !matchesNativeInput(descriptor, manifest) || !manifest) {
    return reject('ADAPTER_CAPABILITY_MISMATCH');
  }
  const { worldMatrix } = geometry;
  if (!canProjectAffine(worldMatrix)) return reject('INVALID_TRANSFORM');
  const [a, b, c, d] = worldMatrix;
  const det = a * d - b * c;
  if (det <= 0) return reject('MIRROR_UNSUPPORTED');
  const col1 = Math.hypot(a, b);
  const col2 = Math.hypot(c, d);
  const dot = Math.abs(a * c + b * d);
  if (dot > EPSILON * col1 * col2) return reject('SKEW_UNSUPPORTED');
  if (Math.abs(b) > EPSILON || Math.abs(c) > EPSILON || a <= 0 || d <= 0) return reject('ROTATION_UNSUPPORTED');
  if (Math.abs(a - d) > EPSILON * Math.max(1, a, d)) return reject('NON_UNIFORM_SCALE_UNSUPPORTED');
  if (Math.abs(a - 1) > EPSILON && !manifest.supportedTransforms.includes('uniform-scale')) {
    return reject('ADAPTER_CAPABILITY_MISMATCH');
  }
  if (geometry.hasClipShape || geometry.hasRoundedClip || geometry.hasRotatedOrSkewedClip) {
    return reject('CLIP_SHAPE_UNSUPPORTED');
  }
  if ((geometry.clipChainCount ?? 0) > 0 && !manifest.supportedClips.includes('axis-aligned-rect')) {
    return reject('CLIP_SHAPE_UNSUPPORTED');
  }
  if (geometry.effectiveOpacity !== undefined && (!Number.isFinite(geometry.effectiveOpacity) || geometry.effectiveOpacity < 1)) {
    return reject('OPACITY_UNSUPPORTED');
  }
  return Object.freeze({ eligible: true });
}
