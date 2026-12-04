import {
  CanvasEngine, defaultDocumentId,
  type AssetRecord,
} from '@canvexa/core';
import { describe, expect, it, vi } from 'vitest';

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

import {
  acquireActiveGraphiteView, hasActiveGraphiteViews, releaseActiveGraphiteView,
} from '../src/graphite-active-views.js';
import { createCanvasRuntime } from '../src/canvas-runtime.js';
import { CanvasResourceLedger } from '../src/resource-ledger.js';
import { applyCanvasSceneDelta, prepareCanvasSceneDelta } from '../src/scene-delta.js';
import { SceneResourceLifecycle } from '../src/scene-resource-lifecycle.js';
import { ImageCache, type ImageRequest } from '../src/sdk-image-cache.js';
import type { SdkScene } from '../src/sdk-scene-types.js';
import { VIEW_INDEX_CELL_SIZE } from '../src/sdk-view-index.js';

function makeDisposable(tag: string) {
  let disposed = 0;
  return {
    tag,
    get disposed() { return disposed; },
    dispose() { disposed += 1; },
  };
}

function makeFakeStamp(sceneRevision: number, documentRevision = sceneRevision) {
  return {
    documentId: defaultDocumentId,
    documentGeneration: 1,
    documentRevision,
    sceneRevision,
    registryRevision: 1,
    metricsRevision: 1,
  };
}

function makeFakeNode(id: string, index: number, batchId?: number) {
  const pic = makeDisposable(`pic-${id}-${index}`);
  return {
    id,
    elementGeneration: 1,
    group: false,
    parentIndex: -1,
    matrix: [1, 0, 0, 1, index * 20, 0] as const,
    bounds: [0, 0, 16, 16] as const,
    worldBounds: [index * 20, 0, 16, 16] as const,
    cullBounds: [index * 20, 0, 16, 16] as const,
    clipChain: [] as const,
    opacity: 1,
    ports: [] as const,
    picture: pic as unknown as SdkScene['nodes'][number]['picture'],
    guard: null,
    ...(batchId !== undefined ? { batchId } : {}),
  };
}

