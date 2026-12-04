import type { AssetRecord, CanvasDocument, Rect, SceneSnapshot, SceneStamp } from '@canvexa/core';
import { ENCODED_IMAGE_BUDGET, EncodedImageBudget } from './encoded-image-budget.js';
import type { CanvasResourceLedger, CanvasResourceLease, CanvasResourceScope } from './resource-ledger.js';

const assetLimit = 128;
export const IMAGE_CACHE_LIMITS = Object.freeze({ assets: assetLimit, bytes: 64 * 1024 * 1024, concurrent: 3 });
export const IMAGE_PREFETCH_LIMITS = Object.freeze({ assets: 4, bytes: 2 * 1024 * 1024, entryBytes: 512 * 1024 });
export type ImageLoadPriority = 'required' | 'prefetch';

export interface ImageRequest {
  readonly key: string;
  readonly asset: AssetRecord;
  readonly documentGeneration?: number;
}

export function imageKey(stamp: SceneStamp, asset: AssetRecord): string {
  return JSON.stringify([stamp.documentId, stamp.documentGeneration, asset.contentId, asset.version, asset.uri, asset.thumbnailUri]);
}

export function originalImageKey(key: string): string {
  return 'original:' + key;
}

export function isOriginalImageKey(key: string): boolean {
  return key.startsWith('original:');
}

export function hasDistinctThumbnail(asset: AssetRecord): boolean {
  return !!asset.thumbnailUri && asset.thumbnailUri !== asset.uri;
}

export function imageRequests(scene: SceneSnapshot, document: CanvasDocument, originals: readonly string[] = [], keys?: ReadonlySet<string>): ImageRequest[] {
  const requests = new Map<string, ImageRequest>();
  for (const id of scene.imageAssetIds ?? []) {
    const asset = document.assets[id];
    const key = imageKey(scene.stamp, asset);
    if ((!keys || keys.has(key)) && !requests.has(key)) requests.set(key, { key, asset, documentGeneration: scene.stamp.documentGeneration });
  }
  const base = [...requests.values()];
  for (const key of new Set(originals)) {
    if (base.length >= assetLimit) break;
    const request = requests.get(key);
    if (request && hasDistinctThumbnail(request.asset)) {
      base.push({ ...request, key: originalImageKey(key), asset: { ...request.asset, thumbnailUri: undefined } });
    }
  }
  return base;
}

export interface LoadedImage<T> {
  readonly image: T;
  readonly bytes: number;
  readonly discard: () => void;
  readonly decodeMs?: number;
  readonly thumbnail?: boolean;
}

/** Reserve decoded raster bytes before invoking the allocator. A refused reservation returns null. */
export type ImageRasterAdmission<T> = (bytes: number, decode: () => Promise<LoadedImage<T> | null>) => Promise<LoadedImage<T> | null>;

/** Reserve staging bytes before loading an encoded source. Hold the reservation until decoding or cancellation settles. */
export type ImageEncodedAdmission<T> = (bytes: number, loadAndDecode: () => Promise<LoadedImage<T> | null>) => Promise<LoadedImage<T> | null>;

export interface ImageCacheLimits {
  readonly assets: number;
  readonly bytes: number;
  readonly concurrent: number;
  readonly encodedBytes?: number;
  readonly encodedWaitMs?: number;
}

export interface ImageSnapshot<T> {
  readonly revision: number;
  readonly visibleRevision?: number;
  readonly images: Readonly<Record<string, T>>;
  readonly thumbnails: Readonly<Record<string, true>>;
  readonly pending: number;
  readonly failed: number;
  readonly residentBytes: number;
  readonly reservedRasterBytes?: number;
  readonly peakRasterBytes?: number;
  readonly rasterBudgetBytes?: number;
  readonly encoded?: EncodedImageBudget['stats'];
  readonly peakInFlight: number;
  readonly elapsedMs: number;
  readonly maxDecodeMs: number;
  readonly prefetch?: { readonly requested: number; readonly ready: number; readonly bytes: number; readonly hits: number; readonly cancelled: number };
}

type Entry<T> = {
  readonly request: ImageRequest;
  controller?: AbortController;
  result?: LoadedImage<T>;
  failed?: 'source' | 'budget';
  budgetDenied?: boolean;
  published?: true;
  cacheLease?: CanvasResourceLease;
  exportLease?: CanvasResourceLease;
};

