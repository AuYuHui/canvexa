import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine, type Point, type Rect } from '@canvexa/core';

const mockState = vi.hoisted(() => {
  let panConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let tapConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let frameCallback: ((info: { timestamp: number; timeSincePreviousFrame: number | null }) => void) | null = null;
  let lastGraphiteProps: Record<string, unknown> | null = null;
  let fakeGraphiteContext: unknown = null;
  const pendingEffects: (() => void)[] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];
  let sharedCursor = 0;
  let sharedStore: unknown[] = [];
  let refCursor = 0;
  let refStore: { current: unknown }[] = [];
  let persistHooks = false;

  return {
    reset() {
      panConfig = null;
      tapConfig = null;
      frameCallback = null;
      lastGraphiteProps = null;
      fakeGraphiteContext = null;
      pendingEffects.length = 0;
      stateCursor = 0;
      stateStore = [];
      sharedCursor = 0;
      sharedStore = [];
      refCursor = 0;
      refStore = [];
      persistHooks = false;
    },
    beginPersistentRender() {
      persistHooks = true;
      stateCursor = 0;
      sharedCursor = 0;
      refCursor = 0;
    },
    addSharedValue<T>(initial: T) {
      if (persistHooks) {
        const idx = sharedCursor++;
        if (idx in sharedStore) return sharedStore[idx] as { get: () => T; set: (n: T) => void; value: T };
        const box = { value: initial };
        const sv = {
          get: () => box.value as T,
          set: (next: T) => { box.value = next; },
          get value() { return box.value as T; },
          set value(next: T) { box.value = next; },
        };
        sharedStore[idx] = sv;
        return sv;
      }
      const box = { value: initial };
      return {
        get: () => box.value as T,
        set: (next: T) => { box.value = next; },
        get value() { return box.value as T; },
        set value(next: T) { box.value = next; },
      };
    },
    nextRef<T>(initial: T): { current: T } {
      if (persistHooks) {
        const idx = refCursor++;
        if (!(idx in refStore)) refStore[idx] = { current: initial };
        return refStore[idx] as { current: T };
      }
      return { current: initial };
    },
    setLastGraphiteProps(props: Record<string, unknown>) { lastGraphiteProps = props; },
    getLastGraphiteProps() { return lastGraphiteProps; },
    setFakeGraphiteContext(ctx: unknown) { fakeGraphiteContext = ctx; },
    getFakeGraphiteContext() { return fakeGraphiteContext; },
    setPanConfig(cfg: Record<string, (...args: never[]) => unknown>) { panConfig = cfg; },
    getPanConfig() { return panConfig; },
    setTapConfig(cfg: Record<string, (...args: never[]) => unknown>) { tapConfig = cfg; },
    getTapConfig() { return tapConfig; },
    setFrameCallback(fn: (info: { timestamp: number; timeSincePreviousFrame: number | null }) => void) {
      frameCallback = fn;
    },
    getFrameCallback() { return frameCallback; },
    queueEffect(fn: () => void) { pendingEffects.push(fn); },
    flushEffects() { while (pendingEffects.length) pendingEffects.shift()?.(); },
    nextState<T>(init: T | (() => T)): [T, (next: T) => void] {
      const idx = stateCursor++;
      if (!(idx in stateStore)) {
        stateStore[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      return [stateStore[idx] as T, (next: T) => { stateStore[idx] = next; }];
    },
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(init: T | (() => T)) => mockState.nextState(init),
    useRef: <T,>(initial: T) => mockState.nextRef(initial),
    useCallback: <T,>(fn: T) => fn,
    useMemo: <T,>(fn: () => T) => fn(),
    useEffect: (fn: () => void) => { mockState.queueEffect(fn); },
    useSyncExternalStore: <T,>(_sub: () => () => void, snap: () => T) => snap(),
    useImperativeHandle: () => {},
  };
});

vi.mock('react-native', () => ({
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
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
  useHoverGesture: () => ({ kind: 'hover' }),
  usePanGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setPanConfig(cfg);
    return { kind: 'pan', cfg };
  },
  usePinchGesture: () => ({ kind: 'pinch' }),
  useRotationGesture: () => ({ kind: 'rotation' }),
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setTapConfig(cfg);
    return { kind: 'tap', cfg };
  },
}));

