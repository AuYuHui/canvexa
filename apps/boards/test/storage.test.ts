import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const {
  mockExpoFsState, mockExpoDirs, MockDirectory, MockFile, mockPrintToFileAsync, mockIsAvailableAsync, mockShareAsync,
} = vi.hoisted(() => {
  const fsState = new Map<string, string>();
  const dirs = new Set<string>(['file:///mock-documents']);
  const printToFile = vi.fn(async (options?: { html?: string }) => ({
    uri: 'file:///mock-cache/exported-board.pdf',
    numberOfPages: (options?.html?.match(/data-page="/g) ?? []).length || 1,
  }));
  const sharingAvailable = vi.fn(async () => true);
  const shareFile = vi.fn(async () => undefined);
  const joinUri = (parts: (string | { uri: string })[]) => parts
    .map((p, i) => (typeof p === 'string' ? p : p.uri).replace(/\/+$/, '').replace(i === 0 ? /^$/ : /^\/+/, ''))
    .join('/');
  const baseName = (uri: string) => uri.replace(/\/+$/, '').split('/').at(-1) ?? uri;
  const parentUri = (uri: string) => { const t = uri.replace(/\/+$/, ''); const i = t.lastIndexOf('/'); return i === -1 ? '' : t.slice(0, i); };

  class HoistedMockFile {
    uri: string;
    constructor(...uris: (string | { uri: string })[]) { this.uri = joinUri(uris); }
    get name() { return baseName(this.uri); }
    get exists() { return fsState.has(this.uri); }
    get size() { const c = fsState.get(this.uri); return c ? Buffer.byteLength(c, 'utf8') : 0; }
    create() { if (!fsState.has(this.uri)) fsState.set(this.uri, ''); }
    async write(content: string) { fsState.set(this.uri, content); }
    async text() {
      const value = fsState.get(this.uri);
      if (value === undefined) throw new Error(`Missing mock file: ${this.uri}`);
      return value;
    }
    async base64() { return this.text(); }
    delete() { fsState.delete(this.uri); }
    rename(newName: string) {
      const value = fsState.get(this.uri);
      if (value === undefined) throw new Error(`Missing mock file: ${this.uri}`);
      const nextUri = `${parentUri(this.uri)}/${newName}`;
      fsState.set(nextUri, value);
      fsState.delete(this.uri);
      this.uri = nextUri;
    }
    async move(destination: HoistedMockFile) {
      const value = fsState.get(this.uri);
      if (value === undefined) throw new Error(`Missing mock file: ${this.uri}`);
      fsState.set(destination.uri, value);
      fsState.delete(this.uri);
      this.uri = destination.uri;
    }
  }

  class HoistedMockDirectory {
    uri: string;
    constructor(...uris: (string | { uri: string })[]) { this.uri = joinUri(uris); }
    get name() { return baseName(this.uri); }
    get exists() { return dirs.has(this.uri); }
    create() {
      const prefix = 'file:///mock-documents';
      dirs.add(prefix);
      if (this.uri.startsWith(`${prefix}/`)) {
        let cur = prefix;
        for (const seg of this.uri.slice(prefix.length + 1).split('/')) { cur = `${cur}/${seg}`; dirs.add(cur); }
      } else { dirs.add(this.uri); }
    }
    delete() {
      const prefix = `${this.uri}/`;
      dirs.delete(this.uri);
      for (const dir of [...dirs]) if (dir.startsWith(prefix)) dirs.delete(dir);
      for (const file of [...fsState.keys()]) if (file.startsWith(prefix)) fsState.delete(file);
    }
    list(): (HoistedMockDirectory | HoistedMockFile)[] {
      const prefix = `${this.uri}/`;
      const entries: (HoistedMockDirectory | HoistedMockFile)[] = [];
      const seen = new Set<string>();
      for (const fileUri of fsState.keys()) {
        if (!fileUri.startsWith(prefix)) continue;
        const rest = fileUri.slice(prefix.length);
        if (!rest || rest.includes('/')) continue;
        seen.add(rest);
        entries.push(new HoistedMockFile(fileUri));
      }
      for (const dirUri of dirs) {
        if (!dirUri.startsWith(prefix)) continue;
        const rest = dirUri.slice(prefix.length);
        if (!rest || rest.includes('/') || seen.has(rest)) continue;
        seen.add(rest);
        entries.push(new HoistedMockDirectory(dirUri));
      }
      return entries;
    }
  }

  return {
    mockExpoFsState: fsState, mockExpoDirs: dirs, MockDirectory: HoistedMockDirectory,
    MockFile: HoistedMockFile, mockPrintToFileAsync: printToFile,
    mockIsAvailableAsync: sharingAvailable, mockShareAsync: shareFile,
  };
});

vi.mock('expo-file-system', () => ({
  Directory: MockDirectory,
  File: MockFile,
  Paths: { document: new MockDirectory('file:///mock-documents') },
}));

vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, data: string) =>
    createHash('sha256').update(data, 'utf8').digest('hex'),
}));

vi.mock('expo-print', () => ({
  printToFileAsync: mockPrintToFileAsync,
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: mockIsAvailableAsync,
  shareAsync: mockShareAsync,
}));

import { CanvasAutosave, CanvasEngine } from '@canvexa/core';

import {
  BOARD_ELEMENT_TYPES,
  boardsPlugin,
  createShapeProps,
  createStickyProps,
} from '../src/elements';
import {
  BOARD_TEMPLATES,
  BoardRepository,
  DEFAULT_BOARD_GUIDE_SETTINGS,
  TBOARD_PACKAGE_FORMAT,
  TBOARD_PACKAGE_VERSION,
  buildScenesPdfHtml,
  createBoardAutosave,
  createExpoBoardFileAdapter,
  createMemoryBoardFileAdapter,
  createTemplateDocument,
  downloadRemoteImageAsset,
  exportBoardPdf,
  exportBoardVectorPdfBase64,
  exportScenesVectorPdfBase64,
  fetchLinkMetadata,
  importLocalMediaAsset,
  normalizeBoardMeta,
  normalizeWebUrl,
  parseLinkMetadataHtml,
  saveExportedPdfFile,
  shareExportedFile,
  type BoardMeta,
  type BoardScene,
  type PdfScenePage,
} from '../src/storage';

