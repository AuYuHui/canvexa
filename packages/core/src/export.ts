import { CanvasIoSlot, type CanvasIoJob, type CanvasIoSignal } from './io-job.js';
import { rectangle } from './math.js';
import type { CanvasEngine } from './engine.js';
import type { AssetRecord, CanvasDocument, Rect, SceneSnapshot, SceneStamp } from './types.js';
import { check, isObject } from './validation.js';
import { getElementDrawBounds, getSceneBounds } from './view.js';

export const EXPORT_LIMITS = Object.freeze({ side: 4096, pixels: 4_194_304, nodes: 2048, assets: 32, waitMs: 5000, maxWaitMs: 15000 });

const rasterMimeTypes = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;
const defaultFormats = ['png', 'jpeg'] as const;

export interface ExportScopeOptions {
  readonly target: { readonly region: Rect } | { readonly elementIds: readonly string[] };
  readonly scale?: number;
  readonly assetPolicy?: 'wait' | 'placeholder' | 'fail';
  readonly assetWaitMs?: number;
}

export interface ExportOptions extends ExportScopeOptions {
  readonly format: keyof typeof rasterMimeTypes;
  readonly jpegQuality?: number;
  readonly webpQuality?: number;
}

export interface ExportScope {
  readonly document: CanvasDocument;
  readonly scene: SceneSnapshot;
  readonly stamp: SceneStamp;
  readonly elementIds: readonly string[];
  readonly clipIds: readonly string[];
  readonly assets: readonly AssetRecord[];
  readonly definitions: readonly { readonly type: string; readonly version: number }[];
  readonly fonts: readonly string[];
  readonly renderer: string;
  readonly region: Rect;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly assetPolicy: NonNullable<ExportOptions['assetPolicy']>;
  readonly assetWaitMs: number;
}

export interface ExportSnapshot extends ExportScope {
  readonly format: ExportOptions['format'];
  readonly jpegQuality: number;
  readonly webpQuality: number;
}

export type ExportSignal = CanvasIoSignal;

export interface ExportRenderer {
  readonly id: string;
  readonly fonts: readonly string[];
  readonly formats?: readonly ExportOptions['format'][];
  render(snapshot: ExportSnapshot, signal: ExportSignal): Promise<{ bytes: Uint8Array; placeholderAssetIds?: readonly string[] }>;
}

export interface ExportResult {
  readonly bytes: Uint8Array;
  readonly mimeType: typeof rasterMimeTypes[keyof typeof rasterMimeTypes];
  readonly placeholderAssetIds: readonly string[];
  readonly snapshot: ExportSnapshot;
}

export type ExportJob = CanvasIoJob<ExportResult>;

function intersects([a, b, aw, ah]: Rect, [x, y, w, h]: Rect): boolean {
  return a < x + w && a + aw > x && b < y + h && b + ah > y;
}

export function resolveExportTarget(scene: SceneSnapshot, target: ExportOptions['target']) {
  check(isObject(target) && Object.hasOwn(target, 'region') !== Object.hasOwn(target, 'elementIds'),
    'INVALID_EXPORT', 'Specify a region or an element selection');
  let roots: readonly string[] | undefined;
  if ('elementIds' in target) {
    roots = target.elementIds;
    check(Array.isArray(roots) && roots.length > 0 && roots.length <= EXPORT_LIMITS.nodes,
      'INVALID_EXPORT', 'Expected at least one element ID within the export limit');
    for (const id of roots) {
      check(typeof id === 'string' && Object.hasOwn(scene.elements, id), 'INVALID_EXPORT', 'Unknown export element ' + id);
      check(scene.elements[id].status === 'ready', 'UNSUPPORTED_EXPORT_ELEMENT', 'Cannot export element ' + id);
    }
  }
  const region = 'region' in target ? rectangle(target.region) : getSceneBounds(scene, roots);
  check(region && region[2] > 0 && region[3] > 0, 'EMPTY_EXPORT', 'Export region has no area');
  return { region, roots };
}

export function collectExportElements(scene: SceneSnapshot, region: Rect, roots?: readonly string[]) {
  const included = roots && new Set(roots);
  const elementIds: string[] = [];
  const clips = new Set<string>();
  for (const id of scene.order) {
    const element = scene.elements[id];
    if (included && !included.has(id)) {
      if (element.parentId === null || !included.has(element.parentId)) continue;
      included.add(id);
    }
    const bounds = getElementDrawBounds(scene, id);
    if (!bounds || !intersects(bounds, region)) continue;
    check(element.status === 'ready', 'UNSUPPORTED_EXPORT_ELEMENT', 'Cannot export element ' + id);
    elementIds.push(id);
    for (const owner of element.clipChain ?? []) clips.add(owner);
  }
  const closure = new Set([...elementIds, ...clips]);
  check(closure.size <= EXPORT_LIMITS.nodes, 'EXPORT_RESOURCE_LIMIT', 'Requested export exceeds the element budget');
  return { elementIds, clipIds: [...clips], closure };
}

