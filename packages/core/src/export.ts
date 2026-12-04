import { CanvasIoSlot, type CanvasIoJob, type CanvasIoSignal } from './io-job.js';
import { rectangle } from './math.js';
import type { CanvasEngine } from './engine.js';
import type { AssetRecord, CanvasDocument, ElementExportPolicy, Rect, SceneElement, SceneSnapshot, SceneStamp } from './types.js';
import { CanvasError, check, dictionary, isObject } from './validation.js';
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

export interface ExportElementDiagnostic {
  readonly code: 'UNSUPPORTED_EXPORT_ELEMENT';
  readonly elementId: string;
  readonly elementType: string;
  readonly policy: ElementExportPolicy;
  readonly reason: string;
}

export interface ExportScope {
  readonly document: CanvasDocument;
  readonly scene: SceneSnapshot;
  readonly stamp: SceneStamp;
  readonly elementIds: readonly string[];
  readonly clipIds: readonly string[];
  readonly assets: readonly AssetRecord[];
  readonly definitions: readonly { readonly type: string; readonly version: number }[];
  readonly elementExportPolicies?: Readonly<Record<string, Exclude<ElementExportPolicy, 'unsupported'>>>;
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
  /** Element types for which this renderer provides a dedicated export-renderer path. */
  readonly supportedElementTypes?: readonly string[];
  render(snapshot: ExportSnapshot, signal: ExportSignal): Promise<{ bytes: Uint8Array; placeholderAssetIds?: readonly string[] }>;
}

export interface ExportResult {
  readonly bytes: Uint8Array;
  readonly mimeType: typeof rasterMimeTypes[keyof typeof rasterMimeTypes];
  readonly placeholderAssetIds: readonly string[];
  readonly snapshot: ExportSnapshot;
}

export type ExportJob = CanvasIoJob<ExportResult>;

export interface AssetPinSummary {
  readonly assetId: string;
  readonly documentPinned: boolean;
  readonly historyPinned: boolean;
  readonly exportPins: number;
  readonly totalPins: number;
}

/** Shared asset-pin accounting across History and active ExportJobs (§13.5). */
export class AssetPinLedger {
  readonly #exportPins = new Map<string, Set<string>>();
  #nextToken = 0;

