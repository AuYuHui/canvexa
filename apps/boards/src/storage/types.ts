import type { CameraPose, Rect } from '@canvexa/core';

export type BoardBackgroundPreset = 'paper' | 'white' | 'warm' | 'dark';

export type BoardGridVariant = 'dots' | 'lines' | 'none';

export interface BoardScene {
  readonly id: string;
  readonly name: string;
  readonly camera: CameraPose;
  readonly region?: Rect;
  readonly createdAt: number;
  readonly thumbnailUri?: string;
}

export interface BoardFolder {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface BoardMeta {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly starred: boolean;
  readonly folderId?: string | null;
  readonly deletedAt?: number | null;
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
  readonly elementCount: number;
  readonly thumbnailUri?: string;
}

export const DEFAULT_BOARD_GUIDE_SETTINGS = Object.freeze({
  snapToGrid: false,
  centerGuides: true,
  edgeGuides: false,
  spacingGuides: true,
  relativeSizeGuides: true,
  hapticFeedback: true,
});

export type BoardTemplateId = 'blank' | 'brainstorm' | 'flowchart' | 'kanban';

export interface BoardTemplateDescriptor {
  readonly id: BoardTemplateId;
  readonly name: string;
  readonly subtitle: string;
  readonly accent: string;
}

export interface BoardFileAdapter {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  deletePath(path: string): Promise<void>;
  ensureDir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  listDir(path: string): Promise<readonly string[]>;
  renamePath?(from: string, to: string): Promise<void>;
  readBase64?(path: string): Promise<string>;
  writeBase64?(path: string, base64: string): Promise<void>;
  resolveUri?(path: string): string;
}

export const BOARD_BACKGROUND_PRESETS: readonly BoardBackgroundPreset[] = Object.freeze([
  'paper',
  'white',
  'warm',
  'dark',
]);

export const BOARD_GRID_VARIANTS: readonly BoardGridVariant[] = Object.freeze([
  'dots',
  'lines',
  'none',
]);

const BOARD_ID_PATTERN = /^[a-zA-Z0-9_.-]{1,96}$/;

export function isBoardBackgroundPreset(value: unknown): value is BoardBackgroundPreset {
  return typeof value === 'string' && (BOARD_BACKGROUND_PRESETS as readonly string[]).includes(value);
}

export function isBoardGridVariant(value: unknown): value is BoardGridVariant {
  return typeof value === 'string' && (BOARD_GRID_VARIANTS as readonly string[]).includes(value);
}

export function isBoardTemplateId(value: unknown): value is BoardTemplateId {
  return value === 'blank' || value === 'brainstorm' || value === 'flowchart' || value === 'kanban';
}

export function assertValidBoardId(id: string): string {
  if (typeof id !== 'string' || !BOARD_ID_PATTERN.test(id) || id === '.' || id === '..') {
    throw new Error(`Invalid board ID: ${String(id)}`);
  }
  return id;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCameraPose(value: unknown): CameraPose {
  if (!isPlainRecord(value)) {
    throw new Error('Invalid scene camera');
  }
  const { x, y, zoom } = value;
  if (
    typeof x !== 'number'
    || !Number.isFinite(x)
    || typeof y !== 'number'
    || !Number.isFinite(y)
    || typeof zoom !== 'number'
    || !Number.isFinite(zoom)
    || zoom <= 0
  ) {
    throw new Error('Invalid scene camera pose');
  }
  return Object.freeze({ x, y, zoom });
}

function parseOptionalRect(value: unknown): Rect | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 4) {
    throw new Error('Invalid scene region');
  }
  const [x, y, width, height] = value;
  if (
    typeof x !== 'number'
    || !Number.isFinite(x)
    || typeof y !== 'number'
    || !Number.isFinite(y)
    || typeof width !== 'number'
    || !Number.isFinite(width)
    || width < 0
    || typeof height !== 'number'
    || !Number.isFinite(height)
    || height < 0
  ) {
    throw new Error('Invalid scene region values');
  }
  return Object.freeze([x, y, width, height] as const);
}

