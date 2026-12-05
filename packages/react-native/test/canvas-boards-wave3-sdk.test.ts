import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine, type Point } from '@canvexa/core';

const mockState = vi.hoisted(() => {
  type GestureConfig = Record<string, (...args: never[]) => unknown>;
  let panConfig: GestureConfig | null = null;
  let rotateConfig: GestureConfig | null = null;
  let tapConfig: GestureConfig | null = null;
  let lastFrame: { get: () => unknown } | null = null;
  let lastTextInputProps: Record<string, unknown> | null = null;
  const pendingEffects: Array<() => void | (() => void)> = [];
  const cleanups: Array<() => void> = [];
  let paragraphStyles: unknown[] = [];

  return {
    getPanConfig: () => panConfig,
    setPanConfig: (cfg: GestureConfig) => { panConfig = cfg; },
    getRotateConfig: () => rotateConfig,
    setRotateConfig: (cfg: GestureConfig) => { rotateConfig = cfg; },
    getTapConfig: () => tapConfig,
    setTapConfig: (cfg: GestureConfig) => { tapConfig = cfg; },
    getLastFrame: () => lastFrame,
    setLastFrame: (f: { get: () => unknown }) => { lastFrame = f; },
    getLastTextInputProps: () => lastTextInputProps,
    setLastTextInputProps: (p: Record<string, unknown> | null) => { lastTextInputProps = p; },
    getParagraphStyles: () => paragraphStyles,
    pushParagraphStyle: (s: unknown) => { paragraphStyles.push(s); },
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
      tapConfig = null;
      lastFrame = null;
      lastTextInputProps = null;
      paragraphStyles = [];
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
  TextInput: (props: Record<string, unknown>) => {
    mockState.setLastTextInputProps(props);
    return null;
  },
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
  useTapGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setTapConfig(cfg);
    return { kind: 'tap', cfg };
  },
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
    moveTo: () => {},
    lineTo: () => {},
    quadTo: () => {},
    cubicTo: () => {},
    close: () => {},
    setFillType: () => {},
    dispose: () => {},
  });
  return {
    BlendMode: { SrcOver: 3, Multiply: 24, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17, ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, DstIn: 6 },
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
      ParagraphBuilder: {
        Make: (style: unknown) => {
          mockState.pushParagraphStyle(style);
          return {
            pushStyle: () => ({ addText: () => ({ pop: () => {} }) }),
            build: () => ({
              layout: () => {},
              paint: () => {},
              getLineMetrics: () => [{ baseline: 12, descent: 3 }],
              dispose: () => {},
            }),
            reset: () => {},
            dispose: () => {},
          };
        },
      },
      PictureRecorder: () => ({
        beginRecording: () => ({
          drawRect: () => {},
          drawPath: () => {},
          drawLine: () => {},
          drawCircle: () => {},
          save: () => {},
          restore: () => {},
          clipRect: () => {},
          clipPath: () => {},
          concat: () => {},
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
          clipChain: [],
          opacity: el.effectiveOpacity,
          clip: null,
          picture: null,
          imageParts: null,
          shape: el.draw[0]?.kind === 'shape' ? el.draw[0] : null,
          ports: [],
          connection: null,
          connectionIndices: [],
          guard: null,
          textEditable: false,
        };
      }),
      reconnectPorts: [],
      hasVisualRegions: false,
    }),
  }),
}));

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: () => null,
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

import { CanvasRuntime } from '../src/canvas-runtime.js';
import {
  hitStraightedgeRuler, snapPointToStraightedge, snapRulerAngleDeg, type CanvasRulerState,
} from '../src/canvas-straightedge.js';
import { CanvasView } from '../src/canvas-view.js';
import { createInPlaceHostController, NativeInPlaceTextEditor } from '../src/native-inplace-editor.js';
import { paintCanvasParagraph } from '../src/sdk-paragraph.js';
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

