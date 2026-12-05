import { CanvasEngine, type CanvasDocument } from '@canvexa/core';

import { boardsPlugin } from '../elements';
import { BOARD_TEMPLATES } from './templates';
import {
  assertValidBoardId,
  type BoardFolder,
  type BoardMeta,
  type BoardScene,
  type BoardTemplateId,
} from './types';

export const INDEX_PATH = 'index.json';
export const BOARDS_DIR = 'boards';
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

let fallbackIdCounter = 0;

export function generateBoardId(now: () => number): string {
  fallbackIdCounter += 1;
  const ts = Math.max(0, Math.floor(now())).toString(36);
  const rand = Math.floor(Math.random() * 0x1000000).toString(36).padStart(4, '0');
  return `board-${ts}-${fallbackIdCounter.toString(36)}-${rand}`;
}

export function generateFolderId(now: () => number): string {
  fallbackIdCounter += 1;
  const ts = Math.max(0, Math.floor(now())).toString(36);
  const rand = Math.floor(Math.random() * 0x1000000).toString(36).padStart(4, '0');
  return `folder-${ts}-${fallbackIdCounter.toString(36)}-${rand}`;
}

export function defaultTemplateTitle(templateId: BoardTemplateId): string {
  if (templateId === 'blank') return 'Untitled Board';
  const entry = BOARD_TEMPLATES.find((template) => template.id === templateId);
  return entry?.name ?? 'Untitled Board';
}

export function boardDirPath(id: string): string {
  return `${BOARDS_DIR}/${assertValidBoardId(id)}`;
}

export function boardDocumentPath(id: string): string {
  return `${boardDirPath(id)}/document.json`;
}

export function boardJournalDirPath(id: string): string {
  return `${boardDirPath(id)}/journal`;
}

export function boardThumbnailPath(id: string): string {
  return `${boardDirPath(id)}/thumb.png`;
}

export function boardAssetsDirPath(id: string): string {
  return `${boardDirPath(id)}/assets`;
}

export function boardExportsDirPath(id: string): string {
  return `${boardDirPath(id)}/exports`;
}

export function boardScenesDirPath(id: string): string {
  return `${boardDirPath(id)}/scenes`;
}

export function sanitizeFileKey(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label} must be non-empty`);
  }
  const safe = trimmed.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 96);
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`Invalid ${label}: ${raw}`);
  }
  return safe;
}

export function sceneThumbnailPath(boardId: string, sceneId: string): string {
  return `${boardScenesDirPath(boardId)}/${sanitizeFileKey(sceneId, 'scene ID')}.png`;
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

export function resolveAssetExtension(options?: {
  readonly mimeType?: string;
  readonly extension?: string;
}): string {
  const rawExt = options?.extension?.trim().toLowerCase();
  if (rawExt) {
    const dotted = rawExt.startsWith('.') ? rawExt : `.${rawExt}`;
    if (/^\.[a-z0-9]{1,8}$/.test(dotted)) return dotted;
  }
  const mime = options?.mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  return ASSET_MIME_EXTENSIONS[mime] ?? '.bin';
}

export function stripBase64DataPrefix(raw: string): string {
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

export function normalizePngBase64(pngBase64: string): string {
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

export function sortBoards(boards: readonly BoardMeta[]): readonly BoardMeta[] {
  return Object.freeze(
    [...boards].sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : Number(a.id > b.id);
    }),
  );
}

export function sortDeletedBoards(boards: readonly BoardMeta[]): readonly BoardMeta[] {
  return Object.freeze(
    [...boards].sort((a, b) => {
      const da = a.deletedAt ?? 0;
      const db = b.deletedAt ?? 0;
      if (db !== da) return db - da;
      return a.id < b.id ? -1 : Number(a.id > b.id);
    }),
  );
}

export function sortFolders(folders: readonly BoardFolder[]): readonly BoardFolder[] {
  return Object.freeze(
    [...folders].sort((a, b) => {
      const nameCmp = a.name.localeCompare(b.name);
      if (nameCmp !== 0) return nameCmp;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id < b.id ? -1 : Number(a.id > b.id);
    }),
  );
}

export function parseDocumentInfo(serialized: string): {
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

export function rewriteDocumentId(serialized: string, nextId: string): {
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

export function cloneScenes(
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
