import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

type MockGpuInfo = {
  isAvailable: boolean;
  backend: string;
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  error: string | null;
  lost: Promise<{ reason: string; message: string }>;
  foreground: boolean;
};

let currentGpu: MockGpuInfo = {
  isAvailable: false,
  backend: '',
  vendor: '',
  architecture: '',
  device: '',
  description: '',
  error: 'Vulkan 1.1 is not supported on this device',
  lost: new Promise(() => {}),
  foreground: true,
};

vi.mock('react-native', () => ({
  PixelRatio: { get: () => 2 },
  StyleSheet: {
    absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
}));

vi.mock('react-native-skia', () => ({
  Skia: {
    get gpu() { return currentGpu; },
    getNativeDevice: () => 1,
    Color: (value: string) => value,
    Paint: () => ({
      setAntiAlias: () => {},
      setColor: () => {},
      setStyle: () => {},
      setStrokeCap: () => {},
      setStrokeJoin: () => {},
      copy: () => ({ setAntiAlias: () => {}, setColor: () => {}, setAlphaf: () => {} }),
    }),
  },
  SkiaGraphiteView: 'SkiaGraphiteView',
  useGpu: () => currentGpu,
  BlendMode: { Multiply: 0, Screen: 1 },
  ClipOp: { Intersect: 0, Difference: 1 },
  FilterMode: { Nearest: 0 },
  MipmapMode: { None: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  FillType: { Winding: 0, EvenOdd: 1 },
  TileMode: { Clamp: 0, Decal: 1 },
  FontSlant: { Upright: 0, Italic: 1 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
}));

vi.mock('react-native-reanimated', () => ({
  useFrameCallback: () => {},
  useSharedValue: <T,>(initial: T) => {
    let value = initial;
    return { get: () => value, set: (next: T) => { value = next; } };
  },
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: () => {},
}));

import {
  buildGpuUnavailableInfo, resolveCanvasGpuState, resolveGpuGeneration,
} from '../src/graphite-device.js';
import { DefaultGpuUnavailableView, type CanvasGpuFallbackContext } from '../src/graphite-canvas.js';

function findElements(node: unknown, predicate: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  const results: ReactElement<Record<string, unknown>>[] = [];
  const visit = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    const element = item as ReactElement<Record<string, unknown>>;
    if ('type' in element && 'props' in element) {
      if (predicate(element)) results.push(element);
      visit(element.props?.children);
    }
  };
  visit(node);
  return results;
}

describe('GPU unavailable and device-lost non-canvas fallback UI (§1.3, ARC-18, REV-13)', () => {
  it('resolves unavailable state when Skia.gpu.isAvailable is false and never yields a blank state', () => {
    const gpu = {
      isAvailable: false,
      backend: '',
      error: 'Vulkan 1.1 unavailable on emulator',
      lost: new Promise<{ reason: string; message: string }>(() => {}),
    };
    expect(resolveGpuGeneration(gpu)).toBeNull();
    const state = resolveCanvasGpuState(gpu, null, false);
    expect(state).toMatchObject({
      generation: null,
      status: 'unavailable',
      available: false,
      reason: 'Vulkan 1.1 unavailable on emulator',
    });
    const info = buildGpuUnavailableInfo(state, null);
    expect(info).toEqual({
      status: 'unavailable',
      reason: 'Vulkan 1.1 unavailable on emulator',
      backend: '',
      gpuGeneration: null,
      canRetry: true,
    });
  });

  it('distinguishes device-lost from initial GPU unavailable and advances gpuGeneration on replacement', () => {
    const firstLost = new Promise<{ reason: string; message: string }>(() => {});
    const secondLost = new Promise<{ reason: string; message: string }>(() => {});
    const availableFirst = { isAvailable: true, backend: 'Metal', error: null, lost: firstLost };
    const gen1 = resolveGpuGeneration(availableFirst);
    expect(gen1).toBeTypeOf('number');
    expect(resolveGpuGeneration(availableFirst)).toBe(gen1);

    const lostState = resolveCanvasGpuState(
      { isAvailable: false, backend: 'Metal', error: null, lost: firstLost },
      { reason: 'unknown', message: 'Metal device reset after background execution' },
      true,
    );
    expect(lostState.status).toBe('device-lost');
    const unavailableInfo = buildGpuUnavailableInfo(lostState, null);
    expect(unavailableInfo).toMatchObject({
      status: 'device-lost',
      lostReason: 'unknown',
      reason: 'Metal device reset after background execution',
      canRetry: true,
    });

    const gen2 = resolveGpuGeneration({ isAvailable: true, backend: 'Metal', error: null, lost: secondLost });
    expect(gen2).toBe((gen1 ?? 0) + 1);

    // Fault from previous generation does not block the newly recovered GPU device generation.
    const recoveredState = resolveCanvasGpuState({ isAvailable: true, backend: 'Metal', error: null, lost: secondLost }, null, true);
    expect(buildGpuUnavailableInfo(recoveredState, { stage: 'submit', message: 'old fault', generation: gen1 })).toBeNull();
    expect(buildGpuUnavailableInfo(recoveredState, { stage: 'context', message: 'context creation failed', generation: gen2 })).toMatchObject({
      status: 'context-failed',
      faultStage: 'context',
      reason: 'context creation failed',
      gpuGeneration: gen2,
      canRetry: true,
    });
  });

  it('renders a structured non-canvas fallback UI with retry, document access, and export recovery actions', () => {
    const retry = vi.fn();
    const onAccessDocument = vi.fn();
    const onExportDocument = vi.fn();
    const context: CanvasGpuFallbackContext = {
      status: 'device-lost',
      reason: 'Vulkan driver reset detected',
      backend: 'Vulkan',
      gpuGeneration: null,
      lostReason: 'unknown',
      canRetry: true,
      retry,
      onAccessDocument,
      onExportDocument,
    };

    const tree = DefaultGpuUnavailableView(context);
    expect(tree).not.toBeNull();

    const root = findElements(tree, (el) => el.props.testID === 'canvexa-gpu-fallback');
    expect(root).toHaveLength(1);
    expect(root[0].props.accessibilityRole).toBe('alert');

    const reasonNodes = findElements(tree, (el) => el.props.testID === 'canvexa-gpu-fallback-reason');
    expect(reasonNodes).toHaveLength(1);
    expect(reasonNodes[0].props.children).toBe('Vulkan driver reset detected');

    const retryBtn = findElements(tree, (el) => el.props.testID === 'canvexa-gpu-fallback-retry')[0];
    const accessBtn = findElements(tree, (el) => el.props.testID === 'canvexa-gpu-fallback-access-document')[0];
    const exportBtn = findElements(tree, (el) => el.props.testID === 'canvexa-gpu-fallback-export-document')[0];
    expect(retryBtn).toBeDefined();
    expect(accessBtn).toBeDefined();
    expect(exportBtn).toBeDefined();

    (retryBtn.props.onPress as () => void)();
    (accessBtn.props.onPress as () => void)();
    (exportBtn.props.onPress as () => void)();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(onAccessDocument).toHaveBeenCalledTimes(1);
    expect(onExportDocument).toHaveBeenCalledTimes(1);
  });
});
