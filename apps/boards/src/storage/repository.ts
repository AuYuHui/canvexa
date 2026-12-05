import {
  CanvasEngine,
  CanvasFileJournal,
  captureCanvasFragment,
  encodeCanvasPackage,
  importCanvasPackage,
  replayCanvasJournal,
  type AssetRecord,
  type CanvasDocument,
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
import { BOARD_TEMPLATES, createTemplateDocument } from './templates';
import {
  DEFAULT_BOARD_GUIDE_SETTINGS,
  assertValidBoardId,
  isBoardBackgroundPreset,
  isBoardGridVariant,
  isBoardTemplateId,
  normalizeBoardMeta,
  normalizeBoardScenes,
  type BoardFileAdapter,
  type BoardMeta,
  type BoardScene,
  type BoardTemplateId,
} from './types';

export interface CreateBoardOptions {
  readonly title?: string;
  readonly templateId?: BoardTemplateId;
}

export type BoardDocumentUpdates = Partial<Pick<BoardMeta, 'elementCount' | 'thumbnailUri'>>;

export type BoardMetaPatch = Partial<
  Pick<
    BoardMeta,
    | 'title'
    | 'starred'
    | 'backgroundPreset'
    | 'gridVariant'
    | 'snapEnabled'
    | 'snapToGrid'
    | 'centerGuides'
    | 'edgeGuides'
    | 'spacingGuides'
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

export interface BoardRepositoryOptions {
  readonly now?: () => number;
  readonly createId?: () => string;
  readonly digest?: (base64: string) => Promise<string>;
}

const INDEX_PATH = 'index.json';
const BOARDS_DIR = 'boards';

let fallbackIdCounter = 0;

function generateBoardId(now: () => number): string {
  fallbackIdCounter += 1;
  const ts = Math.max(0, Math.floor(now())).toString(36);
  const rand = Math.floor(Math.random() * 0x1000000).toString(36).padStart(4, '0');
  return `board-${ts}-${fallbackIdCounter.toString(36)}-${rand}`;
}

function defaultTemplateTitle(templateId: BoardTemplateId): string {
  if (templateId === 'blank') return 'Untitled Board';
  const entry = BOARD_TEMPLATES.find((template) => template.id === templateId);
  return entry?.name ?? 'Untitled Board';
}

function boardDirPath(id: string): string {
  return `${BOARDS_DIR}/${assertValidBoardId(id)}`;
}

function boardDocumentPath(id: string): string {
  return `${boardDirPath(id)}/document.json`;
}

function boardJournalDirPath(id: string): string {
  return `${boardDirPath(id)}/journal`;
}

function boardThumbnailPath(id: string): string {
  return `${boardDirPath(id)}/thumb.png`;
}

function boardAssetsDirPath(id: string): string {
  return `${boardDirPath(id)}/assets`;
}

const ASSET_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
};

function resolveAssetExtension(options?: SaveBoardAssetOptions): string {
  const rawExt = options?.extension?.trim().toLowerCase();
  if (rawExt) {
    const dotted = rawExt.startsWith('.') ? rawExt : `.${rawExt}`;
    if (/^\.[a-z0-9]{1,8}$/.test(dotted)) return dotted;
  }
  const mime = options?.mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  return ASSET_MIME_EXTENSIONS[mime] ?? '.bin';
}

function stripBase64DataPrefix(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('Expected base64 string');
  }
  const trimmed = raw.trim();
  const comma = trimmed.indexOf(',');
  const body = trimmed.toLowerCase().startsWith('data:') && comma !== -1
    ? trimmed.slice(comma + 1)
    : trimmed;
  const cleaned = body.replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Expected non-empty base64 payload');
  }
  return cleaned;
}

function sanitizeSceneFileKey(sceneId: string): string {
  const trimmed = sceneId.trim();
  if (!trimmed) {
    throw new Error('Scene ID must be non-empty');
  }
  const safe = trimmed.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 96);
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`Invalid scene ID: ${sceneId}`);
  }
  return safe;
}

function boardScenesDirPath(id: string): string {
  return `${boardDirPath(id)}/scenes`;
}

