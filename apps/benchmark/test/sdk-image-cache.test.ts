import { expect, test, vi } from 'vitest';
import type { AssetRecord, SceneStamp } from '@canvexa/core';
import { ImageCache, imageKey, imageRectangles, type ImageSnapshot, type LoadedImage } from '@canvexa/react-native/interaction';

function loader(limits = { assets: 3, bytes: 32, concurrent: 2 }) {
  const requests: { readonly asset: AssetRecord; readonly signal: AbortSignal;
    resolve: (result: LoadedImage<string>) => void }[] = [];
  const frames: ImageSnapshot<string>[] = [];
  const cache = new ImageCache<string>((asset, signal) => new Promise((resolve) => requests.push({ asset, signal, resolve })),
    (snapshot) => frames.push(snapshot), limits);
  const request = (key: string, version = 1) => ({ key, asset: { id: key, contentId: key, uri: 'asset:' + key, version } });
  return { cache, request, requests, frames };
}

test('asset identity includes document generation, content version and both URIs', () => {
  const base: SceneStamp = { documentId: 'test', documentGeneration: 1, documentRevision: 1, sceneRevision: 1,
    registryRevision: 1, metricsRevision: 0 };
  const asset = { id: 'photo', contentId: 'photo-v1', version: 1, uri: 'asset:full', thumbnailUri: 'asset:small' };
  const original = imageKey(base, asset);
  expect(imageKey({ ...base, documentRevision: 2, sceneRevision: 2 }, asset)).toBe(original);
  expect(imageKey({ ...base, documentGeneration: 2 }, asset)).not.toBe(original);
  expect(imageKey(base, { ...asset, version: 2 })).not.toBe(original);
  expect(imageKey(base, { ...asset, thumbnailUri: 'asset:other' })).not.toBe(original);
});

test('discards late completion for a removed key even when it has been added again', async () => {
  const { cache, request, requests, frames } = loader();
  const a = request('A');
  cache.sync([a]);
  cache.sync([]);
  expect(requests[0].signal.aborted).toBe(true);
  cache.sync([a]);
  const drop = vi.fn();
  requests[0].resolve({ image: 'obsolete', bytes: 16, discard: drop });
  await Promise.resolve();
  expect(drop).toHaveBeenCalledOnce();
  expect(frames.at(-1)?.images).toStrictEqual({});
  requests[1].resolve({ image: 'current', bytes: 16, discard: vi.fn() });
  await Promise.resolve();
  expect(frames.at(-1)?.images).toStrictEqual({ A: 'current' });
});

test('bounds concurrent jobs and retries budget failures when retained images are retired', async () => {
  const { cache, request, requests, frames } = loader({ assets: 2, bytes: 16, concurrent: 1 });
  const a = request('A'), b = request('B');
  cache.sync([a, b, request('omitted')]);
  expect(requests).toHaveLength(1);
  expect(frames.at(-1)).toMatchObject({ pending: 2, failed: 1 });
  const published = vi.fn();
  requests[0].resolve({ image: 'a', bytes: 16, discard: published });
  await Promise.resolve();
  expect(requests[1].asset.id).toBe('B');
  const excess = vi.fn();
  requests[1].resolve({ image: 'too-large-for-budget', bytes: 16, discard: excess });
  await Promise.resolve();
  expect(excess).toHaveBeenCalledOnce();
  expect(frames.at(-1)).toMatchObject({ pending: 0, failed: 2, images: { A: 'a' } });
  cache.sync([b]);
  expect(published).not.toHaveBeenCalled();
  expect(requests[2].asset.id).toBe('B');
  requests[2].resolve({ image: 'b', bytes: 16, discard: vi.fn() });
  await Promise.resolve();
  expect(frames.at(-1)).toMatchObject({ pending: 0, failed: 0, images: { B: 'b' } });
});

