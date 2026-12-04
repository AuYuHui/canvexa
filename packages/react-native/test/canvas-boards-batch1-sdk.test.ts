import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine, type Point, type Rect } from '@canvexa/core';

const mockState = vi.hoisted(() => {
  let panConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let rotConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let tapConfig: Record<string, (...args: never[]) => unknown> | null = null;
  const pendingEffects: (() => void)[] = [];
  const dashDisposes: number[] = [];
  const pathDisposes: number[] = [];
  const builderDisposes: number[] = [];
  const drawnCircles: { x: number; y: number; r: number; color: string; style: number }[] = [];
  const drawnPaths: { color: string; style: number }[] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];

  return {
    reset() {
      panConfig = null;
      rotConfig = null;
      tapConfig = null;
      pendingEffects.length = 0;
      dashDisposes.length = 0;
      pathDisposes.length = 0;
      builderDisposes.length = 0;
      drawnCircles.length = 0;
      drawnPaths.length = 0;
      stateCursor = 0;
      stateStore = [];
    },
    addSharedValue<T>(initial: T) {
      const box = { value: initial };
      return {
        get: () => box.value as T,
        set: (next: T) => { box.value = next; },
        get value() { return box.value as T; },
        set value(next: T) { box.value = next; },
      };
    },
    setPanConfig(cfg: Record<string, (...args: never[]) => unknown>) { panConfig = cfg; },
    getPanConfig() { return panConfig; },
    setRotConfig(cfg: Record<string, (...args: never[]) => unknown>) { rotConfig = cfg; },
    getRotConfig() { return rotConfig; },
    setTapConfig(cfg: Record<string, (...args: never[]) => unknown>) { tapConfig = cfg; },
    getTapConfig() { return tapConfig; },
    queueEffect(fn: () => void) { pendingEffects.push(fn); },
    flushEffects() { while (pendingEffects.length) pendingEffects.shift()?.(); },
    nextState<T>(init: T | (() => T)): [T, (next: T) => void] {
      const idx = stateCursor++;
      if (!(idx in stateStore)) {
        stateStore[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      return [stateStore[idx] as T, (next: T) => { stateStore[idx] = next; }];
    },
    dashDisposes,
    pathDisposes,
    builderDisposes,
    drawnCircles,
    drawnPaths,
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(init: T | (() => T)) => mockState.nextState(init),
    useRef: <T,>(initial: T) => ({ current: initial }),
    useCallback: <T,>(fn: T) => fn,
    useMemo: <T,>(fn: () => T) => fn(),
    useEffect: (fn: () => void) => { mockState.queueEffect(fn); },
    useSyncExternalStore: <T,>(_sub: () => () => void, snap: () => T) => snap(),
    useImperativeHandle: () => {},
  };
});

vi.mock('react-native', () => ({
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
  Keyboard: { addListener: () => ({ remove() {} }) },
  Modal: 'Modal',
  PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n * 2) / 2 },
  Platform: { OS: 'ios', select: (map: Record<string, unknown>) => map.ios ?? map.default },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: {
    absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    create: <T,>(styles: T) => styles,
  },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  useWindowDimensions: () => ({ width: 800, height: 600, scale: 2, fontScale: 1 }),
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: unknown }) => children ?? null,
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 },
  useCompetingGestures: (...gestures: unknown[]) => ({ kind: 'competing', gestures }),
  usePanGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setPanConfig(cfg);
    return { kind: 'pan', cfg };
  },
  usePinchGesture: () => ({ kind: 'pinch' }),
  useRotationGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setRotConfig(cfg);
    return { kind: 'rotation', cfg };
  },
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setTapConfig(cfg);
    return { kind: 'tap', cfg };
  },
}));

vi.mock('react-native-reanimated', () => ({
  default: { View: 'AnimatedView' },
  useAnimatedReaction: () => {},
  useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
  useDerivedValue: <T,>(fn: () => T) => ({ get: fn, set: () => {} }),
  useFrameCallback: () => {},
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => mockState.addSharedValue(initial),
  withTiming: (value: number) => value,
}));

