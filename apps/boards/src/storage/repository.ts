import {
  CanvasEngine,
  CanvasFileJournal,
  captureCanvasFragment,
  encodeCanvasPackage,
  importCanvasPackage,
  replayCanvasJournal,
  type AssetRecord,
  type CanvasPackageStorage,
} from '@canvexa/core';

import { boardsPlugin } from '../elements';
import { createExpoBoardFileAdapter } from './file-adapter';
import {
  buildTboardEnvelope,
  createBoardPackageStorage,
  defaultSha256Digest,
  parseTboardEnvelope,
} from './package-io';
import {
  INDEX_PATH,
  TRASH_RETENTION_MS,
  boardAssetsDirPath,
  boardDirPath,
  boardDocumentPath,
  boardExportsDirPath,
  boardJournalDirPath,
  boardScenesDirPath,
  boardThumbnailPath,
  cloneScenes,
  defaultTemplateTitle,
  generateBoardId,
  generateFolderId,
  normalizePngBase64,
  parseDocumentInfo,
  resolveAssetExtension,
  rewriteDocumentId,
  sanitizeFileKey,
  sceneThumbnailPath,
  sortBoards,
  sortDeletedBoards,
  sortFolders,
  stripBase64DataPrefix,
} from './repository-helpers';
import { createTemplateDocument } from './templates';
import {
  DEFAULT_BOARD_GUIDE_SETTINGS,
  assertValidBoardId,
  isBoardBackgroundPreset,
  isBoardGridVariant,
  isBoardTemplateId,
  normalizeBoardFolder,
  normalizeBoardMeta,
  normalizeBoardScenes,
  type BoardFileAdapter,
  type BoardFolder,
  type BoardMeta,
  type BoardScene,
  type BoardTemplateId,
} from './types';

export interface CreateBoardOptions {
  readonly title?: string;
  readonly templateId?: BoardTemplateId;
  readonly folderId?: string | null;
}

export type BoardDocumentUpdates = Partial<Pick<BoardMeta, 'elementCount' | 'thumbnailUri'>>;

export type BoardMetaPatch = Partial<
  Pick<
    BoardMeta,
    | 'title'
    | 'starred'
    | 'folderId'
    | 'backgroundPreset'
    | 'gridVariant'
    | 'snapEnabled'
    | 'snapToGrid'
    | 'centerGuides'
    | 'edgeGuides'
    | 'spacingGuides'
    | 'relativeSizeGuides'
    | 'hapticFeedback'
    | 'scenes'
    | 'thumbnailUri'
  >
>;

export interface SaveBoardAssetOptions {
  readonly mimeType?: string;
  readonly extension?: string;
}

export interface SavedBoardAsset {
  readonly asset: AssetRecord;
  readonly assetId: string;
  readonly uri: string;
}

export interface SavedExportedFile {
  readonly uri: string;
  readonly path: string;
}

export interface BoardRepositoryOptions {
  readonly now?: () => number;
  readonly createId?: () => string;
  readonly digest?: (base64: string) => Promise<string>;
}

interface RepositoryIndexState {
  readonly boards: Map<string, BoardMeta>;
  readonly folders: Map<string, BoardFolder>;
}

export class BoardRepository {
  readonly #adapter: BoardFileAdapter;
  readonly #now: () => number;
  readonly #createId: () => string;
  readonly #packageStorage: CanvasPackageStorage;
  #writeQueue: Promise<unknown> = Promise.resolve();
  #thumbnailVersion = 0;

