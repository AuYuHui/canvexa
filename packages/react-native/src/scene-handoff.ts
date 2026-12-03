export interface SceneHandoffEnvelope<T> {
  readonly serial: number;
  readonly value: T;
}

export interface SceneHandoffRecovery<T> {
  readonly acknowledgeMs: number;
  readonly recoveryMs: number;
  query(serial: number): void;
  retry(envelope: SceneHandoffEnvelope<T>): void;
  stalled(serial: number): void;
  failed?(serial: number, attempt: 'send' | 'query' | 'retry', error: unknown): void;
  preparationFailed?(error: unknown): void;
}

type RecoveryAttempt = 'query' | 'retry' | 'stalled';

type Flight<T> = {
  envelope: SceneHandoffEnvelope<T>;
  readonly sentAt: number;
  timer?: ReturnType<typeof setTimeout>;
  nextAttempt?: RecoveryAttempt;
  stalled?: true;
};

/** One publication awaiting UI consumption, one ordered candidate, and one deferred refresh. */
export class SceneHandoff<T> {
  #serial = 0;
  #inFlight: Flight<T> | undefined;
  #ordered: { value: T; requestedAt: number } | undefined;
  #refresh: { prepare: () => T; requestedAt: number } | undefined;
  #coalesced = 0;
  #maxQueueWaitMs = 0;
  #maxConsumptionMs = 0;
  #recoveryPaused = false;
  #closed = false;

  constructor(private readonly send: (envelope: SceneHandoffEnvelope<T>) => void,
    private readonly now = () => performance.now(), private readonly recovery?: SceneHandoffRecovery<T>) {
    if (recovery && ![recovery.acknowledgeMs, recovery.recoveryMs].every((value) =>
      Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647)) throw new RangeError('Invalid scene handoff timeouts');
  }

  get stats() {
    return { sent: this.#serial, coalesced: this.#coalesced, awaitingUI: Number(this.#inFlight !== undefined),
      ordered: Number(this.#ordered !== undefined), deferredRefresh: Number(this.#refresh !== undefined) };
  }

  get timing() {
    const now = this.now();
    const inFlightMs = this.#inFlight ? now - this.#inFlight.sentAt : 0;
    const orderedWaitMs = this.#ordered ? now - this.#ordered.requestedAt : 0;
    const refreshWaitMs = this.#refresh ? now - this.#refresh.requestedAt : 0;
    return { inFlightMs, orderedWaitMs, refreshWaitMs,
      maxQueueWaitMs: Math.max(this.#maxQueueWaitMs, orderedWaitMs, refreshWaitMs),
      maxConsumptionMs: Math.max(this.#maxConsumptionMs, inFlightMs) };
  }

  get stalled(): boolean { return this.#inFlight?.stalled === true; }

  /** The next ordered publication contains a full snapshot from after any superseded refresh. */
  publishOrdered(value: T): boolean {
    if (this.#closed || this.#ordered) return false;
    this.#ordered = { value, requestedAt: this.now() };
    this.#coalesceRefresh();
    this.#pump();
    return true;
  }

  publishLatest(prepare: () => T): void {
    if (this.#closed) return;
    this.#coalesceRefresh();
    this.#refresh = { prepare, requestedAt: this.now() };
    this.#pump();
  }

  consume(serial: number): boolean {
    const flight = this.#inFlight;
    if (!flight || serial !== flight.envelope.serial) return false;
    this.stopRecovery();
    this.#maxConsumptionMs = Math.max(this.#maxConsumptionMs, this.now() - flight.sentAt);
    this.#inFlight = undefined;
    this.#pump();
    return true;
  }

  /** Replace an unconsumed projection from its latest deferred request. The caller preserves coverage. */
  replaceWithLatest(serial: number, replace: (value: T) => void): boolean {
    const refresh = this.#refresh, flight = this.#inFlight;
    if (!flight || serial !== flight.envelope.serial || this.#ordered || !refresh) return false;
    this.#maxQueueWaitMs = Math.max(this.#maxQueueWaitMs, this.now() - refresh.requestedAt);
    const value = refresh.prepare();
    replace(value);
    flight.envelope = { serial, value };
    if (this.#refresh === refresh) this.#refresh = undefined;
    return true;
  }

  /** Retire this transport and release all queued snapshots. */
  close(): void {
    this.stopRecovery();
    this.#closed = true;
    this.#inFlight = undefined;
    this.#ordered = undefined;
    this.#refresh = undefined;
  }

  /** Stops timers when the owning transport is torn down. */
  stopRecovery(): void {
    const flight = this.#inFlight;
    if (flight?.timer !== undefined) {
      clearTimeout(flight.timer);
      flight.timer = undefined;
    }
  }

  /** Suspend the deadline while the host intentionally prevents UI consumption. */
  setRecoveryPaused(paused: boolean): void {
    if (paused === this.#recoveryPaused) return;
    this.#recoveryPaused = paused;
    const flight = this.#inFlight;
    if (paused) this.stopRecovery();
    else if (flight?.nextAttempt) this.#scheduleRecovery(flight, flight.nextAttempt);
  }

  #scheduleRecovery(flight: Flight<T>, attempt: RecoveryAttempt): void {
    const recovery = this.recovery;
    if (!recovery) return;
    flight.nextAttempt = attempt;
    if (this.#recoveryPaused) return;
    flight.timer = setTimeout(() => {
      if (this.#inFlight !== flight) return;
      const { serial } = flight.envelope;
      if (attempt === 'stalled') {
        flight.timer = undefined;
        flight.nextAttempt = undefined;
        flight.stalled = true;
        recovery.stalled(serial);
        return;
      }
      this.#scheduleRecovery(flight, attempt === 'query' ? 'retry' : 'stalled');
      this.#attempt(serial, attempt, () => {
        if (attempt === 'query') recovery.query(serial);
        else recovery.retry(flight.envelope);
      });
    }, attempt === 'query' ? recovery.acknowledgeMs : recovery.recoveryMs);
  }

  #attempt(serial: number, attempt: 'send' | 'query' | 'retry', deliver: () => void): void {
    try {
      deliver();
    } catch (error) {
      if (!this.recovery) throw error;
      this.recovery.failed?.(serial, attempt, error);
    }
  }

  #coalesceRefresh(): void {
    if (!this.#refresh) return;
    this.#coalesced += 1;
    this.#maxQueueWaitMs = Math.max(this.#maxQueueWaitMs, this.now() - this.#refresh.requestedAt);
    this.#refresh = undefined;
  }

  #pump(): void {
    if (this.#inFlight !== undefined) return;
    const ordered = this.#ordered;
    const refresh = this.#refresh;
    const pending = ordered ?? refresh;
    if (!pending) return;
    this.#maxQueueWaitMs = Math.max(this.#maxQueueWaitMs, this.now() - pending.requestedAt);
    let value: T;
    try {
      value = 'value' in pending ? pending.value : pending.prepare();
    } catch (error) {
      if (this.#refresh === refresh) this.#refresh = undefined;
      if (!this.recovery?.preparationFailed) throw error;
      this.recovery.preparationFailed(error);
      return;
    }
    if (ordered) this.#ordered = undefined;
    else if (this.#refresh === refresh) this.#refresh = undefined;
    const serial = this.#serial + 1;
    const flight: Flight<T> = { envelope: { serial, value }, sentAt: this.now() };
    this.#inFlight = flight;
    this.#serial = serial;
    this.#scheduleRecovery(flight, 'query');
    this.#attempt(serial, 'send', () => this.send(flight.envelope));
  }
}