vi.mock('react-native-reanimated', () => ({
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (t: number) => t, out: (fn: (t: number) => number) => fn, cubic: (t: number) => t },
  useAnimatedReaction: () => {},
  useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
  useDerivedValue: <T,>(fn: () => T) => ({ get: fn, set: () => {} }),
  useFrameCallback: (fn: (info: { timestamp: number; timeSincePreviousFrame: number | null }) => void) => {
    mockState.setFrameCallback(fn);
  },
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => mockState.addSharedValue(initial),
  withDelay: (_ms: number, value: number) => value,
  withTiming: (value: number) => value,
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: <Args extends unknown[]>(fn: (...args: Args) => void, ...args: Args) => { fn(...args); },
  scheduleOnRuntime: () => {},
  scheduleOnUI: (fn: () => void) => { fn(); },
}));

vi.mock('react-native-skia', () => {
  const stableGpu = {
    isAvailable: true,
    backend: 'metal',
    vendor: 'apple',
    architecture: 'arm64',
    device: 'test-gpu',
    description: 'test',
    error: null,
    lost: new Promise(() => {}),
    foreground: true,
  };
  return {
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
    SkiaGraphiteView: (props: { ref?: { current: unknown } }) => {
      if (props.ref && mockState.getFakeGraphiteContext()) {
        props.ref.current = { getContext: () => mockState.getFakeGraphiteContext() };
      }
      return null;
    },
    useGpu: () => stableGpu,
    Skia: {
      gpu: stableGpu,
      getNativeDevice: () => 'test-device',
      Color: (hex: string) => hex,
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
      Paint: () => {
        const makePaint = () => {
          const state = { color: '', style: 0, strokeWidth: 0, antiAlias: false };
          return {
            ...state,
            setAntiAlias: (v: boolean) => { state.antiAlias = v; },
            setColor: (c: string) => { state.color = c; },
            setStyle: (s: number) => { state.style = s; },
            setStrokeCap: () => {},
            setStrokeJoin: () => {},
            setStrokeWidth: (w: number) => { state.strokeWidth = w; },
            setAlphaf: () => {},
            setBlendMode: () => {},
            setPathEffect: () => {},
            dispose: () => {},
            getColor: () => state.color,
            copy: () => makePaint(),
          };
        };
        return makePaint();
      },
    },
  };
});

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: (props: Record<string, unknown>) => {
    mockState.setLastGraphiteProps(props);
    return null;
  },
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

