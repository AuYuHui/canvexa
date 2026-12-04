import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasEngine, connectorControlHandles, connectorDecorations, connectorPath, type Rect,
} from '@canvexa/core';

const mockState = vi.hoisted(() => {
  let hoverConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let panConfig: Record<string, (...args: never[]) => unknown> | null = null;
  const pendingEffects: (() => void)[] = [];
  const pathDisposes: number[] = [];
  const builderDisposes: number[] = [];
  const drawnCircles: { x: number; y: number; r: number; color: string; style: number }[] = [];
  const drawnPaths: { color: string; style: number }[] = [];
  const drawnLines: { x0: number; y0: number; x1: number; y1: number; color: string }[] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];

  return {
    reset() {
      hoverConfig = null;
      panConfig = null;
      pendingEffects.length = 0;
      pathDisposes.length = 0;
      builderDisposes.length = 0;
      drawnCircles.length = 0;
      drawnPaths.length = 0;
      drawnLines.length = 0;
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
    setHoverConfig(cfg: Record<string, (...args: never[]) => unknown>) { hoverConfig = cfg; },
    getHoverConfig() { return hoverConfig; },
    setPanConfig(cfg: Record<string, (...args: never[]) => unknown>) { panConfig = cfg; },
    getPanConfig() { return panConfig; },
    queueEffect(fn: () => void) { pendingEffects.push(fn); },
    flushEffects() { while (pendingEffects.length) pendingEffects.shift()?.(); },
    nextState<T>(init: T | (() => T)): [T, (next: T) => void] {
      const idx = stateCursor++;
      if (!(idx in stateStore)) {
        stateStore[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      return [stateStore[idx] as T, (next: T) => { stateStore[idx] = next; }];
    },
    pathDisposes,
    builderDisposes,
    drawnCircles,
    drawnPaths,
    drawnLines,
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
  useHoverGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setHoverConfig(cfg);
    return { kind: 'hover', cfg };
  },
  usePanGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setPanConfig(cfg);
    return { kind: 'pan', cfg };
  },
  usePinchGesture: () => ({ kind: 'pinch' }),
  useRotationGesture: () => ({ kind: 'rotation' }),
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: () => ({ kind: 'tap' }),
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

vi.mock('../src/graphite-canvas.js', () => ({ GraphiteCanvas: () => null }));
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
  cursorForDragMode, resolveCanvasHoverFeedback, type CanvasCursorKind, type CanvasHoverFeedback,
} from '../src/canvas-hover-cursor.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import { cornerRadiusKnobPosition, textBoxScaleKnobPosition } from '../src/canvas-view-special-handles.js';
import { CanvasView } from '../src/canvas-view.js';
import { drawHoverFeedback } from '../src/sdk-scene-draw-chrome.js';
import { createSdkPaints } from '../src/sdk-scene-paint.js';
import {
  effectiveConnectorControlPlan, SELECTED_PORT_BADGE_OFFSET,
} from '../src/sdk-scene-query.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';
import { Skia } from 'react-native-skia';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createHoverEngine() {
  const engine = new CanvasEngine('hover-cursor-test');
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
  engine.transaction('Seed hover scene', (tx) => {
    tx.create('card-box', { id: 'card-1', x: 100, y: 120, label: 'One' });
    tx.create('card-box', { id: 'card-2', x: 380, y: 120, label: 'Two' });
    tx.connect(
      'wire-1',
      { elementId: 'card-1', portId: 'right' },
      { elementId: 'card-2', portId: 'left' },
      undefined,
      { route: 'bezier' },
    );
  });
  return engine;
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  const order = engine.scene.order;
  const idxMap = new Map(order.map((id, i) => [id, i]));
  const nodes = order.map((id) => {
    const el = engine.scene.elements[id];
    const conn = el.connection;
    return {
      id,
      elementGeneration: el.elementGeneration,
      group: false,
      parentIndex: -1,
      matrix: el.worldMatrix,
      bounds: el.bounds,
      worldBounds: el.worldBounds,
      cullBounds: el.worldBounds,
      selectionBounds: el.worldBounds ?? undefined,
      transformBounds: el.worldBounds ?? undefined,
      snapTarget: !conn ? (true as const) : undefined,
      clipChain: [],
      opacity: el.opacity ?? 1,
      clip: null,
      picture: !conn ? ({} as never) : null,
      imageParts: null,
      shape: null,
      ports: el.ports.map((p) => p.position),
      connection: conn
        ? (() => {
          const stroke = connectorPath(conn.route, conn.anchors[0], conn.anchors[1], conn.style.cornerRadius, conn.routePlan);
          return {
            ...conn,
            path: stroke,
            decorations: connectorDecorations(stroke, conn.style, conn.label),
            preparedPath: null,
            labelPicture: null,
            sourceIndex: 'elementId' in conn.source ? (idxMap.get(conn.source.elementId) ?? -1) : -1,
            targetIndex: 'elementId' in conn.target ? (idxMap.get(conn.target.elementId) ?? -1) : -1,
            visibleHandles: [true, true] as const,
            color: conn.style.color as never,
          };
        })()
        : null,
      connectionIndices: [],
      guard: !conn ? engine.captureTransform(id) : null,
      textEditable: el.textEditable,
    };
  });
  const reconnectPorts = order.flatMap((id, sceneIndex) => {
    const el = engine.scene.elements[id];
    if (el.connection) return [];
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
    drawCircle: (x: number, y: number, r: number, paint: { state: { color: string; style: number } }) => {
      mockState.drawnCircles.push({ x, y, r, color: paint.state.color, style: paint.state.style });
    },
    drawLine: (x0: number, y0: number, x1: number, y1: number, paint: { state: { color: string } }) => {
      mockState.drawnLines.push({ x0, y0, x1, y1, color: paint.state.color });
    },
    drawPath: (_path: unknown, paint: { state: { color: string; style: number } }) => {
      mockState.drawnPaths.push({ color: paint.state.color, style: paint.state.style });
    },
  };
}

describe('Canvas Hover Cursor Resolver & Visual Cues', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('resolves all active dragMode cursor kinds accurately', () => {
    const bounds: Rect = [100, 120, 140, 80];
    expect(cursorForDragMode({ kind: 'pan' }, [0, 0])?.cursor).toBe('grabbing');
    expect(cursorForDragMode({ kind: 'drag', elementId: 'card-1' }, [0, 0])?.cursor).toBe('move');
    expect(cursorForDragMode({ kind: 'pen' }, [0, 0])?.cursor).toBe('crosshair');
    expect(cursorForDragMode({ kind: 'marquee', start: [0, 0] }, [0, 0])?.cursor).toBe('crosshair');
    expect(cursorForDragMode({ kind: 'lasso' }, [0, 0])?.cursor).toBe('crosshair');
    expect(cursorForDragMode({ kind: 'eraser' }, [0, 0])?.cursor).toBe('eraser');
    expect(cursorForDragMode(null, [0, 0], true)?.cursor).toBe('rotate');
    expect(cursorForDragMode({
      kind: 'transform',
      gesture: { kind: 'resize', start: [100, 120], corner: [100, 120], pivot: [240, 200] },
      bounds,
      ids: ['card-1'],
    }, [90, 110])?.cursor).toBe('nwse-resize');
    expect(cursorForDragMode({
      kind: 'transform',
      gesture: { kind: 'resize', start: [240, 120], corner: [240, 120], pivot: [100, 200] },
      bounds,
      ids: ['card-1'],
    }, [250, 110])?.cursor).toBe('nesw-resize');
    expect(cursorForDragMode({
      kind: 'transform',
      gesture: { kind: 'resize', start: [240, 160], corner: [240, 160], pivot: [100, 160], axis: 'x' },
      bounds,
      ids: ['card-1'],
    }, [260, 160])?.cursor).toBe('ew-resize');
    expect(cursorForDragMode({
      kind: 'transform',
      gesture: { kind: 'resize', start: [170, 200], corner: [170, 200], pivot: [170, 120], axis: 'y' },
      bounds,
      ids: ['card-1'],
    }, [170, 220])?.cursor).toBe('ns-resize');
    expect(cursorForDragMode({
      kind: 'transform',
      gesture: { kind: 'rotate', start: [260, 220], pivot: [170, 160] },
      bounds,
      ids: ['card-1'],
    }, [260, 200])?.cursor).toBe('rotate');
  });

  it('resolves all idle hover targets: tools, corners, edges, rotate halo, green knobs, ports, connector handles, elements, and empty canvas', () => {
    const engine = createHoverEngine();
    const scene = makeFakeSdkScene(engine);
    const bounds: Rect = [100, 120, 140, 80];
    const baseFrame: SdkRenderFrame = {
      scene, moved: [], movedIndices: [], delta: [0, 0], dragActive: false, selectedConnection: null,
      showPorts: 'selected', selectionStyle: 'freeform', showRotationHandle: false, selectionEdgeHandles: true,
      selectedElements: { 'card-1': true }, transformBox: bounds, reconnect: null, zoom: 1, revision: 1,
    };
    const baseInput = {
      content: baseFrame,
      zoom: 1,
      activeTool: 'select',
      dragMode: null,
      selectedIds: ['card-1'],
      cropElementId: null,
      enableConnectorControls: true,
      selectionStyle: 'freeform' as const,
      showRotationHandle: false,
      elementHandleModes: {},
      cornerRadiusInfo: null,
      cornerRadiusPreview: null,
      penWidth: 4,
    };

    // Tool cursors
    expect(resolveCanvasHoverFeedback({ ...baseInput, activeTool: 'pan', world: [0, 0] }).cursor).toBe('grab');
    expect(resolveCanvasHoverFeedback({ ...baseInput, activeTool: 'pen', world: [0, 0] })).toMatchObject({ cursor: 'crosshair', penWidth: 4 });
    expect(resolveCanvasHoverFeedback({ ...baseInput, activeTool: 'eraser', world: [0, 0] }).cursor).toBe('eraser');
    expect(resolveCanvasHoverFeedback({ ...baseInput, activeTool: 'lasso', world: [0, 0] }).cursor).toBe('crosshair');

    // 4 Corners
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [100, 120] })).toMatchObject({ cursor: 'nwse-resize', targetKind: 'corner', cornerIndex: 0 });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [240, 120] })).toMatchObject({ cursor: 'nesw-resize', targetKind: 'corner', cornerIndex: 1 });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [240, 200] })).toMatchObject({ cursor: 'nwse-resize', targetKind: 'corner', cornerIndex: 2 });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [100, 200] })).toMatchObject({ cursor: 'nesw-resize', targetKind: 'corner', cornerIndex: 3 });

    // 4 Edges
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [170, 120] })).toMatchObject({ cursor: 'ns-resize', targetKind: 'edge', edgeAxis: 'y' });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [240, 160] })).toMatchObject({ cursor: 'ew-resize', targetKind: 'edge', edgeAxis: 'x' });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [170, 200] })).toMatchObject({ cursor: 'ns-resize', targetKind: 'edge', edgeAxis: 'y' });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [100, 160] })).toMatchObject({ cursor: 'ew-resize', targetKind: 'edge', edgeAxis: 'x' });

    // Outer-corner rotation halo (26dp outside BR corner)
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [259, 219] })).toMatchObject({ cursor: 'rotate', targetKind: 'rotate-halo', cornerIndex: 2 });

    // Offset connector arrow badge (22dp outside right port [240, 160] -> [262, 160])
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [240 + SELECTED_PORT_BADGE_OFFSET, 160] }))
      .toMatchObject({ cursor: 'crosshair', targetKind: 'connector-port' });

    // Rounded-rect green corner-radius knob
    const crKnob = cornerRadiusKnobPosition(bounds, 24, 1);
    expect(resolveCanvasHoverFeedback({
      ...baseInput,
      world: crKnob,
      elementHandleModes: { 'card-1': 'rounded-rect' },
      cornerRadiusInfo: { elementId: 'card-1', radius: 24, maxRadius: 40 },
    })).toMatchObject({ cursor: 'ew-resize', targetKind: 'corner-radius' });

    // TextBox green bottom-right scale knob
    const tbKnob = textBoxScaleKnobPosition(bounds);
    expect(resolveCanvasHoverFeedback({
      ...baseInput,
      world: tbKnob,
      elementHandleModes: { 'card-1': 'textbox' },
    })).toMatchObject({ cursor: 'nwse-resize', targetKind: 'textbox-scale' });

    // Selected connector green midpoint bend handle & blue endpoint handle
    const wireConn = scene.nodes.find((n) => n.id === 'wire-1')!.connection!;
    const midWorld = connectorControlHandles({ ...wireConn, routePlan: effectiveConnectorControlPlan(wireConn) })[0]!.world;
    const connFrame: SdkRenderFrame = {
      ...baseFrame, selectedConnection: 'wire-1', selectedElements: { 'wire-1': true }, transformBox: undefined,
    };
    expect(resolveCanvasHoverFeedback({ ...baseInput, content: connFrame, selectedIds: ['wire-1'], world: midWorld }))
      .toMatchObject({ cursor: 'move', targetKind: 'connector-bend' });
    expect(resolveCanvasHoverFeedback({ ...baseInput, content: connFrame, selectedIds: ['wire-1'], world: wireConn.anchors[0].position }))
      .toMatchObject({ cursor: 'pointer', targetKind: 'connector-handle' });

    // Element interior vs empty canvas
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [170, 160] })).toMatchObject({ cursor: 'move', targetKind: 'element' });
    expect(resolveCanvasHoverFeedback({ ...baseInput, world: [20, 20] })).toMatchObject({ cursor: 'default', targetKind: 'none' });
  });

  it('deduplicates onCursorChange events via useHoverGesture in CanvasView and resets on hover leave', () => {
    const engine = createHoverEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    runtime.select(['card-1']);
    activeContext = {
      engine, runtime, getUiBridge: () => null, registerUiBridge: () => {}, subscribeUiBridge: () => () => {},
    };
    const cursors: CanvasCursorKind[] = [];
    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showPorts: 'selected',
      onCursorChange: (c) => cursors.push(c),
    }));
    mockState.flushEffects();

    const hover = mockState.getHoverConfig()!;
    // Move over BR corner twice -> emits 'nwse-resize' ONLY ONCE (deduplicated!).
    hover.onUpdate({ x: 240, y: 200 } as never);
    hover.onUpdate({ x: 241, y: 201 } as never);
    // Move into outer-corner rotate halo -> emits 'rotate'.
    hover.onUpdate({ x: 259, y: 219 } as never);
    // Move into element center -> emits 'move'.
    hover.onUpdate({ x: 170, y: 160 } as never);
    // Hover leave -> resets to 'default'.
    hover.onDeactivate({} as never);

    expect(cursors).toEqual(['nwse-resize', 'rotate', 'move', 'default']);
    runtime.dispose();
  });

  it('renders 2-pass macOS/Figma Skia vector cursors when renderCustomCursor=true and suppresses custom cursor when false (0 leaks)', () => {
    const canvas = makeFakeCanvas();
    const paints = createSdkPaints(Skia);
    const customSamples: readonly CanvasHoverFeedback[] = [
      { cursor: 'nwse-resize', worldPoint: [240, 200], targetKind: 'corner', targetPoint: [240, 200], cornerIndex: 2 },
      { cursor: 'nesw-resize', worldPoint: [240, 120], targetKind: 'corner', targetPoint: [240, 120], cornerIndex: 1 },
      { cursor: 'ew-resize', worldPoint: [120, 130], targetKind: 'corner-radius', targetPoint: [120, 130] },
      { cursor: 'ns-resize', worldPoint: [170, 200], targetKind: 'edge', targetPoint: [170, 200], edgeAxis: 'y' },
      { cursor: 'rotate', worldPoint: [260, 220], targetKind: 'rotate-halo', targetPoint: [240, 200], cornerIndex: 2 },
      { cursor: 'rotate', worldPoint: [80, 100], targetKind: 'rotate-halo', targetPoint: [100, 120], cornerIndex: 0 },
      { cursor: 'crosshair', worldPoint: [160, 160], targetKind: 'none', penWidth: 4 },
      { cursor: 'eraser', worldPoint: [150, 150], targetKind: 'none' },
    ];
    for (const fb of customSamples) {
      drawHoverFeedback(canvas as never, fb, 1, paints.handlePaint, true);
    }
    // 6 closed polygon cursors (4 resize + 2 rotate) x 3 passes (shadow + white outline + dark fill) = 18 drawPath calls
    expect(mockState.drawnPaths.length).toBe(18);
    expect(mockState.drawnPaths.some((p) => p.color === '#FFFFFF')).toBe(true);
    expect(mockState.drawnPaths.some((p) => p.color === '#111827')).toBe(true);
    expect(mockState.pathDisposes.length).toBe(6);
    expect(mockState.builderDisposes.length).toBe(6);
    // Crosshair draws 4 white halo + 4 dark arms = 8 lines
    expect(mockState.drawnLines.length).toBe(8);
    // 4 handle halos + 1 pen dot + 2 eraser ring passes = 7 circles
    expect(mockState.drawnCircles.length).toBe(7);

    // When renderCustomCursor=false (e.g. Android native PointerIcon), rotate-halo draws NO awkward blue arc!
    mockState.reset();
    drawHoverFeedback(canvas as never, {
      cursor: 'rotate', worldPoint: [260, 220], targetKind: 'rotate-halo', targetPoint: [240, 200], cornerIndex: 2,
    }, 1, paints.handlePaint, false);
    expect(mockState.drawnPaths.length).toBe(0);
    expect(mockState.drawnLines.length).toBe(0);
    expect(mockState.drawnCircles.length).toBe(0);
  });
});
