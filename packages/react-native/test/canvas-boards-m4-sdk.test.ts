import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasEngine, connectorControlHandles, getEditableCanvasImageCrop, imageCropHandles, imageCropRect,
  type Point,
} from '@canvexa/core';

const { mockState } = vi.hoisted(() => {
  type Callback = (...args: never[]) => unknown;
  const effects: (() => void | (() => void))[] = [];
  const cleanups: (() => void)[] = [];
  let panConfig: Record<string, Callback> | null = null;
  let tapConfig: Record<string, Callback> | null = null;
  let derivedFrame: (() => unknown) | null = null;
  let mockScene: unknown = null;

  return {
    mockState: {
      reset() {
        effects.length = 0;
        cleanups.length = 0;
        panConfig = null;
        tapConfig = null;
        derivedFrame = null;
        mockScene = null;
      },
      setMockScene(scene: unknown) { mockScene = scene; },
      getMockScene: () => mockScene,
      addSharedValue<T>(initial: T) {
        const box = {
          value: initial as unknown,
          get() { return box.value; },
          set(v: unknown) { box.value = v; },
        };
        return box;
      },
      addEffect(fn: () => void | (() => void)) { effects.push(fn); },
      flushEffects() {
        while (effects.length > 0) {
          const fn = effects.shift()!;
          const cleanup = fn();
          if (typeof cleanup === 'function') cleanups.push(cleanup);
        }
      },
      runCleanups() {
        while (cleanups.length > 0) cleanups.pop()!();
      },
      setPanConfig(cfg: Record<string, Callback>) { panConfig = cfg; },
      getPanConfig: () => panConfig,
      setTapConfig(cfg: Record<string, Callback>) { tapConfig = cfg; },
      getTapConfig: () => tapConfig,
      setDerivedFrame(fn: () => unknown) { derivedFrame = fn; },
      getDerivedFrame: () => derivedFrame,
    },
  };
});

vi.mock('react', async () => {
  let activeContext: unknown = null;
  return {
    createContext: <T,>(defaultValue: T) => ({ Provider: () => null, _defaultValue: defaultValue }),
    useContext: () => activeContext,
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T,>(factory: () => T) => factory(),
    useEffect: (fn: () => void | (() => void)) => { mockState.addEffect(fn); },
    useRef: <T,>(value: T) => ({ current: value }),
    useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => {}],
    useSyncExternalStore: <T,>(_sub: (cb: () => void) => () => void, getSnap: () => T) => getSnap(),
    __setMockContext: (ctx: unknown) => { activeContext = ctx; },
  };
});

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
  View: () => null,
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
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setTapConfig(cfg);
    return { kind: 'tap', cfg };
  },
}));

vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  useDerivedValue: <T,>(fn: () => T) => {
    mockState.setDerivedFrame(fn);
    return { get: fn, set: () => {} };
  },
  useFrameCallback: () => {},
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => mockState.addSharedValue(initial),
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
    Paint: () => {
      const makePaint = () => ({
        copy: () => makePaint(),
        dispose: vi.fn(),
        setAlphaf: vi.fn(),
        setAntiAlias: vi.fn(),
        setBlendMode: vi.fn(),
        setColor: vi.fn(),
        setColorFilter: vi.fn(),
        setImageFilter: vi.fn(),
        setPathEffect: vi.fn(),
        setShader: vi.fn(),
        setStrokeCap: vi.fn(),
        setStrokeJoin: vi.fn(),
        setStrokeWidth: vi.fn(),
        setStyle: vi.fn(),
      });
      return makePaint();
    },
  },
}));

vi.mock('../src/use-engine-scene-handoff.js', () => ({
  useEngineSceneHandoff: () => ({ get: () => mockState.getMockScene() }),
}));

vi.mock('../src/use-canvas-images.js', () => ({
  useCanvasImages: () => ({
    atlas: { get: () => undefined },
    adaptive: false,
    enabled: false,
    requestViewportImages: () => {},
    status: { loading: 0, ready: 0, failed: 0 },
  }),
}));

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: () => null,
}));