function makeClock(start = 1_700_000_000_000) {
  let current = start;
  return () => {
    current += 1000;
    return current;
  };
}

function makeIds(prefix = 'board') {
  let seq = 0;
  return () => `${prefix}-${++seq}`;
}

describe('BoardFileAdapter implementations', () => {
  it('supports full file/dir lifecycle in memory adapter and blocks path traversal', async () => {
    const adapter = createMemoryBoardFileAdapter();
    await adapter.ensureDir('boards/b1/journal');
    expect(await adapter.exists('boards/b1')).toBe(true);
    expect(await adapter.exists('boards/b1/journal')).toBe(true);

    await adapter.writeText('boards/b1/document.json', '{"hello":1}');
    expect(await adapter.readText('boards/b1/document.json')).toBe('{"hello":1}');
    expect(await adapter.listDir('boards/b1')).toEqual(['document.json', 'journal']);

    await adapter.writeText('boards/b1/journal/pending.canvexa', 'entry');
    await adapter.renamePath?.('boards/b1/journal/pending.canvexa', 'boards/b1/journal/r0000000000000001.journal');
    expect(await adapter.exists('boards/b1/journal/pending.canvexa')).toBe(false);
    expect(await adapter.readText('boards/b1/journal/r0000000000000001.journal')).toBe('entry');

    await adapter.deletePath('boards/b1');
    expect(await adapter.exists('boards/b1')).toBe(false);
    expect(await adapter.exists('boards/b1/document.json')).toBe(false);
    await expect(adapter.readText('../escape.txt')).rejects.toThrow(/Path traversal/);
  });

  it('supports Expo FileSystem v58 Directory/File adapter lifecycle', async () => {
    mockExpoFsState.clear();
    mockExpoDirs.clear();
    mockExpoDirs.add('file:///mock-documents');

    const adapter = createExpoBoardFileAdapter('test-boards-root');
    await adapter.ensureDir('boards/expo-1/journal');
    await adapter.writeText('boards/expo-1/document.json', '{"ok":true}');
    expect(await adapter.exists('boards/expo-1/document.json')).toBe(true);
    expect(await adapter.readText('boards/expo-1/document.json')).toBe('{"ok":true}');
    expect(await adapter.listDir('boards/expo-1')).toEqual(['document.json', 'journal']);

    await adapter.writeText('boards/expo-1/journal/tmp.canvexa', 'journal-data');
    await adapter.renamePath?.('boards/expo-1/journal/tmp.canvexa', 'boards/expo-1/journal/final.journal');
    expect(await adapter.readText('boards/expo-1/journal/final.journal')).toBe('journal-data');

    await adapter.deletePath('boards/expo-1');
    expect(await adapter.exists('boards/expo-1')).toBe(false);
  });
});

