import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  boundCamera, cameraPinch, CanvasEngine, createSmartSnap, solveSmartSnap,
  type Point, type Rect,
} from '@canvexa/core';

const mockState = vi.hoisted(() => {
  let panConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let tapConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let longPressConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let surfaceProps: Record<string, unknown> | null = null;
  let lastFrame: { get: () => unknown } | null = null;
  const pendingEffects: (() => void)[] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];

  return {
    reset() {
      panConfig = null;
      tapConfig = null;
      longPressConfig = null;
      surfaceProps = null;
      lastFrame = null;
      pendingEffects.length = 0;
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
    setTapConfig(cfg: Record<string, (...args: never[]) => unknown>) { tapConfig = cfg; },
    getTapConfig() { return tapConfig; },
    setLongPressConfig(cfg: Record<string, (...args: never[]) => unknown>) { longPressConfig = cfg; },
    getLongPressConfig() { return longPressConfig; },
    setSurfaceProps(props: Record<string, unknown>) { surfaceProps = props; },
    getSurfaceProps() { return surfaceProps; },
    setLastFrame(frame: { get: () => unknown }) { lastFrame = frame; },
    getLastFrame() { return lastFrame; },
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
  View: (props: Record<string, unknown>) => {
    if (props.testID === 'wave1-canvas') mockState.setSurfaceProps(props);
    return props.children ?? null;
  },
  useWindowDimensions: () => ({ width: 800, height: 600, scale: 2, fontScale: 1 }),
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: unknown }) => children ?? null,
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 },
  useCompetingGestures: (...gestures: unknown[]) => ({ kind: 'competing', gestures }),
  useHoverGesture: () => ({ kind: 'hover' }),
  useLongPressGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setLongPressConfig(cfg);
    return { kind: 'longPress', cfg };
  },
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
  useFrameCallback: () => {},
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => mockState.addSharedValue(initial),
  withDelay: (_ms: number, value: number) => value,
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
    Paint: () => {
      const makePaint = () => {
        const state = { color: '', style: 0, strokeWidth: 0 };
        return {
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
          getColor: () => state.color,
          getStyle: () => state.style,
          copy: () => makePaint(),
        };
      };
      return makePaint();
    },
  },
}));

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: (props: { frame: { get: () => unknown } }) => {
    mockState.setLastFrame(props.frame);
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
  constrainAxisDelta, type CanvasContextMenuEvent, type CanvasExternalDropEvent,
} from '../src/canvas-gesture-helpers.js';
import { resolveCanvasHoverFeedback } from '../src/canvas-hover-cursor.js';
import {
  layoutMultiDropRects, resolveCascadedInsertPosition, resolveNearbySpawnRect,
} from '../src/canvas-placement.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import { buildEngineGraphiteFrame } from '../src/canvas-view-edit-tools.js';
import { stepCameraMotion } from '../src/canvas-view-tools.js';
import { CanvasView, type CanvasConnectBlankSource } from '../src/canvas-view.js';
import { drawFreeformSelectionControls } from '../src/sdk-scene-draw-chrome.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';
import { beginSelectionTransform } from '../src/sdk-selection-transform.js';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createWave1Engine() {
  const engine = new CanvasEngine('wave1-sdk-test');
  engine.transaction('Seed wave1 board', (tx) => {
    tx.create('rect', { id: 'card-1', x: 100, y: 120, width: 140, height: 80, fill: '#FEDC60' });
    tx.create('rect', { id: 'locked-1', x: 320, y: 120, width: 120, height: 80, fill: '#93D5FF' });
    tx.setLocked('locked-1', true);
    tx.create('rect', { id: 'photo-1', x: 100, y: 260, width: 160, height: 100, fill: '#E2E8F0' });
    tx.create('rect', { id: 'child-a', x: 400, y: 260, width: 80, height: 60, fill: '#A7F3D0' });
    tx.create('rect', { id: 'child-b', x: 500, y: 260, width: 80, height: 60, fill: '#FBCFE8' });
    tx.group('group-1', ['child-a', 'child-b']);
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  const idxMap = new Map<string, number>();
  engine.scene.order.forEach((id, i) => idxMap.set(id, i));
  const reconnectPorts: SdkScene['reconnectPorts'][number][] = [];
  const nodes = engine.scene.order.map((id) => {
    const el = engine.scene.elements[id];
    const rec = engine.document.elements[id];
    const wb = el.worldBounds;
    const ports: Point[] = wb && rec.type !== 'group'
      ? [
        [wb[0] + wb[2] / 2, wb[1]],
        [wb[0] + wb[2], wb[1] + wb[3] / 2],
        [wb[0] + wb[2] / 2, wb[1] + wb[3]],
        [wb[0], wb[1] + wb[3] / 2],
      ]
      : [];
    if (wb && rec.type !== 'group') {
      const normals: readonly [string, Point, Point][] = [
        ['top', ports[0], [0, -1]],
        ['right', ports[1], [1, 0]],
        ['bottom', ports[2], [0, 1]],
        ['left', ports[3], [-1, 0]],
      ];
      for (const [portId, position, normal] of normals) {
        reconnectPorts.push({
          endpoint: { elementId: id, portId },
          anchor: { position, normal },
          direction: 'both',
        });
      }
    }
    return {
      id,
      elementGeneration: el.elementGeneration,
      group: rec.type === 'group',
      ...(el.locked ? { locked: true as const } : {}),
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
      ports,
      connection: null,
      connectionIndices: [],
      guard: el.locked ? null : engine.captureTransform(id),
      textEditable: id === 'card-1',
    };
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

describe('Wave 1 Apple Freeform SDK Primitives (re #169)', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('respects granular SnapOptions and renders warm golden-yellow (#E5C138) guides in freeform mode', () => {
    const peers: readonly Rect[] = [
      [100, 100, 100, 100],
      [400, 100, 100, 100],
    ];
    const snap = createSmartSnap(peers, 25);

    // Near left edge x=102: edges ON snaps by -2; edges OFF skips edge snap.
    const edgeOn = solveSmartSnap([102, 260, 80, 80], 1, snap, { edges: true, centers: false, spacing: false, grid: false });
    expect(edgeOn.correction[0]).toBe(-2);
    expect(edgeOn.guideSegments?.some((g) => g.kind === 'alignment')).toBe(true);

    const edgeOff = solveSmartSnap([102, 260, 80, 80], 1, snap, { edges: false, centers: false, spacing: false, grid: false });
    expect(edgeOff.correction).toEqual([0, 0]);
    expect(edgeOff.guideSegments).toBeUndefined();

    // Near peer center x=150 (box width 60 -> left=122 -> center=152): centers ON snaps by -2.
    const centerOn = solveSmartSnap([122, 260, 60, 60], 1, snap, { edges: false, centers: true, spacing: false, grid: false });
    expect(centerOn.correction[0]).toBe(-2);

    // Centered spacing between [100..200] and [400..500] for width 100 -> ideal left=250 (gap 50 each side).
    const spacingOn = solveSmartSnap([252, 110, 100, 80], 1, snap, { edges: false, centers: false, spacing: true, grid: false });
    expect(spacingOn.correction[0]).toBe(-2);
    expect(spacingOn.guideSegments?.filter((g) => g.kind === 'spacing').length).toBe(2);

    const spacingOff = solveSmartSnap([252, 110, 100, 80], 1, snap, { edges: false, centers: false, spacing: false, grid: false });
    expect(spacingOff.correction).toEqual([0, 0]);

    // Grid only: 123 snaps to 125 (+2).
    const gridOnly = solveSmartSnap([123, 263, 40, 40], 1, snap, { edges: false, centers: false, spacing: false, grid: true });
    expect(gridOnly.correction[0]).toBe(2);

    // Verify drawSdkScene paints guides in #E5C138 in freeform mode vs classic #59dfa2.
    const drawnLineColors: string[] = [];
    const fakeCanvas = {
      drawLine: (_x1: number, _y1: number, _x2: number, _y2: number, paint: { getColor?: () => string }) => {
        drawnLineColors.push(paint.getColor?.() ?? '');
      },
      drawRect: () => {},
      drawCircle: () => {},
      save: () => {},
      restore: () => {},
      clipRect: () => {},
      concat: () => {},
      translate: () => {},
    };
    const engine = createWave1Engine();
    const baseFrame: SdkRenderFrame = {
      scene: { stamp: engine.scene.stamp, nodes: [], reconnectPorts: [], hasVisualRegions: false },
      moved: [],
      movedIndices: [],
      delta: [0, 0],
      dragActive: false,
      selectedConnection: null,
      selectionStyle: 'freeform',
      snapGuides: [100, null],
      snapGuideSegments: [{ kind: 'alignment', start: [100, 50], end: [100, 300] }],
      viewport: [0, 0, 800, 600],
      reconnect: null,
      zoom: 1,
      revision: 1,
    };
    drawSdkScene(fakeCanvas as never, baseFrame, false);
    expect(drawnLineColors.length).toBeGreaterThanOrEqual(2);
    expect(drawnLineColors.every((c) => c === '#E5C138')).toBe(true);

    drawnLineColors.length = 0;
    drawSdkScene(fakeCanvas as never, { ...baseFrame, selectionStyle: 'classic' }, false);
    expect(drawnLineColors.every((c) => c === '#59dfa2')).toBe(true);
  });

  it('enforces configurable CameraConstraints (10%–400%) across runtime, pinch, and camera motion', () => {
    const engine = createWave1Engine();
    const constraints = { minZoom: 0.1, maxZoom: 4.0 };
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
      cameraConstraints: constraints,
    });

    runtime.setCamera({ x: 0, y: 0, zoom: 12 }, { immediate: true });
    expect(runtime.getCamera().zoom).toBeCloseTo(4.0, 5);

    runtime.setCamera({ x: 0, y: 0, zoom: 0.02 }, { immediate: true });
    expect(runtime.getCamera().zoom).toBeCloseTo(0.1, 5);

    runtime.zoomIn(100);
    expect(runtime.getCamera().zoom).toBeCloseTo(4.0, 5);
    runtime.zoomOut(0.001);
    expect(runtime.getCamera().zoom).toBeCloseTo(0.1, 5);

    const pinchedMax = cameraPinch({ x: 0, y: 0, zoom: 2 }, [400, 300], [400, 300], 5, [800, 600], constraints);
    expect(pinchedMax.zoom).toBeCloseTo(4.0, 5);
    const pinchedMin = cameraPinch({ x: 0, y: 0, zoom: 0.2 }, [400, 300], [400, 300], 0.1, [800, 600], constraints);
    expect(pinchedMin.zoom).toBeCloseTo(0.1, 5);

    const bounded = boundCamera({ x: 0, y: 0, zoom: 8 }, [800, 600], constraints);
    expect(bounded.zoom).toBeCloseTo(4.0, 5);

    const stepped = stepCameraMotion(
      {
        kind: 'transition',
        preset: 'zoom-step',
        startedAt: 0,
        durationMs: 195,
        from: { x: 0, y: 0, zoom: 2 },
        to: { x: 0, y: 0, zoom: 6 },
      },
      195,
      [800, 600],
      constraints,
    );
    expect(stepped.pose.zoom).toBeCloseTo(4.0, 5);
    runtime.dispose();
  });

  it('computes nearby spawn, (+50, +50) cascade inserts, multi-drop grids, and emits onPortTap without clearing selection', () => {
    // 1. resolveNearbySpawnRect
    const rightRect = resolveNearbySpawnRect([100, 100, 200, 100], 'right', [160, 80], 72);
    expect(rightRect).toEqual([372, 110, 160, 80]);
    const leftRect = resolveNearbySpawnRect([100, 100, 200, 100], 'left', [160, 80], 72);
    expect(leftRect).toEqual([-132, 110, 160, 80]);
    const topRect = resolveNearbySpawnRect([100, 100, 200, 100], 'top', [160, 80], 72);
    expect(topRect).toEqual([120, -52, 160, 80]);
    const bottomRect = resolveNearbySpawnRect([100, 100, 200, 100], 'bottom', [160, 80], 72);
    expect(bottomRect).toEqual([120, 272, 160, 80]);
    // Collision avoidance shifts away from occupied slot.
    const dodged = resolveNearbySpawnRect([100, 100, 200, 100], 'right', [160, 80], 72, [rightRect]);
    expect(dodged).not.toEqual(rightRect);

    // 2. resolveCascadedInsertPosition (+50, +50) + reset on camera pan.
    const vp1: Rect = [0, 0, 1000, 800];
    const first = resolveCascadedInsertPosition(vp1, [200, 200], null);
    expect(first.position).toEqual([400, 300]);
    const second = resolveCascadedInsertPosition(vp1, [200, 200], first.nextState);
    expect(second.position).toEqual([450, 350]);
    const third = resolveCascadedInsertPosition(vp1, [200, 200], second.nextState);
    expect(third.position).toEqual([500, 400]);
    // After camera pans, cascade resets to new viewport center!
    const panned = resolveCascadedInsertPosition([200, 100, 1000, 800], [200, 200], third.nextState);
    expect(panned.position).toEqual([600, 400]);

    // 3. layoutMultiDropRects: 5 items -> 3 on row 1, 2 on row 2, zero overlap.
    const dropped = layoutMultiDropRects(
      [500, 400],
      [[100, 80], [100, 80], [100, 80], [100, 80], [100, 80]],
      { gap: 24, maxColumns: 3 },
    );
    expect(dropped.length).toBe(5);
    for (let i = 0; i < dropped.length; i += 1) {
      for (let j = i + 1; j < dropped.length; j += 1) {
        const a = dropped[i], b = dropped[j];
        const overlaps = a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
        expect(overlaps).toBe(false);
      }
    }

    // 4. CanvasView onPortTap fires on single tap over offset connector arrow badge without clearing selection!
    const engine = createWave1Engine();
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const portTaps: CanvasConnectBlankSource[] = [];
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showPorts: 'selected',
      onPortTap: (source) => portTaps.push(source),
    }));
    mockState.flushEffects();
    const tap = mockState.getTapConfig()!;
    // card-1 right port is at [240, 160]; offset selected badge center is 18dp outward -> [258, 160].
    tap.onDeactivate({ x: 258, y: 160, canceled: false } as never);
    expect(portTaps).toEqual([{ elementId: 'card-1', portId: 'right' }]);
    expect(runtime.getSelection().ids).toEqual(['card-1']);
    runtime.dispose();
  });

  it('renders locked 8-gray-× chrome, group drill-down parent outline, and four-corner handle mode', () => {
    const engine = createWave1Engine();
    const fakeScene = makeFakeSdkScene(engine);

    // 1. Locked selection chrome: 8 gray (#9CA3AF) circles with white × crosses, ports & rotation suppressed.
    const lockedFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 },
      current: fakeScene,
      bootstrap: fakeScene,
      ids: ['locked-1'],
      viewport: [800, 600],
      dragQueue: { items: [], sequence: 0, sent: false },
      mode: null,
      activeTool: 'select',
      showPorts: 'selected',
      selectionStyle: 'freeform',
      showRotationHandle: true,
      selectionLocked: true,
      marquee: undefined,
      affine: undefined,
      snapGuides: undefined,
      snapGuideSegments: undefined,
      penDraft: null,
      penStyle: { color: '#000', width: 2 },
      cropElementId: null,
      cropPreview: undefined,
      enableConnectorControls: true,
      connectorControlPreview: undefined,
      reconnect: null,
      connecting: undefined,
      revision: 1,
      imageAtlas: undefined,
    });
    expect(lockedFrame.content.selectionLocked).toBe(true);
    expect(lockedFrame.content.transformBox).toEqual([320, 120, 120, 80]);
    expect(lockedFrame.content.showPorts).toBe(false);
    expect(lockedFrame.content.showRotationHandle).toBe(false);
    expect(lockedFrame.content.selectionEdgeHandles).toBe(false);

    // End-to-end drawSdkScene with lockedFrame draws 8 #9CA3AF handles + 16 white × strokes (not plain blue box).
    const sdkLockedGray: Point[] = [];
    const sdkLockedCross: number[] = [];
    const sdkLockedCanvas = {
      drawCircle: (x: number, y: number, _r: number, p: { getColor?: () => string }) => {
        if (p.getColor?.() === '#9CA3AF') sdkLockedGray.push([x, y]);
      },
      drawLine: (_x1: number, _y1: number, _x2: number, _y2: number, p: { getColor?: () => string }) => {
        if (p.getColor?.() === '#FFFFFF') sdkLockedCross.push(1);
      },
      drawRect: () => {},
      drawPicture: () => {},
      save: () => {},
      restore: () => {},
      clipRect: () => {},
      concat: () => {},
      translate: () => {},
    };
    drawSdkScene(sdkLockedCanvas as never, lockedFrame.content, false);
    expect(sdkLockedGray.length).toBe(8);
    expect(sdkLockedCross.length).toBe(16);

    const grayCircles: Point[] = [];
    const whiteCrossLines: number[] = [];
    const paintState = { color: '' };
    const paint = {
      setStyle: () => {},
      setColor: (c: string) => { paintState.color = c; },
      setStrokeWidth: () => {},
    };
    const canvasMock = {
      drawCircle: (x: number, y: number) => { if (paintState.color === '#9CA3AF') grayCircles.push([x, y]); },
      drawLine: () => { if (paintState.color === '#FFFFFF') whiteCrossLines.push(1); },
    };
    drawFreeformSelectionControls(
      canvasMock as never, [320, 120, 120, 80], 1, paint as never, undefined, false, true, true, 0, 0, 'default', undefined, true,
    );
    expect(grayCircles.length).toBe(8);
    expect(whiteCrossLines.length).toBe(16); // 2 diagonal strokes per × × 8 handles!

    // Locked hover stays default cursor even right on top of a corner!
    const lockedHover = resolveCanvasHoverFeedback({
      content: lockedFrame.content,
      world: [320, 120],
      zoom: 1,
      activeTool: 'select',
      dragMode: null,
      selectedIds: ['locked-1'],
      cropElementId: null,
      enableConnectorControls: true,
      selectionStyle: 'freeform',
      showRotationHandle: false,
      elementHandleModes: {},
      cornerRadiusInfo: null,
      cornerRadiusPreview: null,
    });
    expect(lockedHover.cursor).toBe('default');

    // 2. 'four-corner' handle mode draws ONLY 4 blue corner dots and enforces proportional corner resize.
    const blueCircles: Point[] = [];
    const fourCornerCanvas = {
      drawCircle: (x: number, y: number) => { if (paintState.color === '#007AFF') blueCircles.push([x, y]); },
      drawLine: () => {},
    };
    drawFreeformSelectionControls(
      fourCornerCanvas as never, [100, 260, 160, 100], 1, paint as never, undefined, false, true, false, 0, 0, 'four-corner',
    );
    expect(blueCircles.length).toBe(4);
    const cornerGesture = beginSelectionTransform([100, 260, 160, 100], [260, 360], 1, undefined, 'transform', {
      edgeHandles: true, fourCornerOnly: true, handleHitRadiusDp: 20,
    });
    expect(cornerGesture?.kind).toBe('resize');
    expect(cornerGesture?.constrain).toBe(true);
    // Midpoint right edge [260, 310] must NOT trigger edge resize in four-corner mode!
    const edgeHit = beginSelectionTransform([100, 260, 160, 100], [260, 310], 1, undefined, 'transform', {
      edgeHandles: true, fourCornerOnly: true, handleHitRadiusDp: 20,
    });
    expect(edgeHit?.kind).not.toBe('resize');

    // 3. Group drill-down exposes parentGroupBounds in CanvasView frame.
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({ engine, selectionStyle: 'freeform' }));
    mockState.flushEffects();
    const tap = mockState.getTapConfig()!;
    tap.onDeactivate({ x: 430, y: 290, canceled: false } as never);
    tap.onDeactivate({ x: 432, y: 290, canceled: false } as never);
    const drilledFrame = mockState.getLastFrame()?.get() as { content: SdkRenderFrame };
    expect(drilledFrame.content.parentGroupBounds).toEqual([400, 260, 180, 60]);
    runtime.dispose();
  });

  it('triggers onContextMenu (long-press element vs blank marquee, right-click), onElementDoubleTap, and onExternalDrop', () => {
    const engine = createWave1Engine();
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 100, y: 50, zoom: 2 }, initialViewport: [800, 600] });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const contextMenus: CanvasContextMenuEvent[] = [];
    const doubleTaps: string[] = [];
    const drops: CanvasExternalDropEvent[] = [];

    mountElement(CanvasView({
      engine,
      testID: 'wave1-canvas',
      selectionStyle: 'freeform',
      onContextMenu: (ev) => contextMenus.push(ev),
      onElementDoubleTap: (id) => doubleTaps.push(id),
      onExternalDrop: (ev) => drops.push(ev),
    }));
    mockState.flushEffects();

    const longPress = mockState.getLongPressConfig()!;
    // Long-press on blank canvas [20, 20] -> world [-40, -15] -> must NOT open context menu (preserves marquee)!
    longPress.onActivate({ x: 20, y: 20 } as never);
    expect(contextMenus.length).toBe(0);

    // Long-press on locked-1 (world [320..440, 120..200] -> screen [740..980, 290..450]; use [760, 320])
    longPress.onActivate({ x: 760, y: 320 } as never);
    expect(contextMenus.length).toBe(1);
    expect(contextMenus[0]).toMatchObject({
      target: 'element',
      elementId: 'locked-1',
      trigger: 'long-press',
    });

    // Right-click on blank canvas via surface onContextMenu -> worldPoint = [(200-100)/2, (150-50)/2] = [50, 50]
    const surface = mockState.getSurfaceProps()!;
    (surface.onContextMenu as (e: unknown) => void)({
      preventDefault: () => {},
      nativeEvent: { offsetX: 200, offsetY: 150 },
    });
    expect(contextMenus.length).toBe(2);
    expect(contextMenus[1]).toMatchObject({
      target: 'blank',
      screenPoint: [200, 150],
      worldPoint: [50, 50],
      trigger: 'right-click',
    });

    // External drop converts screenPoint -> worldPoint cleanly.
    (surface.onDrop as (e: unknown) => void)({
      preventDefault: () => {},
      nativeEvent: { offsetX: 300, offsetY: 250 },
      dataTransfer: {
        getData: (type: string) => (type === 'text/uri-list' ? 'https://example.com/photo.png' : 'hello'),
      },
    });
    expect(drops).toEqual([{
      screenPoint: [300, 250],
      worldPoint: [100, 100],
      uris: ['https://example.com/photo.png'],
      text: 'hello',
    }]);

    // Double-tap on non-text-editable photo-1 (world [100..260, 260..360] -> screen [300..620, 570..770])
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      const tap = mockState.getTapConfig()!;
      tap.onDeactivate({ x: 340, y: 600, canceled: false } as never);
      tap.onDeactivate({ x: 342, y: 600, canceled: false } as never);
      expect(doubleTaps).toEqual(['photo-1']);
    } finally {
      nowSpy.mockRestore();
      runtime.dispose();
    }
  });

  it('supports Shift axis drag, Option-drag duplicate, Option center resize, Spacebar hand-pan, and Cmd corner rotate', () => {
    // 1. Shift axis constraint snaps to 0°/45°/90°.
    const horiz = constrainAxisDelta(100, 10);
    expect(horiz[0]).toBeCloseTo(100, 5);
    expect(horiz[1]).toBeCloseTo(0, 5);
    const diag = constrainAxisDelta(100, 92);
    expect(Math.abs(diag[0] - diag[1])).toBeLessThan(1e-4);

    // 2. Option/Alt center-anchored resize sets pivot = center; Cmd corner rotate starts rotate directly!
    const centerResize = beginSelectionTransform([100, 100, 200, 100], [300, 200], 1, undefined, 'transform', {
      centerAnchored: true,
    });
    expect(centerResize?.kind).toBe('resize');
    expect(centerResize?.pivot).toEqual([200, 150]);

    const cmdRotate = beginSelectionTransform([100, 100, 200, 100], [300, 200], 1, undefined, 'transform', {
      cornerRotate: true,
    });
    expect(cmdRotate?.kind).toBe('rotate');
    expect(cmdRotate?.pivot).toEqual([200, 150]);

    // 3. Hover cursor with Spacebar -> grab, with Cmd over corner -> rotate.
    const engine = createWave1Engine();
    const fakeScene = makeFakeSdkScene(engine);
    const cardFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 },
      current: fakeScene,
      bootstrap: fakeScene,
      ids: ['card-1'],
      viewport: [800, 600],
      dragQueue: { items: [], sequence: 0, sent: false },
      mode: null,
      activeTool: 'select',
      showPorts: 'selected',
      selectionStyle: 'freeform',
      showRotationHandle: false,
      marquee: undefined,
      affine: undefined,
      snapGuides: undefined,
      snapGuideSegments: undefined,
      penDraft: null,
      penStyle: { color: '#000', width: 2 },
      cropElementId: null,
      cropPreview: undefined,
      enableConnectorControls: true,
      connectorControlPreview: undefined,
      reconnect: null,
      connecting: undefined,
      revision: 1,
      imageAtlas: undefined,
    });
    const spaceHover = resolveCanvasHoverFeedback({
      content: cardFrame.content, world: [150, 150], zoom: 1, activeTool: 'select', dragMode: null,
      selectedIds: ['card-1'], cropElementId: null, enableConnectorControls: true, selectionStyle: 'freeform',
      showRotationHandle: false, elementHandleModes: {}, cornerRadiusInfo: null, cornerRadiusPreview: null,
      modifiers: { space: true },
    });
    expect(spaceHover.cursor).toBe('grab');

    const cmdHover = resolveCanvasHoverFeedback({
      content: cardFrame.content, world: [240, 200], zoom: 1, activeTool: 'select', dragMode: null,
      selectedIds: ['card-1'], cropElementId: null, enableConnectorControls: true, selectionStyle: 'freeform',
      showRotationHandle: false, elementHandleModes: {}, cornerRadiusInfo: null, cornerRadiusPreview: null,
      modifiers: { meta: true },
    });
    expect(cmdHover.cursor).toBe('rotate');

    // 4. Option/Alt + Drag over card-1 fires onOptionDragDuplicate with deltaWorld!
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const duplicates: { ids: readonly string[]; delta: Point }[] = [];
    mountElement(CanvasView({
      engine,
      enableSnap: false,
      selectionStyle: 'freeform',
      gestureModifiers: { alt: true },
      onOptionDragDuplicate: (ids, delta) => duplicates.push({ ids, delta }),
    }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 150, y: 150 } as never);
    pan.onActivate({ x: 150, y: 150, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0 } as never);
    pan.onUpdate({ x: 230, y: 200, changeX: 80, changeY: 50, translationX: 80, translationY: 50, velocityX: 0, velocityY: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 230, y: 200, velocityX: 0, velocityY: 0 } as never);
    expect(duplicates).toEqual([{ ids: ['card-1'], delta: [80, 50] }]);

    // 5. Space + Drag over card-1 pans camera instead of dragging card-1!
    mockState.reset();
    const panBefore = runtime.getCamera();
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      gestureModifiers: { space: true },
    }));
    mockState.flushEffects();
    const spacePan = mockState.getPanConfig()!;
    spacePan.onBegin({ x: 150, y: 150 } as never);
    spacePan.onActivate({ x: 150, y: 150, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0 } as never);
    spacePan.onUpdate({ x: 200, y: 180, changeX: 50, changeY: 30, translationX: 50, translationY: 30, velocityX: 0, velocityY: 0 } as never);
    spacePan.onDeactivate({ canceled: false, x: 200, y: 180, velocityX: 0, velocityY: 0 } as never);
    expect(runtime.getCamera().x).toBe(panBefore.x + 50);
    expect(runtime.getCamera().y).toBe(panBefore.y + 30);
    runtime.dispose();
  });
});