import * as ReactMock from 'react';
import type { CanvasContextValue } from '../src/canvas-provider.js';
import { createCanvasRuntime } from '../src/canvas-runtime.js';
import { CanvasView } from '../src/canvas-view.js';
import {
  buildEngineGraphiteFrame, commitConnectorControlEdit, commitDragCommand, commitImageCropEdit,
  isDoubleTapHit, resolveConnectorControls, resolveCropControls, resolveInPlaceEditorAppearance,
  resolveShowPorts, sampleCanvasConnectorControl, sampleCanvasImageCrop, sceneStampReached,
  tryBeginConnect, tryBeginConnectorControl, tryBeginImageCrop,
} from '../src/canvas-view-edit-tools.js';
import { consumeDelivery, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag } from '../src/sdk-drag.js';
import { canvasNodeTransformGuard } from '../src/scene-delta.js';
import { CanvasResourceLedger } from '../src/resource-ledger.js';
import type { SdkScene } from '../src/sdk-scene.js';

const EDITABLE_ROUTE = {
  key: 'boards.curved-waypoint' as const,
  version: 1,
  kind: 'polyline' as const,
  controls: [[0.5, 0.25]] as readonly Point[],
};

function createM4Engine() {
  const engine = new CanvasEngine('m4-sdk-test');
  engine.registerConnectorRoute(EDITABLE_ROUTE);
  engine.transaction('Seed M4 scene', (tx) => {
    tx.putAsset({
      id: 'photo-1',
      contentId: 'sha256:photo-1',
      uri: 'file:///boards/photo-1.png',
      version: 1,
    });
    tx.create('image', {
      id: 'img-1',
      x: 40,
      y: 60,
      width: 200,
      height: 160,
      assetId: 'photo-1',
    });
    tx.create('rect', { id: 'box-1', x: 300, y: 60, width: 100, height: 60, fill: '#2563EB' });
    tx.connect('wire-edit', { point: [40, 280] }, { point: [240, 280] }, undefined, { route: EDITABLE_ROUTE.key });
    tx.connect('wire-plain', { point: [40, 360] }, { point: [240, 360] }, undefined, { route: 'straight' });
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  return {
    stamp: engine.scene.stamp,
    reconnectPorts: [],
    hasVisualRegions: false,
    nodes: engine.scene.order.map((id) => {
      const el = engine.scene.elements[id]!;
      const crop = getEditableCanvasImageCrop(engine, id);
      const conn = el.connection;
      return {
        id,
        elementGeneration: el.elementGeneration,
        group: el.type === 'group',
        ...(el.locked ? { locked: true as const } : {}),
        parentIndex: -1,
        matrix: el.worldMatrix,
        bounds: el.bounds,
        worldBounds: el.worldBounds,
        cullBounds: el.worldBounds,
        ...(crop ? { imageCrop: crop } : {}),
        clipChain: [],
        opacity: el.effectiveOpacity ?? 1,
        clip: null,
        picture: null,
        imageParts: null,
        shape: null,
        ports: [],
        connection: conn
          ? {
            route: conn.route,
            ...(conn.routePlan ? { routePlan: conn.routePlan } : {}),
            anchors: conn.anchors,
            source: conn.source,
            target: conn.target,
            path: el.draw[0]!.kind === 'path' ? { from: el.draw[0]!.from, segments: el.draw[0]!.segments } : { from: [0, 0], segments: [] },
            decorations: conn.decorations,
            preparedPath: null,
            label: conn.label,
            labelPicture: null,
            sourceIndex: -1,
            targetIndex: -1,
            visibleHandles: [true, true] as const,
            color: '#2563EB' as never,
            style: conn.style,
          }
          : null,
        connectionIndices: [],
        guard: null,
        textEditable: el.textEditable,
      };
    }),
  };
}

function setReactContext(ctx: CanvasContextValue | null) {
  (ReactMock as unknown as { __setMockContext: (c: unknown) => void }).__setMockContext(ctx);
}

function renderTree(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) renderTree(child);
    return;
  }
  const el = node as { type?: unknown; props?: { children?: unknown } };
  if (typeof el.type === 'function') {
    renderTree((el.type as (p: unknown) => unknown)(el.props ?? {}));
    return;
  }
  if (el.props?.children) renderTree(el.props.children);
}