describe('Board templates', () => {
  it('exposes all 4 templates and generates valid CanvasEngine documents with scenes', () => {
    expect(BOARD_TEMPLATES.map((t) => t.id)).toEqual(['blank', 'brainstorm', 'flowchart', 'kanban']);

    const blank = createTemplateDocument('blank', 'tpl-blank');
    expect(blank.elementCount).toBe(0);
    expect(blank.scenes).toHaveLength(0);
    const blankEngine = new CanvasEngine({ id: 'tpl-blank', plugins: [boardsPlugin], document: blank.serialized });
    expect(Object.keys(blankEngine.document.elements)).toHaveLength(0);

    for (const templateId of ['brainstorm', 'flowchart', 'kanban'] as const) {
      const boardId = `tpl-${templateId}`;
      const result = createTemplateDocument(templateId, boardId);
      expect(result.elementCount).toBeGreaterThanOrEqual(8);
      expect(result.scenes).toHaveLength(2);
      for (const scene of result.scenes) {
        expect(scene.name.length).toBeGreaterThan(0);
        expect(scene.camera.zoom).toBeGreaterThan(0);
        expect(scene.region).toHaveLength(4);
      }

      const engine = new CanvasEngine({ id: boardId, plugins: [boardsPlugin], document: result.serialized });
      expect(Object.keys(engine.document.elements)).toHaveLength(result.elementCount);
      for (const id of engine.scene.order) {
        expect(engine.scene.elements[id].status).toBe('ready');
      }
    }

    const flow = createTemplateDocument('flowchart', 'tpl-flow-check');
    const flowEngine = new CanvasEngine({ id: 'tpl-flow-check', plugins: [boardsPlugin], document: flow.serialized });
    const connectors = Object.values(flowEngine.document.elements).filter((el) => el.type === 'connector');
    expect(connectors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('BoardRepository CRUD, sorting, metadata, and duplication', () => {
  it('creates, lists sorted by updatedAt desc, updates metadata, saves, duplicates, and deletes boards', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds() });

    expect(await repo.listBoards()).toEqual([]);
    expect(await repo.getBoardMeta('missing-id')).toBeNull();

    const first = await repo.createBoard({ title: 'Architecture Notes', templateId: 'blank' });
    const second = await repo.createBoard({ title: 'Sprint Plan', templateId: 'kanban' });
    const third = await repo.createBoard({ templateId: 'brainstorm' });

    expect(first.title).toBe('Architecture Notes');
    expect(first.elementCount).toBe(0);
    expect(second.scenes).toHaveLength(2);
    expect(third.title).toBe('Brainstorm Wall');

    const listedInitial = await repo.listBoards();
    expect(listedInitial.map((b) => b.id)).toEqual([third.id, second.id, first.id]);

    const customScene: BoardScene = {
      id: 'scene-custom',
      name: 'Key Insight',
      camera: { x: -120, y: -40, zoom: 1.25 },
      region: [100, 50, 400, 300],
      createdAt: 1_700_000_010_000,
    };

    const updated = await repo.updateBoardMeta(first.id, {
      title: 'Architecture Blueprint',
      starred: true,
      backgroundPreset: 'dark',
      gridVariant: 'lines',
      snapEnabled: false,
      scenes: [customScene],
      thumbnailUri: 'file:///thumbs/board-1.png',
    });

    expect(updated.title).toBe('Architecture Blueprint');
    expect(updated.starred).toBe(true);
    expect(updated.backgroundPreset).toBe('dark');
    expect(updated.gridVariant).toBe('lines');
    expect(updated.snapEnabled).toBe(false);
    expect(updated.scenes).toEqual([customScene]);
    expect(updated.thumbnailUri).toBe('file:///thumbs/board-1.png');

    // Updated board should now sort first
    const listedAfterUpdate = await repo.listBoards();
    expect(listedAfterUpdate[0].id).toBe(first.id);

    // Edit document and save
    const loadedDoc = await repo.loadBoardDocument(first.id);
    const engine = new CanvasEngine({ id: first.id, plugins: [boardsPlugin], document: loadedDoc });
    engine.add(BOARD_ELEMENT_TYPES.sticky, {
      id: 'note-1',
      x: 100,
      y: 120,
      props: createStickyProps({ text: 'Local-first storage works!' }),
    });
    const savedMeta = await repo.saveBoardDocument(first.id, engine.save());
    expect(savedMeta.elementCount).toBe(1);

    // Duplicate preserves document elements, settings, scenes, and assigns a distinct board ID
    const copy = await repo.duplicateBoard(first.id);
    expect(copy.id).not.toBe(first.id);
    expect(copy.title).toBe('Architecture Blueprint Copy');
    expect(copy.starred).toBe(false);
    expect(copy.backgroundPreset).toBe('dark');
    expect(copy.gridVariant).toBe('lines');
    expect(copy.snapEnabled).toBe(false);
    expect(copy.elementCount).toBe(1);
    expect(copy.scenes).toHaveLength(1);
    expect(copy.scenes[0].name).toBe('Key Insight');

    const copyDoc = await repo.loadBoardDocument(copy.id);
    const copyEngine = new CanvasEngine({ id: copy.id, plugins: [boardsPlugin], document: copyDoc });
    expect(copyEngine.document.id).toBe(copy.id);
    expect(copyEngine.get('note-1')?.exists).toBe(true);

    // Delete board cleans index and files
    await repo.deleteBoard(first.id);
    expect(await repo.getBoardMeta(first.id)).toBeNull();
    await expect(repo.loadBoardDocument(first.id)).rejects.toThrow(/Board not found/);
    // Idempotent second delete
    await expect(repo.deleteBoard(first.id)).resolves.toBeUndefined();
  });
});

describe('createBoardAutosave and CanvasFileJournal crash recovery', () => {
  it('flushes edits through CanvasFileJournal, updates repository metadata, and invokes onSaved', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds() });
    const board = await repo.createBoard({ title: 'Autosave Test', templateId: 'blank' });
    const engine = new CanvasEngine({
      id: board.id,
      plugins: [boardsPlugin],
      document: await repo.loadBoardDocument(board.id),
    });

    const savedEvents: BoardMeta[] = [];
    const autosave = createBoardAutosave(engine, board.id, repo, (meta) => {
      savedEvents.push(meta);
    });

    autosave.start();
    // Edit immediately right after start() to verify conflict retry safety
    engine.add(BOARD_ELEMENT_TYPES.sticky, {
      id: 'sticky-auto-1',
      x: 40,
      y: 60,
      props: createStickyProps({ text: 'First autosaved note' }),
    });

    await autosave.flush();

    expect(savedEvents.length).toBeGreaterThanOrEqual(1);
    expect(savedEvents.at(-1)?.elementCount).toBe(1);

    const journalFiles = await adapter.listDir(`boards/${board.id}/journal`);
    expect(journalFiles.some((name) => /^r\d{16}\.journal$/.test(name))).toBe(true);

    // Second edit produces incremental journal write and updates document.json
    engine.add(BOARD_ELEMENT_TYPES.shape, {
      id: 'shape-auto-2',
      x: 320,
      y: 80,
      props: createShapeProps('hexagon', { text: 'Milestone' }),
    });
    await autosave.flush();

    const metaAfter = await repo.getBoardMeta(board.id);
    expect(metaAfter?.elementCount).toBe(2);

    const reloaded = new CanvasEngine({
      id: board.id,
      plugins: [boardsPlugin],
      document: await repo.loadBoardDocument(board.id),
    });
    expect(reloaded.get('sticky-auto-1')?.exists).toBe(true);
    expect(reloaded.get('shape-auto-2')?.exists).toBe(true);

    autosave.dispose();
  });

  it('recovers uncommitted edits from CanvasFileJournal when document.json is stale after a crash', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds() });
    const board = await repo.createBoard({ title: 'Crash Recovery Board', templateId: 'blank' });
    const initialDoc = await repo.loadBoardDocument(board.id);

    // Simulate a live session writing directly to CanvasFileJournal via CanvasAutosave
    // that crashes BEFORE updating boards/<id>/document.json
    const liveEngine = new CanvasEngine({ id: board.id, plugins: [boardsPlugin], document: initialDoc });
    const journalSession = await CanvasAutosave.open(liveEngine, repo.createBoardJournal(board.id), {
      delayMs: 50,
    });
    liveEngine.add(BOARD_ELEMENT_TYPES.sticky, {
      id: 'crash-note-1',
      x: 150,
      y: 180,
      props: createStickyProps({ text: 'Saved only in crash journal' }),
    });
    liveEngine.add(BOARD_ELEMENT_TYPES.sticky, {
      id: 'crash-note-2',
      x: 420,
      y: 180,
      props: createStickyProps({ text: 'Patch entry after checkpoint' }),
    });
    await journalSession.flush();
    await journalSession.close();

    // Confirm document.json on disk is still the stale revision 0 snapshot
    const staleDiskDoc = JSON.parse(await adapter.readText(`boards/${board.id}/document.json`)) as {
      documentRevision: number;
      elements: Record<string, unknown>;
    };
    expect(staleDiskDoc.documentRevision).toBe(0);
    expect(Object.keys(staleDiskDoc.elements)).toHaveLength(0);

    // 1. Repository.loadBoardDocument replays the journal and recovers both notes
    const recoveredJson = await repo.loadBoardDocument(board.id);
    const recoveredEngine = new CanvasEngine({
      id: board.id,
      plugins: [boardsPlugin],
      document: recoveredJson,
    });
    expect(recoveredEngine.get('crash-note-1')?.exists).toBe(true);
    expect(recoveredEngine.get('crash-note-2')?.exists).toBe(true);

    // 2. Opening createBoardAutosave on an engine loaded with stale disk doc also replays journal
    const staleEngine = new CanvasEngine({ id: board.id, plugins: [boardsPlugin], document: initialDoc });
    const recoveryAutosave = createBoardAutosave(staleEngine, board.id, repo);
    recoveryAutosave.start();
    await recoveryAutosave.flush();
    expect(staleEngine.get('crash-note-1')?.exists).toBe(true);
    expect(staleEngine.get('crash-note-2')?.exists).toBe(true);
    recoveryAutosave.dispose();
  });
});

