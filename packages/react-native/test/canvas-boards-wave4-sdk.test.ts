import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine } from '@canvexa/core';

const mockState = vi.hoisted(() => {
  type GestureConfig = Record<string, (...args: never[]) => unknown>;
  let panConfig: GestureConfig | null = null;
  let rotateConfig: GestureConfig | null = null;
  let lastFrame: { get: () => unknown } | null = null;
  const pendingEffects: Array<() => void | (() => void)> = [];
  const cleanups: Array<() => void> = [];

  return {
    getPanConfig: () => panConfig,
    setPanConfig: (cfg: GestureConfig) => { panConfig = cfg; },
    getRotateConfig: () => rotateConfig,
    setRotateConfig: (cfg: GestureConfig) => { rotateConfig = cfg; },
    getLastFrame: () => lastFrame,
    setLastFrame: (f: { get: () => unknown }) => { lastFrame = f; },
    queueEffect: (fn: () => void | (() => void)) => { pendingEffects.push(fn); },
    flushEffects: () => {
      while (pendingEffects.length > 0) {
        const fn = pendingEffects.shift()!;
        const cleanup = fn();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }
    },
    reset: () => {
      while (cleanups.length > 0) {
        try { cleanups.pop()!(); } catch { /* ignore */ }
      }
      pendingEffects.length = 0;
      panConfig = null;
      rotateConfig = null;
      lastFrame = null;
    },
  };
});

vi.mock('react', () => ({
  createContext: <T,>(val: T) => ({ Provider: ({ children }: { children?: unknown }) => children ?? null, _currentValue: val }),
  useCallback: <T,>(fn: T) => fn,
  useContext: () => null,
  useEffect: (fn: () => void | (() => void)) => { mockState.queueEffect(fn); },
  useImperativeHandle: () => {},
  useMemo: <T,>(fn: () => T) => fn(),
  useRef: <T,>(init: T) => ({ current: init }),
  useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => {}],
  useSyncExternalStore: <T,>(_sub: () => () => void, snap: () => T) => snap(),
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { sendAccessibilityEvent: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  findNodeHandle: () => 1,
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  Modal: () => null,
  PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n * 2) / 2 },
  Platform: { OS: 'ios' },
  Pressable: () => null,
  SafeAreaView: () => null,
  StyleSheet: { create: <T,>(styles: T): T => styles, absoluteFill: {} },
  Text: () => null,
  TextInput: () => null,
  View: ({ children }: { children?: unknown }) => children ?? null,
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: unknown }) => children ?? null,
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 },
  useCompetingGestures: (...gestures: unknown[]) => ({ kind: 'competing', gestures }),
  useManualGesture: () => ({ kind: 'manual' }),
  usePanGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setPanConfig(cfg);
    return { kind: 'pan', cfg };
  },
  usePinchGesture: () => ({ kind: 'pinch' }),
  useRotationGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setRotateConfig(cfg);
    return { kind: 'rotate', cfg };
  },
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: () => ({ kind: 'tap' }),
}));

vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  useDerivedValue: <T,>(fn: () => T) => {
    const derived = { get: fn, set: () => {} };
    mockState.setLastFrame(derived);
    return derived;
  },
  useFrameCallback: () => {},
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    let val = initial;
    return { get: () => val, set: (next: T) => { val = next; } };
  },
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: (_rt: unknown, fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnUI: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

vi.mock('react-native-skia', () => {
  const makePaint = () => {
    let color = '#000000';
    let style = 0;
    return {
      setColor: (c: string) => { color = c; },
      getColor: () => color,
      setStyle: (s: number) => { style = s; },
      getStyle: () => style,
      setStrokeWidth: () => {},
      setAntiAlias: () => {},
      setAlphaf: () => {},
      setBlendMode: () => {},
      setStrokeCap: () => {},
      setStrokeJoin: () => {},
      setStrokeMiter: () => {},
      setPathEffect: () => {},
      setShader: () => {},
      setImageFilter: () => {},
      setColorFilter: () => {},
      copy: () => makePaint(),
      dispose: () => {},
    };
  };
  const makePath = () => ({
    moveTo: () => {}, lineTo: () => {}, quadTo: () => {}, cubicTo: () => {},
    close: () => {}, setFillType: () => {}, dispose: () => {},
  });
  return {
    BlendMode: { SrcOver: 3, Multiply: 24, DstIn: 6 },
    ClipOp: { Intersect: 1 },
    ColorType: { Alpha_8: 1, RGBA_8888: 4, RGBA_F16Norm: 12, RGBA_F32: 14, BGRA_10101010_XR: 15, RGBA_10x6: 16 },
    FillType: { Winding: 0, EvenOdd: 1 },
    FilterMode: { Nearest: 0, Linear: 1 },
    FontSlant: { Upright: 0, Italic: 1 },
    MipmapMode: { None: 0, Linear: 2 },
    PaintStyle: { Fill: 0, Stroke: 1 },
    StrokeCap: { Butt: 0, Round: 1, Square: 2 },
    StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
    TextAlign: { Left: 0, Right: 1, Center: 2, Justify: 3, Start: 4, End: 5 },
    TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
    TextDirection: { RTL: 0, LTR: 1 },
    TileMode: { Clamp: 0 },
    Skia: {
      Color: (c: string) => c,
      Paint: () => makePaint(),
      Path: { Make: () => makePath() },
      PathBuilder: { Make: () => ({ ...makePath(), detach: () => makePath() }) },
      PathEffect: { MakeDash: () => ({ dispose: () => {} }) },
      PictureRecorder: () => ({
        beginRecording: () => ({
          drawRect: () => {}, drawPath: () => {}, drawLine: () => {}, drawCircle: () => {},
          save: () => {}, restore: () => {}, clipRect: () => {}, clipPath: () => {}, concat: () => {},
        }),
        finishRecordingAsPicture: () => ({ dispose: () => {} }),
        dispose: () => {},
      }),
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
    },
  };
});

let activeContext: {
  engine: CanvasEngine;
  runtime: InstanceType<typeof CanvasRuntime>;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

vi.mock('../src/canvas-provider.js', () => ({
  CanvasProvider: ({ children }: { children?: unknown }) => children ?? null,
  useCanvasContext: () => activeContext,
  useOptionalCanvasContext: () => activeContext,
}));

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: () => null,
}));

