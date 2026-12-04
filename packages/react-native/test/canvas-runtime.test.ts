import { describe, expect, it, vi } from 'vitest';
import { CanvasEngine } from '@canvexa/core';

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

import { createCanvasRuntime } from '../src/canvas-runtime.js';

function createTestEngine() {
  const engine = new CanvasEngine('runtime-test');
  engine.register({
    type: 'test.box',
    version: 1,
    defaults: { label: 'Box', count: 0 },
    schema: () => true,
    textProperty: 'label',
    inspector: {
      title: 'Box',
      fields: [{ key: 'label', kind: 'text', label: 'Label', maxLength: 60 }],
    },
    prepare: ({ label }) => ({
      bounds: [0, 0, 180, 60],
      draw: [
        { kind: 'rect', rect: [0, 0, 180, 60], fill: '#253459' },
        { kind: 'text', at: [8, 20], text: label, color: '#eef5ff', size: 16 },
      ],
      ports: [
        { id: 'in', direction: 'input', position: [0, 30] },
        { id: 'out', direction: 'output', position: [180, 30] },
      ],
    }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'a', type: 'test.box', transform: { matrix: [1, 0, 0, 1, 60, 80] }, props: { label: 'Alpha', count: 1 } });
    tx.create({ id: 'b', type: 'test.box', transform: { matrix: [1, 0, 0, 1, 320, 80] }, props: { label: 'Beta', count: 2 } });
  });
  return engine;
}

function createFakeClock() {
  let nowMs = 0;
  let nextId = 1;
  const timers = new Map<number, { fireAt: number; fn: () => void }>();
  return {
    now: () => nowMs,
    scheduleTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { fireAt: nowMs + ms, fn });
      return id;
    },
    cancelTimer: (handle: unknown) => { timers.delete(handle as number); },
    advance(ms: number) {
      nowMs += ms;
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.fireAt <= nowMs) {
          timers.delete(id);
          entry.fn();
        }
      }
    },
  };
}

