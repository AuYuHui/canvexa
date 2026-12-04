import type { AssetRecord } from '@canvexa/core';
import type { CanvasResourceLedger, CanvasResourceLease, CanvasResourceScope } from './resource-ledger.js';

export const CANVAS_ANIMATED_IMAGE_LIMITS = Object.freeze({ visible: 4, encodedBytes: 8 * 1024 * 1024, pixels: 1_048_576 });
export const CONSTRAINED_ANIMATION_INTERVAL_MS = 320;

export interface AnimatedImageSource {
  readonly key: string;
  readonly asset: AssetRecord;
}

export interface AnimatedImageFrame<T> {
  readonly image: T;
  readonly durationMs: number;
  readonly bytes?: number;
  readonly finished?: true;
  discard(): void;
}

export interface AnimatedImageDecoder<T> {
  readonly first: AnimatedImageFrame<T>;
  next(): Promise<AnimatedImageFrame<T> | null>;
  close(): void;
}

export interface AnimatedImageSnapshot<T> {
  readonly revision: number;
  readonly images: Readonly<Record<string, T>>;
}

export type CanvasAnimatedImageStatus = 'loading' | 'ready' | 'finished' | 'unavailable';

type RetiredFrame<T> = {
  readonly frame: AnimatedImageFrame<T>;
  readonly lease?: CanvasResourceLease;
};

type Entry<T> = {
  source: AnimatedImageSource;
  abort: AbortController;
  decoder?: AnimatedImageDecoder<T>;
  frame?: AnimatedImageFrame<T>;
  frameLease?: CanvasResourceLease;
  opening?: boolean;
  decoding?: boolean;
  finished?: boolean;
  published?: AnimatedImageFrame<T>;
  publishedLease?: CanvasResourceLease;
  timer?: ReturnType<typeof setTimeout>;
};

function frameByteEstimate<T>(frame: AnimatedImageFrame<T>): { readonly bytes: number; readonly source: 'estimated' } | null {
  if (typeof frame.bytes === 'number' && frame.bytes > 0) {
    return { bytes: frame.bytes, source: 'estimated' };
  }
  const candidate = frame.image as { width?: () => number; height?: () => number } | null;
  if (candidate && typeof candidate.width === 'function' && typeof candidate.height === 'function') {
    const bytes = candidate.width() * candidate.height() * 4;
    if (Number.isSafeInteger(bytes) && bytes > 0) return { bytes, source: 'estimated' };
  }
  return null;
}

