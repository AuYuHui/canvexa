import { afterEach, expect, test, vi } from 'vitest';
import { CANVAS_JOURNAL_LIMITS, CanvasAutosave, CanvasEngine, CanvasFileJournal, replayCanvasJournal } from '@canvexa/core';

afterEach(() => vi.useRealTimers());

function deferred() {
  let resolve;
  const promise = new Promise((settled) => { resolve = settled; });
  return { promise, resolve };
}

function filesystem({ beforePublish, afterPublish, remove } = {}) {
  const files = new Map();
  const adapter = {
    async list() { return [...files.keys()]; },
    async read(name, maximumBytes) {
      const value = files.get(name);
      if (value === undefined || Buffer.byteLength(value) > maximumBytes) throw Error('Unreadable journal file');
      return value;
    },
    async writeTemporary(name, data) { files.set(name, data); },
    async publish(temporary, destination) {
      await beforePublish?.(temporary, destination);
      if (files.has(destination)) throw Error('File already published');
      files.set(destination, files.get(temporary));
      files.delete(temporary);
      await afterPublish?.(destination);
    },
    async remove(name) { if (remove) await remove(name); files.delete(name); },
  };
  return { files, adapter, journal: new CanvasFileJournal(adapter) };
}

function seed() {
  const engine = new CanvasEngine('journal-fixture');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'rect', type: 'rect' });
    tx.putAsset({ id: 'picture', contentId: 'asset-a', uri: 'asset:fixture', version: 1 });
    tx.create({ id: 'image', type: 'image', props: { width: 30, height: 30, assetId: 'picture' } });
  });
  return engine;
}

function move(engine, x) {
  return engine.transaction('Move', (tx) => tx.setTransform('rect', { matrix: [1, 0, 0, 1, x, 0] }));
}

test('autosave coalesces committed changes, writes changed records only, and restores Undo and Redo results', async () => {
  vi.useFakeTimers();
  const engine = seed();
  const { journal, adapter } = filesystem();
  const observer = [];
  engine.subscribeDocument(() => { throw Error('Observer failure'); });
  engine.subscribeDocument((snapshot) => observer.push([snapshot.document.documentRevision, engine.canUndo, engine.canRedo]));
  const saver = await CanvasAutosave.open(engine, journal, { delayMs: 50 });
  await vi.advanceTimersByTimeAsync(50);
  expect(saver.status).toMatchObject({ phase: 'saved', persistedRevision: 1, sequence: 1, records: 1, lastWrite: 'checkpoint' });

  move(engine, 12);
  move(engine, 24);
  engine.transaction('Remove image', (tx) => { tx.remove('image'); tx.removeAsset('picture'); });
  expect(saver.status.phase).toBe('pending');
  await vi.advanceTimersByTimeAsync(50);
  const entries = await journal.read();
  expect(entries.map(({ kind }) => kind)).toEqual(['checkpoint', 'patch']);
  expect(JSON.parse(entries[1].data)).toEqual({ version: 1, id: 'journal-fixture', baseRevision: 1, documentRevision: 4,
    elements: { rect: engine.document.elements.rect, image: null }, assets: { picture: null } });
  engine.undo();
  await saver.flush();
  expect(replayCanvasJournal(await journal.read()).assets.picture.contentId).toBe('asset-a');
  expect(observer.at(-1)).toEqual([5, true, true]);
  engine.redo();
  await saver.close();
  expect(observer.at(-1)).toEqual([6, true, false]);

  const restored = new CanvasEngine('other');
  const reopened = await CanvasAutosave.open(restored, new CanvasFileJournal(adapter));
  expect(restored.document).toEqual(engine.document);
  expect(reopened.status).toMatchObject({ persistedRevision: 6, sequence: 4, lastWrite: 'patch' });
  move(engine, 72);
  await vi.advanceTimersByTimeAsync(500);
  expect(restored.document.elements.rect.transform.matrix[4]).toBe(24);
  expect((await journal.read()).at(-1).sequence).toBe(4);
  await reopened.close();
});

test('a lost acknowledgement retries the same published record while retaining newer author revisions', async () => {
  let failed = false;
  const { journal } = filesystem({ afterPublish: (destination) => {
    if (destination.includes('0002.journal') && !failed) { failed = true; throw Error('Acknowledgement lost'); }
  } });
  const engine = seed();
  const saver = await CanvasAutosave.open(engine, journal, { delayMs: 60_000 });
  await saver.flush();
  move(engine, 20);
  await expect(saver.flush()).rejects.toThrow('Acknowledgement lost');
  expect(saver.status).toMatchObject({ phase: 'error', sequence: 1, persistedRevision: 1 });
  expect(replayCanvasJournal(await journal.read()).documentRevision).toBe(2);
  move(engine, 40);
  const retry = saver.flush();
  expect(saver.flush()).toBe(retry);
  await retry;
  const entries = await journal.read();
  expect(entries.map(({ sequence }) => sequence)).toEqual([1, 2, 3]);
  expect(JSON.parse(entries[2].data)).toMatchObject({ baseRevision: 2, documentRevision: 3 });
  expect(replayCanvasJournal(entries)).toEqual(engine.document);
  await saver.close();
});