vi.mock('react-native-worklets', () => ({
  scheduleOnRN: <Args extends unknown[]>(fn: (...args: Args) => void, ...args: Args) => { fn(...args); },
  scheduleOnUI: (fn: () => void) => { fn(); },
}));

vi.mock('react-native-skia', () => ({
  BlendMode: {
    SrcOver: 0, Multiply: 1, Screen: 2, Overlay: 3, Darken: 4, Lighten: 5,
    ColorDodge: 6, ColorBurn: 7, HardLight: 8, SoftLight: 9, Difference: 10, Exclusion: 11,
  },
  ClipOp: { Intersect: 0, Difference: 1 },
  FillType: { Winding: 0, EvenOdd: 1 },
  FilterMode: { Nearest: 0, Linear: 1 },
  FontSlant: { Upright: 0, Italic: 1 },
  MipmapMode: { None: 0, Nearest: 1, Linear: 2 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Justify: 3, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, Overline: 2, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
  TileMode: { Clamp: 0, Repeat: 1, Mirror: 2, Decal: 3 },
  Skia: {
    Color: (hex: string) => hex,
    XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
    PathEffect: {
      MakeDash: () => ({ dispose: () => { mockState.dashDisposes.push(1); } }),
    },
    PathBuilder: {
      Make: () => ({
        moveTo: () => {},
        lineTo: () => {},
        quadTo: () => {},
        cubicTo: () => {},
        close: () => {},
        detach: () => ({ dispose: () => { mockState.pathDisposes.push(1); } }),
        dispose: () => { mockState.builderDisposes.push(1); },
      }),
    },
    Paint: () => {
      const makePaint = () => {
        const state = { color: '#000000', style: 1, strokeWidth: 1 };
        return {
          state,
          setAntiAlias: () => {},
          setColor: (c: string) => { state.color = c; },
          setStyle: (s: number) => { state.style = s; },
          setStrokeCap: () => {},
          setStrokeJoin: () => {},
          setStrokeWidth: (w: number) => { state.strokeWidth = w; },
          setAlphaf: () => {},
          setBlendMode: () => {},
          setPathEffect: () => {},
          dispose: () => {},
          copy: () => makePaint(),
        };
      };
      return makePaint();
    },
  },
}));

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: () => null,
}));

vi.mock('../src/use-engine-scene-handoff.js', () => ({
  useEngineSceneHandoff: (engine: CanvasEngine) => {
    const fake = makeFakeSdkScene(engine);
    return { get: () => fake, set: () => {} };
  },
}));

vi.mock('../src/use-canvas-images.js', () => ({
  useCanvasImages: () => ({
    atlas: { get: () => undefined },
    adaptive: false,
    enabled: false,
    requestViewportImages: () => {},
    status: { pending: 0, decoded: 0, failed: 0 },
  }),
}));

vi.mock('../src/canvas-provider.js', async () => {
  const actual = await vi.importActual<typeof import('../src/canvas-provider.js')>('../src/canvas-provider.js');
  return {
    ...actual,
    useOptionalCanvasContext: () => activeContext,
    useCanvasContext: () => {
      if (!activeContext) throw new Error('no context');
      return activeContext;
    },
  };
});