/** Decodes bounded resources and publishes snapshots for the canvas frame coordinator. */
export class AnimatedImagePlayback<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #retired = new Set<RetiredFrame<T>>();
  #foreground = false;
  #playing = true;
  #constrained = false;
  #openRequests = 0;
  #revision = 0;
  #disposed = false;
  #scope: CanvasResourceScope = { documentGeneration: 0 };

  constructor(
    private readonly open: (asset: AssetRecord, signal: AbortSignal) => Promise<AnimatedImageDecoder<T> | null>,
    private readonly publish: (snapshot: AnimatedImageSnapshot<T>) => void,
    private readonly report?: (asset: AssetRecord, status: CanvasAnimatedImageStatus) => void,
    private readonly ledger?: CanvasResourceLedger,
    scope?: CanvasResourceScope,
  ) {
    if (scope) this.#scope = scope;
  }

  setScope(scope: CanvasResourceScope): void {
    const gpuChanged = this.#scope.gpuGeneration !== undefined
      && scope.gpuGeneration !== undefined
      && scope.gpuGeneration !== this.#scope.gpuGeneration;
    this.#scope = scope;
    if (gpuChanged) this.flushRetired('gpu generation replaced');
  }

  get retiredCount(): number {
    return this.#retired.size;
  }

  /** Disposes previously published animated frames once in-flight recordings have drained. */
  flushRetired(reason = 'animated frame retired'): number {
    let disposed = 0;
    for (const item of this.#retired) {
      this.#retired.delete(item);
      try {
        item.frame.discard();
      } catch {
        // Ignore double-dispose errors.
      }
      item.lease?.release(reason);
      disposed += 1;
    }
    return disposed;
  }

  /** Aborts all decoders, clears timers, disposes active & retired frames, and releases all ledger leases. */
  dispose(reason = 'animated playback disposed'): number {
    this.#disposed = true;
    this.#foreground = false;
    this.#playing = false;
    let disposed = 0;
    for (const [key, entry] of this.#entries) {
      this.#entries.delete(key);
      entry.abort.abort();
      this.#clearTimer(entry);
      entry.decoder?.close();
      entry.decoder = undefined;
      const distinctPublished = entry.published && entry.published !== entry.frame ? entry.published : undefined;
      if (entry.frame) {
        try { entry.frame.discard(); } catch { /* ignore */ }
        disposed += 1;
      }
      entry.frameLease?.release(reason);
      entry.frameLease = undefined;
      if (distinctPublished) {
        try { distinctPublished.discard(); } catch { /* ignore */ }
        disposed += 1;
      }
      entry.publishedLease?.release(reason);
      entry.publishedLease = undefined;
      entry.frame = undefined;
      entry.published = undefined;
    }
    disposed += this.flushRetired(reason);
    return disposed;
  }

  retain(sources: readonly AnimatedImageSource[]): void {
    if (this.#disposed) return;
    const visible = new Map<string, AnimatedImageSource>();
    for (const source of sources) {
      visible.set(source.key, source);
      if (visible.size >= CANVAS_ANIMATED_IMAGE_LIMITS.visible) break;
    }
    let removedFrame = false;
    for (const [key, entry] of this.#entries) {
      if (visible.has(key)) continue;
      this.#entries.delete(key);
      entry.abort.abort();
      this.#clearTimer(entry);
      entry.decoder?.close();
      entry.decoder = undefined;
      removedFrame ||= entry.published !== undefined;
      if (entry.frame && entry.frame !== entry.published) {
        entry.frame.discard();
        entry.frameLease?.release('animated image evicted');
        entry.frameLease = undefined;
      }
      if (entry.published) {
        const lease = entry.publishedLease ?? entry.frameLease;
        lease?.move({
          runtime: 'media',
          stage: 'retired',
          purpose: 'retired animated atlas frame',
          ...this.#scope,
        });
        this.#retired.add({ frame: entry.published, lease });
        if (entry.frameLease && entry.frameLease !== lease) {
          entry.frameLease.release('animated image evicted');
        }
        entry.frameLease = undefined;
        entry.publishedLease = undefined;
      }
    }
    for (const [key, source] of visible) {
      if (!this.#entries.has(key)) this.#entries.set(key, { source, abort: new AbortController() });
    }
    if (removedFrame) this.#publish();
    this.#refresh();
  }

  setForeground(value: boolean): void {
    if (this.#disposed || this.#foreground === value) return;
    this.#foreground = value;
    if (value && [...this.#entries.values()].some((entry) => entry.frame !== entry.published)) this.#publish();
    this.#refresh();
  }

  setPlaying(value: boolean): void {
    if (this.#disposed || this.#playing === value) return;
    this.#playing = value;
    if (value && this.#foreground && [...this.#entries.values()].some((entry) => entry.frame !== entry.published)) this.#publish();
    this.#refresh();
  }

  setConstrained(value: boolean): void {
    if (this.#disposed || this.#constrained === value) return;
    this.#constrained = value;
    for (const entry of this.#entries.values()) {
      this.#clearTimer(entry);
      this.#schedule(entry);
    }
  }

  #retainFrameLease(frame: AnimatedImageFrame<T>, stage: 'prepared' | 'active'): CanvasResourceLease | undefined {
    if (!this.ledger) return undefined;
    const identity = typeof frame.image === 'object' && frame.image !== null ? frame.image : frame;
    return this.ledger.retain(
      identity,
      {
        kind: 'animated-atlas',
        bucket: 'animatedAtlas',
        owner: 'media',
        size: frameByteEstimate(frame),
        ...this.#scope,
      },
      {
        runtime: 'media',
        stage,
        purpose: 'animated image atlas frame',
        ...this.#scope,
      },
    );
  }

  #refresh(): void {
    if (this.#disposed) return;
    for (const entry of this.#entries.values()) {
      if (!this.#foreground || !this.#playing) this.#clearTimer(entry);
      if (!this.#foreground) continue;
      if (!entry.finished && !entry.decoder && !entry.opening && this.#openRequests < CANVAS_ANIMATED_IMAGE_LIMITS.visible) {
        void this.#load(entry);
      } else this.#schedule(entry);
    }
  }

  async #load(entry: Entry<T>): Promise<void> {
    entry.opening = true;
    this.#openRequests += 1;
    this.report?.(entry.source.asset, 'loading');
    try {
      const decoder = await this.open(entry.source.asset, entry.abort.signal);
      if (this.#disposed || entry.abort.signal.aborted) {
        decoder?.first.discard();
        decoder?.close();
      } else if (!decoder) this.#finish(entry, 'unavailable');
      else {
        entry.decoder = decoder;
        entry.frame = decoder.first;
        entry.frameLease = this.#retainFrameLease(decoder.first, 'prepared');
        if (this.#foreground) this.#publish();
        this.report?.(entry.source.asset, 'ready');
      }
    } catch {
      if (!this.#disposed && !entry.abort.signal.aborted) this.#finish(entry, 'unavailable');
    } finally {
      this.#openRequests -= 1;
      entry.opening = false;
      if (!this.#disposed) this.#refresh();
    }
  }

  #schedule(entry: Entry<T>): void {
    if (this.#disposed || !this.#foreground || !this.#playing || !entry.frame || !entry.decoder || entry.timer !== undefined
      || entry.opening || entry.decoding || entry.finished || entry.abort.signal.aborted) return;
    const duration = Math.max(this.#constrained ? CONSTRAINED_ANIMATION_INTERVAL_MS : 16, entry.frame.durationMs);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      void this.#advance(entry);
    }, duration);
  }

  async #advance(entry: Entry<T>): Promise<void> {
    if (this.#disposed || entry.abort.signal.aborted || !this.#foreground || !this.#playing || !entry.decoder) return;
    entry.decoding = true;
    try {
      const frame = await entry.decoder.next();
      if (this.#disposed || entry.abort.signal.aborted) frame?.discard();
      else if (!frame) this.#finish(entry, 'finished');
      else {
        if (entry.frame && entry.frame !== entry.published) {
          entry.frame.discard();
          entry.frameLease?.release('animated frame superseded before publish');
          entry.frameLease = undefined;
        }
        entry.frame = frame;
        entry.frameLease = this.#retainFrameLease(frame, 'prepared');
        if (this.#foreground && this.#playing) this.#publish();
        if (frame.finished) this.#finish(entry, 'finished');
      }
    } catch {
      if (!this.#disposed && !entry.abort.signal.aborted) this.#finish(entry, 'unavailable');
    } finally {
      entry.decoding = false;
      if (!this.#disposed) this.#schedule(entry);
    }
  }

  #finish(entry: Entry<T>, status: 'finished' | 'unavailable'): void {
    entry.finished = true;
    entry.decoder?.close();
    entry.decoder = undefined;
    this.report?.(entry.source.asset, status);
  }

  #clearTimer(entry: Entry<T>): void {
    clearTimeout(entry.timer);
    entry.timer = undefined;
  }

  #publish(): void {
    if (this.#disposed) return;
    const images: Record<string, T> = {};
    for (const [key, entry] of this.#entries) {
      const frame = this.#foreground && (this.#playing || !entry.published) ? entry.frame : entry.published;
      if (frame) {
        images[key] = frame.image;
        if (entry.published && entry.published !== frame) {
          // Previously published frames can still be referenced by a canvas recording; track for deterministic disposal.
          entry.publishedLease?.move({
            runtime: 'media',
            stage: 'retired',
            purpose: 'superseded animated atlas frame',
            ...this.#scope,
          });
          this.#retired.add({ frame: entry.published, lease: entry.publishedLease });
          entry.publishedLease = undefined;
        }
        if (frame === entry.frame && entry.published !== frame) {
          entry.publishedLease = entry.frameLease;
          entry.frameLease = undefined;
          entry.publishedLease?.move({
            runtime: 'ui',
            stage: 'active',
            purpose: 'published animated atlas frame',
            ...this.#scope,
          });
        }
        entry.published = frame;
      }
    }
    this.publish({ images, revision: ++this.#revision });
  }
}
