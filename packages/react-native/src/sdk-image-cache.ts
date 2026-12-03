import type { AssetRecord, CanvasDocument, Rect, SceneSnapshot, SceneStamp } from '@canvexa/core';
import { ENCODED_IMAGE_BUDGET, EncodedImageBudget } from './encoded-image-budget.js';

const assetLimit = 128;
export const IMAGE_CACHE_LIMITS = Object.freeze({ assets: assetLimit, bytes: 64 * 1024 * 1024, concurrent: 3 });

export interface ImageRequest {
  readonly key: string;
  readonly asset: AssetRecord;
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

export function imageRequests(scene: SceneSnapshot, document: CanvasDocument, originals: readonly string[] = []): ImageRequest[] {
  const requests = new Map<string, ImageRequest>();
  for (const id of scene.imageAssetIds ?? []) {
    const asset = document.assets[id];
    const key = imageKey(scene.stamp, asset);
    if (!requests.has(key)) requests.set(key, { key, asset });
  }
  const base = [...requests.values()];
  for (const key of new Set(originals)) {
    if (base.length >= assetLimit) break;
    const request = requests.get(key);
    if (request && hasDistinctThumbnail(request.asset)) {
      base.push({ key: originalImageKey(key), asset: { ...request.asset, thumbnailUri: undefined } });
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
}

type Entry<T> = {
  readonly request: ImageRequest;
  controller?: AbortController;
  result?: LoadedImage<T>;
  failed?: 'source' | 'budget';
  budgetDenied?: boolean;
  published?: true;
};

type RasterWaiter = { bytes: number; satisfy: (granted: boolean) => void };

export type PinnedImage<T> = { readonly status: 'pending' } | { readonly status: 'ready'; readonly image: T }
  | { readonly status: 'failed'; readonly reason: 'source' | 'budget' };

export interface ImagePin<T> {
  get(key: string): PinnedImage<T>;
  subscribe(listener: () => void): () => void;
  release(): void;
}

/** Keeps resource arrivals separate from document commands and cancels keys no longer referenced by a scene. */
export class ImageCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #reservations = new Map<Entry<T>, number>();
  readonly #waiters = new Map<Entry<T>, RasterWaiter>();
  readonly #encoded: EncodedImageBudget;
  #inFlight = 0;
  #peakInFlight = 0;
  #bytes = 0;
  #reservedBytes = 0;
  #peakRasterBytes = 0;
  #revision = 0;
  #omitted = 0;
  #started = 0;
  #maxDecodeMs = 0;
  #sceneRequests: readonly ImageRequest[] = [];
  #visibleKeys = new Set<string>();
  #pin?: { requests: ReadonlyMap<string, ImageRequest>; listeners: Set<() => void> };

  constructor(
    private readonly load: (asset: AssetRecord, signal: AbortSignal, admit: ImageRasterAdmission<T>,
      admitEncoded: ImageEncodedAdmission<T>) => Promise<LoadedImage<T>>,
    private readonly publish: (snapshot: ImageSnapshot<T>) => void,
    private readonly limits: ImageCacheLimits = IMAGE_CACHE_LIMITS,
  ) {
    this.#encoded = new EncodedImageBudget(limits.encodedBytes ?? ENCODED_IMAGE_BUDGET.bytes, limits.encodedWaitMs ?? ENCODED_IMAGE_BUDGET.waitMs);
  }

  sync(requests: readonly ImageRequest[]): void {
    this.#sceneRequests = requests;
    this.#reconcile();
  }

  /** Keep a frozen export's keys in the same bounded queue as the live scene. */
  pin(requests: readonly ImageRequest[]): ImagePin<T> | null {
    if (this.#pin || new Set([...this.#sceneRequests, ...requests].map(({ key }) => key)).size > this.limits.assets) return null;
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
        this.#reconcile();
      },
    };
  }

  #reconcile(): void {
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
    this.#visibleKeys = visible;
    let freed = false;
    this.#omitted = omitted;
    for (const [key, entry] of this.#entries) {
      if (wanted.has(key)) continue;
      this.#entries.delete(key);
      entry.controller?.abort();
      // Published images may still be referenced by a recorded frame. Retire the cache reference only.
      if (!entry.published) entry.result?.discard();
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
    if (changed) this.#report();
    this.#start();
  }

  #report(): void {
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
    this.publish({ revision: ++this.#revision, images, thumbnails, pending, failed, residentBytes: this.#bytes,
      reservedRasterBytes: this.#reservedBytes, peakRasterBytes: this.#peakRasterBytes, rasterBudgetBytes: this.limits.bytes,
      encoded: this.#encoded.stats,
      peakInFlight: this.#peakInFlight,
      elapsedMs: this.#started ? performance.now() - this.#started : 0, maxDecodeMs: this.#maxDecodeMs });
    for (const listener of this.#pin?.listeners ?? []) listener();
  }

  #start(): void {
    for (const entry of this.#entries.values()) {
      if (this.#inFlight >= this.limits.concurrent) break;
      if (entry.controller || entry.result || entry.failed) continue;
      entry.controller = new AbortController();
      entry.budgetDenied = false;
      this.#inFlight += 1;
      this.#peakInFlight = Math.max(this.#peakInFlight, this.#inFlight);
      void this.#load(entry, entry.controller.signal);
    }
  }

  #settleWaiters(): void {
    for (const [entry, waiter] of this.#waiters) {
      const current = this.#entries.get(entry.request.key) === entry;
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
    if (signal.aborted || this.#waiters.has(entry) || this.#reservations.has(entry)) return null;
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > this.limits.bytes) {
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
      if (signal.aborted) return null;
      const loaded = await decode();
      if (!loaded) return null;
      if (!Number.isSafeInteger(loaded.bytes) || loaded.bytes <= 0 || loaded.bytes > bytes) {
        loaded.discard();
        entry.budgetDenied = true;
        return null;
      }
      keep = true;
      return loaded;
    } finally {
      if (!keep) this.#releaseReservation(entry);
    }
  }

  async #load(entry: Entry<T>, signal: AbortSignal): Promise<void> {
    let staging = false;
    const admitEncoded: ImageEncodedAdmission<T> = async (bytes, allocate) => {
      if (staging || signal.aborted) return null;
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
      const loaded = await this.load(entry.request.asset, signal, (bytes, decode) => this.#admit(entry, signal, bytes, decode), admitEncoded);
      if (this.#entries.get(entry.request.key) !== entry) {
        loaded.discard();
        return;
      }
      const reserved = this.#reservations.get(entry) ?? 0;
      if (!Number.isSafeInteger(loaded.bytes) || loaded.bytes < 1 ||
        loaded.bytes > this.limits.bytes - this.#bytes - (this.#reservedBytes - reserved)) {
        loaded.discard();
        entry.failed = 'budget';
      } else {
        entry.result = loaded;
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
      this.#report();
      this.#start();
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