  get activeExportPinCount(): number {
    let total = 0;
    for (const owners of this.#exportPins.values()) total += owners.size;
    return total;
  }

  get exportPinnedAssetIds(): readonly string[] {
    return Object.freeze([...this.#exportPins.keys()]);
  }

  pin(assetIds: readonly string[], label = 'export'): () => void {
    const token = `${label}:${++this.#nextToken}`;
    const unique = [...new Set(assetIds)];
    for (const assetId of unique) {
      let owners = this.#exportPins.get(assetId);
      if (!owners) {
        owners = new Set();
        this.#exportPins.set(assetId, owners);
      }
      owners.add(token);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const assetId of unique) {
        const owners = this.#exportPins.get(assetId);
        if (!owners) continue;
        owners.delete(token);
        if (!owners.size) this.#exportPins.delete(assetId);
      }
    };
  }

  exportPinCount(assetId: string): number {
    return this.#exportPins.get(assetId)?.size ?? 0;
  }

  summarize(engine: Pick<CanvasEngine, 'document' | 'historyPinnedAssetIds'>): readonly AssetPinSummary[] {
    const documentIds = new Set(Object.keys(engine.document.assets));
    const historyIds = new Set(engine.historyPinnedAssetIds);
    const allIds = new Set([...documentIds, ...historyIds, ...this.#exportPins.keys()]);
    const rows: AssetPinSummary[] = [];
    for (const assetId of allIds) {
      const documentPinned = documentIds.has(assetId);
      const historyPinned = historyIds.has(assetId);
      const exportPins = this.exportPinCount(assetId);
      rows.push(Object.freeze({
        assetId, documentPinned, historyPinned, exportPins,
        totalPins: Number(documentPinned) + Number(historyPinned) + exportPins,
      }));
    }
    return Object.freeze(rows);
  }

  isPinned(assetId: string, engine?: Pick<CanvasEngine, 'document' | 'historyPinnedAssetIds'>): boolean {
    if (this.exportPinCount(assetId) > 0) return true;
    if (!engine) return false;
    return Object.hasOwn(engine.document.assets, assetId) || engine.historyPinnedAssetIds.includes(assetId);
  }
}

function intersects([a, b, aw, ah]: Rect, [x, y, w, h]: Rect): boolean {
  return a < x + w && a + aw > x && b < y + h && b + ah > y;
}

export function resolveElementExportPolicy(element: SceneElement): ElementExportPolicy {
  if (element.exportPolicy) return element.exportPolicy;
  if (element.renderMode === 'native') return 'unsupported';
  return 'skia-fallback';
}

function checkElementExportSupport(
  id: string,
  element: SceneElement,
  elementType: string,
  supportedElementTypes?: readonly string[],
): { policy: Exclude<ElementExportPolicy, 'unsupported'> } | { diagnostic: ExportElementDiagnostic } {
  if (element.status !== 'ready') {
    return {
      diagnostic: Object.freeze({
        code: 'UNSUPPORTED_EXPORT_ELEMENT',
        elementId: id,
        elementType,
        policy: 'unsupported',
        reason: `Element ${id} is in status '${element.status}' and cannot be exported`,
      }),
    };
  }
  const policy = resolveElementExportPolicy(element);
  if (policy === 'unsupported') {
    return {
      diagnostic: Object.freeze({
        code: 'UNSUPPORTED_EXPORT_ELEMENT',
        elementId: id,
        elementType,
        policy,
        reason: `Native element ${id} (${elementType}) declares exportPolicy 'unsupported'`,
      }),
    };
  }
  if (policy === 'export-renderer' && !supportedElementTypes?.includes(elementType)) {
    return {
      diagnostic: Object.freeze({
        code: 'UNSUPPORTED_EXPORT_ELEMENT',
        elementId: id,
        elementType,
        policy,
        reason: `Element ${id} (${elementType}) requires a dedicated export renderer`,
      }),
    };
  }
  return { policy };
}

function throwUnsupportedExport(diagnostic: ExportElementDiagnostic): never {
  throw new CanvasError('UNSUPPORTED_EXPORT_ELEMENT', diagnostic.reason, {
    elementId: diagnostic.elementId,
    elementType: diagnostic.elementType,
    policy: diagnostic.policy,
    reason: diagnostic.reason,
  });
}

export function resolveExportTarget(
  scene: SceneSnapshot,
  target: ExportOptions['target'],
  document?: CanvasDocument,
  supportedElementTypes?: readonly string[],
) {
  check(isObject(target) && Object.hasOwn(target, 'region') !== Object.hasOwn(target, 'elementIds'),
    'INVALID_EXPORT', 'Specify a region or an element selection');
  let roots: readonly string[] | undefined;
  if ('elementIds' in target) {
    roots = target.elementIds;
    check(Array.isArray(roots) && roots.length > 0 && roots.length <= EXPORT_LIMITS.nodes,
      'INVALID_EXPORT', 'Expected at least one element ID within the export limit');
    for (const id of roots) {
      check(typeof id === 'string' && Object.hasOwn(scene.elements, id), 'INVALID_EXPORT', 'Unknown export element ' + id);
      const element = scene.elements[id];
      const elementType = document?.elements[id]?.type ?? 'unknown';
      const checked = checkElementExportSupport(id, element, elementType, supportedElementTypes);
      if ('diagnostic' in checked) throwUnsupportedExport(checked.diagnostic);
    }
  }
  let region = 'region' in target ? rectangle(target.region) : getSceneBounds(scene, roots);
  if (!region && roots) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const id of roots) {
      const element = scene.elements[id];
      if (!element.worldBounds || element.effectiveOpacity === 0) continue;
      if (resolveElementExportPolicy(element) !== 'export-renderer') continue;
      const [x, y, w, h] = element.worldBounds;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + w);
      bottom = Math.max(bottom, y + h);
    }
    if (left !== Infinity) region = Object.freeze([left, top, right - left, bottom - top]);
  }
  check(region && region[2] > 0 && region[3] > 0, 'EMPTY_EXPORT', 'Export region has no area');
  return { region, roots };
}

export function collectExportElements(
  scene: SceneSnapshot,
  region: Rect,
  roots?: readonly string[],
  document?: CanvasDocument,
  supportedElementTypes?: readonly string[],
) {
  const included = roots && new Set(roots);
  const elementIds: string[] = [];
  const clips = new Set<string>();
  const policies = dictionary<Exclude<ElementExportPolicy, 'unsupported'>>();
  let hasExplicitPolicies = false;
  for (const id of scene.order) {
    const element = scene.elements[id];
    if (included && !included.has(id)) {
      if (element.parentId === null || !included.has(element.parentId)) continue;
      included.add(id);
    }
    const drawBounds = getElementDrawBounds(scene, id);
    const exportBounds = drawBounds ?? (element.effectiveOpacity !== 0 ? element.worldBounds : null);
    if (!exportBounds || !intersects(exportBounds, region)) continue;
    const elementType = document?.elements[id]?.type ?? 'unknown';
    const policy = resolveElementExportPolicy(element);
    if (drawBounds || policy === 'unsupported' || policy === 'export-renderer' || element.status !== 'ready') {
      const checked = checkElementExportSupport(id, element, elementType, supportedElementTypes);
      if ('diagnostic' in checked) throwUnsupportedExport(checked.diagnostic);
      if (drawBounds || checked.policy === 'export-renderer') {
        elementIds.push(id);
        if (element.exportPolicy || element.renderMode === 'native' || element.renderMode === 'hybrid') {
          policies[id] = checked.policy;
          hasExplicitPolicies = true;
        }
        for (const owner of element.clipChain ?? []) clips.add(owner);
      }
    }
  }
  const closure = new Set([...elementIds, ...clips]);
  check(closure.size <= EXPORT_LIMITS.nodes, 'EXPORT_RESOURCE_LIMIT', 'Requested export exceeds the element budget');
  return {
    elementIds,
    clipIds: [...clips],
    closure,
    elementExportPolicies: hasExplicitPolicies ? Object.freeze(policies) : undefined,
  };
}

/** Non-throwing diagnostic scan for elements in an export target that cannot be exported. */
export function diagnoseExportElements(
  { document, scene }: Pick<CanvasEngine, 'document' | 'scene'>,
  options: Pick<ExportScopeOptions, 'target'>,
  backend?: Pick<ExportRenderer, 'supportedElementTypes'>,
): readonly ExportElementDiagnostic[] {
  const { target } = options;
  check(isObject(target) && Object.hasOwn(target, 'region') !== Object.hasOwn(target, 'elementIds'),
    'INVALID_EXPORT', 'Specify a region or an element selection');
  const diagnostics: ExportElementDiagnostic[] = [];
  const seen = new Set<string>();
  const inspect = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const element = scene.elements[id];
    const elementType = document.elements[id]?.type ?? 'unknown';
    if (!element) return;
    const checked = checkElementExportSupport(id, element, elementType, backend?.supportedElementTypes);
    if ('diagnostic' in checked) diagnostics.push(checked.diagnostic);
  };
  let region: Rect | null;
  let roots: readonly string[] | undefined;
  if ('elementIds' in target) {
    roots = target.elementIds;
    for (const id of roots) inspect(id);
    region = getSceneBounds(scene, roots);
  } else {
    region = rectangle(target.region);
  }
  const included = roots && new Set(roots);
  for (const id of scene.order) {
    const element = scene.elements[id];
    if (included && !included.has(id)) {
      if (element.parentId === null || !included.has(element.parentId)) continue;
      included.add(id);
    }
    if (region) {
      const bounds = getElementDrawBounds(scene, id) ?? (element.effectiveOpacity !== 0 ? element.worldBounds : null);
      if (!bounds || !intersects(bounds, region)) continue;
    }
    inspect(id);
  }
  return Object.freeze(diagnostics);
}

