import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine } from '@canvexa/core';

const { hookHarness } = vi.hoisted(() => {
  type ActiveSub = { subscribe: (cb: () => void) => () => void; unsub: () => void; onNotify: () => void };
  let activeContext: unknown = null;
  let currentNotify: (() => void) | null = null;
  const activeSubs = new Map<string, ActiveSub>();
  let currentSlot = '';

  return {
    hookHarness: {
      setContext(ctx: unknown) { activeContext = ctx; },
      runHook<T>(slot: string, fn: () => T, onNotify: () => void): T {
        currentSlot = slot;
        currentNotify = onNotify;
        try {
          return fn();
        } finally {
          currentSlot = '';
          currentNotify = null;
        }
      },
      clearSubs() {
        for (const entry of activeSubs.values()) entry.unsub();
        activeSubs.clear();
      },
      getContext: () => activeContext,
      useSyncExternalStore<T>(subscribe: (cb: () => void) => () => void, getSnapshot: () => T): T {
        if (currentSlot && currentNotify) {
          const prev = activeSubs.get(currentSlot);
          if (!prev || prev.subscribe !== subscribe) {
            prev?.unsub();
            const notify = currentNotify;
            const unsub = subscribe(notify);
            activeSubs.set(currentSlot, { subscribe, unsub, onNotify: notify });
          }
        }
        return getSnapshot();
      },
    },
  };
});

vi.mock('react', () => ({
  createContext: <T,>(defaultValue: T) => ({ Provider: () => null, _defaultValue: defaultValue }),
  useContext: () => hookHarness.getContext(),
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useMemo: <T,>(factory: () => T) => factory(),
  useEffect: () => {},
  useRef: <T,>(value: T) => ({ current: value }),
  useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => {}],
  useSyncExternalStore: <T,>(subscribe: (cb: () => void) => () => void, getSnapshot: () => T) =>
    hookHarness.useSyncExternalStore(subscribe, getSnapshot),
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
  View: () => null,
}));

vi.mock('react-native-skia', () => ({
  PaintStyle: { Fill: 0, Stroke: 1 },
  Skia: {
    Color: (hex: string) => hex,
    Paint: () => ({ setColor: vi.fn(), setAntiAlias: vi.fn(), setStyle: vi.fn(), setStrokeWidth: vi.fn() }),
  },
}));

import type { CanvasContextValue } from '../src/canvas-provider.js';
import { createCanvasRuntime } from '../src/canvas-runtime.js';
import {
  useCanvas, useCommand, useConnectionState, useElement, useElementConnections,
  useElementProperty, useHistory, useSelection, useViewport,
} from '../src/hooks.js';
import { CanvasResourceLedger } from '../src/resource-ledger.js';

function createHooksTestSetup() {
  const engine = new CanvasEngine('hooks-test');
  engine.register({
    type: 'test.node',
    version: 1,
    defaults: { title: 'Untitled', active: false },
    schema: () => true,
    textProperty: 'title',
    prepare: ({ title }) => ({
      bounds: [0, 0, 140, 50],
      draw: [
        { kind: 'rect', rect: [0, 0, 140, 50], fill: '#1e2c44' },
        { kind: 'text', at: [8, 20], text: title, color: '#ffffff', size: 15 },
      ],
      ports: [
        { id: 'in', direction: 'input', position: [0, 25] },
        { id: 'out', direction: 'output', position: [140, 25] },
      ],
    }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'n1', type: 'test.node', transform: { matrix: [1, 0, 0, 1, 20, 20] }, props: { title: 'One', active: false } });
    tx.create({ id: 'n2', type: 'test.node', transform: { matrix: [1, 0, 0, 1, 240, 20] }, props: { title: 'Two', active: true } });
  });

  const runtime = createCanvasRuntime(engine, { initialViewport: [1000, 700], viewportThrottleMs: 0 });
  const ctx: CanvasContextValue = {
    engine,
    runtime,
    getUiBridge: () => null,
    registerUiBridge: () => {},
    subscribeUiBridge: () => () => {},
  };
  hookHarness.setContext(ctx);
  return { engine, runtime };
}

