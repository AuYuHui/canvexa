import { CANVAS_JOURNAL_LIMITS, encodeDocumentCheckpoint, encodeDocumentPatch, replayCanvasJournal,
  type CanvasJournalEntry, type CanvasJournalStore, type CanvasJournalWrite } from './document-journal.js';
import type { CanvasEngine } from './engine.js';
import type { CanvasDocumentSnapshot } from './types.js';
import { check } from './validation.js';

declare function setTimeout(callback: () => void, delay: number): number | object;
declare function clearTimeout(handle: number | object): void;

export interface CanvasAutosaveStatus {
  readonly phase: 'pending' | 'writing' | 'saved' | 'error';
  readonly persistedRevision?: number;
  readonly sequence: number;
  readonly records: number;
  readonly lastWrite?: CanvasJournalEntry['kind'];
  readonly error?: unknown;
}

export interface CanvasAutosaveOptions {
  readonly delayMs?: number;
  readonly onStatus?: (status: CanvasAutosaveStatus) => void;
}

export class CanvasAutosave {
  readonly #store: CanvasJournalStore;
  readonly #delayMs: number;
  readonly #onStatus?: CanvasAutosaveOptions['onStatus'];
  readonly #unsubscribe: () => void;
  #latest: CanvasDocumentSnapshot;
  #persisted?: CanvasDocumentSnapshot;
  #attempt?: { readonly snapshot: CanvasDocumentSnapshot; readonly request: CanvasJournalWrite };
  #timer?: ReturnType<typeof setTimeout>;
  #writing?: Promise<CanvasAutosaveStatus>;
  #closed = false;
  #characters: number;
  #status: CanvasAutosaveStatus;

  private constructor(engine: CanvasEngine, store: CanvasJournalStore, delayMs: number, onStatus: CanvasAutosaveOptions['onStatus'],
    entries: readonly CanvasJournalEntry[], restoredRevision: number | undefined, matches: boolean) {
    this.#store = store;
    this.#delayMs = delayMs;
    this.#onStatus = onStatus;
    this.#latest = engine.captureDocument();
    this.#persisted = matches ? this.#latest : undefined;
    this.#characters = entries.reduce((total, entry) => total + entry.data.length, 0);
    const tip = entries.at(-1);
    this.#status = Object.freeze({ phase: matches ? 'saved' : 'pending', sequence: tip?.sequence ?? 0, records: entries.length,
      persistedRevision: restoredRevision, lastWrite: tip?.kind });
    this.#unsubscribe = engine.subscribeDocument((snapshot) => {
      this.#latest = snapshot;
      this.#schedule();
    });
    this.#schedule();
  }

  /** Restores a slot before observing edits. An intervening edit invalidates an in-flight open. */
  static async open(engine: CanvasEngine, store: CanvasJournalStore, options: CanvasAutosaveOptions = {}): Promise<CanvasAutosave> {
    const { delayMs = 250, onStatus } = options;
    check(Number.isFinite(delayMs) && delayMs >= 0 && delayMs <= 60_000, 'INVALID_AUTOSAVE', 'Invalid autosave delay');
    const before = engine.document;
    const entries = await store.read();
    const restored = replayCanvasJournal(entries);
    check(engine.document === before, 'AUTOSAVE_OPEN_CONFLICT', 'Document changed while the saved slot was opening');
    let matches = false;
    if (restored) {
      const serialized = JSON.stringify(restored);
      engine.replaceDocument(serialized);
      matches = engine.save() === serialized;
    }
    return new CanvasAutosave(engine, store, delayMs, onStatus, entries, restored?.documentRevision, matches);
  }

  get status(): CanvasAutosaveStatus { return this.#status; }

  #report(update: Partial<CanvasAutosaveStatus>) {
    this.#status = Object.freeze({ ...this.#status, ...update });
    try { this.#onStatus?.(this.#status); } catch { /* Notification failures do not affect durability. */ }
  }

  #schedule() {
    if (this.#latest === this.#persisted || this.#closed || this.#writing || this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.flush().catch(() => {});
    }, this.#delayMs);
    this.#report({ phase: 'pending', error: undefined });
  }

  #stage(snapshot: CanvasDocumentSnapshot): CanvasJournalWrite {
    const previousSequence = this.#status.sequence;
    const sequence = previousSequence + 1;
    const prior = this.#persisted;
    const document = snapshot.document;
    if (prior && prior.documentGeneration === snapshot.documentGeneration && prior.document.id === document.id
      && prior.document.documentRevision < document.documentRevision && this.#status.records < CANVAS_JOURNAL_LIMITS.records) {
      const entry = encodeDocumentPatch(prior.document, document, sequence);
      if (entry.data.length <= CANVAS_JOURNAL_LIMITS.recordCharacters
        && this.#characters + entry.data.length <= CANVAS_JOURNAL_LIMITS.totalCharacters) return Object.freeze({ previousSequence, entry });
    }
    return Object.freeze({ previousSequence, entry: encodeDocumentCheckpoint(document, sequence) });
  }

  async #drain(): Promise<CanvasAutosaveStatus> {
    try {
      while (this.#latest !== this.#persisted) {
        const snapshot = this.#latest;
        const attempt = this.#attempt ??= { snapshot, request: this.#stage(snapshot) };
        this.#report({ phase: 'writing', error: undefined });
        await this.#store.write(attempt.request);
        this.#persisted = attempt.snapshot;
        this.#attempt = undefined;
        const { entry } = attempt.request;
        const compacted = entry.kind === 'checkpoint';
        this.#characters = (compacted ? 0 : this.#characters) + entry.data.length;
        this.#report({ phase: this.#latest === this.#persisted ? 'saved' : 'writing', sequence: entry.sequence,
          records: compacted ? 1 : this.#status.records + 1, persistedRevision: attempt.snapshot.document.documentRevision, lastWrite: entry.kind });
      }
      return this.#status;
    } catch (error) {
      this.#report({ phase: 'error', error });
      throw error;
    }
  }

  flush(): Promise<CanvasAutosaveStatus> {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    if (this.#writing) return this.#writing;
    this.#writing = Promise.resolve().then(() => this.#drain()).then((status) => {
      this.#writing = undefined;
      this.#schedule();
      return status;
    }, (error: unknown) => {
      this.#writing = undefined;
      throw error;
    });
    return this.#writing;
  }

  /** Detaches first, then persists edits already observed by this session. A failed close can be retried. */
  close(): Promise<CanvasAutosaveStatus> {
    this.#closed = true;
    this.#unsubscribe();
    return this.flush();
  }
}
