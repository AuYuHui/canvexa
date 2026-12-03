import { expect, test, vi } from 'vitest';
import { CanvasEngine } from '../dist/index.js';

const key = 'test.document-codec';
const rect = (tx, id) => tx.create({ id, type: 'rect', props: { width: 24, height: 18, fill: '#3377aa' } });
const importer = (decode, version = 1) => ({ key, version, maxInputSize: 128, decode });
const exporter = (encode, version = 1) => ({ key, version, mimeType: 'application/x-test-canvas', maxOutputSize: 128, encode });
const target = { elementIds: ['image'] };

function fragment() {
  const author = new CanvasEngine('io-fragment');
  author.transaction('Seed imported group', (tx) => {
    tx.create({ id: 'root', type: 'frame', props: { width: 80, height: 50 } });
    tx.create({ id: 'child', type: 'rect', parentId: 'root', props: { width: 32, height: 15, fill: '#4499bb' } });
  });
  return { document: author.save(), roots: ['root'] };
}

function scene() {
  const engine = new CanvasEngine('io-export');
  engine.transaction('Seed asset and clip', (tx) => {
    tx.putAsset({ id: 'picture', contentId: 'blue', version: 1, uri: 'asset:blue' });
    tx.create({ id: 'clip', type: 'frame', props: { width: 90, height: 45 } });
    tx.create({ id: 'image', type: 'image', parentId: 'clip', props: { assetId: 'picture', width: 80, height: 42 } });
    rect(tx, 'excluded');
  });
  return engine;
}

test('imports a binary fragment through validation, remapping, offset and one author undo', async () => {
  const engine = new CanvasEngine('io-import');
  const discard = vi.fn();
  const decode = vi.fn(() => ({ ...fragment(), discard }));
  engine.registerImporter(importer(decode));
  const source = Uint8Array.of(1, 2, 3);
  const job = engine.startImport(key, source, [22, 18]);
  source[1] = 99;
  const { ids, roots } = await job.result;
  expect(decode.mock.calls[0][0]).toEqual(Uint8Array.of(1, 2, 3));
  expect(roots).toEqual([ids.root]);
  expect(engine.document.documentRevision).toBe(1);
  expect(engine.document.elements[ids.child].parentId).toBe(ids.root);
  expect(engine.scene.elements[ids.child].worldBounds).toEqual([22, 18, 32, 15]);
  expect(discard).not.toHaveBeenCalled();
  engine.undo();
  expect(engine.document.elements).toEqual({});
  engine.redo();
  expect(engine.scene.elements[ids.child].worldBounds).toEqual([22, 18, 32, 15]);
});

test.each([
  ['cancel', 'IMPORT_CANCELLED'], ['write', 'IMPORT_CONFLICT'], ['reload', 'IMPORT_CONFLICT'],
  ['unload and register again', 'IMPORTER_CHANGED'], ['reject bad fragment', 'INVALID_CLIPBOARD'],
])('discards staged resources on %s and safely releases the import slot', async (mode, code) => {
  const engine = new CanvasEngine('import-race');
  const discard = vi.fn();
  let ready;
  const pending = new Promise((resolve) => { ready = resolve; });
  const plugin = importer(() => pending);
  engine.registerImporter(plugin);
  const job = engine.startImport(key, 'pending');
  await Promise.resolve();
  if (mode === 'cancel') job.cancel();
  if (mode === 'write') engine.transaction('Live edit', (tx) => rect(tx, 'local'));
  if (mode === 'reload') engine.replaceDocument(engine.save());
  if (mode === 'unload and register again') {
    engine.unregisterImporter(key);
    engine.registerImporter(plugin);
  }
  const after = engine.document;
  expect(() => engine.startImport(key, 'too soon')).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY' }));
  ready({ ...fragment(), ...(mode === 'reject bad fragment' ? { roots: ['unknown'] } : {}), discard });
  await expect(job.result).rejects.toMatchObject({ code });
  expect(discard).toHaveBeenCalledOnce();
  expect(engine.document).toBe(after);
  engine.unregisterImporter(key);
  engine.registerImporter(importer(fragment, 2));
  await expect(engine.startImport(key, 'retry').result).resolves.toMatchObject({ roots: ['paste-1'] });
});