test('export pins keep the old decode alive across replacement and release export-only resources', async () => {
  const { cache, request, requests, frames } = loader();
  const old = request('old'), next = request('next');
  cache.sync([old]);
  const pin = cache.pin([old]);
  if (!pin) throw Error('Missing export pin');
  cache.sync([next]);
  expect(requests[0].signal.aborted).toBe(false);
  const drop = vi.fn();
  requests[0].resolve({ image: 'frozen', bytes: 12, discard: drop });
  await Promise.resolve();
  expect(pin.get('old')).toStrictEqual({ status: 'ready', image: 'frozen' });
  expect(frames.at(-1)?.images).toStrictEqual({});
  pin.release();
  expect(drop).toHaveBeenCalledOnce();
  expect(frames.at(-1)?.residentBytes).toBe(0);
});

test('cancelled export pins abort unshared work and discard the raced completion', async () => {
  const { cache, request, requests } = loader({ assets: 1, bytes: 16, concurrent: 1 });
  const pending = request('pending');
  const pin = cache.pin([pending]);
  if (!pin) throw Error('Missing export pin');
  expect(cache.pin([request('extra')])).toBeNull();
  pin.release();
  expect(requests[0].signal.aborted).toBe(true);
  const drop = vi.fn();
  requests[0].resolve({ image: 'late', bytes: 16, discard: drop });
  await Promise.resolve();
  expect(drop).toHaveBeenCalledOnce();
});

function rasterLoader() {
  const allocations: { id: string; finish: (image: LoadedImage<string> | null) => void }[] = [];
  const frames: ImageSnapshot<string>[] = [];
  const cache = new ImageCache<string>(async (asset, _signal, reserve) => {
    const result = await reserve(12, () => new Promise((finish) => allocations.push({ id: asset.id, finish })));
    if (!result) throw Error('Image unavailable');
    return result;
  }, (frame) => { frames.push(frame); }, { assets: 4, bytes: 16, concurrent: 3 });
  const request = (id: string) => ({ key: id, asset: { id, contentId: id, uri: 'asset:' + id, version: 1 } });
  return { cache, request, allocations, frames };
}

test('reserves bytes before raster allocation and retries after resident pixels leave', async () => {
  const { cache, request, allocations, frames } = rasterLoader();
  const a = request('a'), b = request('b');
  cache.sync([a, b]);
  await vi.waitFor(() => expect(allocations.map(({ id }) => id)).toEqual(['a']));
  allocations[0].finish({ image: 'a', bytes: 12, discard: vi.fn() });
  await vi.waitFor(() => expect(frames.at(-1)).toMatchObject({ pending: 0, failed: 1, residentBytes: 12,
    reservedRasterBytes: 0, peakRasterBytes: 12, rasterBudgetBytes: 16 }));
  expect(allocations).toHaveLength(1);

  cache.sync([b]);
  await vi.waitFor(() => expect(allocations.map(({ id }) => id)).toEqual(['a', 'b']));
  allocations[1].finish({ image: 'b', bytes: 12, discard: vi.fn() });
  await vi.waitFor(() => expect(frames.at(-1)).toMatchObject({ pending: 0, failed: 0, images: { b: 'b' }, peakRasterBytes: 12 }));
});

test('cancels queued claims but keeps an active export allocation charged until native decode settles', async () => {
  const { cache, request, allocations, frames } = rasterLoader();
  const old = request('old-export'), removed = request('removed'), live = request('live');
  const pin = cache.pin([old]);
  if (!pin) throw Error('Missing export pin');
  cache.sync([removed, live]);
  await vi.waitFor(() => expect(allocations.map(({ id }) => id)).toEqual(['old-export']));
  pin.release();
  cache.sync([live]);
  expect(frames.at(-1)).toMatchObject({ reservedRasterBytes: 12, pending: 1 });
  await Promise.resolve();
  expect(allocations).toHaveLength(1);
  const discard = vi.fn();
  allocations[0].finish({ image: 'obsolete', bytes: 12, discard });
  await vi.waitFor(() => expect(allocations.map(({ id }) => id)).toEqual(['old-export', 'live']));
  expect(discard).toHaveBeenCalledOnce();
  allocations[1].finish({ image: 'live', bytes: 12, discard: vi.fn() });
  await vi.waitFor(() => expect(frames.at(-1)).toMatchObject({ images: { live: 'live' }, reservedRasterBytes: 0, peakRasterBytes: 12 }));
});

