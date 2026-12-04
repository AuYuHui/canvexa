import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendPenSample, beginCameraInertia, beginPenDraft, CanvasEngine,
  type CameraPose, type PenDraft, type Point,
} from '@canvexa/core';

const { mockState } = vi.hoisted(() => {
  type Callback = (...args: never[]) => unknown;
  const sharedValues: { value: unknown; get: () => unknown; set: (v: unknown) => void }[] = [];
  const effects: (() => void | (() => void))[] = [];
  const cleanups: (() => void)[] = [];
  let panConfig: Record<string, Callback> | null = null;
  let pinchConfig: Record<string, Callback> | null = null;
  const tapConfigs: Record<string, Callback>[] = [];
  let frameCb: ((info: { timestamp: number }) => void) | null = null;
  let derivedFrame: (() => unknown) | null = null;
  let reducedMotion = false;
  let mockScene: unknown = null;

  return {
    mockState: {
      reset() {
        sharedValues.length = 0;
        effects.length = 0;
        cleanups.length = 0;
        panConfig = null;
        pinchConfig = null;
        tapConfigs.length = 0;
        frameCb = null;
        derivedFrame = null;
        reducedMotion = false;
        mockScene = null;
      },
      setReducedMotion(v: boolean) { reducedMotion = v; },
      getReducedMotion: () => reducedMotion,
      setMockScene(scene: unknown) { mockScene = scene; },
      getMockScene: () => mockScene,
      addSharedValue<T>(initial: T) {
        const box = {
          value: initial as unknown,
          get() { return box.value; },
          set(v: unknown) { box.value = v; },
        };
        sharedValues.push(box);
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
      setPinchConfig(cfg: Record<string, Callback>) { pinchConfig = cfg; },
      getPinchConfig: () => pinchConfig,
      addTapConfig(cfg: Record<string, Callback>) { tapConfigs.push(cfg); },
      getTapConfigs: () => tapConfigs,
      setFrameCallback(fn: (info: { timestamp: number }) => void) { frameCb = fn; },
      getFrameCallback: () => frameCb,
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
  usePinchGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.setPinchConfig(cfg);
    return { kind: 'pinch', cfg };
  },
  useSimultaneousGestures: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
  useTapGesture: (cfg: Record<string, (...args: never[]) => unknown>) => {
    mockState.addTapConfig(cfg);
    return { kind: 'tap', cfg };
  },
}));

vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  useDerivedValue: <T,>(fn: () => T) => {
    mockState.setDerivedFrame(fn);
    return { get: fn, set: () => {} };
  },
  useFrameCallback: (fn: (info: { timestamp: number }) => void) => {
    mockState.setFrameCallback(fn);
  },
  useReducedMotion: () => mockState.getReducedMotion(),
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

vi.mock('../src/graphite-canvas.js', () => ({
  GraphiteCanvas: () => null,
}));

import * as ReactMock from 'react';
import type { CanvasContextValue } from '../src/canvas-provider.js';
import { createCanvasRuntime } from '../src/canvas-runtime.js';
import { CanvasView } from '../src/canvas-view.js';
import {
  buildPenPreview, collectPenElementIds, commitErasePenIds, commitPenDraft, DEFAULT_PEN_STYLE,
  resolvePenPressure, stepCameraMotion,
} from '../src/canvas-view-tools.js';
import { useSelection } from '../src/hooks.js';
import { CanvasResourceLedger } from '../src/resource-ledger.js';
import type { SdkScene } from '../src/sdk-scene.js';

function createSeededEngine() {
  const engine = new CanvasEngine('boards-sdk-test');
  engine.transaction('Seed rectangles', (tx) => {
    tx.create('rect', { id: 'r1', order: 'a1', x: 20, y: 40, width: 100, height: 60, fill: '#2563EB' });
    tx.create('rect', { id: 'r2', order: 'a2', x: 160, y: 40, width: 100, height: 60, fill: '#10B981' });
    tx.create('rect', { id: 'r3', order: 'a3', x: 300, y: 40, width: 100, height: 60, fill: '#F59E0B' });
  });
  return engine;
}

function setReactContext(ctx: CanvasContextValue | null) {
  (ReactMock as unknown as { __setMockContext: (c: unknown) => void }).__setMockContext(ctx);
}

function makeFakeSdkScene(engine: CanvasEngine): SdkScene {
  return {
    stamp: engine.scene.stamp,
    reconnectPorts: [],
    hasVisualRegions: false,
    nodes: engine.scene.order.map((id) => {
      const el = engine.scene.elements[id]!;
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
        clipChain: [],
        opacity: el.effectiveOpacity ?? 1,
        clip: null,
        picture: null,
        imageParts: null,
        shape: null,
        ports: [],
        connection: null,
        connectionIndices: [],
        guard: null,
        textEditable: el.textEditable,
      };
    }),
  };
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

describe('CanvasRuntime Boards SDK additions (toggleSelect, reorder, flip, pen/eraser tools)', () => {
  it('toggles selection via runtime.toggleSelect, dispatchCommand, and useSelection hook', () => {
    const engine = createSeededEngine();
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

    const sel = useSelection();
    sel.toggleSelect('r1');
    expect(runtime.getSelection().ids).toEqual(['r1']);
    expect(runtime.getSelection().selectedMap).toEqual({ r1: true });

    runtime.dispatchCommand({ kind: 'toggle-select', id: 'r3' });
    expect(runtime.getSelection().ids).toEqual(['r1', 'r3']);

    // Toggling an already selected element removes it while preserving others.
    runtime.toggleSelect('r1');
    expect(runtime.getSelection().ids).toEqual(['r3']);
    expect(runtime.getSelection().primaryId).toBe('r3');

    // Nonexistent element IDs are safely ignored.
    runtime.toggleSelect('does-not-exist');
    expect(runtime.getSelection().ids).toEqual(['r3']);
    runtime.dispose();
  });

  it('reorders siblings via bring-to-front, send-to-back, bring-forward, send-backward with undo/redo', () => {
    const engine = createSeededEngine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });
    expect(engine.scene.order).toEqual(['r1', 'r2', 'r3']);

    runtime.select(['r1']);
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'bring-forward' }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r2', 'r1', 'r3']);

    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'bring-to-front' }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r2', 'r3', 'r1']);

    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'send-to-back' }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r1', 'r2', 'r3']);

    runtime.select(['r3']);
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'send-backward' }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r1', 'r3', 'r2']);

    // Undo restores previous z-order.
    expect(runtime.undo().ok).toBe(true);
    expect(engine.scene.order).toEqual(['r1', 'r2', 'r3']);

    // Reordering when already at boundary returns ok: false without creating a no-op commit.
    runtime.select(['r1']);
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'send-to-back' }).ok).toBe(false);
    runtime.dispose();
  });

  it('reorders unlocked elements around a locked sibling without modifying or throwing on the locked element', () => {
    const engine = createSeededEngine();
    engine.transaction('Lock middle sibling', (tx) => tx.setLocked('r2', true));
    const lockedOrderBefore = engine.document.elements.r2.order;
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });

    // Bring r1 in front of locked r2 and r3.
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'bring-to-front', ids: ['r1'] }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r2', 'r3', 'r1']);
    expect(engine.document.elements.r2.order).toBe(lockedOrderBefore);

    // Send r3 behind locked r2.
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'send-to-back', ids: ['r3'] }).ok).toBe(true);
    expect(engine.scene.order).toEqual(['r3', 'r2', 'r1']);
    expect(engine.document.elements.r2.order).toBe(lockedOrderBefore);

    // Attempting to reorder the locked element itself is rejected cleanly.
    expect(runtime.dispatchCommand({ kind: 'reorder', operation: 'bring-to-front', ids: ['r2'] }).ok).toBe(false);
    runtime.dispose();
  });

  it('flips selection horizontally and vertically around shared bounds pivot and skips locked targets', () => {
    const engine = createSeededEngine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });
    const beforeBounds = engine.scene.elements.r1.worldBounds!;
    const beforeCenterX = beforeBounds[0] + beforeBounds[2] / 2;
    const beforeCenterY = beforeBounds[1] + beforeBounds[3] / 2;

    runtime.select(['r1']);
    expect(runtime.dispatchCommand({ kind: 'flip', axis: 'x' }).ok).toBe(true);
    const afterX = engine.scene.elements.r1;
    expect(afterX.worldMatrix[0]).toBeCloseTo(-1, 5);
    expect(afterX.worldMatrix[3]).toBeCloseTo(1, 5);
    expect(afterX.worldBounds![0] + afterX.worldBounds![2] / 2).toBeCloseTo(beforeCenterX, 5);

    expect(runtime.dispatchCommand({ kind: 'flip', axis: 'y' }).ok).toBe(true);
    const afterXY = engine.scene.elements.r1;
    expect(afterXY.worldMatrix[0]).toBeCloseTo(-1, 5);
    expect(afterXY.worldMatrix[3]).toBeCloseTo(-1, 5);
    expect(afterXY.worldBounds![1] + afterXY.worldBounds![3] / 2).toBeCloseTo(beforeCenterY, 5);

    // Locked element is skipped cleanly.
    engine.transaction('Lock r1', (tx) => tx.setLocked('r1', true));
    expect(runtime.dispatchCommand({ kind: 'flip', axis: 'x', ids: ['r1'] }).ok).toBe(false);

    // Pen & eraser tools are first-class CanvasRuntimeTool values.
    runtime.dispatchCommand({ kind: 'set-tool', tool: 'pen' });
    expect(runtime.getTool().activeTool).toBe('pen');
    runtime.setTool('eraser');
    expect(runtime.getTool().activeTool).toBe('eraser');
    runtime.dispose();
  });
});

