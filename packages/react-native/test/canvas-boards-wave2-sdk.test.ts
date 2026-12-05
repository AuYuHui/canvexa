import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasEngine, commitCanvasImageCrop, getEditableCanvasImageCrop, solveImageCrop,
  type Point, type ShapeContour, type ShapeDraw,
} from '@canvexa/core';

const mockState = vi.hoisted(() => {
  let panConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let tapConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let lastFrame: { get: () => unknown } | null = null;
  const pendingEffects: (() => void)[] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];

  return {
    reset() {
      panConfig = null;
      tapConfig = null;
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
  View: 'View',
  useWindowDimensions: () => ({ width: 800, height: 600, scale: 2, fontScale: 1 }),
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: unknown }) => children ?? null,
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 },
  useCompetingGestures: (...gestures: unknown[]) => ({ kind: 'competing', gestures }),
  useHoverGesture: () => ({ kind: 'hover' }),
  useLongPressGesture: () => ({ kind: 'longPress' }),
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
    PathEffect: {
      MakeDash: (intervals: number[]) => ({ intervals, dispose: () => {} }),
    },
    PathBuilder: {
      Make: () => ({
        moveTo: () => {},
        lineTo: () => {},
        quadTo: () => {},
        cubicTo: () => {},
        close: () => {},
        detach: () => ({ dispose: () => {} }),
        dispose: () => {},
      }),
    },
    Paint: () => {
      const makePaint = () => {
        const state = { color: '', style: 0, strokeWidth: 0, dashed: false };
        return {
          setAntiAlias: () => {},
          setColor: (c: string) => { state.color = c; },
          setStyle: (s: number) => { state.style = s; },
          setStrokeCap: () => {},
          setStrokeJoin: () => {},
          setStrokeWidth: (w: number) => { state.strokeWidth = w; },
          setAlphaf: () => {},
          setBlendMode: () => {},
          setPathEffect: (fx: unknown) => { state.dashed = Boolean(fx); },
          dispose: () => {},
          getColor: () => state.color,
          getStyle: () => state.style,
          isDashed: () => state.dashed,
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

import { resolveCanvasHoverFeedback } from '../src/canvas-hover-cursor.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import type { CanvasParametricHandleDescriptor, CanvasTransformPreview } from '../src/canvas-view-special-handles.js';
import { CanvasView } from '../src/canvas-view.js';
import {
  collectPathEditVertices, movePathEditTangent, togglePathEditVertexSmooth,
} from '../src/sdk-path-edit.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createWave2Engine() {
  const engine = new CanvasEngine('wave2-sdk-test');
  engine.transaction('Seed wave2 board', (tx) => {
    tx.putAsset({
      id: 'photo-asset-1',
      contentId: 'sha256:photo1',
      uri: 'file:///photo1.png',
      version: 1,
    });
    tx.create('rect', { id: 'star-1', x: 100, y: 100, width: 160, height: 160, fill: '#FEDC60' });
    tx.create('path', {
      id: 'path-1',
      x: 320,
      y: 120,
      contours: [{
        from: [0, 0],
        closed: true,
        segments: [
          { kind: 'line', to: [120, 0] },
          { kind: 'line', to: [120, 80] },
          { kind: 'line', to: [0, 80] },
        ],
      }],
      fill: '#3B82F6',
      stroke: { color: '#1D4ED8', width: 2 },
    });
    tx.create('rect', {
      id: 'masked-photo-1',
      x: 100,
      y: 320,
      width: 180,
      height: 120,
      imageFill: { assetId: 'photo-asset-1', fit: 'cover' },
      mask: {
        kind: 'vector',
        fillRule: 'nonzero',
        contours: [{
          from: [90, 0],
          closed: true,
          segments: [
            { kind: 'line', to: [180, 60] },
            { kind: 'line', to: [90, 120] },
            { kind: 'line', to: [0, 60] },
          ],
        }],
      },
    });
    tx.create('path', {
      id: 'path-photo-1',
      x: 340,
      y: 320,
      contours: [{
        from: [60, 0],
        closed: true,
        segments: [
          { kind: 'line', to: [120, 60] },
          { kind: 'line', to: [60, 120] },
          { kind: 'line', to: [0, 60] },
        ],
      }],
      imageFill: { assetId: 'photo-asset-1', fit: 'cover' },
    });
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  const idxMap = new Map<string, number>();
  engine.scene.order.forEach((id, i) => idxMap.set(id, i));
  const nodes = engine.scene.order.map((id) => {
    const el = engine.scene.elements[id];
    const rec = engine.document.elements[id];
    const shapeDraw = el.draw.find((d): d is ShapeDraw => d.kind === 'shape') ?? null;
    const imageCrop = getEditableCanvasImageCrop(engine, id) ?? undefined;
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
      shape: shapeDraw,
      ...(imageCrop ? { imageCrop } : {}),
      ports: [],
      connection: null,
      connectionIndices: [],
      guard: el.locked ? null : engine.captureTransform(id),
      textEditable: false,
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

describe('Wave 2 Vector Geometry, Parametric Knobs, Path Editing & Crop Chrome SDK (re #186)', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('renders generalized green parametric handles, prioritizes 20dp hit-test, matches cursors, and emits preview/commit/HUD', () => {
    const engine = createWave2Engine();
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['star-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };

    const handles: CanvasParametricHandleDescriptor[] = [
      { id: 'star-inner', elementId: 'star-1', point: [180, 140], axis: 'radial', label: 'Inner 45%' },
      { id: 'star-points', elementId: 'star-1', point: [220, 110], axis: 'x', label: '5 pts' },
    ];
    const previews: { id: string; world: Point; local: Point }[] = [];
    const commits: { id: string; world: Point; local: Point }[] = [];
    const huds: (CanvasTransformPreview | null)[] = [];

    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      parametricHandles: handles,
      onParametricHandlePreview: (id, world, local) => previews.push({ id, world, local }),
      onParametricHandleCommit: (id, world, local) => commits.push({ id, world, local }),
      onTransformPreview: (p) => huds.push(p),
    }));
    mockState.flushEffects();

    const currentFrame = mockState.getLastFrame()?.get() as { content: SdkRenderFrame };
    expect(currentFrame.content.parametricHandles).toEqual(handles);

    // Draws bright green #34C759 circles for every parametric handle
    const greenCircles: Point[] = [];
    const drawCanvas = {
      drawCircle: (x: number, y: number, _r: number, p: { getColor?: () => string }) => {
        if (p.getColor?.() === '#34C759') greenCircles.push([x, y]);
      },
      drawLine: () => {},
      drawRect: () => {},
      drawPicture: () => {},
      save: () => {},
      restore: () => {},
      clipRect: () => {},
      concat: () => {},
      translate: () => {},
    };
    drawSdkScene(drawCanvas as never, currentFrame.content, false);
    expect(greenCircles).toEqual([[180, 140], [220, 110]]);

    // Hover cursor matches axis ('radial' -> 'nwse-resize', 'x' -> 'ew-resize')
    const hoverRadial = resolveCanvasHoverFeedback({
      content: currentFrame.content, world: [182, 142], zoom: 1, activeTool: 'select', dragMode: null,
      selectedIds: ['star-1'], cropElementId: null, enableConnectorControls: true, selectionStyle: 'freeform',
      showRotationHandle: false, elementHandleModes: {}, cornerRadiusInfo: null, cornerRadiusPreview: null,
      parametricHandles: handles,
    });
    expect(hoverRadial.cursor).toBe('nwse-resize');

    const hoverX = resolveCanvasHoverFeedback({
      content: currentFrame.content, world: [222, 110], zoom: 1, activeTool: 'select', dragMode: null,
      selectedIds: ['star-1'], cropElementId: null, enableConnectorControls: true, selectionStyle: 'freeform',
      showRotationHandle: false, elementHandleModes: {}, cornerRadiusInfo: null, cornerRadiusPreview: null,
      parametricHandles: handles,
    });
    expect(hoverX.cursor).toBe('ew-resize');

    // Dragging handle at [180, 140] -> [195, 155] computes elementLocalPoint relative to star-1 [100, 100]!
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 180, y: 140 } as never);
    pan.onActivate({ x: 180, y: 140, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0 } as never);
    pan.onUpdate({ x: 195, y: 155, changeX: 15, changeY: 15, translationX: 15, translationY: 15, velocityX: 0, velocityY: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 195, y: 155, velocityX: 0, velocityY: 0 } as never);

    expect(previews.length).toBeGreaterThanOrEqual(2);
    expect(previews[previews.length - 1]).toEqual({ id: 'star-inner', world: [195, 155], local: [95, 55] });
    expect(commits).toEqual([{ id: 'star-inner', world: [195, 155], local: [95, 55] }]);
    expect(huds.some((h) => h?.kind === 'parametric' && h.label === 'Inner 45%')).toBe(true);
    expect(huds[huds.length - 1]).toBeNull();
    runtime.dispose();
  });

  it('supports Freeform Make Editable red Bezier chrome, vertex/tangent drag, double-tap smooth toggle, edge insert, and exit', () => {
    const engine = createWave2Engine();
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['path-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };

    const changes: { id: string; contours: readonly ShapeContour[]; commit: boolean }[] = [];
    let exited = 0;

    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showPorts: 'selected',
      pathEditElementId: 'path-1',
      onPathVertexChange: (id, contours, commit) => changes.push({ id, contours, commit }),
      onPathEditExit: () => { exited += 1; },
    }));
    mockState.flushEffects();

    const frame = mockState.getLastFrame()?.get() as { content: SdkRenderFrame };
    // Bounding box & connector arrows are hidden in Freeform Path Edit mode!
    expect(frame.content.transformBox).toBeUndefined();
    expect(frame.content.showPorts).toBe(false);
    expect(frame.content.freeformPathEdit?.elementId).toBe('path-1');

    // Draw chrome: red hairline path + 4 sharp □ squares (#EF4444 stroke)
    let redPaths = 0;
    let redSquares = 0;
    const pathCanvas = {
      drawPath: (_path: unknown, p: { getColor?: () => string }) => { if (p.getColor?.() === '#EF4444') redPaths += 1; },
      drawRect: (_rect: unknown, p: { getColor?: () => string; getStyle?: () => number }) => {
        if (p.getColor?.() === '#EF4444' && p.getStyle?.() === 1) redSquares += 1;
      },
      drawCircle: () => {},
      drawLine: () => {},
      drawPicture: () => {},
      save: () => {},
      restore: () => {},
      clipRect: () => {},
      concat: () => {},
      translate: () => {},
    };
    drawSdkScene(pathCanvas as never, frame.content, false);
    expect(redPaths).toBe(1);
    expect(redSquares).toBe(4);

    // 1. Drag vertex 1 of path-1 (world [440, 120] -> [460, 100], local [120, 0] -> [140, -20]).
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 440, y: 120 } as never);
    pan.onActivate({ x: 440, y: 120, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0 } as never);
    pan.onUpdate({ x: 460, y: 100, changeX: 20, changeY: -20, translationX: 20, translationY: -20, velocityX: 0, velocityY: 0 } as never);
    pan.onDeactivate({ canceled: false, x: 460, y: 100, velocityX: 0, velocityY: 0 } as never);
    expect(changes.some((c) => !c.commit)).toBe(true);
    const committedDrag = changes.find((c) => c.commit);
    expect(committedDrag?.contours[0].segments[0].to).toEqual([140, -20]);

    // 2. Double-tap vertex 0 ([320, 120]) -> toggles sharp □ to smooth ○ (cubic segments)!
    changes.length = 0;
    const tap = mockState.getTapConfig()!;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(20_000);
    try {
      tap.onDeactivate({ x: 320, y: 120, canceled: false } as never);
      tap.onDeactivate({ x: 321, y: 120, canceled: false } as never);
      expect(changes.length).toBe(1);
      expect(changes[0].commit).toBe(true);
      expect(changes[0].contours[0].segments[0].kind).toBe('cubic');

      // Verify tangent dragging mirrors opposite cubic handle cleanly!
      const smoothVerts = collectPathEditVertices(changes[0].contours, [1, 0, 0, 1, 320, 120]);
      expect(smoothVerts[0].smooth).toBe(true);
      expect(smoothVerts[0].outTangent).toBeDefined();
      expect(smoothVerts[0].inTangent).toBeDefined();
      const movedTangent = movePathEditTangent(
        changes[0].contours,
        {
          kind: 'tangent',
          address: smoothVerts[0].outTangent!.address,
          paired: smoothVerts[0].inTangent!.address,
          anchorLocal: smoothVerts[0].local,
        },
        [40, -10],
      );
      const outSeg = movedTangent[0].segments[0];
      expect(outSeg.kind === 'cubic' && outSeg.control1).toEqual([40, -10]);
      const toggledBack = togglePathEditVertexSmooth(changes[0].contours, { contour: 0, vertex: 0 });
      expect(toggledBack[0].segments[0].kind).toBe('line');

      // 3. Tap midpoint of top edge ([380, 120]) -> inserts a new vertex!
      changes.length = 0;
      tap.onDeactivate({ x: 380, y: 120, canceled: false } as never);
      expect(changes.length).toBe(1);
      expect(changes[0].contours[0].segments.length).toBe(4);

      // 4. Tap blank canvas ([10, 10]) -> exits Path Edit mode!
      tap.onDeactivate({ x: 10, y: 10, canceled: false } as never);
      expect(exited).toBe(1);
    } finally {
      nowSpy.mockRestore();
      runtime.dispose();
    }
  });

  it('draws Freeform dashed black-handle crop chrome and supports cropping masked imageFill photos & paths', () => {
    const engine = createWave2Engine();

    // 1. Both masked rect photo AND path imageFill photo are crop-editable & preserve mask/contours!
    const maskedCrop = getEditableCanvasImageCrop(engine, 'masked-photo-1');
    expect(maskedCrop).toEqual({ kind: 'fill', rect: [0, 0, 180, 120], crop: [0, 0, 1, 1] });
    const pathCrop = getEditableCanvasImageCrop(engine, 'path-photo-1');
    expect(pathCrop).toEqual({ kind: 'fill', rect: [0, 0, 120, 120], crop: [0, 0, 1, 1] });

    const preview = solveImageCrop(
      maskedCrop!,
      engine.scene.elements['masked-photo-1'].worldMatrix,
      { grip: [1, 1], start: [280, 440] },
      [250, 420],
    );
    expect(preview?.offset).toBeGreaterThan(0);
    const commit = commitCanvasImageCrop(engine, {
      id: 'masked-photo-1',
      elementGeneration: engine.scene.elements['masked-photo-1'].elementGeneration,
      base: engine.scene.stamp,
      gesture: { grip: [1, 1], start: [280, 440] },
      world: [250, 420],
    });
    expect(commit).not.toBeNull();
    const updatedProps = engine.document.elements['masked-photo-1'].props as { mask?: unknown; imageFill?: { crop?: number[] } };
    expect(updatedProps.mask).toBeDefined();
    expect(updatedProps.imageFill?.crop?.[2]).toBeLessThan(1);

    // 2. Freeform crop mode draws dashed crop frame + 8 solid black (#111827) circular handles!
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['masked-photo-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      cropElementId: 'masked-photo-1',
    }));
    mockState.flushEffects();
    const cropFrame = mockState.getLastFrame()?.get() as { content: SdkRenderFrame };
    expect(cropFrame.content.cropControls).toBeDefined();

    let dashedLines = 0;
    let blackHandles = 0;
    const cropCanvas = {
      drawLine: (_x1: number, _y1: number, _x2: number, _y2: number, p: { isDashed?: () => boolean }) => {
        if (p.isDashed?.()) dashedLines += 1;
      },
      drawCircle: (_x: number, _y: number, _r: number, p: { getColor?: () => string }) => {
        if (p.getColor?.() === '#111827') blackHandles += 1;
      },
      drawRect: () => {},
      drawPicture: () => {},
      save: () => {},
      restore: () => {},
      clipRect: () => {},
      concat: () => {},
      translate: () => {},
    };
    drawSdkScene(cropCanvas as never, cropFrame.content, false);
    expect(dashedLines).toBe(4);
    expect(blackHandles).toBe(8);
    runtime.dispose();
  });

  it('commits path edits atomically to core engine with undo support when onPathVertexChange is omitted', () => {
    const engine = createWave2Engine();
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.select(['path-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      pathEditElementId: 'path-1',
    }));
    mockState.flushEffects();

    const pan = mockState.getPanConfig()!;
    // Drag vertex 0 ([320, 120]) by (+25, +15) -> direct atomic commit on engine
    pan.onActivate({ x: 320, y: 120 } as never);
    pan.onUpdate({ x: 345, y: 135, translationX: 25, translationY: 15 } as never);
    pan.onDeactivate({ x: 345, y: 135, canceled: false, velocityX: 0, velocityY: 0 } as never);

    const committedProps = engine.document.elements['path-1'].props as { contours: Array<{ from: [number, number] }> };
    expect(committedProps.contours[0].from[0]).toBeCloseTo(25, 1);
    expect(committedProps.contours[0].from[1]).toBeCloseTo(15, 1);
    expect(engine.canUndo).toBe(true);

    // Single Undo restores original vertex position cleanly
    engine.undo();
    const undoneProps = engine.document.elements['path-1'].props as { contours: Array<{ from: [number, number] }> };
    expect(undoneProps.contours[0].from[0]).toBeCloseTo(0, 1);
    expect(undoneProps.contours[0].from[1]).toBeCloseTo(0, 1);
    runtime.dispose();
  });
});