import { CanvasRuntime } from '../src/canvas-runtime.js';
import { collectMarqueeHits } from '../src/canvas-view-edit-tools.js';
import {
  appendLassoPoint, collectLassoHits, cornerRadiusKnobPosition, LONG_PRESS_MARQUEE_MS,
  pointInPolygon, snapRotationRadians, textBoxScaleKnobPosition,
} from '../src/canvas-view-special-handles.js';
import { CanvasView } from '../src/canvas-view.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import { createSdkPaints } from '../src/sdk-scene-paint.js';
import { SELECTED_PORT_BADGE_OFFSET } from '../src/sdk-scene-query.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';
import {
  beginSelectionTransform, rectsIntersect, selectionMatrix, solveSelectionTransform,
} from '../src/sdk-selection-transform.js';
import { Skia } from 'react-native-skia';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createBatch1Engine() {
  const engine = new CanvasEngine('batch1-sdk-test');
  engine.register<{ readonly label: string }>({
    type: 'card-box',
    version: 1,
    defaults: { label: 'Box' },
    schema: (props): props is { readonly label: string } =>
      typeof props === 'object' && props !== null && typeof (props as { label?: unknown }).label === 'string',
    prepare: (props) => ({
      bounds: [0, 0, 140, 80],
      ports: [
        { id: 'top', position: [70, 0], normal: [0, -1], direction: 'both' },
        { id: 'right', position: [140, 40], normal: [1, 0], direction: 'both' },
        { id: 'bottom', position: [70, 80], normal: [0, 1], direction: 'both' },
        { id: 'left', position: [0, 40], normal: [-1, 0], direction: 'both' },
      ],
      draw: [
        { kind: 'rect', rect: [0, 0, 140, 80], fill: '#FFFFFF' },
        { kind: 'text', at: [12, 24], text: props.label, color: '#0F172A', size: 16 },
      ],
    }),
  });
  engine.transaction('Seed Batch 1', (tx) => {
    tx.create('card-box', { id: 'card-1', x: 100, y: 120, label: 'One' });
    tx.create('card-box', { id: 'card-2', x: 320, y: 120, label: 'Two' });
    tx.create('pen', {
      id: 'sketch-1',
      x: 130,
      y: 140,
      points: [[0, 0], [30, 10], [60, 0]],
      stroke: { width: 3, color: '#111827' },
    });
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  const order = engine.scene.order;
  const nodes = order.map((id) => {
    const el = engine.scene.elements[id];
    return {
      id,
      elementGeneration: el.elementGeneration,
      group: false,
      parentIndex: -1,
      matrix: el.worldMatrix,
      bounds: el.localBounds,
      worldBounds: el.worldBounds,
      cullBounds: el.worldBounds,
      selectionBounds: el.worldBounds ?? undefined,
      transformBounds: el.worldBounds ?? undefined,
      snapTarget: true as const,
      clipChain: [],
      opacity: el.opacity ?? 1,
      clip: null,
      picture: null,
      imageParts: null,
      shape: null,
      ports: el.ports.map((p) => p.position),
      connection: null,
      connectionIndices: [],
      guard: engine.captureTransform(id),
      textEditable: el.textEditable,
    };
  });
  const reconnectPorts = order.flatMap((id, sceneIndex) => {
    const el = engine.scene.elements[id];
    return el.ports.map((port) => ({
      endpoint: { elementId: id, portId: port.id },
      elementGeneration: el.elementGeneration,
      sceneIndex,
      anchor: { position: port.position, normal: port.normal },
      direction: port.direction,
      maxConnections: port.maxConnections,
      occupied: 0,
    }));
  });
  return { stamp: engine.scene.stamp, nodes, reconnectPorts, hasVisualRegions: false };
}

function mountElement(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const child of node) mountElement(child); return; }
  const el = node as { type?: unknown; props?: Record<string, unknown> };
  if (typeof el.type === 'function') {
    mountElement((el.type as (p: Record<string, unknown>) => unknown)(el.props ?? {}));
    return;
  }
  if (el.props && 'children' in el.props) mountElement(el.props.children);
}

function makeFakeCanvas() {
  return {
    save: () => {},
    restore: () => {},
    translate: () => {},
    concat: () => {},
    clipPath: () => {},
    clipRect: () => {},
    saveLayer: () => {},
    drawPicture: () => {},
    drawRect: () => {},
    drawLine: () => {},
    drawImageRectOptions: () => {},
    drawCircle: (x: number, y: number, r: number, paint: { state: { color: string; style: number } }) => {
      mockState.drawnCircles.push({ x, y, r, color: paint.state.color, style: paint.state.style });
    },
    drawPath: (_path: unknown, paint: { state: { color: string; style: number } }) => {
      mockState.drawnPaths.push({ color: paint.state.color, style: paint.state.style });
    },
  };
}