function sceneThumbnailPath(boardId: string, sceneId: string): string {
  return `${boardScenesDirPath(boardId)}/${sanitizeSceneFileKey(sceneId)}.png`;
}

function normalizePngBase64(pngBase64: string): string {
  if (typeof pngBase64 !== 'string') {
    throw new Error('Expected base64 PNG string');
  }
  const trimmed = pngBase64.trim();
  const prefix = 'data:image/png;base64,';
  const body = trimmed.toLowerCase().startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  const cleaned = body.replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Expected non-empty base64 PNG payload');
  }
  return cleaned;
}

function sortBoards(boards: readonly BoardMeta[]): readonly BoardMeta[] {
  return Object.freeze(
    [...boards].sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : Number(a.id > b.id);
    }),
  );
}

function parseDocumentInfo(serialized: string): {
  readonly id: string;
  readonly documentRevision: number;
  readonly elementCount: number;
} | null {
  try {
    const parsed = JSON.parse(serialized) as Partial<CanvasDocument>;
    if (
      typeof parsed !== 'object'
      || parsed === null
      || parsed.schemaVersion !== 1
      || typeof parsed.id !== 'string'
      || typeof parsed.documentRevision !== 'number'
      || typeof parsed.elements !== 'object'
      || parsed.elements === null
    ) {
      return null;
    }
    return {
      id: parsed.id,
      documentRevision: parsed.documentRevision,
      elementCount: Object.keys(parsed.elements).length,
    };
  } catch {
    return null;
  }
}

function rewriteDocumentId(serialized: string, nextId: string): {
  readonly serialized: string;
  readonly elementCount: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch {
    throw new Error('Malformed board document JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Expected board document JSON object');
  }
  const rewritten = JSON.stringify({ ...(parsed as Record<string, unknown>), id: assertValidBoardId(nextId) });
  const verifier = new CanvasEngine({ id: nextId, plugins: [boardsPlugin], document: rewritten });
  return {
    serialized: verifier.save(),
    elementCount: Object.keys(verifier.document.elements).length,
  };
}