import {
  ANCHORED_OVERLAY_HIDE_MS, ANCHORED_OVERLAY_REAPPEAR_DELAY_MS, ANCHORED_OVERLAY_SHOW_MS,
} from '../src/canvas-anchored-overlay.js';
import { normalizeCanvasBackgroundConfig } from '../src/canvas-background.js';
import {
  quantizeResizeCursor, resolveCanvasHoverFeedback,
} from '../src/canvas-hover-cursor.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import { buildEngineGraphiteFrame } from '../src/canvas-view-edit-tools.js';
import {
  computeEdgeAutoPanDelta, PEN_HOLD_SNAP_MS,
  type CanvasPenStrokeMeta, type CanvasTransformPreview,
} from '../src/canvas-view-special-handles.js';
import {
  CAMERA_SCENE_FLIGHT_MS, CAMERA_ZOOM_STEP_MS, createCameraTransitionMotion,
  criticallyDampedSpringProgress, cubicBezierEase, stepCameraMotion,
} from '../src/canvas-view-tools.js';
import { CanvasView } from '../src/canvas-view.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createPolishEngine() {
  const engine = new CanvasEngine('polish-sdk-test');
  engine.transaction('Seed polish board', (tx) => {
    tx.create('rect', { id: 'card-1', x: 100, y: 120, width: 140, height: 80, fill: '#FEDC60' });
    tx.create('rect', { id: 'child-a', x: 400, y: 120, width: 100, height: 80, fill: '#93D5FF' });
    tx.create('rect', { id: 'child-b', x: 520, y: 120, width: 100, height: 80, fill: '#A3E887' });
    tx.group('group-1', ['child-a', 'child-b']);
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  const order = engine.scene.order;
  const idxMap = new Map(order.map((id, i) => [id, i]));
  const nodes = order.map((id) => {
    const el = engine.scene.elements[id];
    const rec = engine.document.elements[id];
    return {
      id,
      elementGeneration: el.elementGeneration,
      group: rec.type === 'group',
      parentIndex: rec.parentId ? (idxMap.get(rec.parentId) ?? -1) : -1,
      matrix: el.worldMatrix,
      bounds: el.bounds,
      worldBounds: el.worldBounds,
      cullBounds: el.worldBounds,
      selectionBounds: el.worldBounds ?? undefined,
      transformBounds: el.worldBounds ?? undefined,
      snapTarget: true as const,
      clipChain: [],
      opacity: el.opacity ?? 1,
      clip: null,
      picture: rec.type === 'group' ? null : ({} as never),
      imageParts: null,
      shape: null,
      ports: el.ports.map((p) => p.position),
      connection: null,
      connectionIndices: [],
      guard: engine.captureTransform(id),
      textEditable: el.textEditable,
    };
  });
  return { stamp: engine.scene.stamp, nodes, reconnectPorts: [], hasVisualRegions: false };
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

describe('Calibrated Freeform Motion & Visual Polish SDK (re #142)', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('calibrates zoom-step (195ms bezier) vs scene-flight (580ms critically-damped spring) and overlay constants', () => {
    const vp: Point = [800, 600];
    // Centered zoom step: center stays fixed at world [400, 300] while zoom doubles 1 -> 2.
    const zoomMotion = createCameraTransitionMotion(
      { x: 0, y: 0, zoom: 1 },
      { x: -400, y: -300, zoom: 2 },
      vp,
      0,
    );
    expect(zoomMotion.preset).toBe('zoom-step');
    expect(zoomMotion.durationMs).toBe(CAMERA_ZOOM_STEP_MS);
    expect(cubicBezierEase(0.5, 0.37, 0, 0.63, 1)).toBeCloseTo(0.5, 2);
    const midZoom = stepCameraMotion(zoomMotion, CAMERA_ZOOM_STEP_MS / 2, vp);
    expect(midZoom.done).toBe(false);
    expect(midZoom.pose.zoom).toBeGreaterThan(1.3);
    expect(midZoom.pose.zoom).toBeLessThan(1.6);
    expect(stepCameraMotion(zoomMotion, CAMERA_ZOOM_STEP_MS, vp).done).toBe(true);

    // Scene flight: viewport center moves significantly -> 580ms critically-damped spring (0 overshoot).
    const flightMotion = createCameraTransitionMotion(
      { x: 0, y: 0, zoom: 1 },
      { x: -1200, y: -800, zoom: 1.5 },
      vp,
      0,
    );
    expect(flightMotion.preset).toBe('scene-flight');
    expect(flightMotion.durationMs).toBe(CAMERA_SCENE_FLIGHT_MS);
    for (let ms = 0; ms <= CAMERA_SCENE_FLIGHT_MS; ms += 20) {
      const p = criticallyDampedSpringProgress(ms, CAMERA_SCENE_FLIGHT_MS);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
    expect(criticallyDampedSpringProgress(430, CAMERA_SCENE_FLIGHT_MS)).toBeGreaterThan(0.96);

    // Anchored overlay calibrated timings.
    expect(ANCHORED_OVERLAY_SHOW_MS).toBe(165);
    expect(ANCHORED_OVERLAY_HIDE_MS).toBe(175);
    expect(ANCHORED_OVERLAY_REAPPEAR_DELAY_MS).toBe(25);
  });

  it('hides Freeform transformBox/handles during active drag and emits live drag & resize HUD previews', () => {
    const engine = createPolishEngine();
    const scene = makeFakeSdkScene(engine);

    // In Freeform mode, mode.kind === 'drag' hides transformBox and selectionEdgeHandles.
    const dragFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 }, current: scene, bootstrap: scene, ids: ['card-1'],
      viewport: [800, 600], dragQueue: { sequence: 0, sent: false, items: [], guard: null, offset: [0, 0] },
      mode: { kind: 'drag', elementId: 'card-1', origin: [100, 120] }, activeTool: 'select',
      showPorts: 'selected', selectionStyle: 'freeform', showRotationHandle: false,
      marquee: undefined, affine: undefined, snapGuides: undefined, snapGuideSegments: undefined,
      penDraft: null, penStyle: { color: '#000', width: 2 }, cropElementId: null, cropPreview: undefined,
      enableConnectorControls: true, connectorControlPreview: undefined, reconnect: null, connecting: undefined,
      revision: 1, imageAtlas: undefined,
    });
    expect(dragFrame.content.transformBox).toBeUndefined();
    expect(dragFrame.content.selectionEdgeHandles).toBe(false);

    // Restores immediately when drag ends (mode = null).
    const idleFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 }, current: scene, bootstrap: scene, ids: ['card-1'],
      viewport: [800, 600], dragQueue: { sequence: 0, sent: false, items: [], guard: null, offset: [0, 0] },
      mode: null, activeTool: 'select', showPorts: 'selected', selectionStyle: 'freeform',
      showRotationHandle: false, marquee: undefined, affine: undefined, snapGuides: undefined,
      snapGuideSegments: undefined, penDraft: null, penStyle: { color: '#000', width: 2 },
      cropElementId: null, cropPreview: undefined, enableConnectorControls: true,
      connectorControlPreview: undefined, reconnect: null, connecting: undefined, revision: 2,
      imageAtlas: undefined,
    });
    expect(idleFrame.content.transformBox).toEqual([100, 120, 140, 80]);
    expect(idleFrame.content.selectionEdgeHandles).toBe(true);

    // Full CanvasView drag & resize emit expanded CanvasTransformPreview HUD updates.
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const previews: (CanvasTransformPreview | null)[] = [];
    mountElement(CanvasView({
      engine, selectionStyle: 'freeform', onTransformPreview: (p) => previews.push(p),
    }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;

    // Resize bottom-right corner of card-1 ([100, 120, 140, 80] -> BR at [240, 200]) -> emits { kind: 'resize', width, height } then null.
    pan.onBegin({ x: 240, y: 200 } as never);
    pan.onActivate({ x: 250, y: 210, translationX: 10, translationY: 10, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 310, y: 240, changeX: 60, changeY: 30, translationX: 70, translationY: 40, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 310, y: 240, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(previews.some((p) => p?.kind === 'resize' && p.width >= 200 && p.height >= 115)).toBe(true);
    expect(previews[previews.length - 1]).toBeNull();

    // Drag card-1 by (+50, +30) -> emits { kind: 'drag', x: 150, y: 150 } then null.
    previews.length = 0;
    pan.onBegin({ x: 160, y: 150 } as never);
    pan.onActivate({ x: 170, y: 150, translationX: 10, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 210, y: 180, changeX: 40, changeY: 30, translationX: 50, translationY: 30, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 210, y: 180, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(previews).toContainEqual({ kind: 'drag', x: 150, y: 150 });
    expect(previews[previews.length - 1]).toBeNull();
    runtime.dispose();
  });

  it('auto-pans camera smoothly when dragging near viewport edges and stops in center', () => {
    const vp: Point = [800, 600];
    expect(computeEdgeAutoPanDelta([400, 300], vp, 16)).toEqual([0, 0]);
    const rightEdge = computeEdgeAutoPanDelta([796, 300], vp, 16);
    expect(rightEdge[0]).toBeLessThan(0); // pans camera left to reveal right canvas
    expect(rightEdge[1]).toBe(0);
    const topLeft = computeEdgeAutoPanDelta([4, 4], vp, 16);
    expect(topLeft[0]).toBeGreaterThan(0);
    expect(topLeft[1]).toBeGreaterThan(0);

    // Live useFrameCallback integration during drag near right edge.
    const engine = createPolishEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({ engine, selectionStyle: 'freeform' }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;
    const frameCb = mockState.getFrameCallback()!;
    pan.onBegin({ x: 160, y: 150 } as never);
    pan.onActivate({ x: 170, y: 150, translationX: 10, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 792, y: 150, changeX: 622, changeY: 0, translationX: 632, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    const camBefore = runtime.getCamera().x;
    frameCb({ timestamp: 16, timeSincePreviousFrame: 16 });
    expect(runtime.getCamera().x).toBeLessThan(camBefore);
    pan.onDeactivate({ canceled: false, x: 792, y: 150, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    runtime.dispose();
  });

  it('rotates hover resize cursor directions by the selected element rotation angle', () => {
    expect(quantizeResizeCursor(0)).toBe('ew-resize');
    expect(quantizeResizeCursor(Math.PI / 4)).toBe('nwse-resize');
    expect(quantizeResizeCursor(Math.PI / 2)).toBe('ns-resize');
    expect(quantizeResizeCursor((3 * Math.PI) / 4)).toBe('nesw-resize');

    const engine = createPolishEngine();
    const cos45 = Math.SQRT1_2;
    const sin45 = Math.SQRT1_2;
    const scene = makeFakeSdkScene(engine);
    const rotatedScene: SdkScene = {
      ...scene,
      nodes: scene.nodes.map((n) => (n.id === 'card-1'
        ? { ...n, matrix: [cos45, sin45, -sin45, cos45, 100, 120] as const }
        : n)),
    };
    const bounds: Rect = [100, 120, 140, 80];
    const frame: SdkRenderFrame = {
      scene: rotatedScene, moved: [], movedIndices: [], delta: [0, 0], dragActive: false,
      selectedConnection: null, showPorts: false, selectionStyle: 'freeform',
      showRotationHandle: false, selectionEdgeHandles: true, selectedElements: { 'card-1': true },
      transformBox: bounds, reconnect: null, zoom: 1, revision: 1,
    };
    const common = {
      content: frame, zoom: 1, activeTool: 'select', dragMode: null, selectedIds: ['card-1'],
      cropElementId: null, enableConnectorControls: true, selectionStyle: 'freeform' as const,
      showRotationHandle: false, elementHandleModes: {}, cornerRadiusInfo: null, cornerRadiusPreview: null,
    };
    // 45° rotated sticky: TL corner (45°+45°=90°) -> ns-resize, TR (-45°+45°=0°) -> ew-resize,
    // East edge (0°+45°=45°) -> nwse-resize, North edge (90°+45°=135°) -> nesw-resize!
    expect(resolveCanvasHoverFeedback({ ...common, world: [100, 120] }).cursor).toBe('ns-resize');
    expect(resolveCanvasHoverFeedback({ ...common, world: [240, 120] }).cursor).toBe('ew-resize');
    expect(resolveCanvasHoverFeedback({ ...common, world: [240, 160] }).cursor).toBe('nwse-resize');
    expect(resolveCanvasHoverFeedback({ ...common, world: [170, 120] }).cursor).toBe('nesw-resize');
  });

  it('drills into a group on double-tap and exits group scope on tapping empty canvas', () => {
    const engine = createPolishEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600],
    });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({ engine, selectionStyle: 'freeform' }));
    mockState.flushEffects();
    const tap = mockState.getTapConfig()!;

    // 1st tap on child-a (at [440, 160]) selects parent group-1!
    tap.onDeactivate({ x: 440, y: 160, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['group-1']);

    // 2nd rapid tap drills into group-1 and selects child-a directly!
    tap.onDeactivate({ x: 442, y: 160, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['child-a']);

    // Tap child-b while drilled in -> selects child-b directly!
    tap.onDeactivate({ x: 560, y: 160, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['child-b']);

    // Tap empty canvas -> clears selection AND exits group scope.
    tap.onDeactivate({ x: 10, y: 10, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual([]);

    // Tap child-a again -> back at root, selects group-1!
    tap.onDeactivate({ x: 440, y: 160, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['group-1']);
    runtime.dispose();
  });

  it('fires onPenStrokeCommitted with held=false on normal draw and held=true after >= 420ms hold-at-end', () => {
    const engine = createPolishEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600], initialTool: 'pen',
    });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const committed: { id: string; points: readonly Point[]; meta: CanvasPenStrokeMeta }[] = [];
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      onPenStrokeCommitted: (id, points, meta) => committed.push({ id, points, meta }),
    }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;

    let now = 5_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      // Quick stroke -> held: false
      pan.onActivate({ x: 100, y: 300, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      now += 60;
      pan.onUpdate({ x: 180, y: 300, changeX: 80, changeY: 0, translationX: 80, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      now += 60;
      pan.onDeactivate({ canceled: false, x: 220, y: 300, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      expect(committed.length).toBe(1);
      expect(committed[0].meta.held).toBe(false);
      expect(committed[0].points.length).toBeGreaterThanOrEqual(2);

      // Hold-at-end stroke (>= 420ms stationary < 4dp) -> held: true
      pan.onActivate({ x: 100, y: 360, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      now += 80;
      pan.onUpdate({ x: 220, y: 360, changeX: 120, changeY: 0, translationX: 120, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      now += PEN_HOLD_SNAP_MS + 40;
      pan.onDeactivate({ canceled: false, x: 221, y: 361, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
      expect(committed.length).toBe(2);
      expect(committed[1].meta.held).toBe(true);
    } finally {
      nowSpy.mockRestore();
      runtime.dispose();
    }
  });

  it('forwards runtime background config from CanvasView to GraphiteCanvas and draws/invalidates background grid pass', async () => {
    const engine = createPolishEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [200, 150],
    });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const dotsConfig = normalizeCanvasBackgroundConfig({
      variant: 'dots', gap: 25, dotRadius: 0.95, color: '#BEBEBE', majorColor: '#BEBEBE',
    });
    const noneConfig = normalizeCanvasBackgroundConfig({
      variant: 'none', gap: 25, dotRadius: 0.95, color: '#BEBEBE', majorColor: '#BEBEBE',
    });
    const linesConfig = normalizeCanvasBackgroundConfig({
      variant: 'lines', gap: 25, color: '#BEBEBE', majorColor: '#BEBEBE',
    });

    // 1. CanvasView forwards backgroundSnap.config to GraphiteCanvas.
    runtime.setBackground(dotsConfig);
    mountElement(CanvasView({ engine, background: '#FFFFFF' }));
    expect(mockState.getLastGraphiteProps()?.backgroundGrid).toEqual(dotsConfig);

    runtime.setBackground(noneConfig);
    mountElement(CanvasView({ engine, background: '#FFFFFF' }));
    expect(mockState.getLastGraphiteProps()?.backgroundGrid).toEqual(noneConfig);
    runtime.dispose();

    // 2. Real GraphiteCanvas draws 25dp dots in viewport dp BEFORE world transform and invalidates on grid toggle.
    const { GraphiteCanvas: RealGraphiteCanvas, buildBackgroundGridKey } = await vi.importActual<
      typeof import('../src/graphite-canvas.js')
    >('../src/graphite-canvas.js');

    expect(buildBackgroundGridKey(dotsConfig, 25)).not.toBe(buildBackgroundGridKey(noneConfig, undefined));
    expect(buildBackgroundGridKey(noneConfig, undefined)).toBe('none');

    mockState.reset();
    type CanvasOp =
      | { kind: 'clear'; color: unknown }
      | { kind: 'circle'; cx: number; cy: number; r: number; color: string }
      | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string }
      | { kind: 'save' }
      | { kind: 'translate'; x: number; y: number }
      | { kind: 'scale'; x: number; y: number };

    const recordings: CanvasOp[][] = [];
    let currentOps: CanvasOp[] = [];
    const fakeCanvas = {
      clear: (color: unknown) => { currentOps.push({ kind: 'clear', color }); },
      drawCircle: (cx: number, cy: number, r: number, paint: { getColor?: () => string }) => {
        currentOps.push({ kind: 'circle', cx, cy, r, color: paint.getColor?.() ?? '' });
      },
      drawLine: (x1: number, y1: number, x2: number, y2: number, paint: { getColor?: () => string }) => {
        currentOps.push({ kind: 'line', x1, y1, x2, y2, color: paint.getColor?.() ?? '' });
      },
      save: () => { currentOps.push({ kind: 'save' }); },
      restore: () => {},
      translate: (x: number, y: number) => { currentOps.push({ kind: 'translate', x, y }); },
      scale: (x: number, y: number) => { currentOps.push({ kind: 'scale', x, y }); },
      concat: () => {},
      clipRect: () => {},
      drawPicture: () => {},
      drawRect: () => {},
      drawRRect: () => {},
      drawPath: () => {},
      drawText: () => {},
    };
    const fakeContext = {
      width: 200,
      height: 150,
      pendingFrames: 0,
      beginRecording: () => {
        currentOps = [];
        return fakeCanvas;
      },
      finishRecording: () => ({ dispose: () => {} }),
      submit: () => { recordings.push(currentOps); },
      dispose: () => {},
    };
    mockState.setFakeGraphiteContext(fakeContext);

    const frame = {
      get: () => ({
        camera: { x: 0, y: 0, zoom: 1 },
        content: {
          scene: { stamp: engine.scene.stamp, nodes: [], reconnectPorts: [], hasVisualRegions: false },
          moved: [],
          movedIndices: [],
          delta: [0, 0] as Point,
          reconnect: null,
          revision: 1,
        },
      }),
    };

    const renderGraphite = (grid: typeof dotsConfig | null) => {
      mockState.beginPersistentRender();
      mountElement(RealGraphiteCanvas({
        frame,
        onFault: (stage, message) => { throw new Error(`Graphite fault (${stage}): ${message}`); },
        background: '#FFFFFF',
        backgroundGrid: grid,
      }));
      mockState.flushEffects();
    };

    // Frame 1: dots active -> draws 8x6 = 48 circles of radius 0.95 (#BEBEBE) before world save/translate/scale.
    renderGraphite(dotsConfig);
    mockState.getFrameCallback()?.({ timestamp: 16, timeSincePreviousFrame: 16 });
    expect(recordings.length).toBe(1);
    const dotOps = recordings[0];
    const clearIdx = dotOps.findIndex((op) => op.kind === 'clear');
    const firstCircleIdx = dotOps.findIndex((op) => op.kind === 'circle');
    const saveIdx = dotOps.findIndex((op) => op.kind === 'save');
    const circles = dotOps.filter((op): op is Extract<CanvasOp, { kind: 'circle' }> => op.kind === 'circle');
    expect(clearIdx).toBe(0);
    expect(firstCircleIdx).toBeGreaterThan(clearIdx);
    expect(saveIdx).toBeGreaterThan(firstCircleIdx);
    expect(circles.length).toBe(48);
    expect(circles[0].r).toBeCloseTo(0.95, 5);
    expect(circles[0].color).toBe('#BEBEBE');

    // Frame 2: steady state -> idle (no duplicate recording).
    mockState.getFrameCallback()?.({ timestamp: 32, timeSincePreviousFrame: 16 });
    expect(recordings.length).toBe(1);

    // Frame 3: toggle dots -> none -> Background pass invalidates and clears without drawing dots.
    renderGraphite(noneConfig);
    mockState.getFrameCallback()?.({ timestamp: 48, timeSincePreviousFrame: 16 });
    expect(recordings.length).toBe(2);
    expect(recordings[1].filter((op) => op.kind === 'circle').length).toBe(0);

    // Frame 4: toggle none -> dots -> Background pass invalidates and restores 48 dots.
    renderGraphite(dotsConfig);
    mockState.getFrameCallback()?.({ timestamp: 64, timeSincePreviousFrame: 16 });
    expect(recordings.length).toBe(3);
    expect(recordings[2].filter((op) => op.kind === 'circle').length).toBe(48);

    // Frame 5: toggle dots -> lines -> Background pass invalidates and draws horizontal + vertical lines.
    renderGraphite(linesConfig);
    mockState.getFrameCallback()?.({ timestamp: 80, timeSincePreviousFrame: 16 });
    expect(recordings.length).toBe(4);
    expect(recordings[3].filter((op) => op.kind === 'line').length).toBe(14);
  });
});
