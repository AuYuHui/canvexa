import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasEngine, type AssetRecord } from '@canvexa/core';
import type { SkImage } from 'react-native-skia';

const { runtimeHarness } = vi.hoisted(() => {
  type Cleanup = void | (() => void);
  type EffectSlot = { deps?: readonly unknown[]; cleanup?: Cleanup };
  type HookInstance = {
    slots: unknown[];
    effects: Map<number, EffectSlot>;
    pendingEffects: Array<{ index: number; fn: () => Cleanup; deps?: readonly unknown[] }>;
  };

  let active: HookInstance | null = null;
  let cursor = 0;
  let rerenderCallback: (() => void) | null = null;

  const uiQueue: Array<() => void> = [];
  const rnQueue: Array<() => void> = [];
  const events: string[] = [];
  let autoFlushQueues = false;

  const createWorkletRuntimeMock = vi.fn((opts: unknown) => ({ __runtime: opts }));
  const purgeGpuResourcesMock = vi.fn(() => {
    events.push('purgeGpuResources');
  });
  const decodeCanvasImageMock = vi.fn();

  function sameDeps(a?: readonly unknown[], b?: readonly unknown[]): boolean {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  function flushQueues() {
    while (uiQueue.length || rnQueue.length) {
      while (uiQueue.length) {
        const fn = uiQueue.shift()!;
        fn();
      }
      while (rnQueue.length) {
        const fn = rnQueue.shift()!;
        fn();
      }
    }
  }

  function mount<T>(render: () => T) {
    const instance: HookInstance = { slots: [], effects: new Map(), pendingEffects: [] };
    let latest!: T;
    let mounted = true;

    const runEffects = () => {
      const pending = instance.pendingEffects.splice(0, instance.pendingEffects.length);
      for (const item of pending) {
        const prev = instance.effects.get(item.index);
        if (prev && sameDeps(prev.deps, item.deps)) continue;
        prev?.cleanup?.();
        const cleanup = item.fn();
        instance.effects.set(item.index, { deps: item.deps, cleanup });
      }
    };

    const runRender = () => {
      if (!mounted) return;
      active = instance;
      cursor = 0;
      rerenderCallback = runRender;
      try {
        latest = render();
      } finally {
        active = null;
      }
      runEffects();
    };

    runRender();

    return {
      get current(): T {
        return latest;
      },
      rerender() {
        runRender();
      },
      unmount() {
        if (!mounted) return;
        mounted = false;
        for (const effect of instance.effects.values()) {
          effect.cleanup?.();
        }
        instance.effects.clear();
        if (rerenderCallback === runRender) rerenderCallback = null;
      },
    };
  }

  return {
    runtimeHarness: {
      mount,
      events,
      uiQueue,
      rnQueue,
      flushQueues,
      setAutoFlush(value: boolean) {
        autoFlushQueues = value;
      },
      reset() {
        uiQueue.length = 0;
        rnQueue.length = 0;
        events.length = 0;
        autoFlushQueues = false;
        createWorkletRuntimeMock.mockClear();
        purgeGpuResourcesMock.mockClear();
        decodeCanvasImageMock.mockReset();
      },
      createWorkletRuntimeMock,
      purgeGpuResourcesMock,
      decodeCanvasImageMock,
      scheduleOnUI(fn: (...args: unknown[]) => void, ...args: unknown[]) {
        events.push('scheduleOnUI');
        const task = () => fn(...args);
        if (autoFlushQueues) task();
        else uiQueue.push(task);
      },
      scheduleOnRN(fn: (...args: unknown[]) => void, ...args: unknown[]) {
        events.push('scheduleOnRN');
        const task = () => fn(...args);
        if (autoFlushQueues) task();
        else rnQueue.push(task);
      },
      useState<T>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const inst = active!;
        const idx = cursor++;
        if (!(idx in inst.slots)) {
          inst.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
        }
        const setState = (next: T | ((prev: T) => T)) => {
          const prev = inst.slots[idx] as T;
          const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
          if (Object.is(prev, resolved)) return;
          inst.slots[idx] = resolved;
          rerenderCallback?.();
        };
        return [inst.slots[idx] as T, setState];
      },
      useRef<T>(init: T): { current: T } {
        const inst = active!;
        const idx = cursor++;
        if (!(idx in inst.slots)) inst.slots[idx] = { current: init };
        return inst.slots[idx] as { current: T };
      },
      useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]): T {
        const inst = active!;
        const idx = cursor++;
        const prev = inst.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
        if (prev && sameDeps(prev.deps, deps)) return prev.fn;
        inst.slots[idx] = { fn, deps };
        return fn;
      },
      useEffect(fn: () => Cleanup, deps?: readonly unknown[]) {
        const inst = active!;
        const idx = cursor++;
        inst.pendingEffects.push({ index: idx, fn, deps });
      },
      useSharedValue<T>(init: T) {
        const inst = active!;
        const idx = cursor++;
        if (!(idx in inst.slots)) {
          let current = init;
          const history: T[] = [];
          const shared = {
            get value() {
              return current;
            },
            set value(next: T) {
              current = next;
              history.push(next);
            },
            get() {
              return current;
            },
            set(next: T) {
              current = next;
              history.push(next);
            },
            history,
          };
          inst.slots[idx] = shared;
        }
        return inst.slots[idx];
      },
    },
  };
});