describe('CanvasRuntime single engine-backed store', () => {
  it('isolates camera ticks from element, property, selection, history, and connection subscribers', () => {
    const engine = createTestEngine();
    const clock = createFakeClock();
    const runtime = createCanvasRuntime(engine, {
      initialViewport: [800, 600],
      viewportThrottleMs: 50,
      now: clock.now,
      scheduleTimer: clock.scheduleTimer,
      cancelTimer: clock.cancelTimer,
    });

    const viewportSpy = vi.fn();
    const elementASpy = vi.fn();
    const elementBSpy = vi.fn();
    const propLabelSpy = vi.fn();
    const propCountSpy = vi.fn();
    const connASpy = vi.fn();
    const selectionSpy = vi.fn();
    const historySpy = vi.fn();

    runtime.subscribeViewport(viewportSpy);
    runtime.subscribeElement('a', elementASpy);
    runtime.subscribeElement('b', elementBSpy);
    runtime.subscribeElementProperty('a', 'label', propLabelSpy);
    runtime.subscribeElementProperty('a', 'count', propCountSpy);
    runtime.subscribeElementConnections('a', connASpy);
    runtime.subscribeSelection(selectionSpy);
    runtime.subscribeHistory(historySpy);

    // Burst 10 camera pan updates within 20ms -> throttled viewport, zero unrelated notifications.
    for (let i = 1; i <= 10; i += 1) {
      clock.advance(2);
      runtime.panBy(5, 3);
    }
    expect(viewportSpy.mock.calls.length).toBeLessThanOrEqual(2);
    clock.advance(60);
    expect(runtime.getViewport().camera.x).toBe(50);
    expect(elementASpy).not.toHaveBeenCalled();
    expect(elementBSpy).not.toHaveBeenCalled();
    expect(propLabelSpy).not.toHaveBeenCalled();
    expect(propCountSpy).not.toHaveBeenCalled();
    expect(connASpy).not.toHaveBeenCalled();
    expect(selectionSpy).not.toHaveBeenCalled();
    expect(historySpy).not.toHaveBeenCalled();

    // Mutate only a.label -> notifies element a, property a.label, and history; NOT b or a.count or connections!
    engine.transaction('Rename A', (tx) => tx.setProps('a', { label: 'Alpha 2', count: 1 }));
    expect(elementASpy).toHaveBeenCalledTimes(1);
    expect(propLabelSpy).toHaveBeenCalledTimes(1);
    expect(historySpy).toHaveBeenCalledTimes(1);
    expect(elementBSpy).not.toHaveBeenCalled();
    expect(propCountSpy).not.toHaveBeenCalled();
    expect(connASpy).not.toHaveBeenCalled();
    expect(runtime.getElementProperty('a', 'label')).toBe('Alpha 2');

    // Connect a -> b -> notifies a's connections subscriber.
    engine.transaction('Connect', (tx) => tx.connect({
      id: 'edge-1',
      source: { elementId: 'a', portId: 'out' },
      target: { elementId: 'b', portId: 'in' },
    }));
    expect(connASpy).toHaveBeenCalledTimes(1);
    expect(runtime.getElementConnections('a')).toEqual(['edge-1']);

    runtime.dispose();
  });

  it('dispatches built-in commands, undo/redo, selection pruning, and background LOD', () => {
    const engine = createTestEngine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });

    // Background registration + zoom LOD tracking.
    runtime.setBackground({ variant: 'dots', color: '#29374a', dotRadius: 1.5, dwellMs: 160 });
    expect(runtime.getBackground().config?.variant).toBe('dots');
    expect(runtime.getBackground().lod?.worldSpacing).toBe(32);

    // Selection & commands.
    runtime.select(['a', 'b']);
    expect(runtime.getSelection()).toMatchObject({ ids: ['a', 'b'], primaryId: 'a', count: 2, hasSelection: true });

    const grouped = runtime.dispatchCommand({ kind: 'group', groupId: 'grp-1' });
    expect(grouped.ok).toBe(true);
    expect(runtime.getSelection().ids).toEqual(['grp-1']);

    const ungrouped = runtime.dispatchCommand({ kind: 'ungroup' });
    expect(ungrouped.ok).toBe(true);
    expect(runtime.getSelection().ids).toEqual(['a', 'b']);

    // Undo / redo counts track cleanly.
    expect(runtime.getHistory().canUndo).toBe(true);
    expect(runtime.undo().ok).toBe(true);
    expect(runtime.getHistory().canRedo).toBe(true);
    expect(runtime.redo().ok).toBe(true);

    // Deleting an element automatically prunes it from selection.
    runtime.select(['a']);
    expect(runtime.dispatchCommand({ kind: 'delete' }).ok).toBe(true);
    expect(runtime.getSelection().ids).toEqual([]);
    expect(runtime.getElement('a')).toBeNull();

    // Camera fitAll & zoom commands work cleanly.
    const beforeZoom = runtime.getCamera().zoom;
    expect(runtime.dispatchCommand({ kind: 'zoom-in' }).ok).toBe(true);
    expect(runtime.getCamera().zoom).toBeGreaterThan(beforeZoom);
    expect(runtime.dispatchCommand({ kind: 'fit-all' }).ok).toBe(true);

    runtime.dispose();
  });

  it('enforces DEFERRED_COMPOSITION across camera navigation and document Undo while composing', () => {
    const engine = createTestEngine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600], viewportThrottleMs: 0 });

    const opened = runtime.beginTextEdit('a');
    expect(opened.ok).toBe(true);
    if (!opened.ok || opened.mode !== 'in-place') throw new Error('expected in-place');

    // Bring in-place host to ACTIVE and enter IME composition.
    runtime.inPlaceHost.onLayoutReady(opened.identity);
    runtime.inPlaceHost.onContentReady(opened.identity);
    runtime.inPlaceHost.beginActivation(opened.identity);
    runtime.inPlaceHost.onFocusConfirmed(opened.identity);
    runtime.inPlaceHost.onInput(opened.identity, 1, 'zhong', 'active');

    // Single semantic owner switched to native-inplace.
    expect(runtime.semanticOwner.getSnapshot()).toMatchObject({
      owner: 'native-inplace',
      activeEditingElementId: 'a',
    });

    // Camera pan & Document Undo return DEFERRED_COMPOSITION without moving camera or undoing doc!
    const beforeCamera = runtime.getCamera();
    const beforeDocRev = engine.document.documentRevision;
    expect(runtime.panBy(40, 20)).toMatchObject({ status: 'DEFERRED_COMPOSITION', pinned: true, draft: 'zhong' });
    expect(runtime.getCamera()).toEqual(beforeCamera);
    expect(runtime.undo()).toEqual({ ok: false, deferred: 'DEFERRED_COMPOSITION' });
    expect(engine.document.documentRevision).toBe(beforeDocRev);

    // End composition -> commit succeeds cleanly and updates document.
    runtime.inPlaceHost.onEndEditing(opened.identity, '中文', true);
    const commit = runtime.commitTextEdit();
    expect(commit).not.toBeNull();
    expect(runtime.getElementProperty('a', 'label')).toBe('中文');
    expect(runtime.getEditing().active).toBe(false);

    runtime.dispose();
  });

  it('coordinates inspector and live connection preview state cleanly', () => {
    const engine = createTestEngine();
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600] });

    const connSpy = vi.fn();
    runtime.subscribeConnectionState(connSpy);
    runtime.setConnectionState({
      status: 'connecting',
      sourceElementId: 'a',
      sourcePortId: 'out',
      connectorId: null,
      side: null,
      anchor: { position: [240, 110] },
      candidateElementId: 'b',
      candidatePortId: 'in',
      valid: true,
    });
    expect(connSpy).toHaveBeenCalledTimes(1);
    expect(runtime.getConnectionState()).toMatchObject({ status: 'connecting', valid: true, candidateElementId: 'b' });
    runtime.clearConnectionState();
    expect(runtime.getConnectionState().status).toBe('idle');

    // Inspector open -> apply -> closes inspector and mutates engine atomically.
    const model = runtime.openInspector('a');
    expect(model?.elementId).toBe('a');
    expect(runtime.applyInspectorChanges({ label: 'Updated via Inspector' })).toBeUndefined();
    expect(runtime.getElementProperty('a', 'label')).toBe('Updated via Inspector');
    expect(runtime.getInspector().model).toBeNull();

    runtime.dispose();
  });
});
