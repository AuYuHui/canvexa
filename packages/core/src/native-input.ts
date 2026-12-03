import { check, id, integer, isObject } from './validation.js';

export interface NativeInputDescriptor {
  readonly componentKey: string;
  readonly inputAdapterKey: string;
  readonly regionKey: string;
  readonly mode: 'screen';
  readonly inputKind?: 'text' | 'panel';
}

export interface NativeInputAdapterManifest {
  readonly adapterKey: string;
  readonly adapterVersion: number;
  readonly componentKey: string;
  readonly regionKey: string;
  readonly inputKind?: 'text' | 'panel';
  readonly componentKind: 'rn-core' | 'custom-native';
  readonly regionModel: 'native-child-rect';
  readonly gestureBindingKey: 'screen-modal';
  readonly supportedTransforms: readonly ['screen'];
  readonly supportedClips: readonly ['none'];
  readonly supportsOriginalTouchStream: true;
  readonly supportEvidenceId: string;
}

export function normalizeNativeInput(value: unknown): NativeInputDescriptor {
  check(isObject(value), 'INVALID_NATIVE_INPUT', 'Expected a Native input descriptor');
  id(value.componentKey, 'native component key');
  id(value.inputAdapterKey, 'native input adapter key');
  id(value.regionKey, 'native input region key');
  check(value.mode === 'screen', 'UNSUPPORTED_NATIVE_MODE', 'Native input mode requires a verified adapter');
  const { inputKind } = value;
  check(inputKind === undefined || inputKind === 'text' || inputKind === 'panel', 'INVALID_NATIVE_INPUT', 'Unsupported screen input kind');
  return Object.freeze({ componentKey: value.componentKey, inputAdapterKey: value.inputAdapterKey, regionKey: value.regionKey, mode: value.mode,
    ...(inputKind ? { inputKind } : {}) });
}

export function normalizeNativeInputAdapter(value: unknown): NativeInputAdapterManifest {
  check(isObject(value), 'INVALID_NATIVE_ADAPTER', 'Expected a Native adapter manifest');
  id(value.adapterKey, 'native adapter key');
  id(value.componentKey, 'native component key');
  id(value.regionKey, 'native region key');
  id(value.supportEvidenceId, 'native support evidence ID');
  integer(value.adapterVersion, 1, 'native adapter version');
  const { inputKind } = value;
  check(inputKind === undefined || inputKind === 'text' || inputKind === 'panel', 'INVALID_NATIVE_ADAPTER', 'Unsupported screen input kind');
  check((value.componentKind === 'rn-core' || value.componentKind === 'custom-native')
    && value.regionModel === 'native-child-rect' && value.gestureBindingKey === 'screen-modal'
    && value.supportsOriginalTouchStream === true && Array.isArray(value.supportedTransforms) && value.supportedTransforms.length === 1
    && value.supportedTransforms[0] === 'screen' && Array.isArray(value.supportedClips) && value.supportedClips.length === 1
    && value.supportedClips[0] === 'none', 'UNSUPPORTED_NATIVE_ADAPTER', 'Expected a screen adapter with one native rectangular input');
  return Object.freeze({
    adapterKey: value.adapterKey, adapterVersion: value.adapterVersion, componentKey: value.componentKey, regionKey: value.regionKey,
    componentKind: value.componentKind, regionModel: value.regionModel, gestureBindingKey: value.gestureBindingKey,
    supportedTransforms: Object.freeze(['screen'] as const), supportedClips: Object.freeze(['none'] as const),
    supportsOriginalTouchStream: value.supportsOriginalTouchStream, supportEvidenceId: value.supportEvidenceId,
    ...(inputKind ? { inputKind } : {}),
  });
}

export function matchesNativeInput(descriptor: NativeInputDescriptor, manifest: NativeInputAdapterManifest | undefined): boolean {
  return !!manifest && descriptor.mode === 'screen' && descriptor.inputAdapterKey === manifest.adapterKey
    && descriptor.componentKey === manifest.componentKey && descriptor.regionKey === manifest.regionKey
    && (descriptor.inputKind ?? 'text') === (manifest.inputKind ?? 'text');
}