describe('H1/H2 hardening regressions', () => {
  it('invalidates staticBatches by cell key rather than next batch index during delta application', () => {
    const batch0Pic = makeDisposable('batch-cell-0-0');
    const batch1Pic = makeDisposable('batch-cell-1-0');
    const nodes = [
      makeFakeNode('n0', 0, 0),
      makeFakeNode('n1', 1, 0),
      makeFakeNode('n2', 2, 1),
      makeFakeNode('n3', 3, 1),
      makeFakeNode('mover', 4),
    ];
    const base: SdkScene = {
      stamp: makeFakeStamp(1),
      nodes,
      reconnectPorts: [],
      hasVisualRegions: false,
      viewIndex: {
        all: [0, 1, 2, 3, 4],
        always: [],
        cells: { '0,0': [0, 1], '1,0': [2, 3], '2,0': [4] },
      },
      staticBatches: [
        { origin: [0, 0], bounds: [0, 0, 100, 100], picture: batch0Pic as never, nodeIndices: [0, 1] },
        { origin: [VIEW_INDEX_CELL_SIZE, 0], bounds: [VIEW_INDEX_CELL_SIZE, 0, 100, 100], picture: batch1Pic as never, nodeIndices: [2, 3] },
      ],
    };

    // Mover enters cell 1,0 (non-batched node entering a batched cell). In next scene, batch index 0 is renumbered to cell 0,0.
    const nextNodes = nodes.slice();
    nextNodes[4] = { ...makeFakeNode('mover', 4, 0), elementGeneration: 2, matrix: [1, 0, 0, 1, VIEW_INDEX_CELL_SIZE + 10, 0] };
    const next: SdkScene = {
      ...base,
      stamp: makeFakeStamp(2),
      nodes: nextNodes,
      viewIndex: {
        all: [0, 1, 2, 3, 4],
        always: [],
        cells: { '0,0': [0, 1], '1,0': [2, 3, 4] },
      },
      staticBatches: [
        { origin: [0, 0], bounds: [0, 0, 100, 100], picture: makeDisposable('next-batch-0') as never, nodeIndices: [0, 1] },
      ],
    };

    const delta = prepareCanvasSceneDelta(base, next);
    expect(delta).not.toBeNull();
    const applied = applyCanvasSceneDelta(base, delta!);
    expect(applied).not.toBeNull();
    // Cell 0,0 batch (index 0) must stay intact; cell 1,0 batch (index 1) must be invalidated!
    expect(applied!.staticBatches?.[0]).not.toBeNull();
    expect(applied!.staticBatches?.[1]).toBeNull();
  });

  it('protects preparation-cache handles on rejected scenes and keeps untouched delta staticBatches alive', () => {
    const ledger = new CanvasResourceLedger();
    const cachedSet = new Set<object>();
    const lifecycle = new SceneResourceLifecycle(ledger, { isProtected: (h) => cachedSet.has(h) });
    const cachedPic = makeDisposable('cached-pic');
    const baseBatchPic = makeDisposable('base-batch-pic');
    const nextBatchPic = makeDisposable('next-batch-pic');
    cachedSet.add(cachedPic);

    const base: SdkScene = {
      stamp: makeFakeStamp(1),
      nodes: [{ ...makeFakeNode('a', 0, 0), picture: cachedPic as never }],
      reconnectPorts: [],
      hasVisualRegions: false,
      staticBatches: [{ origin: [0, 0], bounds: [0, 0, 50, 50], picture: baseBatchPic as never, nodeIndices: [0] }],
    };
    lifecycle.publish(1, base);
    lifecycle.complete(1, true);

    // Rejected pending scene sharing rejectedPic in preparation cache must not eagerly dispose rejectedPic!
    const rejectedPic = makeDisposable('rejected-cached-pic');
    cachedSet.add(rejectedPic);
    const rejected: SdkScene = {
      stamp: makeFakeStamp(2),
      nodes: [{ ...makeFakeNode('a', 0), picture: rejectedPic as never }],
      reconnectPorts: [],
      hasVisualRegions: false,
    };
    lifecycle.publish(2, rejected);
    lifecycle.complete(2, false);
    expect(rejectedPic.disposed).toBe(0);
    lifecycle.flushRetired();
    expect(rejectedPic.disposed).toBe(0);

    // Delta publish keeps baseBatchPic retained even though next scene carries a different batch picture.
    const next: SdkScene = {
      stamp: makeFakeStamp(3),
      nodes: [{ ...makeFakeNode('a', 0), picture: cachedPic as never }],
      reconnectPorts: [],
      hasVisualRegions: false,
      staticBatches: [{ origin: [0, 0], bounds: [0, 0, 50, 50], picture: nextBatchPic as never, nodeIndices: [0] }],
    };
    lifecycle.publishDelta(3, next, base);
    lifecycle.complete(3, true);
    lifecycle.flushRetired();
    expect(baseBatchPic.disposed).toBe(0);

    cachedSet.clear();
    lifecycle.close();
    expect(baseBatchPic.disposed).toBe(1);
    expect(nextBatchPic.disposed).toBe(1);
    expect(rejectedPic.disposed).toBe(1);
    expect(() => ledger.assertZeroLeaks()).not.toThrow();
  });

  it('defers discarding export-pinned ImageCache entries on unmount until export pin releases', async () => {
    const ledger = new CanvasResourceLedger();
    const asset: AssetRecord = {
      id: 'img-1', kind: 'image', uri: 'file:///a.png', width: 64, height: 64,
      mimeType: 'image/png', hash: 'h1',
    };
    const request: ImageRequest = { key: 'img-1:64x64', asset, width: 64, height: 64 };
    const discard = vi.fn();
    const cache = new ImageCache<{ id: string }>(
      async (_asset, _signal, admit) => {
        const result = await admit(64 * 64 * 4, async () => ({
          image: { id: 'img-handle' },
          bytes: 64 * 64 * 4,
          discard,
        }));
        if (!result) throw new Error('denied');
        return result;
      },
      () => {},
      undefined,
      ledger,
    );
    const pin = cache.pin([request]);
    expect(pin).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(pin!.get(request.key)).toMatchObject({ status: 'ready' });

    // Unmount disposes the cache while export still holds the pin.
    cache.dispose();
    expect(discard).not.toHaveBeenCalled();

    // Once export releases the pin, the handle is discarded and ledger returns to zero leaks.
    pin!.release();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(() => ledger.assertZeroLeaks()).not.toThrow();
  });

  it('keeps NativeInPlaceTextEditor in RETIRING until verified presentation confirms the committed SceneStamp', () => {
    const engine = new CanvasEngine('retire-barrier-test');
    engine.register({
      type: 'test.box',
      version: 1,
      defaults: { label: 'before' },
      schema: () => true,
      textProperty: 'label',
      prepare: ({ label }) => ({
        bounds: [0, 0, 220, 80],
        draw: [
          { kind: 'rect', rect: [0, 0, 220, 80], fill: '#253459' },
          { kind: 'text', at: [8, 20], text: String(label), color: '#eef5ff', size: 16 },
        ],
      }),
    });
    engine.transaction('Seed', (tx) => {
      tx.create({ id: 't1', type: 'test.box', transform: { matrix: [1, 0, 0, 1, 40, 40] }, props: { label: 'before' } });
    });
    const runtime = createCanvasRuntime(engine, { initialViewport: [800, 600] });

    const opened = runtime.beginTextEdit('t1');
    expect(opened.ok).toBe(true);
    if (!opened.ok || opened.mode !== 'in-place') throw new Error('expected in-place');
    runtime.inPlaceHost.onMounted(opened.identity);
    runtime.inPlaceHost.onLayoutReady(opened.identity);
    runtime.inPlaceHost.onContentReady(opened.identity);
    runtime.inPlaceHost.beginActivation(opened.identity);
    runtime.inPlaceHost.onFocusConfirmed(opened.identity);
    runtime.inPlaceHost.onInput(opened.identity, 1, 'after', 'inactive');
    runtime.inPlaceHost.onEndEditing(opened.identity, 'after', true);

    const staleStamp = engine.scene.stamp;
    const commit = runtime.commitTextEdit();
    expect(commit).not.toBeNull();
    expect(runtime.getElementProperty('t1', 'label')).toBe('after');

    // Logical commit MUST NOT immediately unmount the cover!
    const retiring = runtime.getEditing();
    expect(retiring.active).toBe(false);
    expect(retiring.hostSnapshot.state).toBe('RETIRING');
    expect(retiring.hostSnapshot.retiringTo).toEqual(engine.scene.stamp);

    // Stale stamp or wrong routeEpoch must be rejected.
    expect(runtime.confirmInPlacePresentation(staleStamp, opened.identity.routeEpoch)).toBe(false);
    expect(runtime.confirmInPlacePresentation(engine.scene.stamp, opened.identity.routeEpoch + 99)).toBe(false);
    expect(runtime.getEditing().hostSnapshot.state).toBe('RETIRING');

    // Verified presentation of the committed stamp completes retirement cleanly.
    expect(runtime.confirmInPlacePresentation(engine.scene.stamp, opened.identity.routeEpoch)).toBe(true);
    expect(runtime.getEditing().hostSnapshot.state).toBe('UNMOUNTED');

    runtime.dispose();
  });

  it('ref-counts active Graphite views to prevent single-view unmount from globally purging co-existing views', () => {
    while (hasActiveGraphiteViews()) releaseActiveGraphiteView();
    expect(acquireActiveGraphiteView()).toBe(1);
    expect(acquireActiveGraphiteView()).toBe(2);
    expect(releaseActiveGraphiteView()).toBe(1);
    expect(hasActiveGraphiteViews()).toBe(true);
    expect(releaseActiveGraphiteView()).toBe(0);
    expect(hasActiveGraphiteViews()).toBe(false);
  });
});