describe('.tboard offline package import/export roundtrip', () => {
  it('exports and imports a complete board with scenes, settings, connectors, and embedded assets', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('pkg') });

    const sourceBoard = await repo.createBoard({ title: 'Release Roadmap', templateId: 'flowchart' });
    const customScenes: readonly BoardScene[] = [
      {
        id: 'sc-1',
        name: 'Executive Summary',
        camera: { x: 40, y: 20, zoom: 0.85 },
        region: [0, 0, 1200, 600],
        createdAt: 1_700_000_005_000,
      },
      {
        id: 'sc-2',
        name: 'Zoomed Gate',
        camera: { x: -240, y: -90, zoom: 1.4 },
        createdAt: 1_700_000_006_000,
      },
    ];

    await repo.updateBoardMeta(sourceBoard.id, {
      backgroundPreset: 'warm',
      gridVariant: 'none',
      snapEnabled: false,
      scenes: customScenes,
    });

    const engine = new CanvasEngine({
      id: sourceBoard.id,
      plugins: [boardsPlugin],
      document: await repo.loadBoardDocument(sourceBoard.id),
    });

    // Stage a local blob asset into the board blob vault and attach it to the document
    const sampleBase64 = Buffer.from('canvexa-tboard-asset-bytes').toString('base64');
    const sampleDigest = createHash('sha256').update(sampleBase64, 'utf8').digest('hex');
    await adapter.writeText(`blobs/${sampleDigest}.bin`, sampleBase64);
    const assetUri = adapter.resolveUri?.(`blobs/${sampleDigest}.bin`) ?? `canvexa-board-blob:${sampleDigest}.bin`;

    engine.transaction('Attach sample asset', (tx) => {
      tx.putAsset({
        id: 'asset-hero',
        contentId: 'hero-v1',
        uri: assetUri,
        version: 1,
      });
    });

    const serializedPackage = await repo.exportTboardPackage(sourceBoard.id, engine);
    const parsedEnvelope = JSON.parse(serializedPackage) as {
      format: string;
      version: number;
      meta: { title: string; scenes: BoardScene[] };
      canvasPackage: string;
    };
    expect(parsedEnvelope.format).toBe(TBOARD_PACKAGE_FORMAT);
    expect(parsedEnvelope.version).toBe(TBOARD_PACKAGE_VERSION);
    expect(parsedEnvelope.meta.title).toBe('Release Roadmap');
    expect(parsedEnvelope.meta.scenes).toHaveLength(2);

    // Import into a brand new repository (simulating another device)
    const targetAdapter = createMemoryBoardFileAdapter();
    const targetRepo = new BoardRepository(targetAdapter, { now: makeClock(1_800_000_000_000), createId: makeIds('imp') });

    const imported = await targetRepo.importTboardPackage(serializedPackage, 'Imported Roadmap');
    expect(imported.title).toBe('Imported Roadmap');
    expect(imported.backgroundPreset).toBe('warm');
    expect(imported.gridVariant).toBe('none');
    expect(imported.snapEnabled).toBe(false);
    expect(imported.scenes).toHaveLength(2);
    expect(imported.scenes[0].name).toBe('Executive Summary');
    expect(imported.scenes[0].camera).toEqual(customScenes[0].camera);
    expect(imported.scenes[0].region).toEqual(customScenes[0].region);
    expect(imported.scenes[1].name).toBe('Zoomed Gate');
    expect(imported.scenes[1].region).toBeUndefined();
    expect(imported.elementCount).toBe(Object.keys(engine.document.elements).length);

    const importedDoc = await targetRepo.loadBoardDocument(imported.id);
    const importedEngine = new CanvasEngine({
      id: imported.id,
      plugins: [boardsPlugin],
      document: importedDoc,
    });
    expect(importedEngine.document.id).toBe(imported.id);
    expect(Object.keys(importedEngine.document.elements)).toHaveLength(imported.elementCount);
    expect(importedEngine.document.assets['asset-hero']).toBeDefined();
    expect(await targetAdapter.readText(`blobs/${sampleDigest}.bin`)).toBe(sampleBase64);

    // Importing again without titleOverride preserves original package title
    const importedDefaultTitle = await targetRepo.importTboardPackage(serializedPackage);
    expect(importedDefaultTitle.title).toBe('Release Roadmap');
  });

  it('rejects malformed or tampered .tboard packages', async () => {
    const repo = new BoardRepository(createMemoryBoardFileAdapter(), { now: makeClock(), createId: makeIds() });

    await expect(repo.importTboardPackage('')).rejects.toThrow(/Invalid \.tboard/);
    await expect(repo.importTboardPackage('{bad json')).rejects.toThrow(/malformed JSON/);
    await expect(repo.importTboardPackage(JSON.stringify({ format: 'wrong', version: 1 }))).rejects.toThrow(
      /Unsupported \.tboard/,
    );
    await expect(repo.importTboardPackage(JSON.stringify({
      format: TBOARD_PACKAGE_FORMAT,
      version: TBOARD_PACKAGE_VERSION,
      exportedAt: 1,
      meta: { title: 'Bad', backgroundPreset: 'paper', gridVariant: 'dots', snapEnabled: true, scenes: [] },
      canvasPackage: '{"format":"canvexa-package","version":99}',
    }))).rejects.toThrow();
  });
});

