import { expect, test, vi } from 'vitest';
import { CanvasEngine, CanvasError, CanvasExporter } from '../dist/index.js';

function fixture() {
  const engine = new CanvasEngine('export-test');
  engine.transaction('Seed', (tx) => {
    tx.putAsset({ id: 'photo', contentId: 'v1', uri: 'asset:old', version: 1 });
    tx.putAsset({ id: 'other', contentId: 'other', uri: 'asset:other', version: 1 });
    tx.create({ id: 'clip', type: 'frame', props: { width: 100, height: 50 } });
    tx.create({ id: 'photo', type: 'image', parentId: 'clip', transform: { matrix: [1, 0, 0, 1, 80, 10] },
      props: { assetId: 'photo', width: 32, height: 20 } });
    tx.create({ id: 'outside', type: 'image', transform: { matrix: [1, 0, 0, 1, 250, 250] }, props: { assetId: 'other', width: 20, height: 20 } });
  });
  return engine;
}

test('element export freezes clipping, bounds, and asset identity while document and history continue', async () => {
  const engine = fixture();
  const renderer = vi.fn(async (snapshot) => ({ bytes: Uint8Array.of(snapshot.stamp.documentRevision, snapshot.assets[0].version) }));
  const exporter = new CanvasExporter({ id: 'test', fonts: [], render: renderer });
  const snapshot = exporter.capture(engine, { target: { elementIds: ['photo'] }, format: 'jpeg', scale: 2 });
  expect(snapshot).toMatchObject({ width: 40, height: 40, region: [80, 10, 20, 20], elementIds: ['photo'], clipIds: ['clip'],
    assetPolicy: 'wait', assetWaitMs: 5000, definitions: [{ type: 'image', version: 1 }, { type: 'frame', version: 1 }] });
  const job = exporter.start(snapshot);
  engine.transaction('Replace', (tx) => tx.putAsset({ id: 'photo', contentId: 'v2', uri: 'asset:new', version: 2 }));
  engine.transaction('Delete live content', (tx) => tx.remove('photo'));
  engine.undo();
  expect(engine.document.assets.photo.version).toBe(2);
  expect(engine.document.documentRevision).toBe(4);
  expect(snapshot.assets.map(({ uri }) => uri)).toStrictEqual(['asset:old']);
  const result = await job.result;
  expect(result.mimeType).toBe('image/jpeg');
  expect(result.bytes).toStrictEqual(Uint8Array.of(1, 1));
  expect((await exporter.start(snapshot).result).bytes).toStrictEqual(result.bytes);
});

test('concurrent export is rejected until cancellation releases the active renderer', async () => {
  const engine = fixture();
  let release;
  const renderer = vi.fn((_snapshot, signal) => new Promise((resolve) => {
    release = () => { expect(signal.aborted).toBe(true); resolve({ bytes: Uint8Array.of(1) }); };
  }));
  const exporter = new CanvasExporter({ id: 'test', fonts: [], render: renderer });
  const snapshot = exporter.capture(engine, { target: { region: [70, 1, 30, 43] }, format: 'png' });
  const job = exporter.start(snapshot);
  await Promise.resolve();
  job.cancel();
  expect(() => exporter.start(snapshot)).toThrow('active export');
  release();
  await expect(job.result).rejects.toMatchObject({ code: 'EXPORT_CANCELLED' });
  renderer.mockResolvedValueOnce({ bytes: Uint8Array.of(2) });
  await expect(exporter.start(snapshot).result).resolves.toMatchObject({ bytes: Uint8Array.of(2) });
});

test('oversize and unsupported exports fail before rendering and placeholders require opt-in', async () => {
  const engine = fixture();
  const renderer = vi.fn(async () => ({ bytes: Uint8Array.of(1), placeholderAssetIds: ['photo'] }));
  const exporter = new CanvasExporter({ id: 'test', fonts: [], render: renderer });
  expect(() => exporter.capture(engine, { target: { region: [0, 0, 4097, 1] }, format: 'png' })).toThrow('pixel budget');
  expect(() => exporter.capture(engine, { target: { region: [0, 0, 2048, 2049] }, format: 'png' })).toThrow('pixel budget');
  const external = { type: 'test.native', version: 1, defaults: {}, schema: () => true, prepare: () => ({ bounds: null, draw: [] }) };
  engine.register(external);
  engine.transaction('Add native definition', (tx) => tx.create({ id: 'foreign', type: external.type }));
  engine.unregister(external.type);
  expect(() => exporter.capture(engine, { target: { elementIds: ['foreign'] }, format: 'png' })).toThrow('foreign');
  expect(renderer).toHaveBeenCalledTimes(0);
  const options = { target: { elementIds: ['photo'] }, format: 'png' };
  await expect(exporter.start(exporter.capture(engine, options)).result).rejects.toMatchObject({ code: 'EXPORT_ASSET_MISSING' });
  await expect(exporter.start(exporter.capture(engine, { ...options, assetPolicy: 'placeholder' })).result)
    .resolves.toMatchObject({ placeholderAssetIds: ['photo'] });
  renderer.mockRejectedValueOnce(new CanvasError('EXPORT_ASSET_TIMEOUT', 'photo deadline'));
  await expect(exporter.start(exporter.capture(engine, options)).result).rejects.toMatchObject({ code: 'EXPORT_ASSET_TIMEOUT' });
});

test('WebP requires an explicitly capable renderer, preserves the requested quality, and rejects a mislabeled image', async () => {
  const engine = fixture();
  const options = { target: { elementIds: ['photo'] }, format: 'webp', webpQuality: 100 };
  const webp = Uint8Array.of(82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 0, 0, 0, 0);
  const render = vi.fn(async () => ({ bytes: webp }));
  const legacy = new CanvasExporter({ id: 'legacy', fonts: [], render });
  expect(() => legacy.capture(engine, options)).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_EXPORT_FORMAT' }));
  const exporter = new CanvasExporter({ id: 'test-webp', fonts: [], formats: ['webp'], render });
  expect(() => exporter.capture(engine, { ...options, webpQuality: 101 })).toThrow(expect.objectContaining({ code: 'INVALID_EXPORT' }));
  const snapshot = exporter.capture(engine, options);
  expect(snapshot.webpQuality).toBe(100);
  await expect(exporter.start(snapshot).result).resolves.toMatchObject({ bytes: webp, mimeType: 'image/webp' });
  render.mockResolvedValueOnce({ bytes: Uint8Array.of(137, 80, 78, 71) });
  await expect(exporter.start(snapshot).result).rejects.toMatchObject({ code: 'EXPORT_RENDER_FAILED' });
});