afterEach(() => {
  hookHarness.clearSubs();
  hookHarness.setContext(null);
});

describe('Spec §13.1 React Hooks (all 9 fine-grained selector hooks)', () => {
  it('throws a clear diagnostic when used outside CanvasProvider / CanvasView', () => {
    hookHarness.setContext(null);
    expect(() => useCanvas()).toThrow(/CanvasProvider/);
  });

  it('provides all 9 hooks with strict per-slice rerender isolation', () => {
    const { engine, runtime } = createHooksTestSetup();

    const renders = {
      el1: 0,
      el2: 0,
      propTitle: 0,
      propActive: 0,
      conns1: 0,
      selection: 0,
      viewport: 0,
      history: 0,
      connection: 0,
    };

    const canvas = hookHarness.runHook('canvas', () => useCanvas(), () => {});
    const command = hookHarness.runHook('command', () => useCommand(), () => {});
    let el1 = hookHarness.runHook('el1', () => useElement('n1'), () => { renders.el1 += 1; });
    let el2 = hookHarness.runHook('el2', () => useElement('n2'), () => { renders.el2 += 1; });
    let title1 = hookHarness.runHook('propTitle', () => useElementProperty<string>('n1', 'title'), () => { renders.propTitle += 1; });
    let active1 = hookHarness.runHook('propActive', () => useElementProperty<boolean>('n1', 'active'), () => { renders.propActive += 1; });
    let conns1 = hookHarness.runHook('conns1', () => useElementConnections('n1'), () => { renders.conns1 += 1; });
    let sel = hookHarness.runHook('selection', () => useSelection(), () => { renders.selection += 1; });
    let vp = hookHarness.runHook('viewport', () => useViewport(), () => { renders.viewport += 1; });
    let hist = hookHarness.runHook('history', () => useHistory(), () => { renders.history += 1; });
    let connState = hookHarness.runHook('connection', () => useConnectionState(), () => { renders.connection += 1; });

    expect(canvas.engine).toBe(engine);
    expect(el1?.id).toBe('n1');
    expect(el2?.id).toBe('n2');
    expect(title1).toBe('One');
    expect(active1).toBe(false);
    expect(conns1).toEqual([]);
    expect(sel.ids).toEqual([]);
    expect(vp.viewport).toEqual([1000, 700]);
    expect(hist.canUndo).toBe(true);
    expect(connState.isActive).toBe(false);

    // 1. Camera updates notify ONLY useViewport — zero rerenders on all other hooks.
    vp.panBy(30, 40);
    vp.zoomIn(1.5);
    expect(renders.viewport).toBe(2);
    expect(renders.el1).toBe(0);
    expect(renders.el2).toBe(0);
    expect(renders.propTitle).toBe(0);
    expect(renders.propActive).toBe(0);
    expect(renders.conns1).toBe(0);
    expect(renders.selection).toBe(0);
    expect(renders.history).toBe(0);
    expect(renders.connection).toBe(0);
    vp = hookHarness.runHook('viewport', () => useViewport(), () => { renders.viewport += 1; });
    expect(vp.camera.zoom).toBeCloseTo(1.5, 4);

    // 2. Updating n1.title via useCommand notifies ONLY el1, propTitle, and history (NOT el2 or propActive!).
    command.transaction('Update title', (tx) => tx.setProps('n1', { title: 'Renamed', active: false }));
    expect(renders.el1).toBe(1);
    expect(renders.propTitle).toBe(1);
    expect(renders.history).toBe(1);
    expect(renders.el2).toBe(0);
    expect(renders.propActive).toBe(0);
    expect(renders.conns1).toBe(0);
    expect(renders.selection).toBe(0);

    title1 = hookHarness.runHook('propTitle', () => useElementProperty<string>('n1', 'title'), () => { renders.propTitle += 1; });
    active1 = hookHarness.runHook('propActive', () => useElementProperty<boolean>('n1', 'active'), () => { renders.propActive += 1; });
    expect(title1).toBe('Renamed');
    expect(active1).toBe(false);

    // 3. Selection updates notify ONLY useSelection.
    sel.select(['n1']);
    expect(renders.selection).toBe(1);
    sel = hookHarness.runHook('selection', () => useSelection(), () => { renders.selection += 1; });
    expect(sel.primaryId).toBe('n1');
    sel.toggleSelect('n2');
    sel = hookHarness.runHook('selection', () => useSelection(), () => { renders.selection += 1; });
    expect(sel.ids).toEqual(['n1', 'n2']);

    // 4. Connecting n1 -> n2 notifies useElementConnections('n1').
    command.transaction('Add edge', (tx) => tx.connect({
      id: 'c1',
      source: { elementId: 'n1', portId: 'out' },
      target: { elementId: 'n2', portId: 'in' },
    }));
    expect(renders.conns1).toBe(1);
    conns1 = hookHarness.runHook('conns1', () => useElementConnections('n1'), () => { renders.conns1 += 1; });
    expect(conns1).toEqual(['c1']);

    // 5. Live connection drag state notifies ONLY useConnectionState.
    runtime.setConnectionState({
      status: 'reconnecting',
      sourceElementId: null,
      sourcePortId: null,
      connectorId: 'c1',
      side: 'target',
      anchor: { position: [200, 45] },
      candidateElementId: 'n2',
      candidatePortId: 'in',
      valid: true,
    });
    expect(renders.connection).toBe(1);
    connState = hookHarness.runHook('connection', () => useConnectionState(), () => { renders.connection += 1; });
    expect(connState).toMatchObject({ status: 'reconnecting', isReconnecting: true, isConnecting: false, isActive: true, valid: true });

    // 6. useHistory undo & redo work end-to-end.
    hist = hookHarness.runHook('history', () => useHistory(), () => { renders.history += 1; });
    expect(hist.undo().ok).toBe(true);
    conns1 = hookHarness.runHook('conns1', () => useElementConnections('n1'), () => { renders.conns1 += 1; });
    expect(conns1).toEqual([]);
    hist = hookHarness.runHook('history', () => useHistory(), () => { renders.history += 1; });
    expect(hist.canRedo).toBe(true);
    expect(hist.redo().ok).toBe(true);
    conns1 = hookHarness.runHook('conns1', () => useElementConnections('n1'), () => { renders.conns1 += 1; });
    expect(conns1).toEqual(['c1']);

    // 7. Resource ledger mediaBuffer bucket accounting is cleanly shared via CanvasRuntime.
    expect(runtime.resourceLedger).toBeInstanceOf(CanvasResourceLedger);
    const lease = runtime.resourceLedger.retain(
      { id: 'media-1' },
      { kind: 'media-buffer', bucket: 'mediaBuffer', owner: 'media', documentGeneration: 1, size: { bytes: 1024, source: 'estimated' } },
      { runtime: 'media', stage: 'active', purpose: 'video:n1', documentGeneration: 1 },
    );
    expect(runtime.resourceLedger.buckets.mediaBuffer.live).toBe(1);
    expect(runtime.resourceLedger.buckets.mediaBuffer.estimatedBytes).toBe(1024);
    lease.release('unmounted');
    expect(runtime.resourceLedger.isZeroLeak()).toBe(true);

    // Ensure el1/el2 stay accurate.
    el1 = hookHarness.runHook('el1', () => useElement('n1'), () => { renders.el1 += 1; });
    el2 = hookHarness.runHook('el2', () => useElement('n2'), () => { renders.el2 += 1; });
    expect(el1?.record.props).toEqual({ title: 'Renamed', active: false });
    expect(el2?.record.props).toEqual({ title: 'Two', active: true });

    runtime.dispose();
  });
});