describe('Batch 1 SDK: Rotation halo, 15-degree snap, two-finger twist, and constrainProportions', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('triggers outer-corner rotation halo with 15-degree snap while keeping corner resize intact', () => {
    const bounds: Rect = [100, 120, 140, 80];
    // Right on top-right corner [240, 120] -> corner resize, NOT rotation.
    const onCorner = beginSelectionTransform(bounds, [240, 120], 1, undefined, 'transform', {
      showRotationHandle: false, outerCornerRotate: true, constrainProportions: true,
    });
    expect(onCorner?.kind).toBe('resize');
    expect(onCorner?.constrain).toBe(true);

    // 18dp radially outside top-right corner [254, 108] -> outer-corner rotation halo (classic 12dp radius)!
    const onHalo = beginSelectionTransform(bounds, [254, 108], 1, undefined, 'transform', {
      showRotationHandle: false, outerCornerRotate: true,
    });
    expect(onHalo?.kind).toBe('rotate');
    expect(onHalo?.snapAngle).toBe(true);
    expect(onHalo?.pivot).toEqual([170, 160]);

    // In Freeform touch mode (handleHitRadiusDp: 20), 18dp near corner STILL hits corner resize (not rotate),
    // while strictly outside at 26dp hits outer-corner rotation halo!
    const nearFreeform = beginSelectionTransform(bounds, [252, 212], 1, undefined, 'transform', {
      showRotationHandle: false, edgeHandles: true, outerCornerRotate: true, handleHitRadiusDp: 20,
    });
    expect(nearFreeform?.kind).toBe('resize');
    const farFreeform = beginSelectionTransform(bounds, [259, 219], 1, undefined, 'transform', {
      showRotationHandle: false, edgeHandles: true, outerCornerRotate: true, handleHitRadiusDp: 20,
    });
    expect(farFreeform?.kind).toBe('rotate');
    expect(farFreeform?.snapAngle).toBe(true);

    // 15° snap within ±4°: 43° snaps to 45°; 22° stays 22°.
    expect(snapRotationRadians((43 * Math.PI) / 180).degrees).toBe(45);
    expect(snapRotationRadians((22 * Math.PI) / 180).degrees).toBe(22);
    expect(snapRotationRadians((-88 * Math.PI) / 180).degrees).toBe(-90);

    // Constrained corner resize locks uniform aspect ratio (sx === sy).
    const constrained = selectionMatrix(onCorner!, [310, 110]);
    expect(constrained[0]).toBeCloseTo(constrained[3], 6);
    expect(constrained[0]).toBeGreaterThan(1.3);
    const solved = solveSelectionTransform(onCorner!, [310, 110], bounds, 1);
    expect(solved.matrix[0]).toBeCloseTo(solved.matrix[3], 6);
  });

  it('supports two-finger twist rotation with 15-degree snap and onTransformPreview callbacks', () => {
    const engine = createBatch1Engine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const previews: ({ readonly kind: 'rotate'; readonly degrees: number } | null)[] = [];
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showRotationHandle: false,
      onTransformPreview: (p) => previews.push(p),
    }));
    mockState.flushEffects();

    const rot = mockState.getRotConfig()!;
    rot.onActivate({} as never);
    // Tiny incidental twist (< 0.1 rad) does not hijack pinch.
    rot.onUpdate({ rotation: 0.04 } as never);
    expect(previews.length).toBe(0);
    // Intentional 44° twist snaps cleanly to 45° and emits preview.
    rot.onUpdate({ rotation: (44 * Math.PI) / 180 } as never);
    expect(previews[previews.length - 1]).toEqual({ kind: 'rotate', degrees: 45 });
    rot.onDeactivate({ canceled: false } as never);
    expect(previews[previews.length - 1]).toBeNull();
    // Transform committed into engine (matrix rotated by ~45°).
    const m = engine.scene.elements['card-1'].worldMatrix;
    expect(Math.abs(m[0] - Math.SQRT1_2)).toBeLessThan(0.02);
    expect(Math.abs(m[1] - Math.SQRT1_2)).toBeLessThan(0.02);
    runtime.dispose();
  });

  it('resizes cleanly when dragging bottom-right corner outward past minDistance (startWorld hit-test regression)', () => {
    const engine = createBatch1Engine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const previews: unknown[] = [];
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showRotationHandle: false,
      onTransformPreview: (p) => previews.push(p),
    }));
    mockState.flushEffects();

    const pan = mockState.getPanConfig()!;
    // card-1 bounds are [100, 120, 140, 80] -> bottom-right corner is (240, 200).
    // Simulate real iOS touch-down on (240, 200) where onActivate fires AFTER outward drift to (252, 212)
    // even if translationX/Y resets to 0 on activation!
    pan.onBegin({ x: 240, y: 200 } as never);
    pan.onActivate({ x: 252, y: 212, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 310, y: 240, changeX: 58, changeY: 28, translationX: 70, translationY: 40, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 310, y: 240, velocityX: 0, velocityY: 0, pointerType: 0 } as never);

    // Must NOT enter rotation (no rotate previews), emits resize HUD preview, and MUST grow card-1 from 140x80 to 210x120!
    expect(previews.some((p) => (p as { kind?: string } | null)?.kind === 'rotate')).toBe(false);
    expect(previews.some((p) => (p as { kind?: string } | null)?.kind === 'resize')).toBe(true);
    const wb = engine.scene.elements['card-1'].worldBounds!;
    expect(wb[0]).toBeCloseTo(100, 1);
    expect(wb[1]).toBeCloseTo(120, 1);
    expect(wb[2]).toBeCloseTo(210, 1);
    expect(wb[3]).toBeCloseTo(120, 1);

    // Verify all 4 corners + all 4 edges hit resize in Freeform touch mode.
    const box: Rect = [100, 120, 210, 120];
    const cornerPts: readonly Point[] = [[100, 120], [310, 120], [310, 240], [100, 240]];
    for (const pt of cornerPts) {
      const g = beginSelectionTransform(box, pt, 1, undefined, 'transform', {
        showRotationHandle: false, edgeHandles: true, outerCornerRotate: true, handleHitRadiusDp: 20,
      });
      expect(g?.kind).toBe('resize');
      expect(g?.axis).toBeUndefined();
    }
    const edgePts: readonly (readonly [Point, 'x' | 'y'])[] = [
      [[205, 120], 'y'], [[310, 180], 'x'], [[205, 240], 'y'], [[100, 180], 'x'],
    ];
    for (const [pt, axis] of edgePts) {
      const g = beginSelectionTransform(box, pt, 1, undefined, 'transform', {
        showRotationHandle: false, edgeHandles: true, outerCornerRotate: true, handleHitRadiusDp: 20,
      });
      expect(g?.kind).toBe('resize');
      expect(g?.axis).toBe(axis);
    }
    runtime.dispose();
  });
});

