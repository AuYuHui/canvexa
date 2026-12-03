type Waiter = {
  readonly bytes: number;
  readonly signal: AbortSignal;
  readonly expiresAt: number;
  finish(granted: boolean, expired?: boolean): void;
};

export const ENCODED_IMAGE_BUDGET = Object.freeze({ bytes: 32 * 1024 * 1024, waitMs: 10_000 });

/** Accounts for staging buffers while the producer or decoder still owns them. */
export class EncodedImageBudget {
  readonly #waiters = new Set<Waiter>();
  #reserved = 0;
  #peakBytes = 0;
  #peakWaiting = 0;
  #maxWaitMs = 0;
  #maxHoldMs = 0;
  #timeouts = 0;

  constructor(readonly bytes: number, private readonly waitMs: number) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(waitMs) || waitMs <= 0 || waitMs > 2_147_483_647) {
      throw new RangeError('Invalid encoded image staging limits');
    }
  }

  get stats() {
    return { budgetBytes: this.bytes, reservedBytes: this.#reserved, peakBytes: this.#peakBytes,
      waiting: this.#waiters.size, peakWaiting: this.#peakWaiting, maxWaitMs: this.#maxWaitMs, maxHoldMs: this.#maxHoldMs,
      waitLimitMs: this.waitMs, timeouts: this.#timeouts };
  }

  async run<T>(bytes: number, signal: AbortSignal, work: () => Promise<T>): Promise<{ readonly value: T } | null> {
    if (signal.aborted || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > this.bytes) return null;
    let grantedAt: number;
    if (!this.#waiters.size && this.#reserved + bytes <= this.bytes) {
      this.#reserve(bytes);
      grantedAt = performance.now();
    } else {
      const granted = await this.#wait(bytes, signal);
      if (granted === null) return null;
      grantedAt = granted;
    }
    try {
      if (signal.aborted) return null;
      return { value: await work() };
    } finally {
      this.#maxHoldMs = Math.max(this.#maxHoldMs, performance.now() - grantedAt);
      this.#reserved -= bytes;
      this.#drain();
    }
  }

  #reserve(bytes: number): void {
    this.#reserved += bytes;
    this.#peakBytes = Math.max(this.#peakBytes, this.#reserved);
  }

  #wait(bytes: number, signal: AbortSignal): Promise<number | null> {
    const start = performance.now();
    return new Promise((resolve) => {
      const waiter: Waiter = { bytes, signal, expiresAt: start + this.waitMs, finish: (granted, expired) => {
        this.#waiters.delete(waiter);
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        const now = performance.now();
        this.#maxWaitMs = Math.max(this.#maxWaitMs, now - start);
        if (expired) this.#timeouts += 1;
        resolve(granted ? now : null);
      } };
      const cancel = () => {
        waiter.finish(false);
        this.#drain();
      };
      const timer = setTimeout(() => { waiter.finish(false, true); this.#drain(); }, this.waitMs);
      signal.addEventListener('abort', cancel, { once: true });
      this.#waiters.add(waiter);
      this.#peakWaiting = Math.max(this.#peakWaiting, this.#waiters.size);
    });
  }

  #drain(): void {
    for (const waiter of this.#waiters) {
      if (waiter.signal.aborted) { waiter.finish(false); continue; }
      if (performance.now() >= waiter.expiresAt) { waiter.finish(false, true); continue; }
      if (this.#reserved + waiter.bytes > this.bytes) break;
      this.#reserve(waiter.bytes);
      waiter.finish(true);
    }
  }
}