export function captureExportScope({ document, scene }: CanvasEngine, options: ExportScopeOptions,
  backend: Pick<ExportRenderer, 'id' | 'fonts'>): ExportScope {
  const { target, scale = 1, assetPolicy = 'wait', assetWaitMs = EXPORT_LIMITS.waitMs } = options;
  check(document.id === scene.stamp.documentId && document.documentRevision === scene.stamp.documentRevision,
    'INVALID_EXPORT', 'Document and scene revisions must match');
  check(Number.isFinite(scale) && scale > 0, 'INVALID_EXPORT', 'Invalid export scale');
  check((assetPolicy === 'wait' || assetPolicy === 'placeholder' || assetPolicy === 'fail')
    && Number.isInteger(assetWaitMs) && assetWaitMs >= 1 && assetWaitMs <= EXPORT_LIMITS.maxWaitMs,
  'INVALID_EXPORT', 'Invalid asset policy or deadline');
  const { region, roots } = resolveExportTarget(scene, target);
  const width = Math.ceil(region[2] * scale), height = Math.ceil(region[3] * scale);
  check(width > 0 && height > 0 && width <= EXPORT_LIMITS.side && height <= EXPORT_LIMITS.side
    && width * height <= EXPORT_LIMITS.pixels, 'EXPORT_SIZE_LIMIT', 'Requested export exceeds the pixel budget');

  const { elementIds, clipIds, closure } = collectExportElements(scene, region, roots);
  const assets = new Set<string>();
  let usesText = false;
  for (const id of elementIds) {
    for (const draw of scene.elements[id].draw) {
      if (draw.kind === 'text') usesText = true;
      if (draw.kind === 'image') assets.add(draw.assetId);
      if (draw.kind === 'shape' && draw.imageFill) assets.add(draw.imageFill.assetId);
    }
  }
  check(assets.size <= EXPORT_LIMITS.assets, 'EXPORT_RESOURCE_LIMIT', 'Requested export exceeds the asset budget');
  const definitions = new Map<string, ExportScope['definitions'][number]>();
  for (const id of closure) {
    const { type, version } = document.elements[id];
    definitions.set(type + '/' + version, Object.freeze({ type, version }));
  }
  return Object.freeze({ document, scene, stamp: scene.stamp, elementIds: Object.freeze(elementIds), clipIds: Object.freeze(clipIds),
    assets: Object.freeze([...assets].map((id) => document.assets[id])), definitions: Object.freeze([...definitions.values()]),
    fonts: usesText ? backend.fonts : Object.freeze([]), renderer: backend.id, region, width, height, scale, assetPolicy, assetWaitMs });
}

export function validateExportPlaceholders(snapshot: ExportScope, ids?: readonly string[]): readonly string[] {
  check(ids === undefined || Array.isArray(ids), 'EXPORT_RENDER_FAILED', 'Expected a list of placeholder asset IDs');
  const placeholderAssetIds = Object.freeze([...(ids ?? [])]);
  check(!placeholderAssetIds.length || (snapshot.assetPolicy === 'placeholder'
    && placeholderAssetIds.every((id) => snapshot.assets.some((asset) => asset.id === id))),
  'EXPORT_ASSET_MISSING', 'Renderer omitted a required asset');
  return placeholderAssetIds;
}

/** One active job per renderer instance. A captured snapshot can be rendered again. */
export class CanvasExporter {
  readonly #snapshots = new WeakSet<ExportSnapshot>();
  readonly #renderer: ExportRenderer;
  readonly #jobs = new CanvasIoSlot();

  constructor(renderer: ExportRenderer) {
    check(typeof renderer.id === 'string' && renderer.id.length > 0 && typeof renderer.render === 'function',
      'INVALID_EXPORT', 'Expected an export renderer');
    this.#renderer = Object.freeze({ id: renderer.id, fonts: Object.freeze([...renderer.fonts]),
      formats: Object.freeze([...(renderer.formats ?? defaultFormats)]), render: renderer.render.bind(renderer) });
  }

  capture(engine: CanvasEngine, options: ExportOptions): ExportSnapshot {
    const { format, jpegQuality = 90, webpQuality = 90 } = options;
    check(Object.hasOwn(rasterMimeTypes, format) && Number.isInteger(jpegQuality) && jpegQuality >= 1 && jpegQuality <= 100
      && Number.isInteger(webpQuality) && webpQuality >= 0 && webpQuality <= 100,
    'INVALID_EXPORT', 'Invalid export format or quality');
    check(this.#renderer.formats?.includes(format), 'UNSUPPORTED_EXPORT_FORMAT', 'Renderer cannot encode ' + format);
    const snapshot = Object.freeze({ ...captureExportScope(engine, options, this.#renderer), format, jpegQuality, webpQuality });
    this.#snapshots.add(snapshot);
    return snapshot;
  }

  start(snapshot: ExportSnapshot): ExportJob {
    check(this.#snapshots.has(snapshot), 'INVALID_EXPORT', 'Snapshot belongs to another exporter');
    return this.#jobs.start('EXPORT', 'This renderer already has an active export', async (signal): Promise<ExportResult> => {
      const rendered = await this.#renderer.render(snapshot, signal);
      signal.throwIfAborted();
      check(rendered.bytes instanceof Uint8Array && rendered.bytes.length > 0, 'EXPORT_RENDER_FAILED', 'Renderer produced no image');
      if (snapshot.format === 'webp') {
        const { bytes } = rendered;
        check(bytes.length >= 20 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70
          && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80,
        'EXPORT_RENDER_FAILED', 'Renderer did not produce a WebP image');
      }
      const placeholderAssetIds = validateExportPlaceholders(snapshot, rendered.placeholderAssetIds);
      return Object.freeze({ bytes: rendered.bytes, mimeType: rasterMimeTypes[snapshot.format], placeholderAssetIds, snapshot });
    });
  }
}