describe('M4 local media asset import and link metadata', () => {
  it('copies a local media file into boards/<id>/assets/, hashes it, and returns a valid AssetRecord', async () => {
    mockExpoFsState.clear();
    mockExpoDirs.clear();
    mockExpoDirs.add('file:///mock-documents');

    const sourceUri = 'file:///mock-picker/photo-capture.png';
    const thumbUri = 'file:///mock-picker/photo-thumb.jpg';
    const photoBase64 = Buffer.from('png-binary-fixture-payload').toString('base64');
    const thumbBase64 = Buffer.from('jpg-thumb-payload').toString('base64');
    mockExpoFsState.set(sourceUri, photoBase64);
    mockExpoFsState.set(thumbUri, thumbBase64);

    const expectedDigest = createHash('sha256').update(photoBase64, 'utf8').digest('hex');
    const imported = await importLocalMediaAsset('board-media-1', sourceUri, {
      mimeType: 'image/png',
      thumbnailUri: thumbUri,
    });

    expect(imported.localUri).toBe(
      `file:///mock-documents/canvexa-boards/boards/board-media-1/assets/${expectedDigest.slice(0, 24)}.png`,
    );
    expect(imported.asset.id).toBe(`asset-${expectedDigest.slice(0, 16)}`);
    expect(imported.asset.contentId).toBe(`sha256:${expectedDigest}`);
    expect(imported.asset.uri).toBe(imported.localUri);
    expect(imported.asset.thumbnailUri).toBe(
      `file:///mock-documents/canvexa-boards/boards/board-media-1/assets/${expectedDigest.slice(0, 24)}-thumb.jpg`,
    );
    expect(imported.asset.version).toBe(1);
    expect(mockExpoFsState.get(imported.localUri)).toBe(photoBase64);

    // AssetRecord is accepted cleanly by CanvasEngine tx.putAsset and roundtrips through .tboard
    const adapter = createExpoBoardFileAdapter('canvexa-boards');
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: () => 'board-media-1' });
    const board = await repo.createBoard({ title: 'Photo Board', templateId: 'blank' });
    const engine = new CanvasEngine({ id: board.id, plugins: [boardsPlugin], document: await repo.loadBoardDocument(board.id) });
    engine.transaction('Put imported media asset', (tx) => { tx.putAsset(imported.asset); });
    expect(engine.document.assets[imported.asset.id]).toEqual(imported.asset);

    const tboard = await repo.exportTboardPackage(board.id, engine);
    const reimported = await repo.importTboardPackage(tboard, 'Restored Photo Board');
    const restoredEngine = new CanvasEngine({ id: reimported.id, plugins: [boardsPlugin], document: await repo.loadBoardDocument(reimported.id) });
    expect(restoredEngine.document.assets[imported.asset.id]?.contentId).toBe(imported.asset.contentId);

    await expect(importLocalMediaAsset('../bad', sourceUri)).rejects.toThrow(/Invalid board ID/);
    await expect(importLocalMediaAsset('board-media-1', '   ')).rejects.toThrow(/non-empty sourceUri/);
  });

  it('normalizes URLs, parses OG/HTML metadata, and falls back gracefully offline or on timeout', async () => {
    expect(normalizeWebUrl('www.example.com/docs?ref=1')).toEqual({ url: 'https://www.example.com/docs?ref=1', domain: 'example.com' });
    expect(() => normalizeWebUrl('javascript:alert(1)')).toThrow(/Unsupported URL protocol/);

    const richHtml = '<!doctype html><html><head><title>Fallback &amp; Title</title>'
      + '<meta content="Canvexa &mdash; Infinite Canvas &#38; Boards" property="og:title" />'
      + '<meta property="og:description" content="Local-first   whiteboarding &quot;built&quot; for mobile." />'
      + '<meta property="og:image" content="/assets/preview.png" /></head></html>';
    const parsed = parseLinkMetadataHtml(richHtml, 'https://canvexa.dev/boards', 'canvexa.dev');
    expect(parsed).toEqual({
      url: 'https://canvexa.dev/boards',
      title: 'Canvexa &mdash; Infinite Canvas & Boards',
      description: 'Local-first whiteboarding "built" for mobile.',
      domain: 'canvexa.dev',
      imageUrl: 'https://canvexa.dev/assets/preview.png',
    });

    const titleOnly = parseLinkMetadataHtml(
      '<html><head><title>  Plain  Title </title><meta name="description" content="Plain desc" /></head></html>',
      'https://notes.dev/p/1',
      'notes.dev',
    );
    expect(titleOnly).toEqual({ url: 'https://notes.dev/p/1', title: 'Plain Title', description: 'Plain desc', domain: 'notes.dev' });

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => new Response(richHtml, { status: 200 })) as typeof fetch;
      const fetched = await fetchLinkMetadata('canvexa.dev/boards', { timeoutMs: 1500 });
      expect(fetched.title).toContain('Canvexa');
      expect(fetched.imageUrl).toBe('https://canvexa.dev/assets/preview.png');

      globalThis.fetch = vi.fn(async () => { throw new Error('Network unreachable'); }) as typeof fetch;
      expect(await fetchLinkMetadata('www.offline.example/guide')).toEqual({
        url: 'https://www.offline.example/guide', title: 'offline.example', domain: 'offline.example',
      });

      globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => { reject(new Error('Aborted')); });
        })) as typeof fetch;
      expect(await fetchLinkMetadata('https://slow.example/page', { timeoutMs: 100 })).toEqual({
        url: 'https://slow.example/page', title: 'slow.example', domain: 'slow.example',
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('M4 scenes PDF export and system sharing', () => {
  it('builds escaped multi-page print CSS HTML and exports PDF via expo-print', async () => {
    mockPrintToFileAsync.mockClear();

    const pages: readonly PdfScenePage[] = [
      { title: 'Overview & <Goals>', pngBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', width: 1200, height: 800 },
      { title: 'Decision Gate', pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAAC', width: 960, height: 640 },
    ];

    const html = buildScenesPdfHtml('Q3 <Roadmap> "Draft"', pages);
    expect(html).toContain('@page { size: landscape;');
    expect(html).toContain('break-after: page;');
    expect(html).toContain('Q3 &lt;Roadmap&gt; &quot;Draft&quot;');
    expect(html).toContain('Overview &amp; &lt;Goals&gt;');
    expect(html).not.toContain('Overview & <Goals>');
    expect(html).toContain('1 / 2');
    expect(html).toContain('2 / 2');
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"');
    expect(html).toContain('class="scene-page scene-page-last" data-page="2"');

    expect(() => buildScenesPdfHtml('Empty', [])).toThrow(/at least one page/);

    const exported = await exportBoardPdf('Q3 Roadmap', pages);
    expect(mockPrintToFileAsync).toHaveBeenCalledTimes(1);
    expect(exported).toEqual({
      uri: 'file:///mock-cache/exported-board.pdf',
      pageCount: 2,
    });
  });

  it('shares exported files via expo-sharing and reports unavailable states cleanly', async () => {
    mockIsAvailableAsync.mockReset();
    mockShareAsync.mockReset();

    mockIsAvailableAsync.mockResolvedValueOnce(true);
    const ok = await shareExportedFile('file:///mock-cache/exported-board.pdf', {
      mimeType: 'application/pdf',
      dialogTitle: 'Share Roadmap PDF',
      UTI: 'com.adobe.pdf',
    });
    expect(ok).toEqual({ shared: true });
    expect(mockShareAsync).toHaveBeenCalledWith('file:///mock-cache/exported-board.pdf', {
      mimeType: 'application/pdf',
      dialogTitle: 'Share Roadmap PDF',
      UTI: 'com.adobe.pdf',
    });

    mockIsAvailableAsync.mockResolvedValueOnce(false);
    const unavailable = await shareExportedFile('file:///mock-cache/exported-board.pdf');
    expect(unavailable.shared).toBe(false);
    expect(unavailable.reason).toMatch(/unavailable/i);

    const missing = await shareExportedFile('   ');
    expect(missing.shared).toBe(false);
    expect(missing.reason).toMatch(/Missing file URI/);
  });
});

describe('Board & Scene PNG thumbnail persistence', () => {
  it('writes Expo binary thumbnails with cache-busting URIs, duplicates safely, and cleans up on delete', async () => {
    mockExpoFsState.clear();
    mockExpoDirs.clear();
    mockExpoDirs.add('file:///mock-documents');

    const adapter = createExpoBoardFileAdapter('thumb-test-root');
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('thumb') });
    const board = await repo.createBoard({ title: 'Thumbnail Board', templateId: 'flowchart' });
    const firstSceneId = board.scenes[0].id;

    const png1 = Buffer.from('png-board-v1').toString('base64');
    const png2 = Buffer.from('png-board-v2').toString('base64');
    const scenePng = Buffer.from('png-scene-v1').toString('base64');

    const uri1 = await repo.saveBoardThumbnail(board.id, `data:image/png;base64,${png1}`);
    expect(uri1).toMatch(new RegExp(`/boards/${board.id}/thumb\\.png\\?v=`));
    expect(await adapter.exists(`boards/${board.id}/thumb.png`)).toBe(true);

    const uri2 = await repo.saveBoardThumbnail(board.id, png2);
    expect(uri2).not.toBe(uri1);

    const sceneUri = await repo.saveSceneThumbnail(board.id, firstSceneId, scenePng);
    expect(sceneUri).toMatch(new RegExp(`/boards/${board.id}/scenes/${firstSceneId}\\.png\\?v=`));
    expect(await adapter.exists(`boards/${board.id}/scenes/${firstSceneId}.png`)).toBe(true);

    const refreshed = await repo.getBoardMeta(board.id);
    expect(refreshed?.thumbnailUri).toBe(uri2);
    expect(refreshed?.scenes[0].thumbnailUri).toBe(sceneUri);
    expect(refreshed?.scenes[1].thumbnailUri).toBeUndefined();

    // Duplicate copies thumbnails to the new board's own directory
    const copy = await repo.duplicateBoard(board.id);
    expect(copy.thumbnailUri).toMatch(new RegExp(`/boards/${copy.id}/thumb\\.png\\?v=`));
    expect(copy.scenes[0].thumbnailUri).toMatch(new RegExp(`/boards/${copy.id}/scenes/${copy.scenes[0].id}\\.png\\?v=`));
    expect(await adapter.exists(`boards/${copy.id}/thumb.png`)).toBe(true);
    expect(await adapter.exists(`boards/${copy.id}/scenes/${copy.scenes[0].id}.png`)).toBe(true);

    // Deleting source removes source thumbnails without touching duplicate's thumbnails
    await repo.deleteBoard(board.id);
    expect(await adapter.exists(`boards/${board.id}/thumb.png`)).toBe(false);
    expect(await adapter.exists(`boards/${board.id}/scenes/${firstSceneId}.png`)).toBe(false);
    expect(await adapter.exists(`boards/${copy.id}/thumb.png`)).toBe(true);
    expect(await adapter.exists(`boards/${copy.id}/scenes/${copy.scenes[0].id}.png`)).toBe(true);
  });

  it('falls back to PNG data URI without binary writeBase64 and validates inputs', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('memthumb') });
    const board = await repo.createBoard({ title: 'Memory Thumb', templateId: 'brainstorm' });
    const sceneId = board.scenes[0].id;
    const sample = Buffer.from('memory-thumb-png').toString('base64');

    const boardUri = await repo.saveBoardThumbnail(board.id, sample);
    expect(boardUri).toBe(`data:image/png;base64,${sample}`);
    expect(await adapter.exists(`boards/${board.id}/thumb.png`)).toBe(true);

    const sceneUri = await repo.saveSceneThumbnail(board.id, sceneId, sample);
    expect(sceneUri).toBe(`data:image/png;base64,${sample}`);
    expect((await repo.getBoardMeta(board.id))?.scenes[0].thumbnailUri).toBe(sceneUri);

    await expect(repo.saveBoardThumbnail('missing-board', sample)).rejects.toThrow(/Board not found/);
    await expect(repo.saveSceneThumbnail(board.id, 'missing-scene', sample)).rejects.toThrow(/Scene not found/);
    await expect(repo.saveBoardThumbnail(board.id, '   ')).rejects.toThrow(/non-empty base64/);
  });
});

