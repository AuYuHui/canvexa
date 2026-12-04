import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasEngine, commitCanvasConnectorControl, connectorControlHandles, connectorDecorations,
  connectorPath, createSmartSnap, resolveConnectorMarkers,
  type ConnectorMarker, type Rect, type StrokePath,
} from '@canvexa/core';

const mockState = vi.hoisted(() => {
  const sharedValues: { value: unknown }[] = [];
  let tapConfig: Record<string, (...args: never[]) => unknown> | null = null;
  let lastNativeEditorProps: Record<string, unknown> | null = null;
  const pendingEffects: (() => void)[] = [];
  const dashDisposes: number[] = [];
  const pathDisposes: number[] = [];
  const builderDisposes: number[] = [];
  const drawnColors: string[] = [];
  const drawnCircles: { x: number; y: number; r: number; color: string; style: number }[] = [];
  const drawnPaths: { color: string; style: number }[] = [];
  const drawnLines: { x0: number; y0: number; x1: number; y1: number; color: string }[] = [];
  const dashEffectsMade: number[][] = [];
  let stateCursor = 0;
  let stateStore: unknown[] = [];

  return {
    reset() {
      sharedValues.length = 0;
      tapConfig = null;
      lastNativeEditorProps = null;
      pendingEffects.length = 0;
      dashDisposes.length = 0;
      pathDisposes.length = 0;
      builderDisposes.length = 0;
      drawnColors.length = 0;
      drawnCircles.length = 0;
      drawnPaths.length = 0;
      drawnLines.length = 0;
      dashEffectsMade.length = 0;
      stateCursor = 0;
      stateStore = [];
    },
    addSharedValue<T>(initial: T) {
      const box = { value: initial };
      sharedValues.push(box);
      return {
        get: () => box.value as T,
        set: (next: T) => { box.value = next; },
        get value() { return box.value as T; },
        set value(next: T) { box.value = next; },
      };
    },
    setTapConfig(cfg: Record<string, (...args: never[]) => unknown>) { tapConfig = cfg; },
    getTapConfig() { return tapConfig; },
    setLastNativeEditorProps(props: Record<string, unknown>) { lastNativeEditorProps = props; },
    getLastNativeEditorProps() { return lastNativeEditorProps; },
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
    drawnColors,
    drawnCircles,
    drawnPaths,
    drawnLines,
    dashEffectsMade,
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
  usePanGesture: (cfg: Record<string, unknown>) => ({ kind: 'pan', cfg }),
  usePinchGesture: () => ({ kind: 'pinch' }),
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
      MakeDash: (intervals: number[]) => {
        mockState.dashEffectsMade.push(intervals);
        return {
          dispose: () => { mockState.dashDisposes.push(1); },
        };
      },
    },
    PathBuilder: {
      Make: () => ({
        moveTo: () => {},
        lineTo: () => {},
        quadTo: () => {},
        cubicTo: () => {},
        close: () => {},
        detach: () => ({
          dispose: () => { mockState.pathDisposes.push(1); },
        }),
        dispose: () => { mockState.builderDisposes.push(1); },
      }),
    },
    Paint: () => {
      const makePaint = () => {
        const state = { color: '#000000', style: 1, strokeWidth: 1, effect: null as unknown };
        const p = {
          state,
          setAntiAlias: () => {},
          setColor: (c: string) => { state.color = c; mockState.drawnColors.push(c); },
          setStyle: (s: number) => { state.style = s; },
          setStrokeCap: () => {},
          setStrokeJoin: () => {},
          setStrokeWidth: (w: number) => { state.strokeWidth = w; },
          setAlphaf: () => {},
          setBlendMode: () => {},
          setPathEffect: (e: unknown) => { state.effect = e; },
          dispose: () => {},
          copy: () => makePaint(),
        };
        return p;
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

import { computeAnchoredOverlayPosition } from '../src/canvas-anchored-overlay.js';
import { CanvasRuntime } from '../src/canvas-runtime.js';
import {
  buildEngineGraphiteFrame, resolveConnectorControls, sampleCanvasConnectorControl,
  tryBeginConnect, tryBeginConnectorControl,
} from '../src/canvas-view-edit-tools.js';
import { CanvasView } from '../src/canvas-view.js';
import { createInPlaceHostController, NativeInPlaceTextEditor } from '../src/native-inplace-editor.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import { drawConnectorMarkers } from '../src/sdk-scene-draw-chrome.js';
import {
  effectiveConnectorControlPlan, SELECTED_PORT_BADGE_OFFSET, selectedPortBadgeCenter,
} from '../src/sdk-scene-query.js';
import { createSdkPaints } from '../src/sdk-scene-paint.js';
import {
  beginSelectionTransform, selectionMatrix, solveSelectionTransform,
} from '../src/sdk-selection-transform.js';
import type { SdkRenderFrame, SdkScene } from '../src/sdk-scene-types.js';
import { Skia } from 'react-native-skia';

let activeContext: {
  engine: CanvasEngine;
  runtime: CanvasRuntime;
  getUiBridge: () => null;
  registerUiBridge: () => void;
  subscribeUiBridge: () => () => void;
} | null = null;

function createBoardEngine() {
  const engine = new CanvasEngine('freeform-sdk-test');
  engine.register<{ readonly label: string }>({
    type: 'board-box',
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
    textProp: 'label',
  });
  engine.transaction('Seed board', (tx) => {
    tx.create('board-box', { id: 'a', x: 40, y: 80, label: 'A' });
    tx.create('board-box', { id: 'b', x: 360, y: 80, label: 'B' });
    tx.connect(
      'wire-bezier',
      { elementId: 'a', portId: 'right' },
      { elementId: 'b', portId: 'left' },
      undefined,
      {
        route: 'bezier',
        label: 'Flow',
        style: {
          color: '#2563EB',
          width: 3,
          dash: [8, 6],
          startMarker: 'dot',
          endMarker: 'barbed-arrow',
          labelBackground: '#EFF6FF',
          labelColor: '#1D4ED8',
        },
      },
    );
    tx.connect(
      'wire-smooth',
      { elementId: 'a', portId: 'bottom' },
      { elementId: 'b', portId: 'bottom' },
      undefined,
      { route: 'smoothstep' },
    );
    tx.connect(
      'wire-straight',
      { elementId: 'a', portId: 'top' },
      { elementId: 'b', portId: 'top' },
      undefined,
      { route: 'straight' },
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
      bounds: el.localBounds,
      worldBounds: el.worldBounds,
      cullBounds: el.worldBounds,
      selectionBounds: el.worldBounds ?? undefined,
      transformBounds: el.worldBounds ?? undefined,
      snapTarget: !conn ? (true as const) : undefined,
      clipChain: [],
      opacity: el.opacity ?? 1,
      clip: null,
      picture: null,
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
    drawImageRectOptions: () => {},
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

describe('Whiteboard SDK Alignment: Core connectors, markers, and bendable builtin routes', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('resolves all 7 ConnectorMarker variants and falls back cleanly to legacy arrowheads', () => {
    expect(resolveConnectorMarkers({ color: '#000', width: 2, cornerRadius: 0, arrowheads: 'none' }))
      .toEqual(['none', 'none']);
    expect(resolveConnectorMarkers({ color: '#000', width: 2, cornerRadius: 0, arrowheads: 'source' }))
      .toEqual(['open-arrow', 'none']);
    expect(resolveConnectorMarkers({ color: '#000', width: 2, cornerRadius: 0, arrowheads: 'target' }))
      .toEqual(['none', 'open-arrow']);
    expect(resolveConnectorMarkers({ color: '#000', width: 2, cornerRadius: 0, arrowheads: 'both' }))
      .toEqual(['open-arrow', 'open-arrow']);
    expect(resolveConnectorMarkers({
      color: '#000', width: 2, cornerRadius: 0, arrowheads: 'both',
      startMarker: 'open-dot', endMarker: 'barbed-arrow',
    })).toEqual(['open-dot', 'barbed-arrow']);
    expect(resolveConnectorMarkers({
      color: '#000', width: 2, cornerRadius: 0, arrowheads: 'both',
      startMarker: 'none', endMarker: 'bar',
    })).toEqual(['none', 'bar']);
  });

  it('validates & renders custom dash, markers, and labelBackground/labelColor on connectors', () => {
    const engine = createBoardEngine();
    const wire = engine.scene.elements['wire-bezier'];
    expect(wire.connection?.style.dash).toEqual([8, 6]);
    expect(wire.connection?.style.startMarker).toBe('dot');
    expect(wire.connection?.style.endMarker).toBe('barbed-arrow');
    expect(wire.connection?.style.labelBackground).toBe('#EFF6FF');
    expect(wire.connection?.style.labelColor).toBe('#1D4ED8');
    const pillRect = wire.draw.find((d) => d.kind === 'rect');
    const pillText = wire.draw.find((d) => d.kind === 'text');
    expect(pillRect && pillRect.kind === 'rect' ? pillRect.fill : null).toBe('#EFF6FF');
    expect(pillText && pillText.kind === 'text' ? pillText.color : null).toBe('#1D4ED8');
  });

  it('synthesizes midpoint bend controls for bezier & smoothstep and commits + undoes routeControls', () => {
    const engine = createBoardEngine();
    const scene = makeFakeSdkScene(engine);

    expect(resolveConnectorControls(scene, 'wire-bezier', true, undefined, false)).toEqual({ id: 'wire-bezier' });
    expect(resolveConnectorControls(scene, 'wire-smooth', true, undefined, false)).toEqual({ id: 'wire-smooth' });
    expect(resolveConnectorControls(scene, 'wire-straight', true, undefined, false)).toBeUndefined();

    const bezierConn = scene.nodes.find((n) => n.id === 'wire-bezier')!.connection!;
    const defaultPlan = effectiveConnectorControlPlan(bezierConn);
    expect(defaultPlan).toEqual({ kind: 'quadratic', controls: [[0.5, 0]] });
    const midpoint = connectorControlHandles({ ...bezierConn, routePlan: defaultPlan })[0]!.world;

    const drag = tryBeginConnectorControl(scene, 'wire-bezier', true, midpoint, 1);
    expect(drag?.handleIndex).toBe(0);

    const bentTarget: readonly [number, number] = [midpoint[0], midpoint[1] - 48];
    const preview = sampleCanvasConnectorControl(scene, drag!, bentTarget);
    expect(preview).not.toBeNull();
    expect(preview!.offset).toBeGreaterThan(20);
    expect(preview!.routePlan.kind).toBe('quadratic');

    const commit = commitCanvasConnectorControl(engine, {
      id: drag!.id,
      elementGeneration: drag!.elementGeneration,
      base: drag!.stamp,
      index: drag!.handleIndex,
      world: bentTarget,
    });
    expect(commit).not.toBeNull();
    expect(engine.scene.elements['wire-bezier'].connection?.routePlan?.kind).toBe('quadratic');
    expect(engine.scene.elements['wire-bezier'].connection?.routePlan?.controls[0][1]).toBeLessThan(0);

    // Undo cleanly reverts routeControls back to default bezier.
    engine.undo();
    expect(engine.scene.elements['wire-bezier'].connection?.routePlan).toBeUndefined();

    // Smoothstep also bends and commits cleanly.
    const smoothScene = makeFakeSdkScene(engine);
    const smoothConn = smoothScene.nodes.find((n) => n.id === 'wire-smooth')!.connection!;
    const smoothMid = connectorControlHandles({
      ...smoothConn,
      routePlan: effectiveConnectorControlPlan(smoothConn),
    })[0]!.world;
    const smoothDrag = tryBeginConnectorControl(smoothScene, 'wire-smooth', true, smoothMid, 1);
    expect(smoothDrag?.handleIndex).toBe(0);
    const smoothCommit = commitCanvasConnectorControl(engine, {
      id: smoothDrag!.id,
      elementGeneration: smoothDrag!.elementGeneration,
      base: smoothDrag!.stamp,
      index: smoothDrag!.handleIndex,
      world: [smoothMid[0], smoothMid[1] + 40],
    });
    expect(smoothCommit).not.toBeNull();
    expect(engine.scene.elements['wire-smooth'].connection?.routePlan?.kind).toBe('polyline');
  });
});

describe('Whiteboard SDK Alignment: 8-dot single-axis resize handles and offset arrow port badges', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('supports 8-dot handles (4 corners + 4 single-axis edges) and optional rotation handle suppression', () => {
    const bounds: Rect = [100, 200, 200, 100];
    // Rotation handle is suppressed when showRotationHandle: false.
    expect(beginSelectionTransform(bounds, [200, 172], 1, undefined, 'transform', {
      showRotationHandle: false, edgeHandles: true,
    })).toBeNull();
    // Rotation handle still activates when showRotationHandle is true (classic default).
    expect(beginSelectionTransform(bounds, [200, 172], 1, undefined, 'transform', {
      showRotationHandle: true, edgeHandles: false,
    })?.kind).toBe('rotate');

    // East edge midpoint [300, 250] -> horizontal-only resize with pivot [100, 250].
    const east = beginSelectionTransform(bounds, [300, 250], 1, undefined, 'transform', {
      showRotationHandle: false, edgeHandles: true,
    });
    expect(east?.kind).toBe('resize');
    expect(east?.axis).toBe('x');
    expect(east?.pivot).toEqual([100, 250]);
    const eastMatrix = selectionMatrix(east!, [350, 290]);
    expect(eastMatrix[0]).toBeCloseTo(1.25, 5);
    expect(eastMatrix[3]).toBe(1);

    // South edge midpoint [200, 300] -> vertical-only resize with pivot [200, 200].
    const south = beginSelectionTransform(bounds, [200, 300], 1, undefined, 'transform', {
      showRotationHandle: false, edgeHandles: true,
    });
    expect(south?.kind).toBe('resize');
    expect(south?.axis).toBe('y');
    expect(south?.pivot).toEqual([200, 200]);
    const southMatrix = selectionMatrix(south!, [240, 350]);
    expect(southMatrix[0]).toBe(1);
    expect(southMatrix[3]).toBeCloseTo(1.5, 5);

    // Snapping during single-axis resize only snaps the active axis.
    const snap = createSmartSnap([[400, 200, 50, 100]]);
    const snapped = solveSelectionTransform(east!, [398, 280], bounds, 1, snap);
    expect(snapped.matrix[0]).toBeCloseTo(1.5, 5);
    expect(snapped.matrix[3]).toBe(1);
    expect(snapped.guides?.[0]).toBe(400);
    expect(snapped.guides?.[1]).toBeNull();
  });

  it('sets selectionEdgeHandles only for single-selection in freeform mode and offsets port badges cleanly', () => {
    const engine = createBoardEngine();
    const scene = makeFakeSdkScene(engine);

    const singleFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 },
      current: scene,
      bootstrap: scene,
      ids: ['a'],
      viewport: [800, 600],
      dragQueue: { sequence: 0, sent: false, items: [], guard: null, offset: [0, 0] },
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
    expect(singleFrame.content.selectionEdgeHandles).toBe(true);
    expect(singleFrame.content.showPorts).toBe('selected');

    // Edge midpoint of box 'a' (right port at [180, 120]):
    // Dragging directly on [180, 120] does NOT hijack into connect mode (leaves edge resize dot free!).
    expect(tryBeginConnect(singleFrame.content, [180, 120], 1)).toBeNull();

    // Dragging on offset arrow badge at [180 + 22, 120] = [202, 120] starts connect anchored at [180, 120]!
    const badgePos = selectedPortBadgeCenter([180, 120], [1, 0], 1);
    expect(badgePos).toEqual([180 + SELECTED_PORT_BADGE_OFFSET, 120]);
    const connectStart = tryBeginConnect(singleFrame.content, badgePos, 1);
    expect(connectStart).not.toBeNull();
    expect(connectStart!.preview.source.endpoint).toEqual({ elementId: 'a', portId: 'right' });
    expect(connectStart!.preview.source.anchor.position).toEqual([180, 120]);

    // Multi-selection disables edge handles and offset port connect.
    const multiFrame = buildEngineGraphiteFrame({
      pose: { x: 0, y: 0, zoom: 1 },
      current: scene,
      bootstrap: scene,
      ids: ['a', 'b'],
      viewport: [800, 600],
      dragQueue: { sequence: 0, sent: false, items: [], guard: null, offset: [0, 0] },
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
    expect(multiFrame.content.selectionEdgeHandles).toBe(false);
    expect(tryBeginConnect(multiFrame.content, badgePos, 1)).toBeNull();
  });

  it('draws 8-dot freeform handles, offset arrow badges, dashed strokes, all 7 markers, and green midpoint dot with 0 leaks', () => {
    const engine = createBoardEngine();
    const scene = makeFakeSdkScene(engine);
    const canvas = makeFakeCanvas();
    const paints = createSdkPaints(Skia);

    // 1. Selected box 'a' in freeform mode -> 8 blue dots + 4 offset arrow badges.
    const frameNode: SdkRenderFrame = {
      scene,
      moved: [],
      movedIndices: [],
      delta: [0, 0],
      dragActive: false,
      selectedConnection: null,
      showPorts: 'selected',
      selectionStyle: 'freeform',
      showRotationHandle: false,
      selectionEdgeHandles: true,
      selectedElements: { a: true },
      transformBox: [40, 80, 140, 80],
      reconnect: null,
      zoom: 1,
      revision: 1,
    };
    drawSdkScene(canvas as never, frameNode, false, paints);
    const blueDots = mockState.drawnCircles.filter((c) => c.color === '#007AFF');
    expect(blueDots.length).toBe(8);
    expect(mockState.dashEffectsMade).toEqual([[8, 6]]);
    expect(mockState.dashDisposes.length).toBe(1);
    expect(mockState.pathDisposes.length).toBe(mockState.builderDisposes.length);

    // 2. Selected bendable bezier connector -> BOTH 2 blue endpoint dots AND 1 green midpoint dot (#34C759)!
    mockState.reset();
    const frameConn: SdkRenderFrame = {
      scene,
      moved: [],
      movedIndices: [],
      delta: [0, 0],
      dragActive: false,
      selectedConnection: 'wire-bezier',
      showPorts: false,
      selectionStyle: 'freeform',
      showRotationHandle: false,
      selectedElements: { 'wire-bezier': true },
      connectorControls: { id: 'wire-bezier' },
      reconnect: null,
      zoom: 1,
      revision: 2,
    };
    drawSdkScene(canvas as never, frameConn, false, paints);
    const greenBendDots = mockState.drawnCircles.filter((c) => c.color === '#34C759');
    const blueEndDots = mockState.drawnCircles.filter((c) => c.color === '#007AFF');
    expect(greenBendDots.length).toBe(1);
    expect(blueEndDots.length).toBe(2);

    // 3. Exercise every single ConnectorMarker variant directly with zero leaked paths/builders.
    mockState.reset();
    const allMarkers: readonly ConnectorMarker[] = [
      'none', 'arrow', 'open-arrow', 'barbed-arrow', 'dot', 'open-dot', 'bar',
    ];
    const sampleStroke: StrokePath = { from: [0, 0], segments: [{ kind: 'line', to: [120, 0] }] };
    for (const marker of allMarkers) {
      drawConnectorMarkers(
        canvas as never,
        paints.linePaint,
        sampleStroke,
        { color: '#111827', width: 2, cornerRadius: 0, arrowheads: 'none', startMarker: marker, endMarker: marker },
        [],
        '#111827' as never,
      );
    }
    expect(mockState.drawnPaths.length).toBe(4); // 2 x 'arrow' + 2 x 'barbed-arrow'
    expect(mockState.pathDisposes.length).toBe(4);
    expect(mockState.builderDisposes.length).toBe(4);
  });
});

describe('Whiteboard SDK Alignment: CanvasAnchoredOverlay, onConnectorDoubleTap, and borderless in-place editor', () => {
  beforeEach(() => { mockState.reset(); activeContext = null; });

  it('positions CanvasAnchoredOverlay above bounds, flips below near top edge, and clamps inside viewport', () => {
    const viewport: readonly [number, number] = [390, 844];
    const barSize: readonly [number, number] = [240, 44];
    const camera = { x: 0, y: 0, zoom: 1 };

    // Normal mid-screen element -> placed centered above with 16dp clearance.
    const above = computeAnchoredOverlayPosition([100, 300, 160, 120], camera, viewport, barSize, 16, 64);
    expect(above).toEqual({ x: 60, y: 240, placement: 'above' });

    // Near top edge (screenTop = 80, above = 80 - 16 - 44 = 20 < 64) -> flips below at 80 + 100 + 16 = 196.
    const below = computeAnchoredOverlayPosition([100, 80, 160, 100], camera, viewport, barSize, 16, 64);
    expect(below).toEqual({ x: 60, y: 196, placement: 'below' });

    // Far left edge -> clamped to 12dp margin.
    const leftClamped = computeAnchoredOverlayPosition([-40, 300, 80, 80], camera, viewport, barSize);
    expect(leftClamped?.x).toBe(12);

    // Far right edge -> clamped to vw - width - 12 = 138.
    const rightClamped = computeAnchoredOverlayPosition([360, 300, 80, 80], camera, viewport, barSize);
    expect(rightClamped?.x).toBe(390 - 240 - 12);

    // Null bounds or empty viewport -> null.
    expect(computeAnchoredOverlayPosition(null, camera, viewport, barSize)).toBeNull();
    expect(computeAnchoredOverlayPosition([0, 0, 100, 100], camera, [0, 0], barSize)).toBeNull();
  });

  it('fires onConnectorDoubleTap on rapid 2nd tap of a connector without opening text editor', () => {
    const engine = createBoardEngine();
    const runtime = new CanvasRuntime(engine, {
      initialCamera: { x: 0, y: 0, zoom: 1 },
      initialViewport: [800, 600],
    });
    activeContext = {
      engine,
      runtime,
      getUiBridge: () => null,
      registerUiBridge: () => {},
      subscribeUiBridge: () => () => {},
    };
    const onConnectorDoubleTap = vi.fn();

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

    mountElement(CanvasView({
      engine,
      selectionStyle: 'freeform',
      showPorts: 'selected',
      onConnectorDoubleTap,
    }));
    mockState.flushEffects();

    // Hit midpoint of wire-straight: from [110, 80] to [430, 80] -> [270, 80].
    const tap = mockState.getTapConfig()!;
    tap.onDeactivate({ x: 270, y: 80, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['wire-straight']);
    expect(onConnectorDoubleTap).not.toHaveBeenCalled();

    tap.onDeactivate({ x: 271, y: 80, canceled: false } as never);
    expect(onConnectorDoubleTap).toHaveBeenCalledTimes(1);
    expect(onConnectorDoubleTap).toHaveBeenCalledWith('wire-straight');
    expect(runtime.getEditing().active).toBe(false);
    runtime.dispose();
  });

  it('renders NativeInPlaceTextEditor with borderWidth 0 and transparent border when borderless=true', () => {
    const engine = createBoardEngine();
    engine.transaction('Add text', (tx) => {
      tx.create('text', { id: 't1', x: 40, y: 80, width: 140, height: 80, label: 'Hello' });
    });
    const controller = createInPlaceHostController();
    const session = engine.beginTextEdit('t1')!;
    controller.requestOpen({
      elementId: 't1',
      session,
      element: engine.scene.elements.t1,
      scene: engine.scene,
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
      multiline: true,
      allowMultilineInPlace: true,
    });

    const element = NativeInPlaceTextEditor({
      controller,
      session,
      multiline: true,
      borderless: true,
      coverColor: '#FCE272',
      textColor: '#3B2800',
      borderColor: '#2563EB',
      onCommit: () => {},
      onCancel: () => {},
    });
    expect(element).not.toBeNull();
    const styleArr = (element as ReturnType<typeof createElement> & { props: { style: Record<string, unknown>[] } }).props.style;
    const dynamicStyle = styleArr[styleArr.length - 1];
    expect(dynamicStyle.borderWidth).toBe(0);
    expect(dynamicStyle.borderColor).toBe('transparent');
    expect(dynamicStyle.backgroundColor).toBe('#FCE272');
    controller.dispose();
  });
});
