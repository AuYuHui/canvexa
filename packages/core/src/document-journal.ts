import { DOCUMENT_LIMIT, finishDocument, MAX_ASSETS, MAX_ELEMENTS, readAsset, readDocument, readRecord, type Draft } from './document.js';
import type { AssetRecord, CanvasDocument, ElementRecord } from './types.js';
import { CanvasError, check, dictionary, id, integer, isObject } from './validation.js';

export const CANVAS_JOURNAL_LIMITS = Object.freeze({ records: 32, recordCharacters: DOCUMENT_LIMIT + 256, totalCharacters: DOCUMENT_LIMIT * 2 });

export interface CanvasJournalEntry {
  readonly sequence: number;
  readonly kind: 'checkpoint' | 'patch';
  readonly data: string;
}

export interface CanvasJournalWrite {
  readonly previousSequence: number;
  readonly entry: CanvasJournalEntry;
}

/** Stores must compare the committed tip before writing and acknowledge an identical retry. */
export interface CanvasJournalStore {
  read(): Promise<readonly CanvasJournalEntry[]>;
  write(request: CanvasJournalWrite): Promise<void>;
}

function delta<RecordType>(previous: Readonly<Record<string, RecordType>>, next: Readonly<Record<string, RecordType>>) {
  const changes = dictionary<RecordType | null>();
  for (const key of Object.keys(previous)) if (!Object.hasOwn(next, key)) changes[key] = null;
  for (const [key, record] of Object.entries(next)) if (previous[key] !== record) changes[key] = record;
  return changes;
}

export function encodeDocumentCheckpoint(document: CanvasDocument, sequence: number): CanvasJournalEntry {
  return Object.freeze({ sequence, kind: 'checkpoint', data: JSON.stringify(document) });
}

export function encodeDocumentPatch(previous: CanvasDocument, next: CanvasDocument, sequence: number): CanvasJournalEntry {
  return Object.freeze({ sequence, kind: 'patch', data: JSON.stringify({ version: 1, id: next.id,
    baseRevision: previous.documentRevision, documentRevision: next.documentRevision,
    elements: delta(previous.elements, next.elements), assets: delta(previous.assets, next.assets) }) });
}

function parsePatch(data: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(data) as unknown; } catch { throw new CanvasError('INVALID_JOURNAL', 'Malformed document patch'); }
  check(isObject(value) && value.version === 1, 'INVALID_JOURNAL', 'Unsupported document patch');
  return value;
}

function applyRecords<T extends ElementRecord | AssetRecord>(records: Record<string, T>, value: unknown,
  read: (input: unknown) => T, max: number) {
  check(isObject(value), 'INVALID_JOURNAL', 'Missing patch dictionary');
  const entries = Object.entries(value);
  check(entries.length <= max * 2, 'INVALID_JOURNAL', 'Patch exceeds record budget');
  for (const [key, input] of entries) {
    id(key, 'patch record ID');
    if (input === null) {
      check(Object.hasOwn(records, key), 'INVALID_JOURNAL', 'Patch removes an unknown record');
      delete records[key];
    } else {
      const record = read(input);
      check(record.id === key, 'INVALID_JOURNAL', 'Patch record key mismatch');
      records[key] = record;
    }
  }
  check(Object.keys(records).length <= max, 'INVALID_JOURNAL', 'Patch leaves too many records');
}

/** Reconstructs a document without installing it into a live engine. */
export function replayCanvasJournal(entries: readonly CanvasJournalEntry[]): CanvasDocument | null {
  check(Array.isArray(entries) && entries.length <= CANVAS_JOURNAL_LIMITS.records,
    'INVALID_JOURNAL', 'Journal exceeds entry budget');
  if (!entries.length) return null;
  let sequence = 0, revision = 0, size = 0;
  let documentId = '';
  let draft: Draft | undefined;
  for (const entry of entries) {
    check(isObject(entry) && typeof entry.data === 'string' && entry.data.length <= CANVAS_JOURNAL_LIMITS.recordCharacters,
      'INVALID_JOURNAL', 'Invalid journal entry');
    integer(entry.sequence, 1, 'journal sequence');
    size += entry.data.length;
    check(size <= CANVAS_JOURNAL_LIMITS.totalCharacters, 'INVALID_JOURNAL', 'Journal exceeds storage budget');
    if (!draft) {
      check(entry.kind === 'checkpoint', 'INVALID_JOURNAL', 'Journal must begin with a checkpoint');
      ({ id: documentId, revision, draft } = readDocument(entry.data));
    } else {
      check(entry.sequence === sequence + 1 && entry.kind === 'patch', 'INVALID_JOURNAL', 'Missing or out-of-order journal entry');
      const patch = parsePatch(entry.data);
      const to = patch.documentRevision;
      integer(to, revision + 1, 'patch revision');
      check(patch.id === documentId && patch.baseRevision === revision, 'INVALID_JOURNAL', 'Patch does not match the saved document base');
      applyRecords(draft.elements, patch.elements, readRecord, MAX_ELEMENTS);
      applyRecords(draft.assets, patch.assets, readAsset, MAX_ASSETS);
      revision = to;
    }
    sequence = entry.sequence;
  }
  return finishDocument(documentId, revision, draft!);
}