vi.mock('react', () => ({
  useCallback: runtimeHarness.useCallback,
  useEffect: runtimeHarness.useEffect,
  useRef: runtimeHarness.useRef,
  useState: runtimeHarness.useState,
}));

vi.mock('react-native-reanimated', () => ({
  useSharedValue: runtimeHarness.useSharedValue,
}));

vi.mock('react-native-skia', () => ({
  Skia: {
    purgeGpuResources: runtimeHarness.purgeGpuResourcesMock,
  },
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: runtimeHarness.createWorkletRuntimeMock,
  scheduleOnRN: runtimeHarness.scheduleOnRN,
  scheduleOnUI: runtimeHarness.scheduleOnUI,
}));

vi.mock('../src/image-decode.js', () => ({
  decodeCanvasImage: runtimeHarness.decodeCanvasImageMock,
}));

import { CanvasResourceLedger } from '../src/resource-ledger.js';
import { imageKey, originalImageKey, type ImageSnapshot } from '../src/sdk-image-cache.js';
import {
  createDefaultCanvasImageLoader,
  DEFAULT_IMAGE_PUBLISH_COALESCE_MS,
  readRemoteCanvasImage,
  useCanvasImages,
  type CanvasImageSourceLoader,
} from '../src/use-canvas-images.js';

function createFakeSkImage(id: string, width = 32, height = 32) {
  const dispose = vi.fn(() => {
    runtimeHarness.events.push(`dispose:${id}`);
  });
  const image = {
    id,
    width: () => width,
    height: () => height,
    dispose,
  } as unknown as SkImage & { readonly id: string; readonly dispose: ReturnType<typeof vi.fn> };
  return image;
}

function createImageEngine(assets: readonly AssetRecord[]): CanvasEngine {
  const engine = new CanvasEngine('use-canvas-images-test');
  engine.transaction('Seed assets', (tx) => {
    assets.forEach((asset, index) => {
      tx.putAsset(asset);
      tx.create({
        id: `img-${asset.id}`,
        type: 'image',
        transform: { matrix: [1, 0, 0, 1, index * 120, 20] },
        props: { assetId: asset.id, width: 100, height: 100, fit: 'cover', placeholder: '#223344' },
      });
    });
  });
  return engine;
}

function mockDecodeSuccess(bytes = 4096) {
  const created = new Map<string, ReturnType<typeof createFakeSkImage>>();
  runtimeHarness.decodeCanvasImageMock.mockImplementation(
    async (_worker: unknown, encoded: string | Uint8Array, admit: (b: number, fn: () => Promise<unknown>) => Promise<unknown>) => {
      const label = typeof encoded === 'string' ? encoded : `bytes:${encoded.byteLength}`;
      return admit(bytes, async () => {
        const img = createFakeSkImage(label, 32, 32);
        created.set(label, img);
        return { image: img, bytes, decodeMs: 1, discard: () => img.dispose() };
      });
    },
  );
  return created;
}

afterEach(() => {
  vi.useRealTimers();
  runtimeHarness.reset();
  delete (globalThis as { __workletsCollectGarbage?: () => void }).__workletsCollectGarbage;
});