export function normalizeBoardScene(value: unknown): BoardScene {
  if (!isPlainRecord(value)) {
    throw new Error('Expected scene object');
  }
  const { id, name, camera, region, createdAt, thumbnailUri: rawThumb } = value;
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Invalid scene id');
  }
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new Error('Invalid scene name');
  }
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw new Error('Invalid scene createdAt');
  }
  const parsedRegion = parseOptionalRect(region);
  const thumbnailUri = typeof rawThumb === 'string' && rawThumb.trim().length > 0
    ? rawThumb.trim()
    : undefined;
  return Object.freeze({
    id: id.trim(),
    name: name.trim(),
    camera: parseCameraPose(camera),
    ...(parsedRegion ? { region: parsedRegion } : {}),
    createdAt,
    ...(thumbnailUri !== undefined ? { thumbnailUri } : {}),
  });
}

export function normalizeBoardScenes(value: unknown): readonly BoardScene[] {
  if (!Array.isArray(value)) {
    throw new Error('Expected scenes array');
  }
  return Object.freeze(value.map((scene) => normalizeBoardScene(scene)));
}

export function normalizeBoardFolder(value: unknown): BoardFolder {
  if (!isPlainRecord(value)) {
    throw new Error('Expected board folder object');
  }
  const id = assertValidBoardId(String(value.id ?? ''));
  const rawName = typeof value.name === 'string' ? value.name.trim() : '';
  if (!rawName) {
    throw new Error('Invalid folder name');
  }
  const createdAt = typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
    ? value.createdAt
    : 0;
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
    ? value.updatedAt
    : createdAt;
  return Object.freeze({ id, name: rawName, createdAt, updatedAt });
}

export function normalizeBoardMeta(value: unknown): BoardMeta {
  if (!isPlainRecord(value)) {
    throw new Error('Expected board metadata object');
  }
  const id = assertValidBoardId(String(value.id ?? ''));
  const title = typeof value.title === 'string' && value.title.trim().length > 0
    ? value.title.trim()
    : 'Untitled Board';
  const createdAt = typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
    ? value.createdAt
    : 0;
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
    ? value.updatedAt
    : createdAt;
  const starred = Boolean(value.starred);
  const folderId = typeof value.folderId === 'string' && value.folderId.trim().length > 0
    ? value.folderId.trim()
    : null;
  const deletedAt = typeof value.deletedAt === 'number' && Number.isFinite(value.deletedAt) && value.deletedAt > 0
    ? value.deletedAt
    : null;
  const backgroundPreset: BoardBackgroundPreset = isBoardBackgroundPreset(value.backgroundPreset)
    ? value.backgroundPreset
    : 'paper';
  const gridVariant: BoardGridVariant = isBoardGridVariant(value.gridVariant)
    ? value.gridVariant
    : 'dots';
  const snapEnabled = typeof value.snapEnabled === 'boolean' ? value.snapEnabled : true;
  const snapToGrid = typeof value.snapToGrid === 'boolean'
    ? value.snapToGrid
    : DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid;
  const centerGuides = typeof value.centerGuides === 'boolean'
    ? value.centerGuides
    : DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides;
  const edgeGuides = typeof value.edgeGuides === 'boolean'
    ? value.edgeGuides
    : DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides;
  const spacingGuides = typeof value.spacingGuides === 'boolean'
    ? value.spacingGuides
    : DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides;
  const relativeSizeGuides = typeof value.relativeSizeGuides === 'boolean'
    ? value.relativeSizeGuides
    : DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides;
  const hapticFeedback = typeof value.hapticFeedback === 'boolean'
    ? value.hapticFeedback
    : DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback;
  const scenes = Array.isArray(value.scenes) ? normalizeBoardScenes(value.scenes) : Object.freeze([]);
  const elementCount = typeof value.elementCount === 'number' && Number.isFinite(value.elementCount) && value.elementCount >= 0
    ? Math.floor(value.elementCount)
    : 0;
  const thumbnailUri = typeof value.thumbnailUri === 'string' && value.thumbnailUri.length > 0
    ? value.thumbnailUri
    : undefined;

  return Object.freeze({
    id,
    title,
    createdAt,
    updatedAt,
    starred,
    folderId,
    deletedAt,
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
    elementCount,
    ...(thumbnailUri !== undefined ? { thumbnailUri } : {}),
  });
}