  constructor(
    adapter: BoardFileAdapter = createExpoBoardFileAdapter(),
    options: BoardRepositoryOptions = {},
  ) {
    this.#adapter = adapter;
    this.#now = options.now ?? (() => Date.now());
    this.#createId = options.createId ?? (() => generateBoardId(this.#now));
    this.#packageStorage = createBoardPackageStorage(adapter, options.digest ?? defaultSha256Digest);
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#writeQueue.then(operation, operation);
    this.#writeQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  async #readIndexState(): Promise<RepositoryIndexState> {
    const boards = new Map<string, BoardMeta>();
    const folders = new Map<string, BoardFolder>();
    if (!(await this.#adapter.exists(INDEX_PATH))) {
      return { boards, folders };
    }
    const raw = await this.#adapter.readText(INDEX_PATH);
    if (!raw.trim()) return { boards, folders };
    const parsed = JSON.parse(raw) as unknown;
    const boardItems = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>).boards)
        ? ((parsed as Record<string, unknown>).boards as unknown[])
        : [];
    for (const item of boardItems) {
      const meta = normalizeBoardMeta(item);
      boards.set(meta.id, meta);
    }
    if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>).folders)) {
      for (const item of (parsed as Record<string, unknown>).folders as unknown[]) {
        const folder = normalizeBoardFolder(item);
        folders.set(folder.id, folder);
      }
    }
    return { boards, folders };
  }

  async #writeIndexState(state: RepositoryIndexState): Promise<void> {
    const payload = JSON.stringify({
      version: 1,
      boards: sortBoards([...state.boards.values()]),
      folders: sortFolders([...state.folders.values()]),
    });
    await this.#adapter.writeText(INDEX_PATH, payload);
  }

  createBoardJournal(id: string): CanvasFileJournal {
    const journalDir = boardJournalDirPath(id);
    const adapter = this.#adapter;
    return new CanvasFileJournal({
      async list() {
        await adapter.ensureDir(journalDir);
        return adapter.listDir(journalDir);
      },
      async read(name, maximumBytes) {
        const text = await adapter.readText(`${journalDir}/${name}`);
        if (text.length > maximumBytes) {
          throw new Error('Journal file exceeds its byte budget');
        }
        return text;
      },
      async writeTemporary(name, data) {
        await adapter.ensureDir(journalDir);
        await adapter.writeText(`${journalDir}/${name}`, data);
      },
      async publish(temporary, destination) {
        const from = `${journalDir}/${temporary}`;
        const to = `${journalDir}/${destination}`;
        if (await adapter.exists(to)) {
          throw new Error('Journal destination already exists');
        }
        if (adapter.renamePath) {
          await adapter.renamePath(from, to);
        } else {
          const data = await adapter.readText(from);
          await adapter.writeText(to, data);
          await adapter.deletePath(from);
        }
      },
      async remove(name) {
        await adapter.deletePath(`${journalDir}/${name}`);
      },
    });
  }

  async listBoards(): Promise<readonly BoardMeta[]> {
    const { boards } = await this.#readIndexState();
    const active = [...boards.values()].filter((board) => board.deletedAt == null);
    return sortBoards(active);
  }

  async listDeletedBoards(): Promise<readonly BoardMeta[]> {
    const state = await this.#readIndexState();
    const now = this.#now();
    const expiredIds: string[] = [];
    const trashed: BoardMeta[] = [];
    for (const board of state.boards.values()) {
      if (typeof board.deletedAt !== 'number') continue;
      if (now - board.deletedAt > TRASH_RETENTION_MS) {
        expiredIds.push(board.id);
      } else {
        trashed.push(board);
      }
    }
    if (expiredIds.length > 0) {
      await this.#enqueue(async () => {
        const latest = await this.#readIndexState();
        let changed = false;
        for (const id of expiredIds) {
          const item = latest.boards.get(id);
          if (item && typeof item.deletedAt === 'number' && this.#now() - item.deletedAt > TRASH_RETENTION_MS) {
            latest.boards.delete(id);
            await this.#adapter.deletePath(boardDirPath(id));
            changed = true;
          }
        }
        if (changed) {
          await this.#writeIndexState(latest);
        }
      });
    }
    return sortDeletedBoards(trashed);
  }

  async getBoardMeta(id: string): Promise<BoardMeta | null> {
    const validId = assertValidBoardId(id);
    const { boards } = await this.#readIndexState();
    return boards.get(validId) ?? null;
  }

  async listFolders(): Promise<readonly BoardFolder[]> {
    const { folders } = await this.#readIndexState();
    return sortFolders([...folders.values()]);
  }

  async createFolder(name: string): Promise<BoardFolder> {
    return this.#enqueue(async () => {
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (!trimmed) {
        throw new Error('Folder name must be non-empty');
      }
      const state = await this.#readIndexState();
      let folderId = assertValidBoardId(generateFolderId(this.#now));
      while (state.folders.has(folderId)) {
        folderId = assertValidBoardId(generateFolderId(this.#now));
      }
      const now = this.#now();
      const folder: BoardFolder = Object.freeze({
        id: folderId,
        name: trimmed,
        createdAt: now,
        updatedAt: now,
      });
      state.folders.set(folderId, folder);
      await this.#writeIndexState(state);
      return folder;
    });
  }

  async renameFolder(folderId: string, name: string): Promise<BoardFolder> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(folderId);
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (!trimmed) {
        throw new Error('Folder name must be non-empty');
      }
      const state = await this.#readIndexState();
      const existing = state.folders.get(validId);
      if (!existing) {
        throw new Error(`Folder not found: ${validId}`);
      }
      const updated: BoardFolder = Object.freeze({
        ...existing,
        name: trimmed,
        updatedAt: this.#now(),
      });
      state.folders.set(validId, updated);
      await this.#writeIndexState(state);
      return updated;
    });
  }

  async deleteFolder(folderId: string): Promise<void> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(folderId);
      const state = await this.#readIndexState();
      const removed = state.folders.delete(validId);
      let clearedBoards = false;
      for (const [boardId, board] of state.boards.entries()) {
        if (board.folderId === validId) {
          state.boards.set(boardId, Object.freeze({ ...board, folderId: null }));
          clearedBoards = true;
        }
      }
      if (removed || clearedBoards) {
        await this.#writeIndexState(state);
      }
    });
  }

  async moveBoardToFolder(boardId: string, folderId: string | null): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validBoardId = assertValidBoardId(boardId);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validBoardId);
      if (!existing) {
        throw new Error(`Board not found: ${validBoardId}`);
      }
      let nextFolderId: string | null = null;
      if (folderId !== null) {
        const validFolderId = assertValidBoardId(folderId);
        if (!state.folders.has(validFolderId)) {
          throw new Error(`Folder not found: ${validFolderId}`);
        }
        nextFolderId = validFolderId;
      }
      const nextMeta: BoardMeta = Object.freeze({
        ...existing,
        folderId: nextFolderId,
        updatedAt: this.#now(),
      });
      state.boards.set(validBoardId, nextMeta);
      await this.#writeIndexState(state);
      return nextMeta;
    });
  }

  async createBoard(options: CreateBoardOptions = {}): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const templateId: BoardTemplateId = options.templateId ?? 'blank';
      if (!isBoardTemplateId(templateId)) {
        throw new Error(`Unknown board template: ${String(templateId)}`);
      }
      const state = await this.#readIndexState();
      let boardId = assertValidBoardId(this.#createId());
      while (state.boards.has(boardId)) {
        boardId = assertValidBoardId(generateBoardId(this.#now));
      }

      let folderId: string | null = null;
      if (typeof options.folderId === 'string' && options.folderId.trim().length > 0) {
        const candidate = assertValidBoardId(options.folderId.trim());
        if (state.folders.has(candidate)) {
          folderId = candidate;
        }
      }

      const title = typeof options.title === 'string' && options.title.trim().length > 0
        ? options.title.trim()
        : defaultTemplateTitle(templateId);
      const now = this.#now();
      const { serialized, scenes, elementCount } = createTemplateDocument(templateId, boardId);

      await this.#adapter.ensureDir(boardDirPath(boardId));
      await this.#adapter.writeText(boardDocumentPath(boardId), serialized);

      const meta: BoardMeta = Object.freeze({
        id: boardId,
        title,
        createdAt: now,
        updatedAt: now,
        starred: false,
        folderId,
        deletedAt: null,
        backgroundPreset: 'paper',
        gridVariant: 'dots',
        snapEnabled: true,
        snapToGrid: DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        relativeSizeGuides: DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
        hapticFeedback: DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback,
        scenes,
        elementCount,
      });

      state.boards.set(boardId, meta);
      await this.#writeIndexState(state);
      return meta;
    });
  }

  async loadBoardDocument(id: string): Promise<string> {
    const validId = assertValidBoardId(id);
    const docPath = boardDocumentPath(validId);
    const hasDoc = await this.#adapter.exists(docPath);
    const { boards } = await this.#readIndexState();
    if (!boards.has(validId) && !hasDoc) {
      throw new Error(`Board not found: ${validId}`);
    }

    let diskText: string | null = null;
    if (hasDoc) {
      diskText = await this.#adapter.readText(docPath);
    }

    let journalText: string | null = null;
    let journalRevision = -1;
    try {
      const journalDir = boardJournalDirPath(validId);
      if (await this.#adapter.exists(journalDir)) {
        const entries = await this.createBoardJournal(validId).read();
        const replayed = replayCanvasJournal(entries);
        if (replayed && replayed.id === validId) {
          journalText = JSON.stringify(replayed);
          journalRevision = replayed.documentRevision;
        }
      }
    } catch {
      // Fall back to the last committed document snapshot if journal replay fails.
    }

    if (journalText !== null) {
      const diskInfo = diskText ? parseDocumentInfo(diskText) : null;
      if (!diskInfo || journalRevision >= diskInfo.documentRevision) {
        return journalText;
      }
    }

    if (diskText === null) {
      throw new Error(`Board document is missing: ${validId}`);
    }
    return diskText;
  }

  async saveBoardDocument(
    id: string,
    serialized: string,
    updates: BoardDocumentUpdates = {},
  ): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }

      await this.#adapter.ensureDir(boardDirPath(validId));
      await this.#adapter.writeText(boardDocumentPath(validId), serialized);

      const parsedInfo = parseDocumentInfo(serialized);
      const elementCount = updates.elementCount !== undefined
        ? Math.max(0, Math.floor(updates.elementCount))
        : (parsedInfo?.elementCount ?? existing.elementCount);

      const nextMeta: BoardMeta = Object.freeze({
        ...existing,
        updatedAt: this.#now(),
        elementCount,
        ...(updates.thumbnailUri !== undefined ? { thumbnailUri: updates.thumbnailUri } : {}),
      });

      state.boards.set(validId, nextMeta);
      await this.#writeIndexState(state);
      return nextMeta;
    });
  }

  async updateBoardMeta(id: string, patch: BoardMetaPatch): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }

      const title = patch.title !== undefined
        ? (patch.title.trim().length > 0 ? patch.title.trim() : existing.title)
        : existing.title;
      const starred = patch.starred !== undefined ? Boolean(patch.starred) : existing.starred;
      let folderId = existing.folderId ?? null;
      if (patch.folderId !== undefined) {
        if (patch.folderId === null) {
          folderId = null;
        } else {
          const validFolderId = assertValidBoardId(patch.folderId);
          if (!state.folders.has(validFolderId)) {
            throw new Error(`Folder not found: ${validFolderId}`);
          }
          folderId = validFolderId;
        }
      }
      let backgroundPreset = existing.backgroundPreset;
      if (patch.backgroundPreset !== undefined) {
        if (!isBoardBackgroundPreset(patch.backgroundPreset)) {
          throw new Error(`Invalid background preset: ${String(patch.backgroundPreset)}`);
        }
        backgroundPreset = patch.backgroundPreset;
      }
      let gridVariant = existing.gridVariant;
      if (patch.gridVariant !== undefined) {
        if (!isBoardGridVariant(patch.gridVariant)) {
          throw new Error(`Invalid grid variant: ${String(patch.gridVariant)}`);
        }
        gridVariant = patch.gridVariant;
      }
      const snapEnabled = patch.snapEnabled !== undefined
        ? Boolean(patch.snapEnabled)
        : existing.snapEnabled;
      const snapToGrid = patch.snapToGrid !== undefined
        ? Boolean(patch.snapToGrid)
        : (existing.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid);
      const centerGuides = patch.centerGuides !== undefined
        ? Boolean(patch.centerGuides)
        : (existing.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides);
      const edgeGuides = patch.edgeGuides !== undefined
        ? Boolean(patch.edgeGuides)
        : (existing.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides);
      const spacingGuides = patch.spacingGuides !== undefined
        ? Boolean(patch.spacingGuides)
        : (existing.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides);
      const relativeSizeGuides = patch.relativeSizeGuides !== undefined
        ? Boolean(patch.relativeSizeGuides)
        : (existing.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides);
      const hapticFeedback = patch.hapticFeedback !== undefined
        ? Boolean(patch.hapticFeedback)
        : (existing.hapticFeedback ?? DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback);
      const scenes = patch.scenes !== undefined
        ? normalizeBoardScenes(patch.scenes)
        : existing.scenes;
      const thumbnailUri = patch.thumbnailUri !== undefined
        ? (patch.thumbnailUri.length > 0 ? patch.thumbnailUri : undefined)
        : existing.thumbnailUri;

      const nextMeta: BoardMeta = Object.freeze({
        id: existing.id,
        title,
        createdAt: existing.createdAt,
        updatedAt: this.#now(),
        starred,
        folderId,
        deletedAt: existing.deletedAt ?? null,
        backgroundPreset,
        gridVariant,
        snapEnabled,
        snapToGrid,
        centerGuides,
        edgeGuides,
        spacingGuides,
        relativeSizeGuides,
        hapticFeedback,
        scenes,
        elementCount: existing.elementCount,
        ...(thumbnailUri !== undefined ? { thumbnailUri } : {}),
      });

      state.boards.set(validId, nextMeta);
      await this.#writeIndexState(state);
      return nextMeta;
    });
  }

  async #writeThumbnailPng(dirPath: string, relPath: string, pngBase64: string, now: number): Promise<string> {
    const cleanBase64 = normalizePngBase64(pngBase64);
    await this.#adapter.ensureDir(dirPath);
    this.#thumbnailVersion += 1;
    if (this.#adapter.writeBase64) {
      await this.#adapter.writeBase64(relPath, cleanBase64);
      const baseUri = this.#adapter.resolveUri ? this.#adapter.resolveUri(relPath) : relPath;
      return `${baseUri}?v=${now}-${this.#thumbnailVersion}`;
    }
    await this.#adapter.writeText(relPath, cleanBase64);
    return `data:image/png;base64,${cleanBase64}`;
  }

  async #copyThumbnailFile(
    sourceRelPath: string,
    targetDirPath: string,
    targetRelPath: string,
    fallbackUri: string | undefined,
    now: number,
  ): Promise<string | undefined> {
    if (await this.#adapter.exists(sourceRelPath)) {
      const encoded = this.#adapter.readBase64
        ? await this.#adapter.readBase64(sourceRelPath)
        : await this.#adapter.readText(sourceRelPath);
      return this.#writeThumbnailPng(targetDirPath, targetRelPath, encoded, now);
    }
    if (fallbackUri?.startsWith('data:image/')) {
      return fallbackUri;
    }
    return undefined;
  }

  async saveBoardAsset(
    boardId: string,
    base64Data: string,
    options: SaveBoardAssetOptions = {},
  ): Promise<SavedBoardAsset> {
    const validId = assertValidBoardId(boardId);
    const cleanBase64 = stripBase64DataPrefix(base64Data);
    const digest = await this.#packageStorage.digest(cleanBase64);
    const ext = resolveAssetExtension(options);
    const assetsDir = boardAssetsDirPath(validId);
    const relPath = `${assetsDir}/${digest.slice(0, 24)}${ext}`;

    await this.#adapter.ensureDir(assetsDir);
    if (!(await this.#adapter.exists(relPath))) {
      if (this.#adapter.writeBase64) {
        await this.#adapter.writeBase64(relPath, cleanBase64);
      } else {
        await this.#adapter.writeText(relPath, cleanBase64);
      }
    }

    const uri = this.#adapter.resolveUri ? this.#adapter.resolveUri(relPath) : relPath;
    const asset: AssetRecord = Object.freeze({
      id: `asset-${digest.slice(0, 16)}`,
      contentId: `sha256:${digest}`,
      uri,
      version: 1,
    });
    return Object.freeze({ asset, assetId: asset.id, uri });
  }

  async saveExportedFile(
    boardId: string,
    fileName: string,
    base64Data: string,
  ): Promise<SavedExportedFile> {
    const validId = assertValidBoardId(boardId);
    const safeName = sanitizeFileKey(fileName, 'export file name');
    const cleanBase64 = stripBase64DataPrefix(base64Data);
    const exportsDir = boardExportsDirPath(validId);
    const relPath = `${exportsDir}/${safeName}`;

    await this.#adapter.ensureDir(exportsDir);
    if (this.#adapter.writeBase64) {
      await this.#adapter.writeBase64(relPath, cleanBase64);
    } else {
      await this.#adapter.writeText(relPath, cleanBase64);
    }
    const uri = this.#adapter.resolveUri ? this.#adapter.resolveUri(relPath) : relPath;
    return Object.freeze({ uri, path: relPath });
  }

  async saveBoardThumbnail(boardId: string, pngBase64: string): Promise<string> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(boardId);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }
      const now = this.#now();
      const uri = await this.#writeThumbnailPng(boardDirPath(validId), boardThumbnailPath(validId), pngBase64, now);
      const nextMeta: BoardMeta = Object.freeze({
        ...existing,
        updatedAt: now,
        thumbnailUri: uri,
      });
      state.boards.set(validId, nextMeta);
      await this.#writeIndexState(state);
      return uri;
    });
  }

  async saveSceneThumbnail(boardId: string, sceneId: string, pngBase64: string): Promise<string> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(boardId);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }
      const trimmedSceneId = sceneId.trim();
      const sceneIndex = existing.scenes.findIndex((scene) => scene.id === trimmedSceneId);
      if (sceneIndex === -1) {
        throw new Error(`Scene not found: ${sceneId}`);
      }
      const now = this.#now();
      const uri = await this.#writeThumbnailPng(
        boardScenesDirPath(validId),
        sceneThumbnailPath(validId, trimmedSceneId),
        pngBase64,
        now,
      );
      const updatedScenes = Object.freeze(
        existing.scenes.map((scene, idx) => (idx === sceneIndex ? Object.freeze({ ...scene, thumbnailUri: uri }) : scene)),
      );
      const nextMeta: BoardMeta = Object.freeze({
        ...existing,
        updatedAt: now,
        scenes: updatedScenes,
      });
      state.boards.set(validId, nextMeta);
      await this.#writeIndexState(state);
      return uri;
    });
  }

  async duplicateBoard(id: string): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const source = state.boards.get(validId);
      if (!source) {
        throw new Error(`Board not found: ${validId}`);
      }

      const sourceSerialized = await this.loadBoardDocument(validId);
      let nextId = assertValidBoardId(this.#createId());
      while (state.boards.has(nextId)) {
        nextId = assertValidBoardId(generateBoardId(this.#now));
      }

      const now = this.#now();
      const { serialized, elementCount } = rewriteDocumentId(sourceSerialized, nextId);

      await this.#adapter.ensureDir(boardDirPath(nextId));
      await this.#adapter.writeText(boardDocumentPath(nextId), serialized);

      const copiedBoardThumb = await this.#copyThumbnailFile(
        boardThumbnailPath(validId),
        boardDirPath(nextId),
        boardThumbnailPath(nextId),
        source.thumbnailUri,
        now,
      );

      const baseClonedScenes = cloneScenes(source.scenes, now);
      const copiedScenes: BoardScene[] = [];
      for (let i = 0; i < source.scenes.length; i += 1) {
        const srcScene = source.scenes[i];
        const cloned = baseClonedScenes[i];
        const copiedSceneThumb = await this.#copyThumbnailFile(
          sceneThumbnailPath(validId, srcScene.id),
          boardScenesDirPath(nextId),
          sceneThumbnailPath(nextId, cloned.id),
          srcScene.thumbnailUri,
          now,
        );
        copiedScenes.push(
          copiedSceneThumb !== undefined
            ? Object.freeze({ ...cloned, thumbnailUri: copiedSceneThumb })
            : cloned,
        );
      }

      const copyMeta: BoardMeta = Object.freeze({
        id: nextId,
        title: `${source.title} Copy`,
        createdAt: now,
        updatedAt: now,
        starred: false,
        folderId: source.folderId ?? null,
        deletedAt: null,
        backgroundPreset: source.backgroundPreset,
        gridVariant: source.gridVariant,
        snapEnabled: source.snapEnabled,
        snapToGrid: source.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: source.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: source.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: source.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        relativeSizeGuides: source.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
        hapticFeedback: source.hapticFeedback ?? DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback,
        scenes: Object.freeze(copiedScenes),
        elementCount,
        ...(copiedBoardThumb !== undefined ? { thumbnailUri: copiedBoardThumb } : {}),
      });

      state.boards.set(nextId, copyMeta);
      await this.#writeIndexState(state);
      return copyMeta;
    });
  }

  async softDeleteBoard(id: string): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }
      const now = this.#now();
      const trashed: BoardMeta = Object.freeze({
        ...existing,
        deletedAt: now,
        updatedAt: now,
      });
      state.boards.set(validId, trashed);
      await this.#writeIndexState(state);
      return trashed;
    });
  }

  async restoreBoard(id: string): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const existing = state.boards.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }
      const now = this.#now();
      const validFolderId = existing.folderId && state.folders.has(existing.folderId)
        ? existing.folderId
        : null;
      const restored: BoardMeta = Object.freeze({
        ...existing,
        folderId: validFolderId,
        deletedAt: null,
        updatedAt: now,
      });
      state.boards.set(validId, restored);
      await this.#writeIndexState(state);
      return restored;
    });
  }

  async emptyTrash(): Promise<void> {
    return this.#enqueue(async () => {
      const state = await this.#readIndexState();
      const deletedIds: string[] = [];
      for (const board of state.boards.values()) {
        if (typeof board.deletedAt === 'number') {
          deletedIds.push(board.id);
        }
      }
      if (deletedIds.length === 0) return;
      for (const id of deletedIds) {
        state.boards.delete(id);
        await this.#adapter.deletePath(boardDirPath(id));
      }
      await this.#writeIndexState(state);
    });
  }

  async deleteBoard(id: string): Promise<void> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const state = await this.#readIndexState();
      const existed = state.boards.delete(validId);
      if (existed) {
        await this.#writeIndexState(state);
      }
      await this.#adapter.deletePath(boardDirPath(validId));
    });
  }

  async exportTboardPackage(id: string, engine: CanvasEngine): Promise<string> {
    const meta = await this.getBoardMeta(id);
    if (!meta) {
      throw new Error(`Board not found: ${id}`);
    }
    const fragment = captureCanvasFragment(engine);
    const canvasPackage = await encodeCanvasPackage(fragment, this.#packageStorage);
    return buildTboardEnvelope(meta, canvasPackage, this.#now());
  }

  async importTboardPackage(serializedPackage: string, titleOverride?: string): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const envelope = parseTboardEnvelope(serializedPackage);
      const state = await this.#readIndexState();
      let boardId = assertValidBoardId(this.#createId());
      while (state.boards.has(boardId)) {
        boardId = assertValidBoardId(generateBoardId(this.#now));
      }

      const stagingEngine = new CanvasEngine({ id: boardId, plugins: [boardsPlugin] });
      await importCanvasPackage(stagingEngine, envelope.canvasPackage, this.#packageStorage);
      const { serialized, elementCount } = rewriteDocumentId(stagingEngine.save(), boardId);

      const now = this.#now();
      const title = typeof titleOverride === 'string' && titleOverride.trim().length > 0
        ? titleOverride.trim()
        : envelope.meta.title;

      await this.#adapter.ensureDir(boardDirPath(boardId));
      await this.#adapter.writeText(boardDocumentPath(boardId), serialized);

      const importedMeta: BoardMeta = Object.freeze({
        id: boardId,
        title,
        createdAt: now,
        updatedAt: now,
        starred: false,
        folderId: null,
        deletedAt: null,
        backgroundPreset: envelope.meta.backgroundPreset,
        gridVariant: envelope.meta.gridVariant,
        snapEnabled: envelope.meta.snapEnabled,
        snapToGrid: envelope.meta.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: envelope.meta.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: envelope.meta.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: envelope.meta.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        relativeSizeGuides: envelope.meta.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
        hapticFeedback: envelope.meta.hapticFeedback ?? DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback,
        scenes: cloneScenes(envelope.meta.scenes, now),
        elementCount,
      });

      state.boards.set(boardId, importedMeta);
      await this.#writeIndexState(state);
      return importedMeta;
    });
  }
}