afterEach(() => {
  mockState.runCleanups();
  mockState.reset();
  setReactContext(null);
});

describe('M4 SDK image crop edit helpers', () => {
  it('resolves cropControls, hits crop handles, previews live crop, commits with undo, and rejects stale stamps', () => {
    const engine = createM4Engine();
    const scene = makeFakeSdkScene(engine);

    const expectedIndex = scene.nodes.findIndex((n) => n.id === 'img-1');
    expect(resolveCropControls(scene, null, undefined)).toBeUndefined();
    expect(resolveCropControls(scene, 'box-1', undefined)).toBeUndefined();
    const resolved = resolveCropControls(scene, 'img-1', undefined);
    expect(resolved).toEqual({ index: expectedIndex });

    const crop = getEditableCanvasImageCrop(engine, 'img-1')!;
    const handles = imageCropHandles(imageCropRect(crop.rect, crop.crop), engine.scene.elements['img-1'].worldMatrix);
    const bottomRight = handles.find((h) => h.grip[0] === 1 && h.grip[1] === 1)!;

    // Hit bottom-right handle [1, 1] and drag inward by 50x40 world px.
    const drag = tryBeginImageCrop(scene, 'img-1', bottomRight.world, 1);
    expect(drag).not.toBeNull();
    expect(drag!.gesture.grip).toEqual([1, 1]);

    const nextWorld: Point = [bottomRight.world[0] - 50, bottomRight.world[1] - 40];
    const preview = sampleCanvasImageCrop(scene, drag!, nextWorld);
    expect(preview).not.toBeNull();
    expect(preview!.offset).toBeGreaterThan(0);
    expect(preview!.crop[2]).toBeCloseTo(0.75, 4);
    expect(preview!.crop[3]).toBeCloseTo(0.75, 4);

    // Commit updates author props and supports undo cleanly.
    const ok = commitImageCropEdit(engine, {
      id: drag!.id,
      elementGeneration: drag!.elementGeneration,
      base: drag!.stamp,
      gesture: drag!.gesture,
      world: nextWorld,
    });
    expect(ok).toBe(true);
    const committedCrop = (engine.document.elements['img-1'].props as { crop?: number[] }).crop;
    expect(committedCrop).toEqual([0, 0, 0.75, 0.75]);

    // Stale stamp fails safely without throwing.
    expect(sampleCanvasImageCrop(makeFakeSdkScene(engine), drag!, nextWorld)).toBeNull();
    expect(commitImageCropEdit(engine, {
      id: drag!.id,
      elementGeneration: drag!.elementGeneration,
      base: drag!.stamp,
      gesture: drag!.gesture,
      world: nextWorld,
    })).toBe(false);

    // Undo restores uncropped image.
    expect(engine.undo()).not.toBeNull();
    expect((engine.document.elements['img-1'].props as { crop?: number[] }).crop).toBeUndefined();

    // Locked image returns undefined from resolveCropControls & null from tryBeginImageCrop.
    engine.transaction('Lock image', (tx) => tx.setLocked('img-1', true));
    const lockedScene = makeFakeSdkScene(engine);
    expect(resolveCropControls(lockedScene, 'img-1', undefined)).toBeUndefined();
    expect(tryBeginImageCrop(lockedScene, 'img-1', bottomRight.world, 1)).toBeNull();
  });
});