test('a cancellation from a commit observer cannot invalidate published import resources', async () => {
  const engine = new CanvasEngine('import-publication');
  const abort = vi.fn();
  const discard = vi.fn();
  engine.registerImporter(importer((_input, signal) => {
    signal.onAbort(abort);
    return { ...fragment(), discard };
  }));
  const job = engine.startImport(key, 'publish');
  const unsubscribe = engine.subscribeDocument(() => job.cancel());
  await expect(job.result).resolves.toMatchObject({ roots: expect.any(Array) });
  unsubscribe();
  expect(engine.document.documentRevision).toBe(1);
  expect(abort).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});

test('freezes export target, asset identity and encoder version through edits and plugin unload', async () => {
  const engine = scene();
  const captured = Uint8Array.of(7, 11);
  let release;
  const render = vi.fn((snapshot) => new Promise((resolve) => {
    expect(snapshot.assets[0].uri).toBe('asset:blue');
    release = () => resolve({ data: captured });
  }));
  engine.registerExporter(exporter(render));
  const snapshot = engine.capturePluginExport(key, { target });
  expect(snapshot).toMatchObject({ pluginVersion: 1, clipIds: ['clip'], elementIds: ['image'],
    definitions: [{ type: 'image', version: 1 }, { type: 'frame', version: 1 }], fonts: [] });
  const job = engine.startPluginExport(snapshot);
  await Promise.resolve();
  engine.transaction('Replace and delete', (tx) => {
    tx.putAsset({ id: 'picture', contentId: 'red', version: 2, uri: 'asset:red' });
    tx.remove('image');
  });
  engine.unregisterExporter(key);
  expect(() => engine.capturePluginExport(key, { target })).toThrow(expect.objectContaining({ code: 'UNKNOWN_EXPORTER' }));
  engine.registerExporter(exporter(() => ({ data: 'new' }), 2));
  release();
  const result = await job.result;
  captured[0] = 99;
  expect(result).toMatchObject({ data: Uint8Array.of(7, 11), mimeType: 'application/x-test-canvas', snapshot });
  expect(() => scene().startPluginExport(snapshot)).toThrow(expect.objectContaining({ code: 'INVALID_EXPORT' }));
  render.mockResolvedValueOnce({ data: 'repeat' });
  await expect(engine.startPluginExport(snapshot).result).resolves.toMatchObject({ data: 'repeat', snapshot });
  const next = engine.capturePluginExport(key, { target: { elementIds: ['excluded'] } });
  expect(next.pluginVersion).toBe(2);
});

test('shares export admission, size and placeholder checks across plugin jobs', async () => {
  const engine = scene();
  let finish;
  const released = vi.fn();
  const encode = vi.fn((_snapshot, signal) => new Promise((resolve) => {
    signal.onAbort(() => { throw Error('observer failure'); });
    signal.onAbort(released);
    finish = () => resolve({ data: 'done' });
  }));
  engine.registerExporter(exporter(encode));
  expect(() => engine.capturePluginExport(key, { target: { region: [0, 0, 4097, 1] } }))
    .toThrow(expect.objectContaining({ code: 'EXPORT_SIZE_LIMIT' }));
  const snapshot = engine.capturePluginExport(key, { target });
  const job = engine.startPluginExport(snapshot);
  await Promise.resolve();
  job.cancel();
  expect(released).toHaveBeenCalledOnce();
  expect(() => engine.startPluginExport(snapshot)).toThrow(expect.objectContaining({ code: 'EXPORT_BUSY' }));
  finish();
  await expect(job.result).rejects.toMatchObject({ code: 'EXPORT_CANCELLED' });
  encode.mockResolvedValueOnce({ data: 'x'.repeat(129) });
  await expect(engine.startPluginExport(snapshot).result).rejects.toMatchObject({ code: 'EXPORT_OUTPUT_LIMIT' });
  encode.mockResolvedValueOnce({ data: 'small', placeholderAssetIds: ['picture'] });
  await expect(engine.startPluginExport(snapshot).result).rejects.toMatchObject({ code: 'EXPORT_ASSET_MISSING' });
  encode.mockResolvedValueOnce({ data: 'small', placeholderAssetIds: ['picture'] });
  await expect(engine.startPluginExport(engine.capturePluginExport(key, { target, assetPolicy: 'placeholder' })).result)
    .resolves.toMatchObject({ placeholderAssetIds: ['picture'] });
  engine.registerImporter(importer(fragment));
  expect(() => engine.startImport(key, 'x'.repeat(129))).toThrow(expect.objectContaining({ code: 'IMPORT_INPUT_LIMIT' }));
});