describe('Wave 1 templates multi-color, granular guide settings & remote image caching', () => {
  it('renders multi-color Freeform stickies in brainstorm and kanban templates', () => {
    const brainstorm = createTemplateDocument('brainstorm', 'tpl-multi-bs');
    const bsEngine = new CanvasEngine({ id: 'tpl-multi-bs', plugins: [boardsPlugin], document: brainstorm.serialized });
    const bsFills = Object.values(bsEngine.document.elements)
      .filter((el) => el.type === BOARD_ELEMENT_TYPES.sticky)
      .map((el) => (el.props as { fill: string }).fill);
    expect(new Set(bsFills).size).toBe(6);
    expect(bsFills).toEqual(['#FEDC60', '#A3E887', '#93D5FF', '#FFADD2', '#D4B8FF', '#FFC078']);

    const kanban = createTemplateDocument('kanban', 'tpl-multi-kb');
    const kbEngine = new CanvasEngine({ id: 'tpl-multi-kb', plugins: [boardsPlugin], document: kanban.serialized });
    const kbFills = Object.values(kbEngine.document.elements)
      .filter((el) => el.type === BOARD_ELEMENT_TYPES.sticky)
      .map((el) => (el.props as { fill: string }).fill);
    expect(new Set(kbFills).size).toBe(5);
  });

  it('persists granular guide settings with Freeform defaults and legacy compatibility', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('guide') });
    const created = await repo.createBoard({ title: 'Guides Board', templateId: 'blank' });
    expect({
      snapToGrid: created.snapToGrid,
      centerGuides: created.centerGuides,
      edgeGuides: created.edgeGuides,
      spacingGuides: created.spacingGuides,
      relativeSizeGuides: created.relativeSizeGuides,
      hapticFeedback: created.hapticFeedback,
    }).toEqual(DEFAULT_BOARD_GUIDE_SETTINGS);

    const legacy = normalizeBoardMeta({
      id: 'legacy-1',
      title: 'Old Board',
      createdAt: 1,
      updatedAt: 2,
      starred: false,
      backgroundPreset: 'paper',
      gridVariant: 'dots',
      snapEnabled: true,
      scenes: [],
      elementCount: 0,
    });
    expect(legacy.snapToGrid).toBe(false);
    expect(legacy.centerGuides).toBe(true);
    expect(legacy.edgeGuides).toBe(false);
    expect(legacy.spacingGuides).toBe(true);
    expect(legacy.relativeSizeGuides).toBe(true);
    expect(legacy.hapticFeedback).toBe(true);

    const patched = await repo.updateBoardMeta(created.id, {
      snapToGrid: true,
      centerGuides: false,
      edgeGuides: true,
      spacingGuides: false,
      relativeSizeGuides: false,
      hapticFeedback: false,
    });
    expect(patched.snapToGrid).toBe(true);
    expect(patched.centerGuides).toBe(false);
    expect(patched.edgeGuides).toBe(true);
    expect(patched.spacingGuides).toBe(false);
    expect(patched.relativeSizeGuides).toBe(false);
    expect(patched.hapticFeedback).toBe(false);

    const dup = await repo.duplicateBoard(created.id);
    expect(dup.snapToGrid).toBe(true);
    expect(dup.edgeGuides).toBe(true);
    expect(dup.centerGuides).toBe(false);
    expect(dup.relativeSizeGuides).toBe(false);
    expect(dup.hapticFeedback).toBe(false);
  });

  it('downloads and caches remote og:image via saveBoardAsset and returns null safely on errors', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('og') });
    const board = await repo.createBoard({ title: 'Link Cover', templateId: 'blank' });
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch;
      const saved = await downloadRemoteImageAsset(repo, board.id, 'https://canvexa.dev/og.png', 2000);
      expect(saved).not.toBeNull();
      expect(saved?.assetId).toMatch(/^asset-[a-f0-9]{16}$/);
      expect(saved?.uri).toContain(`boards/${board.id}/assets/`);

      globalThis.fetch = vi.fn(async () => new Response('<svg/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
      expect(await downloadRemoteImageAsset(repo, board.id, 'https://canvexa.dev/icon.svg')).toBeNull();

      globalThis.fetch = vi.fn(async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(5 * 1024 * 1024) } })) as typeof fetch;
      expect(await downloadRemoteImageAsset(repo, board.id, 'https://canvexa.dev/huge.png')).toBeNull();

      globalThis.fetch = vi.fn(async () => { throw new Error('offline'); }) as typeof fetch;
      expect(await downloadRemoteImageAsset(repo, board.id, 'https://canvexa.dev/offline.png')).toBeNull();
      expect(await downloadRemoteImageAsset(repo, board.id, 'javascript:alert(1)')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Wave 4 folders, soft-delete trash, and offline vector PDF export', () => {
  it('supports folder CRUD, moving boards, and clearing folderId without deleting boards', async () => {
    const repo = new BoardRepository(createMemoryBoardFileAdapter(), { now: makeClock(), createId: makeIds('fld') });
    const design = await repo.createFolder('Design');
    const ops = await repo.createFolder('Ops');
    expect((await repo.listFolders()).map((f) => f.name)).toEqual(['Design', 'Ops']);

    const renamed = await repo.renameFolder(ops.id, 'Architecture');
    expect(renamed.name).toBe('Architecture');
    expect((await repo.listFolders()).map((f) => f.name)).toEqual(['Architecture', 'Design']);

    const board = await repo.createBoard({ title: 'System Map', templateId: 'flowchart', folderId: design.id });
    expect(board.folderId).toBe(design.id);

    const moved = await repo.moveBoardToFolder(board.id, renamed.id);
    expect(moved.folderId).toBe(renamed.id);

    await repo.deleteFolder(renamed.id);
    expect((await repo.listFolders()).map((f) => f.id)).toEqual([design.id]);
    const stillExists = await repo.getBoardMeta(board.id);
    expect(stillExists?.id).toBe(board.id);
    expect(stillExists?.folderId).toBeNull();
  });

  it('supports softDeleteBoard, listDeletedBoards, restoreBoard, and emptyTrash', async () => {
    const adapter = createMemoryBoardFileAdapter();
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('trash') });
    const b1 = await repo.createBoard({ title: 'Keep Me', templateId: 'blank' });
    const b2 = await repo.createBoard({ title: 'Trash & Restore', templateId: 'brainstorm' });
    const b3 = await repo.createBoard({ title: 'Purge Forever', templateId: 'kanban' });

    const soft2 = await repo.softDeleteBoard(b2.id);
    expect(typeof soft2.deletedAt).toBe('number');
    await repo.softDeleteBoard(b3.id);

    expect((await repo.listBoards()).map((b) => b.id)).toEqual([b1.id]);
    expect((await repo.listDeletedBoards()).map((b) => b.id)).toEqual([b3.id, b2.id]);

    const restored = await repo.restoreBoard(b2.id);
    expect(restored.deletedAt).toBeNull();
    expect((await repo.listBoards()).map((b) => b.id)).toEqual([b2.id, b1.id]);
    expect((await repo.listDeletedBoards()).map((b) => b.id)).toEqual([b3.id]);

    await repo.emptyTrash();
    expect(await repo.listDeletedBoards()).toEqual([]);
    expect(await repo.getBoardMeta(b3.id)).toBeNull();
    expect(await adapter.exists(`boards/${b3.id}/document.json`)).toBe(false);
    expect(await adapter.exists(`boards/${b2.id}/document.json`)).toBe(true);
  });

  it('exports valid %PDF-1.4 vector PDFs for full board & scenes and saves to local file', async () => {
    mockExpoFsState.clear();
    mockExpoDirs.clear();
    mockExpoDirs.add('file:///mock-documents');

    const adapter = createExpoBoardFileAdapter('pdf-vector-root');
    const repo = new BoardRepository(adapter, { now: makeClock(), createId: makeIds('vpdf') });
    const board = await repo.createBoard({ title: 'Vector Deck', templateId: 'flowchart' });
    const engine = new CanvasEngine({
      id: board.id,
      plugins: [boardsPlugin],
      document: await repo.loadBoardDocument(board.id),
    });

    const singleBase64 = exportBoardVectorPdfBase64(engine.scene, {
      title: board.title,
      showGrid: true,
      gridGap: 25,
    });
    const singleDecoded = Buffer.from(singleBase64, 'base64').toString('latin1');
    expect(singleDecoded.startsWith('%PDF-1.4')).toBe(true);
    expect(singleDecoded.trimEnd().endsWith('%%EOF')).toBe(true);

    const scenesBase64 = exportScenesVectorPdfBase64(engine.scene, board.scenes, [1024, 720], {
      title: board.title,
      showGrid: true,
    });
    const scenesDecoded = Buffer.from(scenesBase64, 'base64').toString('latin1');
    expect(scenesDecoded.startsWith('%PDF-1.4')).toBe(true);
    expect(scenesDecoded).toContain('/Count 2');

    const saved = await saveExportedPdfFile(repo, board.id, scenesBase64, 'Vector Deck');
    expect(saved.path).toBe(`boards/${board.id}/exports/Vector_Deck.pdf`);
    expect(saved.uri).toContain(`boards/${board.id}/exports/Vector_Deck.pdf`);
    expect(await adapter.exists(saved.path)).toBe(true);
  });
});