describe('Batch 1 SDK: Long-press blank marquee, intersect hits, special green knobs, connect-to-blank, and lasso', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('intersects vs contains in collectMarqueeHits and enters marquee after >= 260ms blank long-press', () => {
    const engine = createBatch1Engine();
    const scene = makeFakeSdkScene(engine);
    // Box overlaps only top-left corner of card-1 ([100,120,140,80]).
    const partialBox: Rect = [80, 100, 50, 50];
    expect(rectsIntersect(partialBox, [100, 120, 140, 80])).toBe(true);
    expect(collectMarqueeHits(scene, partialBox, 'contain')).toEqual([]);
    expect(collectMarqueeHits(scene, partialBox, 'intersect')).toContain('card-1');

    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({ engine, selectionStyle: 'freeform', marqueeMode: 'intersect' }));
    mockState.flushEffects();

    let now = 1_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const pan = mockState.getPanConfig()!;
      // Hold 300ms on blank canvas [80, 100], then drag to [130, 150] -> marquee selects card-1!
      pan.onBegin({ x: 80, y: 100 } as never);
      now += LONG_PRESS_MARQUEE_MS + 40;
      pan.onActivate({ x: 88, y: 108, translationX: 8, translationY: 8, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      pan.onUpdate({ x: 130, y: 150, changeX: 42, changeY: 42, translationX: 50, translationY: 50, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      pan.onDeactivate({ canceled: false, x: 130, y: 150, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      expect(runtime.getSelection().ids).toContain('card-1');
    } finally {
      nowSpy.mockRestore();
      runtime.dispose();
    }
  });

  it('draws and drags rounded-rect green corner knob and textbox 2-blue + 1-green scale knob', () => {
    const engine = createBatch1Engine();
    const scene = makeFakeSdkScene(engine);
    const canvas = makeFakeCanvas();
    const paints = createSdkPaints(Skia);
    const bounds: Rect = [100, 120, 140, 80];

    // 1. Rounded-rect draws 8 blue dots + 1 green corner-radius dot.
    const knob = cornerRadiusKnobPosition(bounds, 24, 1);
    const roundedFrame: SdkRenderFrame = {
      scene, moved: [], movedIndices: [], delta: [0, 0], dragActive: false, selectedConnection: null,
      showPorts: false, selectionStyle: 'freeform', showRotationHandle: false, selectionEdgeHandles: true,
      selectionHandleMode: 'rounded-rect', cornerRadiusKnob: knob, selectedElements: { 'card-1': true },
      transformBox: bounds, reconnect: null, zoom: 1, revision: 1,
    };
    drawSdkScene(canvas as never, roundedFrame, false, paints);
    expect(mockState.drawnCircles.filter((c) => c.color === '#007AFF').length).toBe(8);
    expect(mockState.drawnCircles.filter((c) => c.color === '#34C759').length).toBe(1);

    // 2. TextBox draws ONLY 2 blue left/right dots + 1 green bottom-right dot.
    mockState.reset();
    const tbFrame: SdkRenderFrame = {
      ...roundedFrame,
      selectionHandleMode: 'textbox',
      cornerRadiusKnob: undefined,
    };
    drawSdkScene(canvas as never, tbFrame, false, paints);
    expect(mockState.drawnCircles.filter((c) => c.color === '#007AFF').length).toBe(2);
    expect(mockState.drawnCircles.filter((c) => c.color === '#34C759').length).toBe(1);

    // TextBox horizontalEdgesOnly allows East/West resize, blocks North/South & corners.
    expect(beginSelectionTransform(bounds, [240, 160], 1, undefined, 'transform', {
      showRotationHandle: false, horizontalEdgesOnly: true,
    })?.axis).toBe('x');
    expect(beginSelectionTransform(bounds, [170, 120], 1, undefined, 'transform', {
      showRotationHandle: false, horizontalEdgesOnly: true,
    })?.kind).toBe('move');

    // 3. Full CanvasView drag on rounded-rect green knob fires onCornerRadiusChange.
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const onCornerRadiusChange = vi.fn();
    const onTextBoxScaleCommit = vi.fn();
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      elementHandleModes: { 'card-1': 'rounded-rect' },
      cornerRadiusInfo: { elementId: 'card-1', radius: 16, maxRadius: 40 },
      onCornerRadiusChange,
    }));
    mockState.flushEffects();
    const pan1 = mockState.getPanConfig()!;
    const knob1 = cornerRadiusKnobPosition(bounds, 16, 1);
    pan1.onActivate({ x: knob1[0], y: knob1[1], translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan1.onUpdate({ x: 132, y: knob1[1], changeX: 16, changeY: 0, translationX: 16, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan1.onDeactivate({ canceled: false, x: 132, y: knob1[1], velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(onCornerRadiusChange).toHaveBeenCalledWith('card-1', 32);

    // 4. Full CanvasView drag on textbox bottom-right green knob fires onTextBoxScaleCommit.
    mockState.reset();
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      elementHandleModes: { 'card-1': 'textbox' },
      onTextBoxScaleCommit,
    }));
    mockState.flushEffects();
    const pan2 = mockState.getPanConfig()!;
    const tbKnob = textBoxScaleKnobPosition(bounds);
    pan2.onActivate({ x: tbKnob[0], y: tbKnob[1], translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan2.onUpdate({ x: tbKnob[0] + 70, y: tbKnob[1] + 40, changeX: 70, changeY: 40, translationX: 70, translationY: 40, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan2.onDeactivate({ canceled: false, x: tbKnob[0] + 70, y: tbKnob[1] + 40, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(onTextBoxScaleCommit).toHaveBeenCalledTimes(1);
    expect(onTextBoxScaleCommit.mock.calls[0][0]).toBe('card-1');
    expect(onTextBoxScaleCommit.mock.calls[0][1]).toBeCloseTo(1.5, 2);
    runtime.dispose();
  });

  it('invokes onConnectToBlank when dragging an offset port badge onto empty canvas > 16dp', () => {
    const engine = createBatch1Engine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const onConnectToBlank = vi.fn();
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showPorts: 'selected',
      onConnectToBlank,
    }));
    mockState.flushEffects();

    const pan = mockState.getPanConfig()!;
    // card-1 right port is at [240, 160]; offset arrow badge is at [240 + 22, 160] = [262, 160].
    const startX = 240 + SELECTED_PORT_BADGE_OFFSET;
    const startY = 160;
    pan.onActivate({ x: startX, y: startY, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 300, y: 340, changeX: 38, changeY: 180, translationX: 38, translationY: 180, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 300, y: 340, velocityX: 0, velocityY: 0, pointerType: 0 } as never);

    expect(onConnectToBlank).toHaveBeenCalledTimes(1);
    expect(onConnectToBlank).toHaveBeenCalledWith(
      { elementId: 'card-1', portId: 'right' },
      [300, 340],
      [300, 340],
    );
    runtime.dispose();
  });

  it('supports lasso polygon drawing, zero-leak disposal, and pen-prioritized selection', () => {
    const engine = createBatch1Engine();
    const scene = makeFakeSdkScene(engine);
    const polygon: readonly Point[] = [[110, 110], [220, 110], [220, 210], [110, 210]];
    expect(pointInPolygon([150, 150], polygon)).toBe(true);
    expect(pointInPolygon([400, 150], polygon)).toBe(false);
    expect(appendLassoPoint([[0, 0]], [1, 1], 1).length).toBe(1);
    expect(appendLassoPoint([[0, 0]], [10, 0], 1).length).toBe(2);

    // When both 'card-1' and 'sketch-1' intersect lasso, pen strokes are prioritized.
    expect(collectLassoHits(scene, polygon, { 'sketch-1': true })).toEqual(['sketch-1']);
    // When no pen strokes intersect, regular elements are selected.
    const card2Poly: readonly Point[] = [[300, 100], [480, 100], [480, 220], [300, 220]];
    expect(collectLassoHits(scene, card2Poly, { 'sketch-1': true })).toEqual(['card-2']);

    // Draw dashed lasso path cleanly with 0 leaks.
    const canvas = makeFakeCanvas();
    const paints = createSdkPaints(Skia);
    drawSdkScene(canvas as never, {
      scene, moved: [], movedIndices: [], delta: [0, 0], dragActive: false, selectedConnection: null,
      showPorts: false, lassoPoints: polygon, reconnect: null, zoom: 1, revision: 1,
    }, false, paints);
    expect(mockState.drawnPaths.length).toBe(2); // translucent fill + dashed stroke
    expect(mockState.pathDisposes.length).toBe(1);
    expect(mockState.builderDisposes.length).toBe(1);
    expect(mockState.dashDisposes.length).toBe(1);

    // Full CanvasView integration with activeTool='lasso'.
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
      initialTool: 'lasso',
    });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({ engine, selectionStyle: 'freeform' }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;
    pan.onActivate({ x: 110, y: 110, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 220, y: 110, changeX: 110, changeY: 0, translationX: 110, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 220, y: 210, changeX: 0, changeY: 100, translationX: 110, translationY: 100, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 110, y: 210, changeX: -110, changeY: 0, translationX: 0, translationY: 100, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 110, y: 210, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(runtime.getSelection().ids).toEqual(['sketch-1']);
    runtime.dispose();
  });
});
