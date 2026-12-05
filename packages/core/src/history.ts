import type { AssetRecord, CanvasDocument, ElementRecord, TransactionOptions } from './types.js';
import type { Draft } from './document.js';
import { check } from './validation.js';

interface Change<T> {
  id: string;
  before: T | undefined;
  after: T | undefined;
}

export interface HistoryEntry {
  label: string;
  elements: Change<ElementRecord>[];
  assets: Change<AssetRecord>[];
  recreated: ReadonlySet<string>;
  size: number;
  coalesceKey?: string;
  coalesceUntil?: number;
}

const DEFAULT_COALESCE_WINDOW_MS = 500;

function mergeChanges<T>(prev: readonly Change<T>[], next: readonly Change<T>[]): Change<T>[] {
  const byId = new Map<string, Change<T>>();
  for (const item of prev) byId.set(item.id, { ...item });
  for (const item of next) {
    const existing = byId.get(item.id);
    if (existing) existing.after = item.after;
    else byId.set(item.id, { ...item });
  }
  const merged: Change<T>[] = [];
  for (const change of byId.values()) {
    if (change.before !== change.after && JSON.stringify(change.before) !== JSON.stringify(change.after)) {
      merged.push(change);
    }
  }
  return merged;
}

export function mergeHistoryEntries(previous: HistoryEntry, incoming: HistoryEntry, coalesceKey: string, coalesceUntil: number): HistoryEntry {
  const elements = mergeChanges(previous.elements, incoming.elements);
  const assets = mergeChanges(previous.assets, incoming.assets);
  const recreated = new Set<string>([...previous.recreated, ...incoming.recreated]);
  const label = incoming.label;
  const size = JSON.stringify({ label, elements, assets }).length;
  return { label, elements, assets, recreated, size, coalesceKey, coalesceUntil };
}

function changes<T>(before: Readonly<Record<string, T>>, after: Readonly<Record<string, T>>, force?: ReadonlySet<string>) {
  const entries: Change<T>[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (force?.has(id) || before[id] !== after[id] && JSON.stringify(before[id]) !== JSON.stringify(after[id])) {
      entries.push({ id, before: before[id], after: after[id] });
    }
  }
  return entries;
}

export function changeSet(label: string, before: CanvasDocument, after: Draft): HistoryEntry {
  const recreated = new Set([...after.removed].filter((id) => before.elements[id] && after.elements[id]));
  const elements = changes(before.elements, after.elements, recreated);
  const assets = changes(before.assets, after.assets);
  const size = JSON.stringify({ label, elements, assets }).length;
  return { label, elements, assets, recreated, size };
}

export function applyHistory(draft: Draft, entry: HistoryEntry, direction: 'before' | 'after') {
  const apply = <T>(records: Record<string, T>, entries: Change<T>[]) => {
    for (const entry of entries) {
      const value = entry[direction];
      if (value === undefined) delete records[entry.id];
      else records[entry.id] = value;
    }
  };
  apply(draft.elements, entry.elements);
  apply(draft.assets, entry.assets);
  for (const id of entry.recreated) draft.removed.add(id);
}

export class History {
  private past: HistoryEntry[] = [];
  private next: HistoryEntry[] = [];

  get undo() { return this.past.at(-1); }
  get redo() { return this.next.at(-1); }

  /** Asset records still reachable through undo/redo history (§13.5). */
  referencedAssets(): ReadonlyMap<string, AssetRecord> {
    const assets = new Map<string, AssetRecord>();
    for (const entry of [...this.past, ...this.next]) {
      for (const change of entry.assets) {
        const record = change.before ?? change.after;
        if (record && !assets.has(record.id)) assets.set(record.id, record);
      }
    }
    return assets;
  }

  record(entry: HistoryEntry, options?: TransactionOptions) {
    this.next = [];
    const key = options?.coalesceKey;
    if (typeof key === 'string' && key.length > 0) {
      const now = options?.timestampMs !== undefined && Number.isFinite(options.timestampMs) ? options.timestampMs : Date.now();
      const windowMs = options?.coalesceWindowMs !== undefined && Number.isFinite(options.coalesceWindowMs)
        ? Math.max(0, options.coalesceWindowMs) : DEFAULT_COALESCE_WINDOW_MS;
      const top = this.past.at(-1);
      if (top && top.coalesceKey === key && top.coalesceUntil !== undefined && now <= top.coalesceUntil) {
        const merged = mergeHistoryEntries(top, entry, key, now + windowMs);
        if (merged.elements.length === 0 && merged.assets.length === 0) {
          this.past.pop();
        } else {
          this.past[this.past.length - 1] = merged;
        }
      } else {
        this.past.push({ ...entry, coalesceKey: key, coalesceUntil: now + windowMs });
      }
    } else {
      this.past.push(entry);
    }
    let size = this.past.reduce((sum, change) => sum + change.size, 0);
    while (this.past.length > 1 && (this.past.length > 64 || size > 8_388_608)) {
      size -= this.past.shift()!.size;
    }
  }

  move(direction: 'undo' | 'redo') {
    const from = direction === 'undo' ? this.past : this.next;
    const to = direction === 'undo' ? this.next : this.past;
    const entry = from.pop();
    if (entry) to.push(entry);
  }

  referencedAssetIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const entry of [...this.past, ...this.next]) {
      for (const change of entry.assets) {
        if (change.before) ids.add(change.before.id);
        if (change.after) ids.add(change.after.id);
      }
    }
    return ids;
  }

  rebaseElements(update: (record: ElementRecord) => ElementRecord): History {
    const next = new History();
    const rebase = (entry: HistoryEntry): HistoryEntry => {
      let changed = false;
      const elements = entry.elements.map((change) => {
        const before = change.before && update(change.before);
        const after = change.after && update(change.after);
        if (before === change.before && after === change.after) return change;
        changed = true;
        return { ...change, before, after };
      });
      if (!changed) return entry;
      const size = JSON.stringify({ label: entry.label, elements, assets: entry.assets }).length;
      return { ...entry, elements, size };
    };
    next.past = this.past.map(rebase);
    next.next = this.next.map(rebase);
    const entries = [...next.past, ...next.next];
    check(entries.length <= 1 || entries.reduce((total, entry) => total + entry.size, 0) <= 8_388_608,
      'MIGRATION_HISTORY_LIMIT', 'Definition migration would exceed the undo budget');
    return next;
  }
}
