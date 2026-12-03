import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { CANVAS_PACKAGE_LIMITS, CanvasEngine, captureCanvasFragment, encodeCanvasPackage, importCanvasPackage } from '@canvexa/core';

const original = Buffer.from('synthetic original').toString('base64');
const thumbnail = Buffer.from('synthetic thumbnail').toString('base64');
const digest = async (value) => createHash('sha256').update(value, 'ascii').digest('hex');

function definitions(engine) {
  engine.register({ type: 'terminal', version: 1, defaults: {}, schema: () => true, prepare: () => ({
    bounds: [0, 0, 20, 20], draw: [{ kind: 'rect', rect: [0, 0, 20, 20], fill: '#446688' }],
    ports: [{ id: 'port', direction: 'both', position: [10, 10] }],
  }) });
  return engine;
}

function seed() {
  const engine = definitions(new CanvasEngine('package-fixture'));
  engine.transaction('Fixture', (tx) => {
    tx.putAsset({ id: 'picture', version: 2, contentId: 'picture-v2', uri: 'private:original', thumbnailUri: 'private:thumbnail' });
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [0, 1, -1, 0, 180, 150] }, props: { width: 120, height: 120 } });
    tx.create({ id: 'group', type: 'group', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 37, 12] } });
    tx.create({ id: 'a', type: 'terminal', parentId: 'group' });
    tx.create({ id: 'b', type: 'terminal', parentId: 'group', transform: { matrix: [1, 0, 0, 1, 48, 0] } });
    tx.create({ id: 'image', type: 'image', parentId: 'group', props: { width: 15, height: 15, assetId: 'picture' } });
    tx.create({ id: 'outside', type: 'terminal', transform: { matrix: [1, 0, 0, 1, 400, 50] } });
    tx.connect('internal', { elementId: 'a', portId: 'port' }, { elementId: 'b', portId: 'port' });
    tx.connect('external', { elementId: 'b', portId: 'port' }, { elementId: 'outside', portId: 'port' });
  });
  return engine;
}

function vault(beforeStage) {
  const files = new Map([['private:original', original], ['private:thumbnail', thumbnail]]);
  const calls = { stages: 0, kept: 0, discarded: 0 };
  const storage = {
    digest,
    async read(asset, variant, max) {
      const value = files.get(variant === 'original' ? asset.uri : asset.thumbnailUri);
      if (!value || Buffer.from(value, 'base64').length > max) throw Error('Missing or oversized test resource');
      return value;
    },
    async stage(blobs) {
      calls.stages++;
      const created = [];
      const uris = {};
      for (const blob of blobs) {
        const uri = 'offline:' + blob.digest;
        if (!files.has(uri)) { files.set(uri, blob.base64); created.push(uri); }
        uris[blob.digest] = uri;
      }
      await beforeStage?.();
      return { uris, keep() { calls.kept++; }, async discard() { calls.discarded++; for (const uri of created) files.delete(uri); } };
    },
  };
  return { storage, calls, files };
}

test('clipboard preserves the world pose, hierarchy, connections and embedded original/thumbnail in one undoable edit', async () => {
  const src = seed();
  const { storage, calls, files } = vault();
  const snapshot = captureCanvasFragment(src, ['group', 'a', 'external']);
  expect(snapshot.roots).toEqual(['external', 'group']);
  expect(Object.keys(snapshot.document.elements)).toEqual(['external', 'group', 'a', 'b', 'image', 'internal']);
  expect(snapshot.document.elements.group.transform.matrix).toEqual(src.scene.elements.group.worldMatrix);
  expect(snapshot.document.elements.external.props.target).toEqual({ point: [410, 60] });
  const encoded = await encodeCanvasPackage(snapshot, storage, { clipboard: true });
  expect(encoded).not.toContain('private:');
  const target = definitions(new CanvasEngine('destination'));
  const imported = await importCanvasPackage(target, encoded, storage, { clipboard: true, offset: [20, 10] });
  expect(target.document.documentRevision).toBe(1);
  expect(imported.roots).toEqual([imported.ids.external, imported.ids.group]);
  expect(target.scene.elements[imported.ids.group].worldMatrix).toEqual([0, 1, -1, 0, 188, 197]);
  expect(target.scene.elements[imported.ids.internal].connection).toMatchObject({
    source: { elementId: imported.ids.a }, target: { elementId: imported.ids.b },
  });
  expect(target.scene.elements[imported.ids.external].connection.target).toEqual({ point: [430, 70] });
  expect(files.get(target.document.assets.picture.uri)).toBe(original);
  expect(files.get(target.document.assets.picture.thumbnailUri)).toBe(thumbnail);
  await importCanvasPackage(target, encoded, storage, { clipboard: true });
  expect(calls.stages).toBe(1);
  expect(target.document.documentRevision).toBe(2);
  target.undo();
  expect(Object.keys(target.document.elements)).toHaveLength(6);
  target.undo();
  expect(Object.keys(target.document.elements)).toHaveLength(0);
  expect(Object.keys(target.document.assets)).toHaveLength(0);
  target.redo();
  expect(files.get(target.document.assets.picture.uri)).toBe(original);
});

