import type { CanvasPackageBlob, CanvasPackageStorage, CanvasResourceLease } from '@canvexa/core';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

import {
  DEFAULT_BOARD_GUIDE_SETTINGS,
  isBoardBackgroundPreset,
  isBoardGridVariant,
  normalizeBoardScenes,
  type BoardBackgroundPreset,
  type BoardFileAdapter,
  type BoardGridVariant,
  type BoardMeta,
  type BoardScene,
} from './types';

export const TBOARD_PACKAGE_FORMAT = 'canvexa-tboard' as const;
export const TBOARD_PACKAGE_VERSION = 1 as const;

export interface TboardPackageMeta {
  readonly title: string;
  readonly backgroundPreset: BoardBackgroundPreset;
  readonly gridVariant: BoardGridVariant;
  readonly snapEnabled: boolean;
  readonly snapToGrid?: boolean;
  readonly centerGuides?: boolean;
  readonly edgeGuides?: boolean;
  readonly spacingGuides?: boolean;
  readonly relativeSizeGuides?: boolean;
  readonly hapticFeedback?: boolean;
  readonly scenes: readonly BoardScene[];
}

export interface TboardPackageEnvelope {
  readonly format: typeof TBOARD_PACKAGE_FORMAT;
  readonly version: typeof TBOARD_PACKAGE_VERSION;
  readonly exportedAt: number;
  readonly meta: TboardPackageMeta;
  readonly canvasPackage: string;
}

const BLOB_DIR = 'blobs';
const BOARDS_DIR = 'boards';
const MEMORY_URI_PREFIX = 'canvexa-board-blob:';
const DIGEST_NAME_PATTERN = /^([a-f0-9]{64})\.bin$/;
const BOARD_ASSET_PATH_PATTERN = /^([a-zA-Z0-9_.-]{1,96})\/assets\/([a-zA-Z0-9_.-]{1,128})$/;

export async function defaultSha256Digest(base64: string): Promise<string> {
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, base64);
  return digest.toLowerCase();
}

function estimateBase64Bytes(base64: string): number {
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - pad;
}

function resolveBlobPathFromUri(uri: string, adapter: BoardFileAdapter): string | null {
  if (uri.startsWith(MEMORY_URI_PREFIX)) {
    const rest = uri.slice(MEMORY_URI_PREFIX.length);
    const match = DIGEST_NAME_PATTERN.exec(rest);
    return match ? `${BLOB_DIR}/${match[1]}.bin` : null;
  }
  const dirUri = adapter.resolveUri?.(BLOB_DIR);
  if (dirUri) {
    const prefix = dirUri.endsWith('/') ? dirUri : `${dirUri}/`;
    if (uri.startsWith(prefix)) {
      const rest = uri.slice(prefix.length);
      const match = DIGEST_NAME_PATTERN.exec(rest);
      return match ? `${BLOB_DIR}/${match[1]}.bin` : null;
    }
  }
  const boardsDirUri = adapter.resolveUri?.(BOARDS_DIR);
  if (boardsDirUri) {
    const prefix = boardsDirUri.endsWith('/') ? boardsDirUri : `${boardsDirUri}/`;
    if (uri.startsWith(prefix)) {
      const rest = uri.slice(prefix.length);
      const match = BOARD_ASSET_PATH_PATTERN.exec(rest);
      return match ? `${BOARDS_DIR}/${match[1]}/assets/${match[2]}` : null;
    }
  }
  return null;
}

function makeBlobUri(digest: string, adapter: BoardFileAdapter): string {
  const relPath = `${BLOB_DIR}/${digest}.bin`;
  return adapter.resolveUri ? adapter.resolveUri(relPath) : `${MEMORY_URI_PREFIX}${digest}.bin`;
}

export function createBoardPackageStorage(
  adapter: BoardFileAdapter,
  digestFn: (base64: string) => Promise<string> = defaultSha256Digest,
): CanvasPackageStorage {
  return {
    async digest(base64: string): Promise<string> {
      return (await digestFn(base64)).toLowerCase();
    },

    async read(asset, variant, maximumBytes): Promise<string> {
      const uri = variant === 'original' ? asset.uri : asset.thumbnailUri;
      if (!uri) {
        throw new Error(`Missing ${variant} URI for asset ${asset.id}`);
      }
      const relPath = resolveBlobPathFromUri(uri, adapter);
      if (!relPath) {
        throw new Error(`Asset URI is outside local board blob storage: ${asset.id}`);
      }
      const encoded = adapter.readBase64
        ? await adapter.readBase64(relPath)
        : await adapter.readText(relPath);
      if (estimateBase64Bytes(encoded) > maximumBytes) {
        throw new Error(`Asset ${asset.id} exceeds package byte limit`);
      }
      return encoded;
    },

    async stage(blobs: readonly CanvasPackageBlob[]): Promise<CanvasResourceLease> {
      await adapter.ensureDir(BLOB_DIR);
      const createdPaths: string[] = [];
      const uris: Record<string, string> = Object.create(null);
      const discard = async () => {
        for (const path of createdPaths) {
          try {
            await adapter.deletePath(path);
          } catch {
            // Best-effort cleanup on rollback.
          }
        }
      };

      try {
        for (const blob of blobs) {
          const relPath = `${BLOB_DIR}/${blob.digest}.bin`;
          const alreadyExists = await adapter.exists(relPath);
          if (alreadyExists) {
            const existing = adapter.readBase64
              ? await adapter.readBase64(relPath)
              : await adapter.readText(relPath);
            if (existing !== blob.base64) {
              throw new Error(`Cached blob mismatch for digest ${blob.digest}`);
            }
          } else {
            if (adapter.writeBase64) {
              await adapter.writeBase64(relPath, blob.base64);
            } else {
              await adapter.writeText(relPath, blob.base64);
            }
            createdPaths.push(relPath);
          }
          uris[blob.digest] = makeBlobUri(blob.digest, adapter);
        }

        return {
          uris: Object.freeze(uris),
          keep: () => {
            // Staged blobs are committed in place.
          },
          discard,
        };
      } catch (error) {
        await discard();
        throw error;
      }
    },
  };
}

