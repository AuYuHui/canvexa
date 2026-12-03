import { CANVAS_JOURNAL_LIMITS, type CanvasJournalEntry, type CanvasJournalStore, type CanvasJournalWrite } from './document-journal.js';
import { check, integer } from './validation.js';

export interface CanvasJournalFiles {
  list(): Promise<readonly string[]>;
  read(name: string, maximumBytes: number): Promise<string>;
  writeTemporary(name: string, data: string): Promise<void>;
  /** Atomically publishes a complete file to an unused name in the same directory. */
  publish(temporary: string, destination: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const header = { checkpoint: 'canvexa-checkpoint-1\n', patch: 'canvexa-patch-1\n' } as const;
const entryName = /^r(\d{16})\.journal$/;
const temporaryName = 'pending.canvexa';

/** Use one store per private directory. Writes and reads share a single queue. */
export class CanvasFileJournal implements CanvasJournalStore {
  #tail = Promise.resolve();
  readonly #files: CanvasJournalFiles;

  constructor(files: CanvasJournalFiles) { this.#files = files; }

  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation);
    this.#tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async #index() {
    return (await this.#files.list()).flatMap((name) => {
      const digits = entryName.exec(name)?.[1];
      if (!digits) return [];
      const sequence = Number(digits);
      integer(sequence, 1, 'file journal sequence');
      return [{ name, sequence }];
    }).sort((a, b) => a.sequence - b.sequence);
  }

  #read(name: string) { return this.#files.read(name, 4 * (CANVAS_JOURNAL_LIMITS.recordCharacters + 32)); }

  read(): Promise<readonly CanvasJournalEntry[]> {
    return this.#serialize(async () => {
      const files = await this.#index();
      const chain: CanvasJournalEntry[] = [];
      let total = 0;
      for (let index = files.length - 1; index >= 0; index -= 1) {
        check(chain.length < CANVAS_JOURNAL_LIMITS.records, 'INVALID_JOURNAL', 'No checkpoint within file journal budget');
        const { name, sequence } = files[index];
        const text = await this.#read(name);
        const kind = text.startsWith(header.checkpoint) ? 'checkpoint' : 'patch';
        check(text.startsWith(header[kind]), 'INVALID_JOURNAL', 'Invalid file journal record');
        const data = text.slice(header[kind].length);
        total += data.length;
        check(data.length <= CANVAS_JOURNAL_LIMITS.recordCharacters && total <= CANVAS_JOURNAL_LIMITS.totalCharacters,
          'INVALID_JOURNAL', 'File journal exceeds its payload budget');
        chain.push(Object.freeze({ sequence, kind, data }));
        if (kind === 'checkpoint') return Object.freeze(chain.reverse());
      }
      check(!chain.length, 'INVALID_JOURNAL', 'File journal has no checkpoint');
      return Object.freeze(chain);
    });
  }

  write({ previousSequence, entry }: CanvasJournalWrite): Promise<void> {
    return this.#serialize(async () => {
      integer(previousSequence, 0, 'expected journal sequence');
      integer(entry.sequence, 1, 'file journal sequence');
      check(entry.sequence === previousSequence + 1 && Object.hasOwn(header, entry.kind)
        && (previousSequence !== 0 || entry.kind === 'checkpoint')
        && typeof entry.data === 'string' && entry.data.length <= CANVAS_JOURNAL_LIMITS.recordCharacters,
      'INVALID_JOURNAL', 'Invalid file journal write');
      const files = await this.#index();
      const tip = files.at(-1);
      const text = header[entry.kind] + entry.data;
      if (tip?.sequence === entry.sequence) {
        check(await this.#read(tip.name) === text, 'JOURNAL_CONFLICT', 'Journal sequence was already written with different data');
      } else {
        check((tip?.sequence ?? 0) === previousSequence, 'JOURNAL_CONFLICT', 'Journal tip changed before writing');
        await this.#files.writeTemporary(temporaryName, text);
        await this.#files.publish(temporaryName, `r${String(entry.sequence).padStart(16, '0')}.journal`);
      }
      if (entry.kind === 'checkpoint') {
        for (const file of files) {
          if (file.sequence >= entry.sequence) continue;
          try { await this.#files.remove(file.name); } catch { /* Old records are unreachable after publication. */ }
        }
      }
    });
  }
}