describe('M4 SDK connector control edit helpers', () => {
  it('resolves connectorControls only for editable routes, previews midpoint drags, and commits safely', () => {
    const engine = createM4Engine();
    const scene = makeFakeSdkScene(engine);

    // Straight connector has no routePlan controls -> returns undefined so endpoint handles still render.
    expect(resolveConnectorControls(scene, 'wire-plain', true, undefined, false)).toBeUndefined();
    // Editable connector returns controls when enabled and not reconnecting.
    expect(resolveConnectorControls(scene, 'wire-edit', true, undefined, false)).toEqual({ id: 'wire-edit' });
    expect(resolveConnectorControls(scene, 'wire-edit', false, undefined, false)).toBeUndefined();
    expect(resolveConnectorControls(scene, 'wire-edit', true, undefined, true)).toBeUndefined();

    const handles = connectorControlHandles(engine.scene.elements['wire-edit'].connection!);
    expect(handles.length).toBe(1);
    const handleWorld = handles[0]!.world;

    // Miss outside hit tolerance, hit on midpoint handle.
    expect(tryBeginConnectorControl(scene, 'wire-edit', true, [handleWorld[0] + 50, handleWorld[1] + 50], 1)).toBeNull();
    const drag = tryBeginConnectorControl(scene, 'wire-edit', true, handleWorld, 1);
    expect(drag).not.toBeNull();
    expect(drag!.handleIndex).toBe(0);

    const movedWorld: Point = [140, 230];
    const preview = sampleCanvasConnectorControl(scene, drag!, movedWorld);
    expect(preview).not.toBeNull();
    expect(preview!.offset).toBeGreaterThan(0);

    const committed = commitConnectorControlEdit(engine, {
      id: drag!.id,
      elementGeneration: drag!.elementGeneration,
      base: drag!.stamp,
      index: drag!.handleIndex,
      world: movedWorld,
    });
    expect(committed).toBe(true);
    const stored = (engine.document.elements['wire-edit'].props as { routeControls?: Point[] }).routeControls;
    expect(stored).toBeDefined();
    expect(stored![0]![0]).toBeCloseTo(0.5, 4);
    expect(stored![0]![1]).toBeCloseTo(-0.25, 4);

    // Stale stamp fails cleanly without throwing.
    expect(sampleCanvasConnectorControl(makeFakeSdkScene(engine), drag!, movedWorld)).toBeNull();
    expect(commitConnectorControlEdit(engine, {
      id: drag!.id,
      elementGeneration: drag!.elementGeneration,
      base: drag!.stamp,
      index: drag!.handleIndex,
      world: movedWorld,
    })).toBe(false);
  });
});