describe('useCanvasImages', () => {
  it('coalesces burst completions within 32ms and flushes immediately when pending reaches 0', async () => {
    vi.useFakeTimers();
    mockDecodeSuccess(1024);

    const assets: AssetRecord[] = [
      { id: 'a1', contentId: 'c1', version: 1, uri: 'custom:a1' },
      { id: 'a2', contentId: 'c2', version: 1, uri: 'custom:a2' },
      { id: 'a3', contentId: 'c3', version: 1, uri: 'custom:a3' },
      { id: 'a4', contentId: 'c4', version: 1, uri: 'custom:a4' },
    ];
    const engine = createImageEngine(assets);
    const resolvers = new Map<string, (payload: string) => void>();

    const loader: CanvasImageSourceLoader = (uri) => ({
      kind: 'encoded',
      stagedBytes: 256,
      read: () => new Promise<string>((resolve) => { resolvers.set(uri, resolve); }),
    });

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, { adaptive: false, loader }));
    const atlas = hook.current.atlas as typeof hook.current.atlas & { history: ImageSnapshot<SkImage>[] };

    // Initial sync schedules 3 concurrent loads (a1, a2, a3) with pending = 4; not yet published before 32ms.
    expect(atlas.history).toHaveLength(0);
    expect(resolvers.size).toBe(3);

    // Resolve a1 and a2 in a burst (a3 & a4 still pending => pending > 0).
    resolvers.get('custom:a1')!('img-a1');
    resolvers.get('custom:a2')!('img-a2');
    await vi.advanceTimersByTimeAsync(10);

    // Still inside the 32ms coalesce window, so no intermediate atlas snapshots were published!
    expect(atlas.history).toHaveLength(0);

    // Advance past 32ms coalesce window => exactly one coalesced publish containing a1 + a2.
    await vi.advanceTimersByTimeAsync(DEFAULT_IMAGE_PUBLISH_COALESCE_MS);
    expect(atlas.history).toHaveLength(1);
    expect(hook.current.status.ready).toBe(2);
    expect(hook.current.status.pending).toBe(2);

    // Resolve remaining a3 and a4 => pending reaches 0 and flushes IMMEDIATELY without waiting 32ms.
    resolvers.get('custom:a3')!('img-a3');
    await vi.advanceTimersByTimeAsync(0);
    expect(atlas.history).toHaveLength(1); // still pending=1, queued behind coalesce timer

    resolvers.get('custom:a4')!('img-a4');
    await vi.advanceTimersByTimeAsync(0);
    expect(atlas.history).toHaveLength(2);
    expect(hook.current.status.ready).toBe(4);
    expect(hook.current.status.pending).toBe(0);
    expect(hook.current.status.failed).toBe(0);

    hook.unmount();
  });

  it('supports preloaded and encoded custom loaders, data: URI fallback, and rejects oversized data URIs', async () => {
    mockDecodeSuccess(2048);
    const preloadedImage = createFakeSkImage('preloaded-tile', 64, 64);
    const preloadedDiscard = vi.fn();

    const smallPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const oversizedBase64 = 'A'.repeat(512);

    const assets: AssetRecord[] = [
      { id: 'preloaded', contentId: 'p1', version: 1, uri: 'asset:preloaded' },
      { id: 'custom-enc', contentId: 'e1', version: 1, uri: 'asset:custom-encoded' },
      { id: 'data-ok', contentId: 'd1', version: 1, uri: `data:image/png;base64,${smallPngBase64}` },
      { id: 'data-huge', contentId: 'd2', version: 1, uri: `data:image/png;base64,${oversizedBase64}` },
    ];
    const engine = createImageEngine(assets);

    const loader: CanvasImageSourceLoader = (uri) => {
      if (uri === 'asset:preloaded') {
        return { kind: 'preloaded', image: preloadedImage, bytes: 64 * 64 * 4, discard: preloadedDiscard };
      }
      if (uri === 'asset:custom-encoded') {
        return { kind: 'encoded', stagedBytes: 512, read: async () => 'custom-base64' };
      }
      // Return undefined to fall through to default loader (data: URI + https://)
      return undefined;
    };

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, {
      adaptive: false,
      coalesceMs: 0,
      maxEncodedBytes: 256,
      loader,
    }));

    await vi.waitFor(() => {
      expect(hook.current.status.pending).toBe(0);
      expect(hook.current.status.ready).toBe(3);
      expect(hook.current.status.failed).toBe(1);
    });

    const preloadedKey = imageKey(engine.scene.stamp, assets[0]);
    const customKey = imageKey(engine.scene.stamp, assets[1]);
    const dataOkKey = imageKey(engine.scene.stamp, assets[2]);
    const dataHugeKey = imageKey(engine.scene.stamp, assets[3]);
    const snapshot = hook.current.atlas.get();

    expect(snapshot.images[preloadedKey]).toBe(preloadedImage);
    expect(snapshot.images[customKey]).toBeDefined();
    expect(snapshot.images[dataOkKey]).toBeDefined();
    expect(snapshot.images[dataHugeKey]).toBeUndefined();

    // decodeCanvasImage was called for custom-encoded and data-ok, NOT for preloaded or rejected data-huge.
    expect(runtimeHarness.decodeCanvasImageMock).toHaveBeenCalledTimes(2);
    // Shared decode worklet runtime is reused (at most 1 creation across calls).
    expect(runtimeHarness.createWorkletRuntimeMock.mock.calls.length).toBeLessThanOrEqual(1);

    // Unmount and flush UI barrier => preloaded discard is invoked.
    hook.unmount();
    runtimeHarness.flushQueues();
    expect(preloadedDiscard).toHaveBeenCalledOnce();
  });

  it('enforces HTTPS, maxEncodedBytes, and AbortSignal in readRemoteCanvasImage & createDefaultCanvasImageLoader', async () => {
    const controller = new AbortController();

    // Non-HTTPS rejected
    await expect(readRemoteCanvasImage('http://example.com/a.png', controller.signal)).rejects.toThrow('HTTPS');

    // Streaming HTTPS within budget succeeds
    const chunk1 = new Uint8Array([1, 2, 3, 4]);
    const chunk2 = new Uint8Array([5, 6]);
    const okFetch = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'content-length': '6' }),
      body: new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(chunk1);
          stream.enqueue(chunk2);
          stream.close();
        },
      }),
    })) as unknown as typeof globalThis.fetch;

    const bytes = await readRemoteCanvasImage('https://cdn.example.com/pic.png', controller.signal, {
      maxEncodedBytes: 16,
      fetch: okFetch,
    });
    expect([...bytes]).toEqual([1, 2, 3, 4, 5, 6]);

    // Exceeds content-length header rejected before reading body
    const hugeHeaderFetch = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'content-length': '999' }),
      body: null,
    })) as unknown as typeof globalThis.fetch;
    await expect(readRemoteCanvasImage('https://cdn.example.com/big.png', controller.signal, {
      maxEncodedBytes: 16,
      fetch: hugeHeaderFetch,
    })).rejects.toThrow('byte limit');

    // Exceeds streamed bytes without content-length header rejected mid-stream
    const hugeStreamFetch = vi.fn(async () => ({
      ok: true,
      headers: new Headers(),
      body: new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new Uint8Array(10));
          stream.enqueue(new Uint8Array(10));
          stream.close();
        },
      }),
    })) as unknown as typeof globalThis.fetch;
    await expect(readRemoteCanvasImage('https://cdn.example.com/stream.png', controller.signal, {
      maxEncodedBytes: 16,
      fetch: hugeStreamFetch,
    })).rejects.toThrow('byte limit');

    // Aborted signal rejected immediately
    const aborted = new AbortController();
    aborted.abort();
    await expect(readRemoteCanvasImage('https://cdn.example.com/a.png', aborted.signal, { fetch: okFetch }))
      .rejects.toThrow('cancelled');

    // Default loader returns undefined for unknown schemes
    const defaultLoader = createDefaultCanvasImageLoader({ maxEncodedBytes: 64, fetch: okFetch });
    const dummyAsset: AssetRecord = { id: 'x', contentId: 'x', version: 1, uri: 'custom:x' };
    expect(defaultLoader('custom:x', dummyAsset, 'required')).toBeUndefined();
    const httpsSource = defaultLoader('https://cdn.example.com/pic.png', dummyAsset, 'required');
    expect(httpsSource?.kind).toBe('encoded');
  });

  it('drives adaptive viewport demand, originals, pinImages, auto scene subscription, and CanvasResourceLedger tracking', async () => {
    mockDecodeSuccess(2048);
    const ledger = new CanvasResourceLedger();
    const assets: AssetRecord[] = [
      { id: 'a1', contentId: 'c1', version: 1, uri: 'custom:full-1', thumbnailUri: 'custom:thumb-1' },
      { id: 'a2', contentId: 'c2', version: 1, uri: 'custom:full-2', thumbnailUri: 'custom:thumb-2' },
    ];
    const engine = createImageEngine(assets);
    const loader: CanvasImageSourceLoader = (uri) => ({
      kind: 'encoded',
      stagedBytes: 256,
      read: async () => uri,
    });

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, {
      adaptive: true,
      coalesceMs: 0,
      ledger,
      loader,
    }));

    // In adaptive mode, nothing loads until viewport demand arrives.
    expect(hook.current.status.ready).toBe(0);
    expect(hook.current.status.pending).toBe(0);

    const key1 = imageKey(engine.scene.stamp, assets[0]);
    const key2 = imageKey(engine.scene.stamp, assets[1]);
    const origKey1 = originalImageKey(key1);

    // Deliver viewport demand: a1 required, a2 prefetch.
    hook.current.requestViewportImages({
      stamp: engine.scene.stamp,
      required: [key1],
      prefetch: [key2],
      originals: [],
      quality: 'normal',
      pressure: { pendingFrames: 0, pendingImages: 0, residentRatio: 0, encodedWaiting: 0, maxDecodeMs: 0 },
      sampledAt: 100,
    });

    await vi.waitFor(() => {
      expect(hook.current.status.ready).toBe(1);
      expect(hook.current.status.originals).toBe(0);
      expect(hook.current.status.prefetch.ready).toBe(1);
    });
    expect(hook.current.atlas.get().thumbnails[key1]).toBe(true);
    expect(ledger.buckets.decodedImage.live).toBe(2); // a1 required + a2 prefetch

    // Request original for a1 via requestOriginals.
    hook.current.requestOriginals([key1]);
    await vi.waitFor(() => {
      expect(hook.current.status.originals).toBe(1);
    });
    expect(hook.current.atlas.get().images[origKey1]).toBeDefined();
    expect(ledger.buckets.decodedImage.live).toBe(3);

    // Pin a1 and drop it from viewport demand => pin keeps it alive in cache & export lease.
    const pin = hook.current.pinImages([{ key: key1, asset: assets[0], documentGeneration: engine.scene.stamp.documentGeneration }]);
    expect(pin).not.toBeNull();
    expect(pin!.get(key1).status).toBe('ready');

    hook.current.requestViewportImages({
      stamp: engine.scene.stamp,
      required: [],
      prefetch: [],
      originals: [],
      quality: 'normal',
      pressure: { pendingFrames: 0, pendingImages: 0, residentRatio: 0, encodedWaiting: 0, maxDecodeMs: 0 },
      sampledAt: 200,
    });
    expect(hook.current.status.ready).toBe(0);
    expect(pin!.get(key1).status).toBe('ready');
    pin!.release();

    // Verify auto-subscription to engine.subscribeScene when document option is omitted.
    const nonAdaptive = runtimeHarness.mount(() => useCanvasImages(engine, {
      adaptive: false,
      coalesceMs: 0,
      loader,
    }));
    await vi.waitFor(() => expect(nonAdaptive.current.status.ready).toBe(2));

    engine.transaction('Add third image', (tx) => {
      tx.putAsset({ id: 'a3', contentId: 'c3', version: 1, uri: 'custom:full-3' });
      tx.create({
        id: 'img-a3',
        type: 'image',
        transform: { matrix: [1, 0, 0, 1, 300, 20] },
        props: { assetId: 'a3', width: 100, height: 100, fit: 'cover', placeholder: '#223344' },
      });
    });
    await vi.waitFor(() => expect(nonAdaptive.current.status.ready).toBe(3));

    hook.unmount();
    nonAdaptive.unmount();
    runtimeHarness.flushQueues();
    expect(ledger.buckets.decodedImage.live).toBe(0);
    ledger.assertZeroLeaks('adaptive test');
  });

  it('executes the zero-leak unmount UI-barrier -> dispose -> purgeGpuResources + worklet GC sequence', async () => {
    const collectGarbage = vi.fn(() => {
      runtimeHarness.events.push('workletsCollectGarbage');
    });
    (globalThis as { __workletsCollectGarbage?: () => void }).__workletsCollectGarbage = collectGarbage;

    const decoded = mockDecodeSuccess(4096);
    const ledger = new CanvasResourceLedger();
    const assets: AssetRecord[] = [
      { id: 'u1', contentId: 'u1', version: 1, uri: 'custom:u1' },
      { id: 'u2', contentId: 'u2', version: 1, uri: 'custom:u2' },
    ];
    const engine = createImageEngine(assets);
    const loader: CanvasImageSourceLoader = (uri) => ({
      kind: 'encoded',
      stagedBytes: 256,
      read: async () => uri,
    });

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, {
      adaptive: false,
      coalesceMs: 0,
      ledger,
      loader,
    }));

    await vi.waitFor(() => {
      expect(hook.current.status.ready).toBe(2);
      expect(hook.current.status.pending).toBe(0);
    });
    expect(ledger.buckets.decodedImage.live).toBe(2);

    const img1 = decoded.get('custom:u1')!;
    const img2 = decoded.get('custom:u2')!;
    runtimeHarness.events.length = 0;

    // 1. Unmount: immediately clears RN atlas and schedules UI barrier; published images NOT disposed yet!
    hook.unmount();
    expect(Object.keys(hook.current.atlas.get().images)).toHaveLength(0);
    expect(img1.dispose).not.toHaveBeenCalled();
    expect(img2.dispose).not.toHaveBeenCalled();
    expect(runtimeHarness.uiQueue).toHaveLength(1);
    expect(runtimeHarness.rnQueue).toHaveLength(0);

    // 2. UI barrier runs on UI thread -> clears UI atlas and schedules disposeStore on RN.
    runtimeHarness.uiQueue.shift()!();
    expect(img1.dispose).not.toHaveBeenCalled();
    expect(runtimeHarness.rnQueue).toHaveLength(1);

    // 3. disposeStore runs on RN -> disposes retired SkImages, releases ledger leases, schedules final UI purge/GC.
    runtimeHarness.rnQueue.shift()!();
    expect(img1.dispose).toHaveBeenCalledOnce();
    expect(img2.dispose).toHaveBeenCalledOnce();
    expect(ledger.buckets.decodedImage.live).toBe(0);
    ledger.assertZeroLeaks('unmount zero-leak test');
    expect(runtimeHarness.purgeGpuResourcesMock).not.toHaveBeenCalled();
    expect(collectGarbage).not.toHaveBeenCalled();
    expect(runtimeHarness.uiQueue).toHaveLength(1);

    // 4. Final UI cleanup runs Skia.purgeGpuResources() and globalThis.__workletsCollectGarbage().
    runtimeHarness.uiQueue.shift()!();
    expect(runtimeHarness.purgeGpuResourcesMock).toHaveBeenCalledOnce();
    expect(collectGarbage).toHaveBeenCalledOnce();

    expect(runtimeHarness.events).toEqual([
      'scheduleOnUI',
      'scheduleOnRN',
      'dispose:custom:u1',
      'dispose:custom:u2',
      'scheduleOnUI',
      'purgeGpuResources',
      'workletsCollectGarbage',
    ]);
  });

  it('respects enabled: false without starting loads or creating a cache', () => {
    const loader = vi.fn<CanvasImageSourceLoader>();
    const engine = createImageEngine([{ id: 'x', contentId: 'x', version: 1, uri: 'custom:x' }]);

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, {
      enabled: false,
      adaptive: false,
      loader,
    }));

    expect(hook.current.enabled).toBe(false);
    expect(hook.current.status.ready).toBe(0);
    expect(hook.current.pinImages([])).toBeNull();
    expect(loader).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('clears a pending coalesce timer on unmount so it never publishes after unmount', async () => {
    vi.useFakeTimers();
    mockDecodeSuccess(1024);

    const assets: AssetRecord[] = [
      { id: 't1', contentId: 't1', version: 1, uri: 'custom:t1' },
      { id: 't2', contentId: 't2', version: 1, uri: 'custom:t2' },
    ];
    const engine = createImageEngine(assets);
    const resolvers = new Map<string, (payload: string) => void>();
    const loader: CanvasImageSourceLoader = (uri) => ({
      kind: 'encoded',
      stagedBytes: 256,
      read: () => new Promise<string>((resolve) => { resolvers.set(uri, resolve); }),
    });

    const hook = runtimeHarness.mount(() => useCanvasImages(engine, { adaptive: false, loader }));
    const atlas = hook.current.atlas as typeof hook.current.atlas & { history: ImageSnapshot<SkImage>[] };

    // Resolve t1 while t2 is still pending -> arms 32ms coalesce timer.
    resolvers.get('custom:t1')!('img-t1');
    await vi.advanceTimersByTimeAsync(5);
    expect(atlas.history).toHaveLength(0);

    // Unmount before 32ms elapses -> resets atlas to empty once, cancels timer.
    hook.unmount();
    expect(atlas.history).toHaveLength(1);
    expect(Object.keys(atlas.history[0].images)).toHaveLength(0);

    // Advancing past 32ms must NOT trigger any post-unmount publish!
    await vi.advanceTimersByTimeAsync(100);
    expect(atlas.history).toHaveLength(1);

    runtimeHarness.flushQueues();
  });
});