function encodedLoader(waitMs = 10_000) {
  const allocations: { id: string; finish: (image: LoadedImage<string> | null) => void }[] = [];
  const frames: ImageSnapshot<string>[] = [];
  const cache = new ImageCache<string>(async (asset, _signal, _reserveRaster, stage) => {
    const result = await stage(12, () => new Promise((finish) => allocations.push({ id: asset.id, finish })));
    if (!result) throw Error('Encoded image unavailable');
    return result;
  }, (frame) => { frames.push(frame); }, { assets: 4, bytes: 32, concurrent: 3, encodedBytes: 16, encodedWaitMs: waitMs });
  const request = (id: string) => ({ key: id, asset: { id, contentId: id, uri: 'asset:' + id, version: 1 } });
  return { cache, request, allocations, frames };
}

test('encoded reservations span old export work and cancel a queued key before it reads bytes', async () => {
  const { cache, request, allocations, frames } = encodedLoader();
  const pin = cache.pin([request('old-export')]);
  if (!pin) throw Error('Missing export pin');
  const live = request('live');
  cache.sync([request('removed'), live]);
  pin.release();
  cache.sync([live]);
  expect(allocations.map(({ id }) => id)).toEqual(['old-export']);
  expect(frames.at(-1)?.encoded).toMatchObject({ budgetBytes: 16, reservedBytes: 12, peakBytes: 12, waiting: 1, peakWaiting: 2 });
  const discard = vi.fn();
  allocations[0].finish({ image: 'obsolete', bytes: 5, discard });
  await vi.waitFor(() => expect(allocations.map(({ id }) => id)).toEqual(['old-export', 'live']));
  expect(discard).toHaveBeenCalledOnce();
  allocations[1].finish({ image: 'live', bytes: 6, discard: vi.fn() });
  await vi.waitFor(() => expect(frames.at(-1)).toMatchObject({ images: { live: 'live' },
    encoded: { reservedBytes: 0, waiting: 0, timeouts: 0, peakBytes: 12 } }));
});

test('staging deadline stops a waiting job without releasing the bytes of an unfinished job', async () => {
  vi.useFakeTimers();
  try {
    const { cache, request, allocations, frames } = encodedLoader(40);
    cache.sync([request('active'), request('expired')]);
    await vi.advanceTimersByTimeAsync(41);
    expect(allocations.map(({ id }) => id)).toEqual(['active']);
    expect(frames.at(-1)).toMatchObject({ pending: 1, failed: 1,
      encoded: { reservedBytes: 12, waiting: 0, timeouts: 1, waitLimitMs: 40 } });
    allocations[0].finish({ image: 'active', bytes: 5, discard: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(frames.at(-1)).toMatchObject({ pending: 0, failed: 1, images: { active: 'active' },
      encoded: { reservedBytes: 0, peakBytes: 12, timeouts: 1 } });
  } finally {
    vi.useRealTimers();
  }
});

test('fits and crops in source pixels while keeping author bounds stable', () => {
  expect(imageRectangles(200, 100, [10, 20, 100, 100], undefined, 'cover')).toStrictEqual([
    [50, 0, 100, 100], [10, 20, 100, 100],
  ]);
  expect(imageRectangles(200, 100, [10, 20, 100, 100], undefined, 'contain')).toStrictEqual([
    [0, 0, 200, 100], [10, 45, 100, 50],
  ]);
  expect(imageRectangles(400, 200, [10, 20, 100, 100], [0.25, 0.2, 0.5, 0.5])).toStrictEqual([
    [100, 40, 200, 100], [10, 20, 100, 100],
  ]);
});