describe('CanvasView M4 cropElementId and enableConnectorControls integration', () => {
  it('renders cropControls, drags & commits image crop, and handles connector midpoint dragging via pan worklet', () => {
    const engine = createM4Engine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });
    const ctx: CanvasContextValue = {
      engine,
      runtime,
      getUiBridge: () => null,
      registerUiBridge: () => {},
      subscribeUiBridge: () => () => {},
      resourceLedger: new CanvasResourceLedger(),
    };
    setReactContext(ctx);
    mockState.setMockScene(makeFakeSdkScene(engine));
    runtime.select(['img-1']);

    renderTree(CanvasView({
      engine,
      cropElementId: 'img-1',
      enableConnectorControls: true,
    }));
    mockState.flushEffects();

    const frameFn = mockState.getDerivedFrame()!;
    const pan = mockState.getPanConfig()!;

    // Crop controls active and transformBox suppressed so grips don't fight.
    const expectedIndex = engine.scene.order.indexOf('img-1');
    const initialFrame = frameFn() as { content: { cropControls?: { index: number; preview?: { crop: number[] } }; transformBox?: unknown } };
    expect(initialFrame.content.cropControls).toEqual({ index: expectedIndex });
    expect(initialFrame.content.transformBox).toBeUndefined();

    // Drag top-left crop grip (40, 60) -> (80, 100) and verify live preview + commit.
    pan.onActivate({ x: 40, y: 60, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 80, y: 100, changeX: 40, changeY: 40, translationX: 40, translationY: 40, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    const liveCropFrame = frameFn() as { content: { cropControls?: { index: number; preview?: { crop: number[] } } } };
    expect(liveCropFrame.content.cropControls?.preview?.crop[0]).toBeCloseTo(0.2, 4);
    expect(liveCropFrame.content.cropControls?.preview?.crop[1]).toBeCloseTo(0.25, 4);

    pan.onDeactivate({ x: 80, y: 100, canceled: false, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect((engine.document.elements['img-1'].props as { crop?: number[] }).crop).toEqual([0.2, 0.25, 0.8, 0.75]);

    // Now select the editable connector with enableConnectorControls=true and drag its midpoint control.
    mockState.setMockScene(makeFakeSdkScene(engine));
    runtime.select(['wire-edit']);
    renderTree(CanvasView({
      engine,
      cropElementId: null,
      enableConnectorControls: true,
    }));
    mockState.flushEffects();

    const connFrameFn = mockState.getDerivedFrame()!;
    const connPan = mockState.getPanConfig()!;
    const connFrame = connFrameFn() as { content: { connectorControls?: { id: string; preview?: { offset: number } } } };
    expect(connFrame.content.connectorControls).toEqual({ id: 'wire-edit' });

    const handleWorld = connectorControlHandles(engine.scene.elements['wire-edit'].connection!)[0]!.world;
    connPan.onActivate({ x: handleWorld[0], y: handleWorld[1], translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    connPan.onUpdate({ x: 140, y: 230, changeX: 0, changeY: -100, translationX: 0, translationY: -100, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    const liveConnFrame = connFrameFn() as { content: { connectorControls?: { id: string; preview?: { offset: number } } } };
    expect(liveConnFrame.content.connectorControls?.preview?.offset).toBeGreaterThan(0);

    connPan.onDeactivate({ x: 140, y: 230, canceled: false, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    const routeControls = (engine.document.elements['wire-edit'].props as { routeControls?: Point[] }).routeControls;
    expect(routeControls?.[0]?.[1]).toBeCloseTo(-0.25, 4);

    // Disabling enableConnectorControls suppresses connectorControls in frame.
    renderTree(CanvasView({
      engine,
      cropElementId: null,
      enableConnectorControls: false,
    }));
    mockState.flushEffects();
    const disabledFrame = mockState.getDerivedFrame()!() as { content: { connectorControls?: unknown } };
    expect(disabledFrame.content.connectorControls).toBeUndefined();

    runtime.dispose();
  });

  it('initializes resolveCropControls and resolveConnectorControls before buildEngineGraphiteFrame in worklet output', () => {
    const req = createRequire(import.meta.url);
    const plugin = req.resolve('react-native-worklets/plugin');
    const babel = createRequire(plugin)('@babel/core') as {
      transformSync: (code: string, opts: Record<string, unknown>) => { code: string };
    };
    const filePath = fileURLToPath(new URL('../src/canvas-view-edit-tools.ts', import.meta.url));
    const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
    const wanted = new Set([
      'resolveShowPorts', 'resolveCropControls', 'resolveConnectorControls', 'buildEngineGraphiteFrame',
    ]);
    const text = source.statements
      .filter((node) => ts.isFunctionDeclaration(node) && node.name && wanted.has(node.name.text))
      .map((node) => node.getText(source).replace(/^export /, ''))
      .join('\n');
    const js = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const compiled = babel.transformSync(js, { filename: filePath, plugins: [plugin], babelrc: false, configFile: false }).code;

    const factory = new Function(
      'connectorControlHandles', 'selectionLayout', 'movedNodes', 'noMovedNodes', 'dragOffset', 'buildPenPreview',
      `${compiled}\nreturn buildEngineGraphiteFrame;`,
    );
    const worklet = factory(
      () => [],
      () => null,
      () => ({ mask: [], indices: [], connections: [] }),
      { mask: [], indices: [], connections: [] },
      () => [0, 0],
      () => undefined,
    ) as {
      __closure?: readonly unknown[] | Record<string, unknown>;
      __initData: { code: string };
    };

    const closureValues = Array.isArray(worklet.__closure)
      ? worklet.__closure
      : Object.values(worklet.__closure ?? {});
    expect(closureValues.length).toBeGreaterThan(0);
    expect(closureValues.every((v) => v !== undefined)).toBe(true);
    const native = new Function(`return ${worklet.__initData.code}`)() as (input: unknown) => {
      content: { cropControls?: unknown; connectorControls?: unknown; showPorts?: unknown };
    };
    const result = native.call(worklet, {
      pose: { x: 0, y: 0, zoom: 1 },
      current: { stamp: { documentId: 'd', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0 }, nodes: [], reconnectPorts: [], hasVisualRegions: false },
      bootstrap: { stamp: { documentId: 'd', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0 }, nodes: [], reconnectPorts: [], hasVisualRegions: false },
      ids: [],
      viewport: [800, 600],
      dragQueue: { sequence: 0, sent: false, items: [], guard: null, offset: [0, 0] },
      mode: null,
      activeTool: 'select',
      showPorts: 'connect-only',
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
      revision: 0,
      imageAtlas: undefined,
    });
    expect(result.content.cropControls).toBeUndefined();
    expect(result.content.connectorControls).toBeUndefined();
    expect(result.content.showPorts).toBe(false);
  });
});

describe('P0/P1 fixes: drag alignment, multiline in-place editing, and port visibility filtering', () => {
  it('keeps transformBox pixel-locked to delta during drag and across release until committed scene lands', () => {
    const engine = createM4Engine();
    const baseScene = makeFakeSdkScene(engine);
    const boxIndex = baseScene.nodes.findIndex((n) => n.id === 'box-1');
    const boxGuard = engine.captureTransform('box-1')!;
    const sceneWithBounds: SdkScene = {
      ...baseScene,
      nodes: baseScene.nodes.map((n, idx) => idx === boxIndex
        ? { ...n, transformBounds: n.worldBounds ?? undefined, guard: boxGuard }
        : n),
    };
    const refreshedGuard = canvasNodeTransformGuard(sceneWithBounds, sceneWithBounds.nodes[boxIndex]!)!;
    let queue = startDrag(emptyDragQueue, refreshedGuard);
    queue = updateDrag(queue, [120, -40]);

    const makeFrame = (scene: SdkScene, dq: typeof queue, mode: { readonly kind: 'drag'; readonly elementId: string } | null) =>
      buildEngineGraphiteFrame({
        pose: { x: 0, y: 0, zoom: 1 },
        current: scene,
        bootstrap: scene,
        ids: ['box-1'],
        viewport: [800, 600],
        dragQueue: dq,
        mode,
        activeTool: 'select',
        showPorts: 'connect-only',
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

    // 1. Mid-drag: transformBox translates identically with delta [120, -40].
    const during = makeFrame(sceneWithBounds, queue, { kind: 'drag', elementId: 'box-1' });
    expect(during.content.delta).toEqual([120, -40]);
    expect(during.content.transformBox).toEqual([420, 20, 100, 60]);

    // 2. Immediately after release (mode=null) before committed scene arrives: transformBox & delta stay locked!
    const finished = finishDrag(queue, false);
    const cmd = nextDragCommand(finished)!;
    expect(cmd).not.toBeNull();
    const sent = { ...finished, sequence: cmd.sequence, sent: true };
    const afterReleasePreCommit = makeFrame(sceneWithBounds, sent, null);
    expect(afterReleasePreCommit.content.delta).toEqual([120, -40]);
    expect(afterReleasePreCommit.content.transformBox).toEqual([420, 20, 100, 60]);

    // 3. Commit drag on engine -> pending delivery waits until new scene stamp arrives, then reconciles cleanly.
    const pending = commitDragCommand(engine, cmd);
    expect(pending.stamp).not.toBeNull();
    expect(sceneStampReached(sceneWithBounds.stamp, pending.stamp!)).toBe(false);

    const committedRaw = makeFakeSdkScene(engine);
    const committedScene: SdkScene = {
      ...committedRaw,
      nodes: committedRaw.nodes.map((n) => n.id === 'box-1'
        ? { ...n, transformBounds: n.worldBounds ?? undefined, guard: engine.captureTransform('box-1') }
        : n),
    };
    expect(sceneStampReached(committedScene.stamp, pending.stamp!)).toBe(true);
    const reconciledQueue = consumeDelivery(sent, pending.delivery);
    const settled = makeFrame(committedScene, reconciledQueue, null);
    expect(settled.content.delta).toEqual([0, 0]);
    expect(settled.content.transformBox).toEqual([420, 20, 100, 60]);
  });

  it('supports multiline in-place editing, preserves it across keyboard inset updates, commits unknown composing, and matches element appearance', () => {
    const engine = new CanvasEngine('multiline-inplace');
    engine.register({
      type: 'test.sticky',
      version: 1,
      defaults: { text: 'Initial', fill: '#FEF3C7', textColor: '#451A03', fontSize: 18, align: 'left' },
      schema: () => true,
      textProperty: 'text',
      prepare: ({ text, fill, textColor, fontSize, align }) => ({
        bounds: [0, 0, 220, 180],
        draw: [
          { kind: 'rect', rect: [0, 0, 220, 180], fill },
          { kind: 'text', at: [12, 12], text, color: textColor, size: fontSize, paragraph: { width: 196, height: 156, align } },
        ],
      }),
    });
    engine.transaction('Add sticky', (tx) => {
      tx.create('test.sticky', { id: 's1', x: 80, y: 60 });
    });

    const appearance = resolveInPlaceEditorAppearance(engine.scene.elements.s1, engine.document.elements.s1);
    expect(appearance).toEqual({
      coverColor: '#FEF3C7',
      textColor: '#451A03',
      borderColor: '#2563EB',
      textAlign: 'left',
      fontSize: 18,
    });

    const runtime = createCanvasRuntime(engine, { initialViewport: [1024, 768], viewportThrottleMs: 0 });
    const open = runtime.beginTextEdit('s1', {
      allowMultilineInPlace: true,
      placementOptions: { baseFontSize: appearance.fontSize },
    });
    expect(open.ok && open.mode === 'in-place').toBe(true);
    if (!open.ok || open.mode !== 'in-place') throw new Error('expected in-place open');

    runtime.inPlaceHost.onMounted(open.identity);
    runtime.inPlaceHost.onLayoutReady(open.identity);
    runtime.inPlaceHost.onContentReady(open.identity);
    runtime.inPlaceHost.beginActivation(open.identity);
    runtime.inPlaceHost.onFocusConfirmed(open.identity);

    // Keyboard inset update must preserve allowMultilineInPlace (must NOT reject with MULTILINE_SCREEN_FALLBACK!).
    const kbUpdate = runtime.inPlaceHost.updateViewportInsets(
      { width: 1024, height: 768 },
      { keyboardHeight: 280 },
      { element: engine.scene.elements.s1, scene: engine.scene, camera: runtime.getCamera() },
    );
    expect(kbUpdate.fallbackReason).toBeUndefined();
    expect(runtime.inPlaceHost.getSnapshot().state).toBe('ACTIVE');

    // Typing leaves composing='unknown', and tapping outside -> runtime.commitTextEdit() commits cleanly!
    expect(runtime.inPlaceHost.onInput(open.identity, 1, 'Hello\nFreeform', 'unknown').accepted).toBe(true);
    const commit = runtime.commitTextEdit();
    expect(commit).not.toBeNull();
    expect((engine.document.elements.s1.props as { text: string }).text).toBe('Hello\nFreeform');
    expect(runtime.inPlaceHost.getSnapshot().state).toBe('RETIRING');

    // Confirming presentation completes retirement cleanly to UNMOUNTED.
    expect(runtime.confirmInPlacePresentation(engine.scene.stamp)).toBe(true);
    expect(runtime.inPlaceHost.getSnapshot().state).toBe('UNMOUNTED');

    // Double-tap helper & CanvasView single-tap gesture open in-place editing on rapid 2nd tap.
    expect(isDoubleTapHit({ id: 's1', x: 140, y: 120, at: 1000 }, 's1', 150, 128, 1200)).toBe(true);
    expect(isDoubleTapHit({ id: 's1', x: 140, y: 120, at: 1000 }, 's1', 140, 120, 1500)).toBe(false);
    expect(isDoubleTapHit({ id: 's1', x: 140, y: 120, at: 1000 }, 's2', 140, 120, 1100)).toBe(false);

    const ctx: CanvasContextValue = {
      engine,
      runtime,
      getUiBridge: () => null,
      registerUiBridge: () => {},
      subscribeUiBridge: () => () => {},
      resourceLedger: new CanvasResourceLedger(),
    };
    setReactContext(ctx);
    mockState.setMockScene(makeFakeSdkScene(engine));
    renderTree(CanvasView({ engine, allowMultilineInPlace: true }));
    mockState.flushEffects();

    const tap = mockState.getTapConfig()!;
    // Tap #1 selects immediately (0ms delay), does not open editor yet.
    tap.onDeactivate({ x: 140, y: 120, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['s1']);
    expect(runtime.getEditing().active).toBe(false);

    // Tap #2 on same sticky opens direct multiline in-place editing!
    tap.onDeactivate({ x: 144, y: 122, canceled: false } as never);
    expect(runtime.getEditing().active).toBe(true);
    expect(runtime.getEditing().mode).toBe('in-place');
    expect(runtime.getEditing().elementId).toBe('s1');
    runtime.cancelTextEdit();
    runtime.dispose();
  });

  it('filters orange ports by showPorts mode and blocks hidden-port connection hijacking', () => {
    expect(resolveShowPorts('connect-only', 'select', 1, false, false)).toBe(false);
    expect(resolveShowPorts('connect-only', 'connect', 0, false, false)).toBe(true);
    expect(resolveShowPorts('connect-only', 'select', 0, true, false)).toBe(true);
    expect(resolveShowPorts('selected', 'select', 0, false, false)).toBe(false);
    expect(resolveShowPorts('selected', 'select', 1, false, false)).toBe('selected');
    expect(resolveShowPorts('selected', 'connect', 0, false, false)).toBe(true);
    expect(resolveShowPorts('all', 'select', 0, false, false)).toBe(true);
    expect(resolveShowPorts('never', 'connect', 2, true, true)).toBe(false);

    const engine = createM4Engine();
    const scene = makeFakeSdkScene(engine);
    const portScene: SdkScene = {
      ...scene,
      reconnectPorts: [{
        endpoint: { elementId: 'box-1', portId: 'right' },
        anchor: { position: [400, 90], normal: [1, 0] },
        direction: 'bidirectional',
        occupied: 0,
        maxConnections: 4,
      }],
    };
    const baseFrame = {
      scene: portScene,
      moved: [],
      movedIndices: [],
      delta: [0, 0] as const,
      dragActive: false,
      selectedConnection: null,
      reconnect: null,
      zoom: 1,
      revision: 1,
    };
    // Hidden ports: dragging right over [400, 90] does NOT hijack drag into connect mode.
    expect(tryBeginConnect({ ...baseFrame, showPorts: false }, [400, 90], 1)).toBeNull();
    // Selected-only ports: unselected element port is ignored, selected element port activates connect.
    expect(tryBeginConnect({ ...baseFrame, showPorts: 'selected', selectedElements: { 'img-1': true } }, [400, 90], 1)).toBeNull();
    expect(tryBeginConnect({ ...baseFrame, showPorts: 'selected', selectedElements: { 'box-1': true } }, [400, 90], 1)).not.toBeNull();
    // All/connect ports: activates connect.
    expect(tryBeginConnect({ ...baseFrame, showPorts: true }, [400, 90], 1)).not.toBeNull();
  });
});