vi.mock('../src/use-engine-scene-handoff.js', () => ({
  useEngineSceneHandoff: (engine: CanvasEngine) => ({
    get: () => ({
      stamp: engine.scene.stamp,
      nodes: engine.scene.order.map((id) => {
        const el = engine.scene.elements[id];
        return {
          id,
          elementGeneration: el.elementGeneration,
          group: el.type === 'group',
          parentIndex: -1,
          matrix: el.worldMatrix,
          bounds: el.bounds,
          worldBounds: el.worldBounds,
          cullBounds: el.worldBounds,
          selectionBounds: el.worldBounds ?? undefined,
          transformBounds: el.worldBounds ?? undefined,
          snapTarget: true as const,
          clipChain: [],
          opacity: el.effectiveOpacity,
          clip: null,
          picture: null,
          imageParts: null,
          shape: el.draw[0]?.kind === 'shape' ? el.draw[0] : null,
          ports: [],
          connection: null,
          connectionIndices: [],
          guard: engine.captureTransform(id),
          textEditable: false,
        };
      }),
      reconnectPorts: [],
      hasVisualRegions: false,
    }),
  }),
}));

vi.mock('../src/use-canvas-images.js', () => ({
  useCanvasImages: () => ({
    atlas: { get: () => undefined },
    adaptive: false,
    enabled: false,
    requestViewportImages: () => {},
    status: { ready: 0, originals: 0, pending: 0, failed: 0, prefetch: { requested: 0, ready: 0, bytes: 0, hits: 0, cancelled: 0 } },
  }),
}));

import {
  computeSnapFeedbackMask, firstRisingSnapFeedback, type CanvasSnapFeedbackKind,
} from '../src/canvas-gesture-helpers.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import { CanvasView } from '../src/canvas-view.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import type { SdkRenderFrame } from '../src/sdk-scene-types.js';

function renderTree(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) renderTree(child);
    return;
  }
  const el = node as { type?: unknown; props?: Record<string, unknown> };
  if (typeof el.type === 'function') {
    renderTree((el.type as (props: Record<string, unknown>) => unknown)(el.props ?? {}));
    return;
  }
  if (el.props?.children) renderTree(el.props.children);
}

afterEach(() => {
  mockState.reset();
  activeContext = null;
});