function cloneScenes(
  scenes: readonly BoardScene[],
  now: number,
  options?: { readonly preserveThumbnail?: boolean },
): readonly BoardScene[] {
  const preserveThumbnail = options?.preserveThumbnail ?? false;
  return Object.freeze(
    scenes.map((scene, index) => {
      const { thumbnailUri, ...rest } = scene;
      const keepThumb = preserveThumbnail && thumbnailUri !== undefined;
      return Object.freeze({
        ...rest,
        id: `scene-${now.toString(36)}-${index + 1}`,
        camera: Object.freeze({ ...scene.camera }),
        ...(scene.region ? { region: Object.freeze([...scene.region] as const) } : {}),
        ...(keepThumb ? { thumbnailUri } : {}),
      });
    }),
  );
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

  async #readIndexMap(): Promise<Map<string, BoardMeta>> {
    const map = new Map<string, BoardMeta>();
    if (!(await this.#adapter.exists(INDEX_PATH))) {
      return map;
    }
    const raw = await this.#adapter.readText(INDEX_PATH);
    if (!raw.trim()) return map;
    const parsed = JSON.parse(raw) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>).boards)
        ? ((parsed as Record<string, unknown>).boards as unknown[])
        : [];
    for (const item of items) {
      const meta = normalizeBoardMeta(item);
      map.set(meta.id, meta);
    }
    return map;
  }

  async #writeIndexMap(map: Map<string, BoardMeta>): Promise<void> {
    const sorted = sortBoards([...map.values()]);
    const payload = JSON.stringify({ version: 1, boards: sorted });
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
    const index = await this.#readIndexMap();
    return sortBoards([...index.values()]);
  }

  async getBoardMeta(id: string): Promise<BoardMeta | null> {
    const validId = assertValidBoardId(id);
    const index = await this.#readIndexMap();
    return index.get(validId) ?? null;
  }

  async createBoard(options: CreateBoardOptions = {}): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const templateId: BoardTemplateId = options.templateId ?? 'blank';
      if (!isBoardTemplateId(templateId)) {
        throw new Error(`Unknown board template: ${String(templateId)}`);
      }
      const index = await this.#readIndexMap();
      let boardId = assertValidBoardId(this.#createId());
      while (index.has(boardId)) {
        boardId = assertValidBoardId(generateBoardId(this.#now));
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
        backgroundPreset: 'paper',
        gridVariant: 'dots',
        snapEnabled: true,
        snapToGrid: DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        scenes,
        elementCount,
      });

      index.set(boardId, meta);
      await this.#writeIndexMap(index);
      return meta;
    });
  }

  async loadBoardDocument(id: string): Promise<string> {
    const validId = assertValidBoardId(id);
    const docPath = boardDocumentPath(validId);
    const hasDoc = await this.#adapter.exists(docPath);
    const index = await this.#readIndexMap();
    if (!index.has(validId) && !hasDoc) {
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
      const index = await this.#readIndexMap();
      const existing = index.get(validId);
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

      index.set(validId, nextMeta);
      await this.#writeIndexMap(index);
      return nextMeta;
    });
  }

  async updateBoardMeta(id: string, patch: BoardMetaPatch): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const index = await this.#readIndexMap();
      const existing = index.get(validId);
      if (!existing) {
        throw new Error(`Board not found: ${validId}`);
      }

      const title = patch.title !== undefined
        ? (patch.title.trim().length > 0 ? patch.title.trim() : existing.title)
        : existing.title;
      const starred = patch.starred !== undefined ? Boolean(patch.starred) : existing.starred;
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
        backgroundPreset,
        gridVariant,
        snapEnabled,
        snapToGrid,
        centerGuides,
        edgeGuides,
        spacingGuides,
        scenes,
        elementCount: existing.elementCount,
        ...(thumbnailUri !== undefined ? { thumbnailUri } : {}),
      });

      index.set(validId, nextMeta);
      await this.#writeIndexMap(index);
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

  async saveBoardThumbnail(boardId: string, pngBase64: string): Promise<string> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(boardId);
      const index = await this.#readIndexMap();
      const existing = index.get(validId);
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
      index.set(validId, nextMeta);
      await this.#writeIndexMap(index);
      return uri;
    });
  }

  async saveSceneThumbnail(boardId: string, sceneId: string, pngBase64: string): Promise<string> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(boardId);
      const index = await this.#readIndexMap();
      const existing = index.get(validId);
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
      index.set(validId, nextMeta);
      await this.#writeIndexMap(index);
      return uri;
    });
  }

  async duplicateBoard(id: string): Promise<BoardMeta> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const index = await this.#readIndexMap();
      const source = index.get(validId);
      if (!source) {
        throw new Error(`Board not found: ${validId}`);
      }

      const sourceSerialized = await this.loadBoardDocument(validId);
      let nextId = assertValidBoardId(this.#createId());
      while (index.has(nextId)) {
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
        backgroundPreset: source.backgroundPreset,
        gridVariant: source.gridVariant,
        snapEnabled: source.snapEnabled,
        snapToGrid: source.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: source.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: source.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: source.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        scenes: Object.freeze(copiedScenes),
        elementCount,
        ...(copiedBoardThumb !== undefined ? { thumbnailUri: copiedBoardThumb } : {}),
      });

      index.set(nextId, copyMeta);
      await this.#writeIndexMap(index);
      return copyMeta;
    });
  }

  async deleteBoard(id: string): Promise<void> {
    return this.#enqueue(async () => {
      const validId = assertValidBoardId(id);
      const index = await this.#readIndexMap();
      const existed = index.delete(validId);
      if (existed) {
        await this.#writeIndexMap(index);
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
      const index = await this.#readIndexMap();
      let boardId = assertValidBoardId(this.#createId());
      while (index.has(boardId)) {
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
        backgroundPreset: envelope.meta.backgroundPreset,
        gridVariant: envelope.meta.gridVariant,
        snapEnabled: envelope.meta.snapEnabled,
        snapToGrid: envelope.meta.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
        centerGuides: envelope.meta.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
        edgeGuides: envelope.meta.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
        spacingGuides: envelope.meta.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
        scenes: cloneScenes(envelope.meta.scenes, now),
        elementCount,
      });

      index.set(boardId, importedMeta);
      await this.#writeIndexMap(index);
      return importedMeta;
    });
  }
}