type RasterWaiter = { bytes: number; satisfy: (granted: boolean) => void };

export type PinnedImage<T> = { readonly status: 'pending' } | { readonly status: 'ready'; readonly image: T }
  | { readonly status: 'failed'; readonly reason: 'source' | 'budget' };

export interface ImagePin<T> {
  get(key: string): PinnedImage<T>;
  subscribe(listener: () => void): () => void;
  release(): void;
}

/** Keeps resource arrivals separate from document commands, cancels stale keys, and disposes retired handles safely. */
export class ImageCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #reservations = new Map<Entry<T>, number>();
  readonly #waiters = new Map<Entry<T>, RasterWaiter>();
  readonly #retired: LoadedImage<T>[] = [];
  readonly #discarded = new WeakSet<object>();
  readonly #encoded: EncodedImageBudget;
  #surfaceGeneration?: number;
  #gpuGeneration?: number;
  #disposed = false;
  #inFlight = 0;
  #peakInFlight = 0;
  #bytes = 0;
  #reservedBytes = 0;
  #peakRasterBytes = 0;
  #revision = 0;
  #visibleRevision = 0;
  #lastView: Pick<ImageSnapshot<T>, 'images' | 'thumbnails'> = { images: {}, thumbnails: {} };
  #omitted = 0;
  #started = 0;
  #maxDecodeMs = 0;
  #sceneRequests: readonly ImageRequest[] = [];
  #prefetchRequests: readonly ImageRequest[] = [];
  #visibleKeys = new Set<string>();
  #prefetchKeys = new Set<string>();
  #prefetchHits = 0;
  #prefetchCancelled = 0;
  #prefetchInFlight = 0;
  #pin?: { requests: ReadonlyMap<string, ImageRequest>; listeners: Set<() => void> };

  constructor(
    private readonly load: (asset: AssetRecord, signal: AbortSignal, admit: ImageRasterAdmission<T>,
      admitEncoded: ImageEncodedAdmission<T>, priority: ImageLoadPriority) => Promise<LoadedImage<T>>,
    private readonly publish: (snapshot: ImageSnapshot<T>) => void,
    private readonly limits: ImageCacheLimits = IMAGE_CACHE_LIMITS,
    private readonly ledger?: CanvasResourceLedger,
  ) {
    this.#encoded = new EncodedImageBudget(limits.encodedBytes ?? ENCODED_IMAGE_BUDGET.bytes, limits.encodedWaitMs ?? ENCODED_IMAGE_BUDGET.waitMs);
  }

  get retiredCount(): number {
    return this.#retired.length;
  }

  setGenerations(generations: { readonly surfaceGeneration?: number; readonly gpuGeneration?: number }): void {
    const gpuChanged = generations.gpuGeneration !== undefined
      && this.#gpuGeneration !== undefined
      && generations.gpuGeneration !== this.#gpuGeneration;
    this.#surfaceGeneration = generations.surfaceGeneration ?? this.#surfaceGeneration;
    this.#gpuGeneration = generations.gpuGeneration ?? this.#gpuGeneration;
    if (gpuChanged) {
      // Old GPU device is gone; retired published images can be safely discarded immediately.
      this.flushRetired();
    }
  }

  /** Disposes previously published evicted images once in-flight GPU recordings have drained. */
  flushRetired(): number {
    if (!this.#retired.length) return 0;
    const retired = this.#retired.splice(0, this.#retired.length);
    let count = 0;
    for (const item of retired) {
      if (this.#discard(item)) count += 1;
    }
    return count;
  }

  /** Aborts all pending loads, releases all ledger leases, and disposes every active and retired image handle. */
  dispose(): number {
    if (this.#disposed) return 0;
    this.#disposed = true;
    let disposed = 0;
    this.#sceneRequests = [];
    this.#prefetchRequests = [];
    this.#visibleKeys.clear();
    this.#prefetchKeys.clear();
    for (const [entry, waiter] of this.#waiters) {
      this.#waiters.delete(entry);
      waiter.satisfy(false);
    }
    this.#reservations.clear();
    this.#reservedBytes = 0;
    const pinnedKeys = this.#pin?.requests;
    for (const [key, entry] of [...this.#entries.entries()]) {
      entry.controller?.abort();
      entry.cacheLease?.release('image cache disposed');
      entry.cacheLease = undefined;
      if (pinnedKeys?.has(key) && entry.result) {
        // Keep export-pinned handles alive until the active export releases its pin.
        continue;
      }
      entry.exportLease?.release('image cache disposed');
      entry.exportLease = undefined;
      if (entry.result && this.#discard(entry.result)) disposed += 1;
      entry.result = undefined;
      this.#entries.delete(key);
    }
    this.#bytes = 0;
    this.#lastView = { images: {}, thumbnails: {} };
    disposed += this.flushRetired();
    return disposed;
  }

  #discard(loaded: LoadedImage<T>): boolean {
    if (this.#discarded.has(loaded)) return false;
    this.#discarded.add(loaded);
    try {
      loaded.discard();
    } catch {
      // Underlying handle may already be discarded.
    }
    return true;
  }

  #retireEntryResult(entry: Entry<T>): void {
    if (!entry.result) return;
    if (entry.published) {
      // Published images may still be referenced by an in-flight recording until flushRetired() / dispose().
      this.#retired.push(entry.result);
    } else {
      this.#discard(entry.result);
    }
  }

  sync(requests: readonly ImageRequest[], prefetch: readonly ImageRequest[] = []): void {
    if (this.#disposed) return;
    this.#sceneRequests = requests;
    this.#prefetchRequests = prefetch;
    this.#reconcile();
  }

  /** Keep a frozen export's keys in the same bounded queue as the live scene. */
  pin(requests: readonly ImageRequest[]): ImagePin<T> | null {
    if (this.#disposed || this.#pin || new Set([...this.#sceneRequests, ...requests].map(({ key }) => key)).size > this.limits.assets) return null;
    const pin = { requests: new Map(requests.map((request) => [request.key, request])), listeners: new Set<() => void>() };
    this.#pin = pin;
    this.#reconcile();
    return {
      get: (key) => {
        const entry = this.#pin === pin && pin.requests.has(key) ? this.#entries.get(key) : undefined;
        if (!entry) return { status: 'failed', reason: 'source' };
        if (entry.result) return { status: 'ready', image: entry.result.image };
        return entry.failed ? { status: 'failed', reason: entry.failed } : { status: 'pending' };
      },
      subscribe: (listener) => {
        if (this.#pin === pin) pin.listeners.add(listener);
        return () => { pin.listeners.delete(listener); };
      },
      release: () => {
        if (this.#pin !== pin) return;
        this.#pin = undefined;
        pin.listeners.clear();
        if (this.#disposed) {
          for (const entry of this.#entries.values()) {
            entry.exportLease?.release('image cache disposed');
            entry.exportLease = undefined;
            if (entry.result) this.#discard(entry.result);
            entry.result = undefined;
          }
          this.#entries.clear();
          this.flushRetired();
          return;
        }
        this.#reconcile();
      },
    };
  }

  #reconcile(): void {
    if (this.#disposed) return;
    const wanted = new Map(this.#pin?.requests);
    const visible = new Set<string>();
    for (const request of this.#sceneRequests) {
      if (!wanted.has(request.key) && wanted.size >= this.limits.assets) continue;
      wanted.set(request.key, request);
      visible.add(request.key);
    }
    const omitted = this.#sceneRequests.length - visible.size;
    let changed = omitted !== this.#omitted;
    changed ||= visible.size !== this.#visibleKeys.size || [...visible].some((key) => !this.#visibleKeys.has(key));
    const nextPrefetch = new Set<string>();
    let readyPrefetchBytes = 0;
    for (const request of this.#prefetchRequests) {
      if (nextPrefetch.size >= IMAGE_PREFETCH_LIMITS.assets || wanted.size >= this.limits.assets || this.limits.concurrent < 2) break;
      if (wanted.has(request.key) || isOriginalImageKey(request.key) || !hasDistinctThumbnail(request.asset)) continue;
      const entry = this.#entries.get(request.key);
      if (entry?.controller && !this.#prefetchKeys.has(request.key)) continue;
      if (entry?.result) {
        const { bytes, thumbnail } = entry.result;
        if (!thumbnail || bytes > IMAGE_PREFETCH_LIMITS.entryBytes || readyPrefetchBytes + bytes > this.#prefetchRasterBudget) continue;
        readyPrefetchBytes += bytes;
      }
      wanted.set(request.key, request);
      nextPrefetch.add(request.key);
    }
    changed ||= nextPrefetch.size !== this.#prefetchKeys.size || [...nextPrefetch].some((key) => !this.#prefetchKeys.has(key));
    let freed = false;
    for (const key of this.#prefetchKeys) {
      const entry = this.#entries.get(key);
      if (!entry || nextPrefetch.has(key)) continue;
      if (wanted.has(key)) {
        if (entry.result && visible.has(key)) this.#prefetchHits += 1;
        entry.failed = undefined;
      } else if (entry.controller) this.#prefetchCancelled += 1;
    }
    this.#prefetchKeys = nextPrefetch;
    this.#visibleKeys = visible;
    this.#omitted = omitted;
    for (const [key, entry] of this.#entries) {
      if (wanted.has(key)) {
        this.#account(entry);
        continue;
      }
      this.#entries.delete(key);
      entry.controller?.abort();
      entry.cacheLease?.release('image evicted');
      entry.exportLease?.release('export no longer pins image');
      entry.cacheLease = undefined;
      entry.exportLease = undefined;
      this.#retireEntryResult(entry);
      this.#bytes -= entry.result?.bytes ?? 0;
      freed ||= entry.result !== undefined;
      changed = true;
    }
    for (const [key, request] of wanted) {
      if (this.#entries.has(key)) continue;
      if (!this.#entries.size) {
        this.#started = performance.now();
        this.#maxDecodeMs = 0;
        this.#peakInFlight = this.#inFlight;
        this.#peakRasterBytes = this.#bytes + this.#reservedBytes;
      }
      this.#entries.set(key, { request });
      changed = true;
    }
    if (freed) for (const entry of this.#entries.values()) if (entry.failed === 'budget') entry.failed = undefined;
    this.#settleWaiters();
    this.#start();
    if (changed) this.#report();
  }

  #account(entry: Entry<T>): void {
    const documentGeneration = entry.request.documentGeneration;
    const result = entry.result;
    if (!this.ledger || !result || documentGeneration === undefined) return;
    const scope: CanvasResourceScope = {
      documentGeneration,
      ...(this.#surfaceGeneration !== undefined ? { surfaceGeneration: this.#surfaceGeneration } : {}),
      ...(this.#gpuGeneration !== undefined ? { gpuGeneration: this.#gpuGeneration } : {}),
    };
    const identity = typeof result.image === 'object' && result.image !== null ? result.image : result;
    const description = {
      kind: 'image' as const,
      bucket: 'decodedImage' as const,
      owner: 'decode' as const,
      ...scope,
      size: { source: 'estimated' as const, bytes: result.bytes },
    };
    entry.cacheLease ??= this.ledger.retain(identity, description,
      { runtime: 'rn', stage: 'prepared', purpose: 'image cache', ...scope });
    if (this.#pin?.requests.has(entry.request.key)) {
      entry.exportLease ??= this.ledger.retain(identity, description,
        { runtime: 'export', stage: 'active', purpose: 'export image pin', ...scope });
    } else if (entry.exportLease) {
      entry.exportLease.release('export pin ended');
      entry.exportLease = undefined;
    }
  }

  get #prefetchRasterBudget(): number {
    return Math.min(IMAGE_PREFETCH_LIMITS.bytes, this.limits.bytes / 8);
  }

  #prefetchStats() {
    let ready = 0, bytes = 0;
    for (const key of this.#prefetchKeys) {
      const result = this.#entries.get(key)?.result;
      if (result) { ready += 1; bytes += result.bytes; }
    }
    return { requested: this.#prefetchKeys.size, ready, bytes, hits: this.#prefetchHits, cancelled: this.#prefetchCancelled };
  }

  #report(): void {
    if (this.#disposed) return;
    const images: Record<string, T> = {};
    const thumbnails: Record<string, true> = {};
    let pending = 0, failed = this.#omitted;
    for (const [key, entry] of this.#entries) {
      if (!this.#visibleKeys.has(key)) continue;
      if (entry.result) {
        entry.published = true;
        images[key] = entry.result.image;
        if (entry.result.thumbnail) thumbnails[key] = true;
      } else if (entry.failed) failed += 1;
      else pending += 1;
    }
    const keys = Object.keys(images);
    if (keys.length !== Object.keys(this.#lastView.images).length || keys.some((key) => !Object.hasOwn(this.#lastView.images, key)
      || !Object.is(this.#lastView.images[key], images[key]) || this.#lastView.thumbnails[key] !== thumbnails[key])) {
      this.#visibleRevision += 1;
      this.#lastView = { images, thumbnails };
    }
    this.publish({ revision: ++this.#revision, visibleRevision: this.#visibleRevision, images, thumbnails, pending, failed, residentBytes: this.#bytes,
      reservedRasterBytes: this.#reservedBytes, peakRasterBytes: this.#peakRasterBytes, rasterBudgetBytes: this.limits.bytes,
      encoded: this.#encoded.stats,
      prefetch: this.#prefetchStats(),
      peakInFlight: this.#peakInFlight,
      elapsedMs: this.#started ? performance.now() - this.#started : 0, maxDecodeMs: this.#maxDecodeMs });
    for (const listener of this.#pin?.listeners ?? []) listener();
  }

  #start(): void {
    if (this.#disposed) return;
    for (const entry of this.#entries.values()) {
      if (this.#inFlight >= this.limits.concurrent) break;
      if (!this.#prefetchKeys.has(entry.request.key)) this.#launch(entry, 'required');
    }
    if (this.#prefetchInFlight || this.#inFlight >= this.limits.concurrent - 1) return;
    for (const key of this.#prefetchKeys) {
      const entry = this.#entries.get(key);
      if (entry && this.#launch(entry, 'prefetch')) break;
    }
  }

  #launch(entry: Entry<T>, priority: ImageLoadPriority): boolean {
    if (this.#disposed || entry.controller || entry.result || entry.failed) return false;
    entry.controller = new AbortController();
    entry.budgetDenied = false;
    this.#inFlight += 1;
    this.#peakInFlight = Math.max(this.#peakInFlight, this.#inFlight);
    if (priority === 'prefetch') this.#prefetchInFlight += 1;
    void this.#load(entry, entry.controller.signal, priority);
    return true;
  }

  #makeRoomForRequired(bytes: number): void {
    for (const key of this.#prefetchKeys) {
      if (bytes <= this.limits.bytes - this.#bytes) break;
      const entry = this.#entries.get(key);
      if (!entry?.result) continue;
      this.#entries.delete(key);
      this.#prefetchKeys.delete(key);
      entry.cacheLease?.release('prefetch evicted for required image');
      entry.exportLease?.release('prefetch evicted for required image');
      entry.cacheLease = undefined;
      entry.exportLease = undefined;
      this.#bytes -= entry.result.bytes;
      this.#retireEntryResult(entry);
    }
  }

  #settleWaiters(): void {
    for (const [entry, waiter] of this.#waiters) {
      const current = !this.#disposed && this.#entries.get(entry.request.key) === entry;
      if (current && !this.#prefetchKeys.has(entry.request.key)) this.#makeRoomForRequired(waiter.bytes);
      const fitsWithoutOtherDecodes = waiter.bytes <= this.limits.bytes - this.#bytes;
      if (current && fitsWithoutOtherDecodes && waiter.bytes > this.limits.bytes - this.#bytes - this.#reservedBytes) continue;
      this.#waiters.delete(entry);
      if (current && fitsWithoutOtherDecodes) {
        this.#reservations.set(entry, waiter.bytes);
        this.#reservedBytes += waiter.bytes;
        this.#peakRasterBytes = Math.max(this.#peakRasterBytes, this.#bytes + this.#reservedBytes);
        waiter.satisfy(true);
      } else {
        entry.budgetDenied ||= current;
        waiter.satisfy(false);
      }
    }
  }

  #releaseReservation(entry: Entry<T>): void {
    this.#reservedBytes -= this.#reservations.get(entry) ?? 0;
    this.#reservations.delete(entry);
    this.#settleWaiters();
  }

  async #admit(entry: Entry<T>, signal: AbortSignal, bytes: number, decode: () => Promise<LoadedImage<T> | null>) {
    if (this.#disposed || signal.aborted || this.#waiters.has(entry) || this.#reservations.has(entry)) return null;
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > this.limits.bytes) {
      entry.budgetDenied = true;
      return null;
    }
    if (this.#prefetchKeys.has(entry.request.key) && (bytes > IMAGE_PREFETCH_LIMITS.entryBytes
      || this.#prefetchStats().bytes + bytes > this.#prefetchRasterBudget
      || bytes > this.limits.bytes - this.#bytes - this.#reservedBytes)) {
      entry.budgetDenied = true;
      return null;
    }
    const granted = await new Promise<boolean>((satisfy) => {
      this.#waiters.set(entry, { bytes, satisfy });
      this.#settleWaiters();
    });
    if (!granted) return null;
    let keep = false;
    try {
      if (this.#disposed || signal.aborted) return null;
      const loaded = await decode();
      if (!loaded) return null;
      if (this.#disposed || signal.aborted) {
        this.#discard(loaded);
        return null;
      }
      if (!Number.isSafeInteger(loaded.bytes) || loaded.bytes <= 0 || loaded.bytes > bytes) {
        this.#discard(loaded);
        entry.budgetDenied = true;
        return null;
      }
      keep = true;
      return loaded;
    } finally {
      if (!keep) this.#releaseReservation(entry);
    }
  }

  async #load(entry: Entry<T>, signal: AbortSignal, priority: ImageLoadPriority): Promise<void> {
    let staging = false;
    const admitEncoded: ImageEncodedAdmission<T> = async (bytes, allocate) => {
      if (this.#disposed || staging || signal.aborted) return null;
      if (this.#prefetchKeys.has(entry.request.key)) {
        const { budgetBytes, reservedBytes, waiting } = this.#encoded.stats;
        if (waiting || bytes > Math.min(IMAGE_PREFETCH_LIMITS.entryBytes, budgetBytes / 4, budgetBytes - reservedBytes)) {
          entry.budgetDenied = true;
          return null;
        }
      }
      staging = true;
      try {
        const result = await this.#encoded.run(bytes, signal, allocate);
        if (!result && !signal.aborted) entry.budgetDenied = true;
        return result?.value ?? null;
      } finally {
        staging = false;
      }
    };
    try {
      const loaded = await this.load(entry.request.asset, signal, (bytes, decode) => this.#admit(entry, signal, bytes, decode), admitEncoded, priority);
      if (this.#disposed || this.#entries.get(entry.request.key) !== entry) {
        this.#discard(loaded);
        return;
      }
      const reserved = this.#reservations.get(entry) ?? 0;
      if (!Number.isSafeInteger(loaded.bytes) || loaded.bytes < 1 ||
        (this.#prefetchKeys.has(entry.request.key) && (!loaded.thumbnail || loaded.bytes > IMAGE_PREFETCH_LIMITS.entryBytes
          || this.#prefetchStats().bytes + loaded.bytes > this.#prefetchRasterBudget)) ||
        loaded.bytes > this.limits.bytes - this.#bytes - (this.#reservedBytes - reserved)) {
        this.#discard(loaded);
        entry.failed = 'budget';
      } else {
        entry.result = loaded;
        this.#account(entry);
        this.#bytes += loaded.bytes;
        this.#peakRasterBytes = Math.max(this.#peakRasterBytes, this.#bytes + this.#reservedBytes - reserved);
        this.#maxDecodeMs = Math.max(this.#maxDecodeMs, loaded.decodeMs ?? 0);
      }
    } catch {
      entry.failed = entry.budgetDenied ? 'budget' : 'source';
    } finally {
      this.#releaseReservation(entry);
      entry.controller = undefined;
      this.#inFlight -= 1;
      if (priority === 'prefetch') {
        this.#prefetchInFlight -= 1;
        // A promoted request may now use the visible loader and its source fallback.
        if (!this.#prefetchKeys.has(entry.request.key) && this.#entries.get(entry.request.key) === entry) entry.failed = undefined;
      }
      this.#start();
      this.#report();
    }
  }
}

export function imageRectangles(width: number, height: number, [x, y, w, h]: Rect, crop?: Rect,
  fit: 'stretch' | 'contain' | 'cover' = 'stretch'): readonly [Rect, Rect] {
  'worklet';
  const [left, top, cropWidth, cropHeight] = crop ?? [0, 0, 1, 1];
  const sx = left * width, sy = top * height, sw = cropWidth * width, sh = cropHeight * height;
  if (fit === 'contain') {
    const scale = Math.min(w / sw, h / sh);
    const dw = sw * scale, dh = sh * scale;
    return [[sx, sy, sw, sh], [x + (w - dw) / 2, y + (h - dh) / 2, dw, dh]];
  }
  if (fit === 'cover') {
    const scale = Math.max(w / sw, h / sh);
    const cw = w / scale, ch = h / scale;
    return [[sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch], [x, y, w, h]];
  }
  return [[sx, sy, sw, sh], [x, y, w, h]];
}