describe('Wave 4 RN SDK: Size Snap, Numeric Distance Pills, Rising-Edge Haptics & Distribute Evenly (re #217)', () => {
  it('draws golden-yellow size brackets & centered numeric distance pills on spacing and size guides', () => {
    const engine = new CanvasEngine('wave4-pills');
    engine.transaction('Seed', (tx) => {
      tx.create('rect', { id: 'a', x: 0, y: 0, width: 120, height: 80, fill: '#FEDC60' });
    });

    const frame: SdkRenderFrame = {
      scene: {
        stamp: engine.scene.stamp,
        nodes: [],
        reconnectPorts: [],
        hasVisualRegions: false,
      },
      moved: [],
      movedIndices: [],
      delta: [0, 0],
      selectedConnection: null,
      selectionStyle: 'freeform',
      snapGuideSegments: [
        { kind: 'spacing', start: [120, 40], end: [160, 40], distance: 40 },
        { kind: 'size', start: [0, 90], end: [120, 90], distance: 120 },
      ],
      reconnect: null,
      zoom: 1,
      revision: 1,
    };

    let goldenRectPills = 0;
    let lines = 0;
    const canvas = {
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      concat: () => {},
      clipRect: () => {},
      drawLine: () => { lines += 1; },
      drawRect: (_r: unknown, p: { getColor?: () => string }) => {
        if (p.getColor?.() === '#E5C138') goldenRectPills += 1;
      },
      drawCircle: () => {},
      drawPath: () => {},
      drawPicture: () => {},
    };
    drawSdkScene(canvas as never, frame, false);
    expect(goldenRectPills).toBe(2); // 1 numeric pill for 'spacing' (40) + 1 numeric pill for 'size' (120)!
    expect(lines).toBeGreaterThan(15); // main guides + end-cap ticks + 7-segment vector digits!
  });

  it('wires resize size snapping and fires onSnapFeedback strictly on rising-edge transitions', () => {
    // Pure rising-edge state machine verification
    const alignMask = computeSnapFeedbackMask(undefined, [{ kind: 'alignment', start: [0, 0], end: [0, 100] }]);
    expect(firstRisingSnapFeedback(0, alignMask)).toBe('alignment');
    expect(firstRisingSnapFeedback(alignMask, alignMask)).toBeNull(); // steady-state MUST NOT re-fire!
    const sizeMask = computeSnapFeedbackMask(undefined, [{ kind: 'size', start: [0, 0], end: [120, 0], distance: 120 }]);
    expect(firstRisingSnapFeedback(alignMask, alignMask | sizeMask)).toBe('size');

    // Full CanvasView resize gesture triggering equal-width/equal-height size snap & rising-edge haptic!
    const engine = new CanvasEngine('wave4-resize-haptics');
    engine.transaction('Seed peer & active', (tx) => {
      tx.create('rect', { id: 'peer', x: 0, y: 0, width: 160, height: 120, fill: '#3B82F6' });
      tx.create('rect', { id: 'active', x: 260, y: 200, width: 100, height: 80, fill: '#FEDC60' });
    });
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['active']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };

    const feedbacks: CanvasSnapFeedbackKind[] = [];
    const previews: unknown[] = [];
    renderTree(CanvasView({
      engine,
      selectionStyle: 'freeform',
      snapOptions: { edges: true, centers: true, spacing: true, sizes: true, grid: false },
      onSnapFeedback: (kind) => feedbacks.push(kind),
      onTransformPreview: (preview) => previews.push(preview),
    }));
    mockState.flushEffects();

    // Grab bottom-right resize handle of 'active' at (360, 280) and drag to ~158x118 (within 6dp of peer's 160x120!)
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 360, y: 280 } as never);
    pan.onActivate({ x: 362, y: 282, translationX: 2, translationY: 2 } as never);
    // Frame 1: hits peer's 160x120 size match -> fires 'size' ONCE!
    pan.onUpdate({ x: 418, y: 318, translationX: 58, translationY: 38, changeX: 56, changeY: 36 } as never);
    expect(previews.at(-1)).toEqual({ kind: 'resize', width: 160, height: 120 });
    expect(feedbacks).toEqual(['size']);

    // Frame 2: stays within size match tolerance -> MUST NOT re-fire duplicate 'size' haptic!
    pan.onUpdate({ x: 421, y: 321, translationX: 61, translationY: 41, changeX: 3, changeY: 3 } as never);
    expect(feedbacks).toEqual(['size']);

    const frameAfter = mockState.getLastFrame()!.get() as { content: SdkRenderFrame };
    expect(frameAfter.content.snapGuideSegments?.some((g) => g.kind === 'size' && g.distance === 160)).toBe(true);

    pan.onDeactivate({ x: 421, y: 321, canceled: false, velocityX: 0, velocityY: 0 } as never);
    runtime.dispose();
  });

  it('executes distribute-evenly cleanly via CanvasRuntime.dispatchCommand', () => {
    const engine = new CanvasEngine('wave4-runtime-arrange');
    engine.transaction('Seed 3 items', (tx) => {
      tx.create('rect', { id: 'a', x: 0, y: 0, width: 50, height: 50, fill: '#FEDC60' });
      tx.create('rect', { id: 'b', x: 60, y: 0, width: 50, height: 50, fill: '#FEDC60' });
      tx.create('rect', { id: 'c', x: 250, y: 0, width: 50, height: 50, fill: '#FEDC60' });
    });
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['a', 'b', 'c']);
    const result = runtime.dispatchCommand({ kind: 'arrange', operation: 'distribute-evenly' });
    expect(result.ok).toBe(true);
    const bx = engine.scene.elements.b.worldBounds![0];
    expect(bx).toBeCloseTo(125, 1); // centered between [0..50] and [250..300] with equal 75px gaps!
    runtime.dispose();
  });
});
