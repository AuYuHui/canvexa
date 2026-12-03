import type { AssetRecord } from '@canvexa/core';

export const CANVAS_ANIMATED_IMAGE_LIMITS = Object.freeze({ visible: 4, encodedBytes: 8 * 1024 * 1024, pixels: 1_048_576 });
export const CONSTRAINED_ANIMATION_INTERVAL_MS = 320;

export interface AnimatedImageSource {
  readonly key: string;
  readonly asset: AssetRecord;
}

export interface AnimatedImageFrame<T> {
  readonly image: T;
  readonly durationMs: number;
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

type Entry<T> = {
  source: AnimatedImageSource;
  abort: AbortController;
  decoder?: AnimatedImageDecoder<T>;
  frame?: AnimatedImageFrame<T>;
  opening?: boolean;
  decoding?: boolean;
  finished?: boolean;
  published?: AnimatedImageFrame<T>;
  timer?: ReturnType<typeof setTimeout>;
};

/** Decodes bounded resources and publishes snapshots for the canvas frame coordinator. */
export class AnimatedImagePlayback<T> {
  readonly #entries = new Map<string, Entry<T>>();
  #foreground = false;
  #playing = true;
  #constrained = false;
  #openRequests = 0;
  #revision = 0;

  constructor(
    private readonly open: (asset: AssetRecord, signal: AbortSignal) => Promise<AnimatedImageDecoder<T> | null>,
    private readonly publish: (snapshot: AnimatedImageSnapshot<T>) => void,
    private readonly report?: (asset: AssetRecord, status: CanvasAnimatedImageStatus) => void,
  ) {}

  retain(sources: readonly AnimatedImageSource[]): void {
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
      removedFrame ||= entry.published !== undefined;
      if (entry.frame && entry.frame !== entry.published) entry.frame.discard();
    }
    for (const [key, source] of visible) {
      if (!this.#entries.has(key)) this.#entries.set(key, { source, abort: new AbortController() });
    }
    if (removedFrame) this.#publish();
    this.#refresh();
  }

  setForeground(value: boolean): void {
    if (this.#foreground === value) return;
    this.#foreground = value;
    if (value && [...this.#entries.values()].some((entry) => entry.frame !== entry.published)) this.#publish();
    this.#refresh();
  }

  setPlaying(value: boolean): void {
    if (this.#playing === value) return;
    this.#playing = value;
    if (value && this.#foreground && [...this.#entries.values()].some((entry) => entry.frame !== entry.published)) this.#publish();
    this.#refresh();
  }

  setConstrained(value: boolean): void {
    if (this.#constrained === value) return;
    this.#constrained = value;
    for (const entry of this.#entries.values()) {
      this.#clearTimer(entry);
      this.#schedule(entry);
    }
  }

  #refresh(): void {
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
      if (entry.abort.signal.aborted) {
        decoder?.first.discard();
        decoder?.close();
      } else if (!decoder) this.#finish(entry, 'unavailable');
      else {
        entry.decoder = decoder;
        entry.frame = decoder.first;
        if (this.#foreground) this.#publish();
        this.report?.(entry.source.asset, 'ready');
      }
    } catch {
      if (!entry.abort.signal.aborted) this.#finish(entry, 'unavailable');
    } finally {
      this.#openRequests -= 1;
      entry.opening = false;
      this.#refresh();
    }
  }

  #schedule(entry: Entry<T>): void {
    if (!this.#foreground || !this.#playing || !entry.frame || !entry.decoder || entry.timer !== undefined
      || entry.opening || entry.decoding || entry.finished || entry.abort.signal.aborted) return;
    const duration = Math.max(this.#constrained ? CONSTRAINED_ANIMATION_INTERVAL_MS : 16, entry.frame.durationMs);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      void this.#advance(entry);
    }, duration);
  }

  async #advance(entry: Entry<T>): Promise<void> {
    if (entry.abort.signal.aborted || !this.#foreground || !this.#playing || !entry.decoder) return;
    entry.decoding = true;
    try {
      const frame = await entry.decoder.next();
      if (entry.abort.signal.aborted) frame?.discard();
      else if (!frame) this.#finish(entry, 'finished');
      else {
        if (entry.frame && entry.frame !== entry.published) entry.frame.discard();
        entry.frame = frame;
        if (this.#foreground && this.#playing) this.#publish();
        if (frame.finished) this.#finish(entry, 'finished');
      }
    } catch {
      if (!entry.abort.signal.aborted) this.#finish(entry, 'unavailable');
    } finally {
      entry.decoding = false;
      this.#schedule(entry);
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
    const images: Record<string, T> = {};
    for (const [key, entry] of this.#entries) {
      const frame = this.#foreground && (this.#playing || !entry.published) ? entry.frame : entry.published;
      if (frame) {
        images[key] = frame.image;
        // Previously published frames can still be referenced by a canvas recording.
        entry.published = frame;
      }
    }
    this.publish({ images, revision: ++this.#revision });
  }
}