describe('canvas-view-tools (pen preview, pen commit, object eraser, camera motion)', () => {
  it('computes pen preview for uniform strokes and pressure shapes, and resolves stylus vs touch pressure', () => {
    expect(buildPenPreview(null, DEFAULT_PEN_STYLE)).toBeUndefined();
    const single = beginPenDraft([10, 20], 2)!;
    expect(buildPenPreview(single, DEFAULT_PEN_STYLE)).toBeUndefined();

    const draft = appendPenSample(appendPenSample(single, [40, 30]), [80, 55], true);
    const uniform = buildPenPreview(draft, { color: '#2563EB', width: 4 });
    expect(uniform).toBeDefined();
    expect(uniform && 'path' in uniform).toBe(true);
    if (uniform && 'path' in uniform) {
      expect(uniform.color).toBe('#2563EB');
      expect(uniform.width).toBe(4);
      expect(uniform.origin).toEqual([10, 20]);
    }

    const pDraft = appendPenSample(
      appendPenSample(beginPenDraft([0, 0], 2, 0.3)!, [30, 10], false, 0.8),
      [70, 20],
      true,
      0.5,
    );
    const pressured = buildPenPreview(pDraft, { color: '#0F172A', width: 6, pressure: true });
    expect(pressured && 'shape' in pressured).toBe(true);

    // Pressure resolver: hardware stylus wins, touch uses velocity only when wantPressure is true.
    expect(resolvePenPressure(true, 0.72, 1000, 0, false)).toBeCloseTo(0.72, 5);
    expect(resolvePenPressure(false, 0.72, 100, 0, false)).toBeUndefined();
    const slowTouch = resolvePenPressure(false, undefined, 50, 0, true)!;
    const fastTouch = resolvePenPressure(false, undefined, 1600, 0, true)!;
    expect(slowTouch).toBeGreaterThan(fastTouch);
    expect(fastTouch).toBeGreaterThanOrEqual(0.25);
    expect(slowTouch).toBeLessThanOrEqual(0.95);
  });

  it('commits standard, highlighter (blend + opacity), and pressure pen strokes, then erases only unlocked pen strokes', () => {
    const engine = createSeededEngine();
    const makeDraft = (origin: Point, withPressure = false): PenDraft => {
      const start = beginPenDraft(origin, 2, withPressure ? 0.4 : undefined)!;
      return appendPenSample(
        appendPenSample(start, [origin[0] + 40, origin[1] + 20], false, withPressure ? 0.9 : undefined),
        [origin[0] + 90, origin[1] + 35],
        true,
        withPressure ? 0.5 : undefined,
      );
    };

    const penId = commitPenDraft(engine, makeDraft([10, 10]), { color: '#1E293B', width: 3 });
    const hlId = commitPenDraft(engine, makeDraft([10, 80]), { color: '#FACC15', width: 14, opacity: 0.38, blend: 'multiply' });
    const brushId = commitPenDraft(engine, makeDraft([10, 150], true), { color: '#2563EB', width: 8, pressure: true });

    expect(penId).toBeTruthy();
    expect(hlId).toBeTruthy();
    expect(brushId).toBeTruthy();
    expect(engine.document.elements[penId!].type).toBe('pen');
    expect((engine.document.elements[hlId!].props as Record<string, unknown>).opacity).toBeCloseTo(0.38, 4);
    expect((engine.document.elements[hlId!].props as Record<string, unknown>).effects).toEqual({ blend: 'multiply' });
    expect(Array.isArray((engine.document.elements[brushId!].props as Record<string, unknown>).pressures)).toBe(true);

    // Lock one pen stroke -> excluded from collectPenElementIds and commitErasePenIds.
    engine.transaction('Lock brush', (tx) => tx.setLocked(brushId!, true));
    const erasableMap = collectPenElementIds(engine);
    expect(erasableMap[penId!]).toBe(true);
    expect(erasableMap[hlId!]).toBe(true);
    expect(erasableMap[brushId!]).toBeUndefined();
    expect(erasableMap.r1).toBeUndefined();

    // Erase ignores non-pen and locked pen IDs, deduplicates valid pen IDs.
    expect(commitErasePenIds(engine, [penId!, penId!, brushId!, 'r1'])).toBe(true);
    expect(engine.document.elements[penId!]).toBeUndefined();
    expect(engine.document.elements[brushId!]).toBeDefined();
    expect(engine.document.elements.r1).toBeDefined();
    expect(commitErasePenIds(engine, ['r1', brushId!])).toBe(false);
  });

  it('steps camera transition and inertia motions smoothly to completion', () => {
    const viewport: Point = [800, 600];
    const from: CameraPose = { x: 0, y: 0, zoom: 1 };
    const to: CameraPose = { x: -200, y: -100, zoom: 2 };
    const transition = { kind: 'transition' as const, startedAt: 100, durationMs: 260, from, to };

    const startStep = stepCameraMotion(transition, 100, viewport);
    expect(startStep.done).toBe(false);
    expect(startStep.pose).toEqual(from);

    const midStep = stepCameraMotion(transition, 230, viewport);
    expect(midStep.done).toBe(false);
    expect(midStep.pose.zoom).toBeGreaterThan(1.3);
    expect(midStep.pose.zoom).toBeLessThan(1.6);

    const endStep = stepCameraMotion(transition, 360, viewport);
    expect(endStep.done).toBe(true);
    expect(endStep.pose).toEqual(to);

    const inertiaRaw = beginCameraInertia(from, [1200, -600])!;
    expect(inertiaRaw).not.toBeNull();
    const inertia = { kind: 'inertia' as const, startedAt: 50, ...inertiaRaw };
    const coastMid = stepCameraMotion(inertia, 50 + inertia.durationMs / 2, viewport);
    const coastEnd = stepCameraMotion(inertia, 50 + inertia.durationMs, viewport);
    expect(coastMid.done).toBe(false);
    expect(coastMid.pose.x).toBeGreaterThan(0);
    expect(coastMid.pose.y).toBeLessThan(0);
    expect(coastEnd.done).toBe(true);
    expect(coastEnd.pose.x).toBeGreaterThan(coastMid.pose.x);
  });
});