test('full document packages deduplicate matching bytes, freeze author data, and retain unknown records on offline open', async () => {
  const src = seed();
  src.transaction('Alias', (tx) => tx.putAsset({ id: 'alias', version: 1, contentId: 'alias', uri: 'private:original' }));
  const before = src.document;
  const { storage, files } = vault();
  const snapshot = captureCanvasFragment(src);
  src.transaction('Edit after capture', (tx) => tx.remove('image'));
  const encoded = await encodeCanvasPackage(snapshot, storage);
  expect(Object.keys(JSON.parse(encoded).blobs)).toHaveLength(2);
  files.delete('private:original');
  files.delete('private:thumbnail');
  const dest = new CanvasEngine('empty');
  expect(await importCanvasPackage(dest, encoded, storage)).toEqual({ kind: 'document' });
  expect(dest.document.elements).toEqual(before.elements);
  expect(dest.scene.elements.a.status).toBe('unknown');
  expect(dest.scene.elements.internal.status).toBe('waiting-for-port');
  expect(dest.document.assets.alias.uri).toBe(dest.document.assets.picture.uri);
  expect(files.get(dest.document.assets.picture.uri)).toBe(original);
});

test('clipboard allows exact asset reuse, rejects conflicting bytes and validates resource references before staging', async () => {
  const src = seed();
  const { storage, calls, files } = vault();
  const encoded = await encodeCanvasPackage(captureCanvasFragment(src, ['group']), storage, { clipboard: true });
  await importCanvasPackage(src, encoded, storage, { clipboard: true });
  expect(calls.stages).toBe(0);
  const same = src.document;
  files.set('private:original', original.replace(/^c/, 'Z'));
  await expect(importCanvasPackage(src, encoded, storage)).rejects.toMatchObject({ code: 'CLIPBOARD_ASSET_CONFLICT' });
  expect(src.document).toBe(same);
  const value = JSON.parse(encoded);
  const key = Object.keys(value.blobs)[0];
  value.blobs[key] = Buffer.from('different bytes').toString('base64');
  await expect(importCanvasPackage(src, JSON.stringify(value), storage)).rejects.toMatchObject({ code: 'PACKAGE_INTEGRITY' });
  value.document.assets.picture.uri = 'https://invalid.test/resource';
  await expect(importCanvasPackage(src, JSON.stringify(value), storage)).rejects.toMatchObject({ code: 'INVALID_PACKAGE' });
  await expect(importCanvasPackage(src, 'x'.repeat(CANVAS_PACKAGE_LIMITS.clipboardCharacters + 1), storage, { clipboard: true }))
    .rejects.toMatchObject({ code: 'PACKAGE_LIMIT' });
  expect(calls.stages).toBe(0);
});

test('offline audio keeps its waveform and rejects conflicting waveform metadata on asset reuse', async () => {
  const source = new CanvasEngine('audio-source');
  const audio = { id: 'audio', version: 1, contentId: 'pcm', uri: 'private:original', audioWaveform: [[-1, 0.5]] };
  source.transaction('Add audio', (tx) => {
    tx.putAsset(audio);
    tx.create({ id: 'clip', type: 'audio', props: { width: 160, height: 72, assetId: 'audio' } });
  });
  const { storage, calls, files } = vault();
  const packet = await encodeCanvasPackage(captureCanvasFragment(source, ['clip']), storage, { clipboard: true });
  const target = new CanvasEngine('audio-target');
  const result = await importCanvasPackage(target, packet, storage, { clipboard: true });
  expect(target.document.assets.audio.audioWaveform).toEqual(audio.audioWaveform);
  expect(files.get(target.document.assets.audio.uri)).toBe(original);
  expect(target.scene.elements[result.ids.clip].draw).toEqual(source.scene.elements.clip.draw);

  const conflict = new CanvasEngine('audio-conflict');
  conflict.transaction('Add a different waveform', (tx) => tx.putAsset({ ...audio, audioWaveform: [[-0.25, 0.25]] }));
  const before = conflict.document;
  await expect(importCanvasPackage(conflict, packet, storage, { clipboard: true })).rejects.toMatchObject({ code: 'CLIPBOARD_ASSET_CONFLICT' });
  expect(conflict.document).toBe(before);
  expect(calls.stages).toBe(1);
});

test('a changed target or invalid element is rejected after staging with no imported document or orphan files', async () => {
  const src = seed();
  const dest = definitions(new CanvasEngine('empty'));
  const { storage, calls, files } = vault(() => dest.transaction('Concurrent edit', (tx) => tx.create({ id: 'user', type: 'rect' })));
  const encoded = await encodeCanvasPackage(captureCanvasFragment(src), storage);
  await expect(importCanvasPackage(dest, encoded, storage)).rejects.toMatchObject({ code: 'PACKAGE_CONFLICT' });
  expect(Object.keys(dest.document.elements)).toEqual(['user']);
  expect(calls.discarded).toBe(1);
  expect(files.size).toBe(2);

  const value = JSON.parse(encoded);
  value.document.elements.image.props.assetId = 'unlisted';
  const retry = vault();
  await expect(importCanvasPackage(dest, JSON.stringify(value), retry.storage)).rejects.toMatchObject({ code: 'UNKNOWN_ASSET' });
  expect(Object.keys(dest.document.elements)).toEqual(['user']);
  expect(retry.calls.discarded).toBe(1);
  expect(retry.files.size).toBe(2);
});

test('cancellation at the resource boundary discards staged files and leaves the author document untouched', async () => {
  const src = seed();
  const dest = definitions(new CanvasEngine('cancelled'));
  let stopped = false;
  const { storage, files, calls } = vault(() => { stopped = true; });
  const signal = { throwIfAborted() { if (stopped) throw Error('Cancelled by caller'); } };
  const encoded = await encodeCanvasPackage(captureCanvasFragment(src), storage, { signal });
  const before = dest.document;
  await expect(importCanvasPackage(dest, encoded, storage, { signal })).rejects.toThrow('Cancelled by caller');
  expect(dest.document).toBe(before);
  expect(calls).toEqual({ stages: 1, kept: 0, discarded: 1 });
  expect(files.size).toBe(2);
});