export function buildTboardEnvelope(
  meta: BoardMeta,
  canvasPackage: string,
  exportedAt: number,
): string {
  const portableScenes = meta.scenes.map((scene) => {
    const { thumbnailUri: _localThumb, ...rest } = scene;
    return rest;
  });
  const envelope: TboardPackageEnvelope = {
    format: TBOARD_PACKAGE_FORMAT,
    version: TBOARD_PACKAGE_VERSION,
    exportedAt,
    meta: {
      title: meta.title,
      backgroundPreset: meta.backgroundPreset,
      gridVariant: meta.gridVariant,
      snapEnabled: meta.snapEnabled,
      snapToGrid: meta.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
      centerGuides: meta.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
      edgeGuides: meta.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
      spacingGuides: meta.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
      relativeSizeGuides: meta.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
      hapticFeedback: meta.hapticFeedback ?? DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback,
      scenes: portableScenes,
    },
    canvasPackage,
  };
  return JSON.stringify(envelope);
}

export function parseTboardEnvelope(serializedPackage: string): TboardPackageEnvelope {
  if (typeof serializedPackage !== 'string' || serializedPackage.trim().length === 0) {
    throw new Error('Invalid .tboard package: expected non-empty JSON string');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serializedPackage) as unknown;
  } catch {
    throw new Error('Invalid .tboard package: malformed JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Invalid .tboard package: expected JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== TBOARD_PACKAGE_FORMAT || obj.version !== TBOARD_PACKAGE_VERSION) {
    throw new Error('Unsupported .tboard package format or version');
  }
  if (typeof obj.canvasPackage !== 'string' || obj.canvasPackage.length === 0) {
    throw new Error('Invalid .tboard package: missing canvasPackage payload');
  }
  if (typeof obj.meta !== 'object' || obj.meta === null || Array.isArray(obj.meta)) {
    throw new Error('Invalid .tboard package: missing board metadata');
  }
  const rawMeta = obj.meta as Record<string, unknown>;
  const title = typeof rawMeta.title === 'string' && rawMeta.title.trim().length > 0
    ? rawMeta.title.trim()
    : 'Imported Board';
  if (!isBoardBackgroundPreset(rawMeta.backgroundPreset)) {
    throw new Error('Invalid .tboard package: invalid backgroundPreset');
  }
  if (!isBoardGridVariant(rawMeta.gridVariant)) {
    throw new Error('Invalid .tboard package: invalid gridVariant');
  }
  if (typeof rawMeta.snapEnabled !== 'boolean') {
    throw new Error('Invalid .tboard package: invalid snapEnabled');
  }
  const scenes = normalizeBoardScenes(rawMeta.scenes);
  const exportedAt = typeof obj.exportedAt === 'number' && Number.isFinite(obj.exportedAt)
    ? obj.exportedAt
    : Date.now();

  return Object.freeze({
    format: TBOARD_PACKAGE_FORMAT,
    version: TBOARD_PACKAGE_VERSION,
    exportedAt,
    meta: Object.freeze({
      title,
      backgroundPreset: rawMeta.backgroundPreset,
      gridVariant: rawMeta.gridVariant,
      snapEnabled: rawMeta.snapEnabled,
      snapToGrid: typeof rawMeta.snapToGrid === 'boolean'
        ? rawMeta.snapToGrid
        : DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
      centerGuides: typeof rawMeta.centerGuides === 'boolean'
        ? rawMeta.centerGuides
        : DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
      edgeGuides: typeof rawMeta.edgeGuides === 'boolean'
        ? rawMeta.edgeGuides
        : DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
      spacingGuides: typeof rawMeta.spacingGuides === 'boolean'
        ? rawMeta.spacingGuides
        : DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
      relativeSizeGuides: typeof rawMeta.relativeSizeGuides === 'boolean'
        ? rawMeta.relativeSizeGuides
        : DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
      hapticFeedback: typeof rawMeta.hapticFeedback === 'boolean'
        ? rawMeta.hapticFeedback
        : DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback,
      scenes,
    }),
    canvasPackage: obj.canvasPackage,
  });
}