test('an interrupted staging file is ignored on restart and a replacement at the same revision starts a new checkpoint', async () => {
  let fail = false;
  const { journal, adapter, files } = filesystem({ beforePublish: (temporary) => {
    if (fail) { files.set(temporary, 'interrupted'); throw Error('Interrupted before rename'); }
  } });
  const engine = seed();
  const first = await CanvasAutosave.open(engine, journal, { delayMs: 60_000 });
  await first.flush();
  move(engine, 22);
  fail = true;
  await expect(first.close()).rejects.toThrow('Interrupted before rename');
  expect(files.get('pending.canvexa')).toBe('interrupted');

  fail = false;
  const restored = new CanvasEngine('empty');
  const second = await CanvasAutosave.open(restored, new CanvasFileJournal(adapter), { delayMs: 60_000 });
  expect(restored.document.documentRevision).toBe(1);
  expect(restored.document.elements.rect.transform.matrix[4]).toBe(0);
  const replacement = JSON.parse(restored.save());
  replacement.elements.rect.transform.matrix[4] = 60;
  restored.replaceDocument(JSON.stringify(replacement));
  await second.close();
  expect([...files.keys()]).toEqual(['r0000000000000002.journal']);
  expect(replayCanvasJournal(await journal.read()).elements.rect.transform.matrix[4]).toBe(60);
});

test('edits during a write remain pending until its checkpoint and follow-up patch are durable', async () => {
  const started = deferred(), release = deferred();
  const { journal } = filesystem({ beforePublish: async (_, destination) => {
    if (destination.includes('0001.journal')) { started.resolve(); await release.promise; }
  } });
  const engine = seed();
  const saver = await CanvasAutosave.open(engine, journal, { delayMs: 60_000 });
  const flushing = saver.flush();
  await started.promise;
  move(engine, 13);
  move(engine, 26);
  const closing = saver.close();
  expect(closing).toBe(flushing);
  release.resolve();
  expect(await closing).toMatchObject({ persistedRevision: 3, sequence: 2, records: 2 });
  expect(replayCanvasJournal(await journal.read())).toEqual(engine.document);
});

test('opening a slot rejects a concurrent author edit or a corrupt finalized patch without replacing the live document', async () => {
  const engine = seed();
  const { journal, files } = filesystem();
  const saver = await CanvasAutosave.open(engine, journal, { delayMs: 60_000 });
  await saver.close();
  const entries = await journal.read();
  const pending = deferred();
  const opening = CanvasAutosave.open(engine, { read: () => pending.promise, write: () => Promise.resolve() });
  move(engine, 78);
  pending.resolve(entries);
  await expect(opening).rejects.toMatchObject({ code: 'AUTOSAVE_OPEN_CONFLICT' });
  files.set('r0000000000000002.journal', 'canvexa-patch-1\n{"version":1,"id":"journal-fixture","baseRevision":8,"documentRevision":9,"elements":{},"assets":{}}');
  const live = engine.document;
  await expect(CanvasAutosave.open(engine, journal)).rejects.toMatchObject({ code: 'INVALID_JOURNAL' });
  expect(engine.document).toBe(live);
});

test('restoring a definition migration checkpoints the normalized document at the same author revision', async () => {
  const { journal } = filesystem();
  const original = new CanvasEngine('old-definition');
  const geometry = () => ({ bounds: null, draw: [] });
  original.register({ type: 'external.label', version: 1, defaults: { title: 'old' }, schema: () => true, prepare: geometry });
  original.transaction('Seed v1', (tx) => tx.create({ id: 'label', type: 'external.label' }));
  await (await CanvasAutosave.open(original, journal, { delayMs: 60_000 })).close();
  const upgraded = new CanvasEngine('new-definition');
  upgraded.register({ type: 'external.label', version: 2, defaults: { label: 'new' }, schema: () => true,
    migrate: (props) => ({ label: props.title }), prepare: geometry });
  const saver = await CanvasAutosave.open(upgraded, journal, { delayMs: 60_000 });
  expect(upgraded.document.elements.label).toMatchObject({ version: 2, props: { label: 'old' } });
  expect(upgraded.document.documentRevision).toBe(1);
  expect(await saver.close()).toMatchObject({ phase: 'saved', sequence: 2, records: 1, lastWrite: 'checkpoint' });
  expect(replayCanvasJournal(await journal.read())).toEqual(upgraded.document);
});

test('serialized writes reject a competing stale tip and compaction retains only a bounded replay suffix', async () => {
  const { journal, files } = filesystem({ remove: async () => { throw Error('Old file could not be reclaimed'); } });
  const engine = seed();
  const saver = await CanvasAutosave.open(engine, journal, { delayMs: 60_000 });
  await saver.flush();
  const competitor = await CanvasAutosave.open(new CanvasEngine('competitor'), journal, { delayMs: 60_000 });
  for (let step = 1; step <= CANVAS_JOURNAL_LIMITS.records; step += 1) {
    move(engine, step);
    await saver.flush();
  }
  expect(files.size).toBe(CANVAS_JOURNAL_LIMITS.records + 1);
  expect((await journal.read()).map(({ kind }) => kind)).toEqual(['checkpoint']);
  expect(replayCanvasJournal(await journal.read())).toEqual(engine.document);
  await saver.close();
  await competitor.close();
  await expect(journal.write({ previousSequence: 1, entry: { sequence: 2, kind: 'patch', data: '{}' } }))
    .rejects.toMatchObject({ code: 'JOURNAL_CONFLICT' });
});