describe('Wave 3 Straightedge Ruler, Dual Eraser, Stylus-Only Draw, Justify & Selection Bridge (re #205)', () => {
  it('snaps ruler angles at 45° detents, translates/twists ruler, snaps pen strokes laser-straight, and draws calibrated chrome', () => {
    expect(snapRulerAngleDeg(2.5)).toBe(0);
    expect(snapRulerAngleDeg(46.8)).toBe(45);
    expect(snapRulerAngleDeg(88.2)).toBe(90);
    expect(snapRulerAngleDeg(23.4)).toBe(23.4);

    const ruler: CanvasRulerState = { visible: true, center: [400, 300], angleDeg: 0 };
    expect(hitStraightedgeRuler(ruler, [400, 300], true)).toBe(true);
    expect(hitStraightedgeRuler(ruler, [400, 260], true)).toBe(false);

    // Pointer 8dp above top straightedge edge (y = 276 - 8 = 268) snaps directly to y = 276!
    const snapped = snapPointToStraightedge(ruler, [350, 268]);
    expect(snapped.snapped).toBe(true);
    expect(snapped.edge).toBe('top');
    expect(snapped.point[0]).toBeCloseTo(350, 1);
    expect(snapped.point[1]).toBeCloseTo(276, 1);

    const engine = new CanvasEngine('wave3-ruler-test');
    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.setTool('pen');
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const rulerUpdates: CanvasRulerState[] = [];
    const committedStrokes: Array<{ id: string; points: readonly Point[] }> = [];

    renderTree(CanvasView({
      engine,
      selectionStyle: 'freeform',
      penStyle: { color: '#2563EB', width: 6, brushKind: 'fountain', brushOpacity: 0.9, nibAngleDeg: 35 },
      rulerState: ruler,
      onRulerChange: (next) => rulerUpdates.push(next),
      onPenStrokeCommitted: (id, points) => committedStrokes.push({ id, points }),
    }));
    mockState.flushEffects();

    // 1. Render calibrated ruler chrome cleanly via drawSdkScene
    const frame = mockState.getLastFrame()!.get() as { content: SdkRenderFrame };
    expect(frame.content.ruler?.visible).toBe(true);
    let rectDraws = 0;
    let lineDraws = 0;
    let circleDraws = 0;
    const mockCanvas = {
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      rotate: () => {},
      concat: () => {},
      clipRect: () => {},
      drawRect: () => { rectDraws += 1; },
      drawLine: () => { lineDraws += 1; },
      drawCircle: () => { circleDraws += 1; },
      drawPath: () => {},
      drawPicture: () => {},
    };
    drawSdkScene(mockCanvas as never, frame.content, false);
    expect(rectDraws).toBeGreaterThanOrEqual(2); // translucent body + border
    expect(lineDraws).toBeGreaterThan(80); // calibrated top & bottom ticks + degree digits
    expect(circleDraws).toBeGreaterThanOrEqual(2); // centered circular degree badge + ° symbol

    // 2. Dragging interior of ruler translates center
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 400, y: 300 } as never);
    pan.onActivate({ x: 410, y: 305, translationX: 10, translationY: 5 } as never);
    pan.onUpdate({ x: 460, y: 325, translationX: 60, translationY: 25, changeX: 50, changeY: 20 } as never);
    pan.onDeactivate({ x: 460, y: 325, canceled: false, velocityX: 0, velocityY: 0 } as never);
    expect(rulerUpdates.at(-1)).toEqual({ visible: true, center: [460, 325], angleDeg: 0 });

    // 3. Two-finger twist on ruler rotates with 45° detent
    const rotate = mockState.getRotateConfig()!;
    rotate.onActivate({ anchorX: 400, anchorY: 300 } as never);
    rotate.onUpdate({ rotation: (44 * Math.PI) / 180 } as never);
    rotate.onDeactivate({ canceled: false } as never);
    expect(rulerUpdates.at(-1)?.angleDeg).toBe(45);

    // 4. Drawing along the top straightedge edge (y = 268..264 -> snaps cleanly onto y = 276!)
    pan.onBegin({ x: 260, y: 268 } as never);
    pan.onActivate({ x: 280, y: 264, translationX: 20, translationY: -4, velocityX: 100, velocityY: 0, pointerType: 1 } as never);
    pan.onUpdate({ x: 420, y: 270, translationX: 160, translationY: 2, velocityX: 100, velocityY: 0, pointerType: 1 } as never);
    pan.onDeactivate({ x: 520, y: 266, canceled: false, velocityX: 0, velocityY: 0, pointerType: 1 } as never);

    expect(committedStrokes).toHaveLength(1);
    const created = engine.document.elements[committedStrokes[0].id];
    expect(created.type).toBe('pen');
    expect((created.props as { brushKind?: string }).brushKind).toBe('fountain');
    // Every local y coordinate must be 0 (laser-straight along horizontal ruler top edge!)
    for (const [, py] of committedStrokes[0].points) {
      expect(Math.abs(py)).toBeLessThan(0.01);
    }
    runtime.dispose();
  });

  it('enforces stylusOnlyDraw (touch pans while stylus draws) and pixel eraser splits strokes with 1 atomic Undo', () => {
    const engine = new CanvasEngine('wave3-stylus-pixel-eraser');
    engine.transaction('Seed straight pen line', (tx) => {
      tx.create('pen', {
        id: 'line-1',
        x: 100,
        y: 200,
        points: [[0, 0], [200, 0]],
        stroke: { color: '#111827', width: 6, cap: 'round', join: 'round' },
        brushKind: 'monoline',
      });
    });

    const runtime = new CanvasRuntime(engine, { initialCamera: { x: 0, y: 0, zoom: 1 }, initialViewport: [800, 600] });
    runtime.setTool('pen');
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };

    renderTree(CanvasView({
      engine,
      stylusOnlyDraw: true,
      eraserMode: 'pixel',
      eraserRadius: 16,
      penStyle: { color: '#DC2626', width: 5, brushKind: 'marker', brushOpacity: 0.8 },
    }));
    mockState.flushEffects();

    // 1. Finger TOUCH (pointerType = 0) pans camera instead of drawing when stylusOnlyDraw = true
    const pan = mockState.getPanConfig()!;
    pan.onBegin({ x: 50, y: 50 } as never);
    pan.onActivate({ x: 70, y: 60, translationX: 20, translationY: 10, pointerType: 0 } as never);
    pan.onUpdate({ x: 110, y: 80, translationX: 60, translationY: 30, changeX: 40, changeY: 20, pointerType: 0 } as never);
    pan.onDeactivate({ x: 110, y: 80, canceled: false, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(Object.keys(engine.document.elements)).toEqual(['line-1']);
    expect(runtime.getCamera().x).toBe(40);
    expect(runtime.getCamera().y).toBe(20);

    // Reset camera to origin and draw with STYLUS (pointerType = 1) -> creates marker stroke!
    runtime.setCamera({ x: 0, y: 0, zoom: 1 });
    pan.onBegin({ x: 50, y: 50 } as never);
    pan.onActivate({ x: 70, y: 60, translationX: 20, translationY: 10, pointerType: 1, stylusData: { pressure: 0.7 } } as never);
    pan.onDeactivate({ x: 130, y: 90, canceled: false, velocityX: 0, velocityY: 0, pointerType: 1, stylusData: { pressure: 0.8 } } as never);
    expect(Object.keys(engine.document.elements)).toHaveLength(2);

    // 2. Switch to Pixel Eraser and swipe vertically through midpoint of 'line-1' (world x=200, y=170..230)
    runtime.setTool('eraser');
    renderTree(CanvasView({
      engine,
      stylusOnlyDraw: false,
      eraserMode: 'pixel',
      eraserRadius: 16,
    }));
    mockState.flushEffects();

    const eraserPan = mockState.getPanConfig()!;
    eraserPan.onBegin({ x: 200, y: 170 } as never);
    eraserPan.onActivate({ x: 200, y: 195, translationX: 0, translationY: 25, pointerType: 1 } as never);
    eraserPan.onUpdate({ x: 200, y: 215, translationX: 0, translationY: 45, pointerType: 1 } as never);
    eraserPan.onDeactivate({ x: 200, y: 230, canceled: false, velocityX: 0, velocityY: 0, pointerType: 1 } as never);

    // Original 'line-1' is replaced by 2 split sub-strokes!
    expect(engine.document.elements['line-1']).toBeUndefined();
    const splitPieces = Object.values(engine.document.elements).filter((el) => el.id.startsWith('line-1-s'));
    expect(splitPieces).toHaveLength(2);

    // Single Undo restores original uncut 'line-1' cleanly!
    engine.undo();
    expect(engine.document.elements['line-1']).toBeDefined();
    expect(Object.values(engine.document.elements).filter((el) => el.id.startsWith('line-1-s'))).toHaveLength(0);
    runtime.dispose();
  });

  it('maps justify paragraph alignment to Skia TextAlign.Justify and bridges NativeInPlaceTextEditor selection ranges', () => {
    const mockCanvas = {
      save: () => {},
      restore: () => {},
      clipRect: () => {},
    };
    paintCanvasParagraph(
      mockCanvas as never,
      {
        kind: 'text',
        at: [0, 0],
        text: 'Justified text paragraph inside Canvexa.',
        color: '#111827',
        size: 16,
        paragraph: { width: 200, height: 100, align: 'justify' },
      },
      [0, 0, 200, 100],
    );
    expect(mockState.getParagraphStyles()).toContainEqual(expect.objectContaining({ textAlign: 3 }));

    // Verify NativeInPlaceTextEditor bridges onSelectionChange -> { elementId, start, end }
    const engine = new CanvasEngine('wave3-selection-bridge');
    engine.transaction('Add text', (tx) => {
      tx.create('text', { id: 'txt-1', x: 40, y: 40, width: 200, height: 60, label: 'Hello Freeform', color: '#111827', size: 16 });
    });
    const session = engine.beginTextEdit('txt-1')!;
    const controller = createInPlaceHostController();
    const opened = controller.requestOpen({
      session,
      element: engine.scene.elements['txt-1'],
      scene: engine.scene,
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
    });
    expect(opened.ok && opened.mode === 'in-place').toBe(true);
    if (opened.ok && opened.mode === 'in-place') {
      controller.onMounted(opened.identity);
      controller.onContentReady(opened.identity);
      controller.onLayoutReady(opened.identity);
      controller.beginActivation(opened.identity);
      controller.onFocusConfirmed(opened.identity);
    }

    const selections: Array<{ elementId: string; start: number; end: number } | null> = [];
    renderTree(NativeInPlaceTextEditor({
      controller,
      session,
      onCommit: () => {},
      onCancel: () => {},
      onSelectionChange: (sel) => selections.push(sel),
    }));
    mockState.flushEffects();

    const textInputProps = mockState.getLastTextInputProps();
    expect(textInputProps).not.toBeNull();
    const onSel = textInputProps!.onSelectionChange as (e: { nativeEvent: { selection: { start: number; end: number } } }) => void;
    onSel({ nativeEvent: { selection: { start: 6, end: 14 } } });
    expect(selections).toEqual([{ elementId: 'txt-1', start: 6, end: 14 }]);
    controller.dispose();
  });
});