export function captureExportScope(
  { document, scene }: CanvasEngine,
  options: ExportScopeOptions,
  backend: Pick<ExportRenderer, 'id' | 'fonts' | 'supportedElementTypes'>,
): ExportScope {
  const { target, scale = 1, assetPolicy = 'wait', assetWaitMs = EXPORT_LIMITS.waitMs } = options;
  check(document.id === scene.stamp.documentId && document.documentRevision === scene.stamp.documentRevision,
    'INVALID_EXPORT', 'Document and scene revisions must match');
  check(Number.isFinite(scale) && scale > 0, 'INVALID_EXPORT', 'Invalid export scale');
  check((assetPolicy === 'wait' || assetPolicy === 'placeholder' || assetPolicy === 'fail')
    && Number.isInteger(assetWaitMs) && assetWaitMs >= 1 && assetWaitMs <= EXPORT_LIMITS.maxWaitMs,
  'INVALID_EXPORT', 'Invalid asset policy or deadline');
  const { region, roots } = resolveExportTarget(scene, target, document, backend.supportedElementTypes);
  const width = Math.ceil(region[2] * scale), height = Math.ceil(region[3] * scale);
  check(width > 0 && height > 0 && width <= EXPORT_LIMITS.side && height <= EXPORT_LIMITS.side
    && width * height <= EXPORT_LIMITS.pixels, 'EXPORT_SIZE_LIMIT', 'Requested export exceeds the pixel budget');

  const { elementIds, clipIds, closure, elementExportPolicies } = collectExportElements(
    scene, region, roots, document, backend.supportedElementTypes,
  );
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
  return Object.freeze({
    document, scene, stamp: scene.stamp, elementIds: Object.freeze(elementIds), clipIds: Object.freeze(clipIds),
    assets: Object.freeze([...assets].map((id) => document.assets[id])), definitions: Object.freeze([...definitions.values()]),
    ...(elementExportPolicies ? { elementExportPolicies } : {}),
    fonts: usesText ? backend.fonts : Object.freeze([]), renderer: backend.id, region, width, height, scale, assetPolicy, assetWaitMs,
  });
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
  readonly #pinLedger: AssetPinLedger;

  constructor(renderer: ExportRenderer, pinLedger = new AssetPinLedger()) {
    check(typeof renderer.id === 'string' && renderer.id.length > 0 && typeof renderer.render === 'function',
      'INVALID_EXPORT', 'Expected an export renderer');
    this.#pinLedger = pinLedger;
    this.#renderer = Object.freeze({
      id: renderer.id,
      fonts: Object.freeze([...renderer.fonts]),
      formats: Object.freeze([...(renderer.formats ?? defaultFormats)]),
      ...(renderer.supportedElementTypes ? { supportedElementTypes: Object.freeze([...renderer.supportedElementTypes]) } : {}),
      render: renderer.render.bind(renderer),
    });
  }

  get pinLedger(): AssetPinLedger { return this.#pinLedger; }
  get activePinCount(): number { return this.#pinLedger.activeExportPinCount; }
  get pinnedAssetIds(): readonly string[] { return this.#pinLedger.exportPinnedAssetIds; }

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
    const releasePins = this.#pinLedger.pin(snapshot.assets.map((asset) => asset.id), this.#renderer.id);
    try {
      return this.#jobs.start('EXPORT', 'This renderer already has an active export', async (signal): Promise<ExportResult> => {
        try {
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
        } finally {
          releasePins();
        }
      });
    } catch (error) {
      releasePins();
      throw error;
    }
  }
}