describe('CanvasView gesture worklets (pen, eraser, inertia, camera transition, multiSelect, interaction callback)', () => {
  it('wires pen drawing, eraser swipe/tap, multi-select tap, inertia coast, and interaction notifications', () => {
    const engine = createSeededEngine();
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

    const interactions: boolean[] = [];
    renderTree(CanvasView({
      engine,
      enableInertia: true,
      animateCamera: true,
      multiSelectMode: true,
      penStyle: { color: '#2563EB', width: 5, opacity: 0.8 },
      onInteractionChange: (active) => interactions.push(active),
    }));
    mockState.flushEffects();

    const pan = mockState.getPanConfig()!;
    const pinch = mockState.getPinchConfig()!;
    const taps = mockState.getTapConfigs();
    const singleTap = taps[taps.length - 1]!;
    const tick = mockState.getFrameCallback()!;

    // 1. Multi-select mode toggles r1 then r2 on tap.
    singleTap.onDeactivate({ x: 50, y: 60, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['r1']);
    singleTap.onDeactivate({ x: 200, y: 60, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['r1', 'r2']);
    singleTap.onDeactivate({ x: 50, y: 60, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['r2']);

    // 2. Pan on empty canvas with high velocity triggers inertia coast and balanced interaction notifications.
    pan.onActivate({ x: 500, y: 400, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 520, y: 410, changeX: 20, changeY: 10, translationX: 20, translationY: 10, velocityX: 1200, velocityY: 400, pointerType: 0 } as never);
    pan.onDeactivate({ x: 520, y: 410, canceled: false, velocityX: 1200, velocityY: 400, pointerType: 0 } as never);
    expect(interactions).toEqual([true, false]);

    const beforeCoastX = runtime.getCamera().x;
    tick({ timestamp: 100 });
    tick({ timestamp: 900 });
    expect(runtime.getCamera().x).toBeGreaterThan(beforeCoastX);

    // 3. Simultaneous pan + pinch only emits a single active=true / active=false pair.
    interactions.length = 0;
    pan.onActivate({ x: 500, y: 400, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pinch.onActivate({ focalX: 400, focalY: 300 } as never);
    pan.onDeactivate({ x: 500, y: 400, canceled: true, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(interactions).toEqual([true]);
    pinch.onFinalize({} as never);
    expect(interactions).toEqual([true, false]);

    // 4. Pen tool draws live penPreview and commits a pen element without clearing selection on tap.
    runtime.setTool('pen');
    renderTree(CanvasView({
      engine,
      enableInertia: true,
      animateCamera: true,
      multiSelectMode: true,
      penStyle: { color: '#2563EB', width: 5, opacity: 0.8 },
      onInteractionChange: (active) => interactions.push(active),
    }));
    mockState.flushEffects();
    const penPan = mockState.getPanConfig()!;
    const penTap = mockState.getTapConfigs()[mockState.getTapConfigs().length - 1]!;
    const penFrameFn = mockState.getDerivedFrame()!;

    // Single tap in pen mode preserves current selection.
    penTap.onDeactivate({ x: 500, y: 500, canceled: false } as never);
    expect(runtime.getSelection().ids).toEqual(['r2']);

    penPan.onActivate({ x: 50, y: 200, translationX: 6, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    penPan.onUpdate({ x: 110, y: 220, changeX: 60, changeY: 20, translationX: 66, translationY: 20, velocityX: 100, velocityY: 20, pointerType: 0 } as never);
    const liveFrame = penFrameFn() as { content: { penPreview?: unknown } };
    expect(liveFrame.content.penPreview).toBeDefined();

    penPan.onDeactivate({ x: 140, y: 230, canceled: false, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    const penIds = Object.keys(collectPenElementIds(engine));
    expect(penIds.length).toBe(1);

    // 5. Eraser tool removes swiped pen stroke while keeping non-pen elements intact.
    mockState.setMockScene(makeFakeSdkScene(engine));
    runtime.setTool('eraser');
    renderTree(CanvasView({
      engine,
      enableInertia: true,
      animateCamera: true,
      multiSelectMode: true,
      onInteractionChange: (active) => interactions.push(active),
    }));
    mockState.flushEffects();
    const eraserPan = mockState.getPanConfig()!;
    const penBounds = engine.scene.elements[penIds[0]].worldBounds!;
    const cam = runtime.getCamera();
    const screenX = (penBounds[0] + penBounds[2] / 2) * cam.zoom + cam.x;
    const screenY = (penBounds[1] + penBounds[3] / 2) * cam.zoom + cam.y;

    eraserPan.onActivate({ x: screenX, y: screenY, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    eraserPan.onDeactivate({ x: screenX, y: screenY, canceled: false, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    expect(Object.keys(collectPenElementIds(engine)).length).toBe(0);
    expect(engine.document.elements.r1).toBeDefined();

    // 6. Programmatic camera update animates smoothly via transition when animateCamera=true and reducedMotion=false.
    const nextPose: CameraPose = { x: -120, y: -80, zoom: 1.5 };
    runtime.setCamera(nextPose, { immediate: true });
    const transitionFrame = mockState.getDerivedFrame()!;
    const transitionTick = mockState.getFrameCallback()!;
    transitionTick({ timestamp: 0 });
    const midCam = (transitionFrame() as { camera: CameraPose }).camera;
    expect(midCam.zoom).toBeCloseTo(cam.zoom, 3);
    transitionTick({ timestamp: 130 });
    const halfwayCam = (transitionFrame() as { camera: CameraPose }).camera;
    expect(halfwayCam.zoom).toBeGreaterThan(Math.min(cam.zoom, nextPose.zoom));
    transitionTick({ timestamp: 600 });
    const finalCam = (transitionFrame() as { camera: CameraPose }).camera;
    expect(finalCam).toEqual(nextPose);

    runtime.dispose();
  });

  it('respects reduced motion by skipping inertia and snapping programmatic camera updates, and erases tapped pen strokes without clearing selection', () => {
    const engine = createSeededEngine();
    const start = beginPenDraft([20, 180], 2)!;
    const strokeDraft = appendPenSample(appendPenSample(start, [80, 190]), [130, 200], true);
    const penId = commitPenDraft(engine, strokeDraft, DEFAULT_PEN_STYLE)!;
    expect(penId).toBeTruthy();

    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });
    runtime.select(['r1']);
    runtime.setTool('eraser');
    const ctx: CanvasContextValue = {
      engine,
      runtime,
      getUiBridge: () => null,
      registerUiBridge: () => {},
      subscribeUiBridge: () => () => {},
      resourceLedger: new CanvasResourceLedger(),
    };
    setReactContext(ctx);
    mockState.setReducedMotion(true);
    mockState.setMockScene(makeFakeSdkScene(engine));

    renderTree(CanvasView({ engine, enableInertia: true, animateCamera: true }));
    mockState.flushEffects();

    // Tap on the pen stroke in eraser mode erases it while preserving existing selection ['r1'].
    const singleTap = mockState.getTapConfigs()[mockState.getTapConfigs().length - 1]!;
    const penBounds = engine.scene.elements[penId].worldBounds!;
    singleTap.onDeactivate({
      x: penBounds[0] + penBounds[2] / 2,
      y: penBounds[1] + penBounds[3] / 2,
      canceled: false,
    } as never);
    expect(engine.document.elements[penId]).toBeUndefined();
    expect(runtime.getSelection().ids).toEqual(['r1']);

    // Programmatic camera update snaps immediately when reduced motion is enabled.
    const targetPose: CameraPose = { x: -180, y: -90, zoom: 1.75 };
    runtime.setCamera(targetPose, { immediate: true });
    const frameFn = mockState.getDerivedFrame()!;
    expect((frameFn() as { camera: CameraPose }).camera).toEqual(targetPose);

    // High-velocity pan does not start inertia when reduced motion is enabled.
    runtime.setTool('pan');
    renderTree(CanvasView({ engine, enableInertia: true, animateCamera: true }));
    mockState.flushEffects();
    const pan = mockState.getPanConfig()!;
    const tick = mockState.getFrameCallback()!;
    pan.onActivate({ x: 400, y: 300, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, pointerType: 0 } as never);
    pan.onUpdate({ x: 410, y: 300, changeX: 10, changeY: 0, translationX: 10, translationY: 0, velocityX: 2000, velocityY: 0, pointerType: 0 } as never);
    const camAfterPan = runtime.getCamera();
    pan.onDeactivate({ x: 410, y: 300, canceled: false, velocityX: 2000, velocityY: 0, pointerType: 0 } as never);
    tick({ timestamp: 100 });
    tick({ timestamp: 900 });
    expect(runtime.getCamera()).toEqual(camAfterPan);

    runtime.dispose();
  });
});
