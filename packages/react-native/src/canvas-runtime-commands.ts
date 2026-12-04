import {
  getElementDrawBounds, isJsonObject,
  type CameraPose, type CanvasEngine, type Commit, type ElementRecord, type JsonValue,
  type Point, type Rect, type SceneElement, type SceneSnapshot,
} from '@canvexa/core';
import type { CanvasConnectionSnapshot, CanvasSelectionSnapshot } from './canvas-runtime.js';

export type CanvasReorderOperation = 'bring-to-front' | 'send-to-back' | 'bring-forward' | 'send-backward';
export type CanvasFlipAxis = 'x' | 'y';

export function viewportWorldBounds(camera: CameraPose, [width, height]: Point): Rect {
  const safeZoom = Math.max(1e-6, camera.zoom);
  return Object.freeze([-camera.x / safeZoom, -camera.y / safeZoom, width / safeZoom, height / safeZoom] as const);
}

export function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sameNumberTuple(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sameSceneElement(a: SceneElement | undefined, b: SceneElement | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.elementGeneration === b.elementGeneration
    && a.parentId === b.parentId
    && a.status === b.status
    && a.effectiveOpacity === b.effectiveOpacity
    && a.locked === b.locked
    && a.collapsed === b.collapsed
    && a.hiddenByCollapse === b.hiddenByCollapse
    && a.textEditable === b.textEditable
    && sameNumberTuple(a.worldMatrix, b.worldMatrix)
    && sameNumberTuple(a.worldBounds, b.worldBounds)
    && sameNumberTuple(a.bounds, b.bounds);
}

export function sameConnection(a: CanvasConnectionSnapshot, b: CanvasConnectionSnapshot): boolean {
  return a.status === b.status
    && a.sourceElementId === b.sourceElementId
    && a.sourcePortId === b.sourcePortId
    && a.connectorId === b.connectorId
    && a.side === b.side
    && a.candidateElementId === b.candidateElementId
    && a.candidatePortId === b.candidatePortId
    && a.valid === b.valid
    && a.anchor?.position[0] === b.anchor?.position[0]
    && a.anchor?.position[1] === b.anchor?.position[1];
}

export function readElementPropertyValue(record: ElementRecord | undefined, key: string): JsonValue | undefined {
  if (!record) return undefined;
  if (isJsonObject(record.props) && Object.hasOwn(record.props, key)) {
    return record.props[key];
  }
  if (key === 'locked') return record.locked === true;
  if (key === 'collapsed') return record.collapsed === true;
  if (key === 'parentId') return record.parentId;
  if (key === 'type') return record.type;
  if (key === 'order') return record.order;
  if (key === 'x') return record.transform.matrix[4];
  if (key === 'y') return record.transform.matrix[5];
  return undefined;
}

export function buildSelectionSnapshot(ids: readonly string[], version: number): CanvasSelectionSnapshot {
  const unique = Object.freeze([...new Set(ids)]);
  const map: Record<string, true> = {};
  for (const id of unique) map[id] = true;
  return Object.freeze({
    ids: unique,
    primaryId: unique[0] ?? null,
    count: unique.length,
    hasSelection: unique.length > 0,
    selectedMap: Object.freeze(map),
    version,
  });
}

export function selectionBounds(scene: SceneSnapshot, ids: readonly string[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const bounds = getElementDrawBounds(scene, id);
    if (!bounds) continue;
    minX = Math.min(minX, bounds[0]);
    minY = Math.min(minY, bounds[1]);
    maxX = Math.max(maxX, bounds[0] + bounds[2]);
    maxY = Math.max(maxY, bounds[1] + bounds[3]);
  }
  return Number.isFinite(minX) ? [minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY)] : null;
}

function compareOrder(a: ElementRecord, b: ElementRecord): number {
  if (a.order < b.order) return -1;
  if (a.order > b.order) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

const ORDER_ALPHABET = '-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';

function formatOrderKey(index: number): string {
  return `z${String((index + 1) * 10).padStart(7, '0')}`;
}

function orderKeyBetween(lo: string | null, hi: string | null): string | null {
  const maxIdx = ORDER_ALPHABET.length - 1;
  if (lo !== null && hi !== null && lo >= hi) return null;
  let prefix = '';
  let hiActive = hi !== null;
  for (let i = 0; i < 94; i += 1) {
    const loIdx = lo !== null && i < lo.length ? ORDER_ALPHABET.indexOf(lo[i]) : 0;
    const hiIdx = hiActive && hi !== null && i < hi.length ? ORDER_ALPHABET.indexOf(hi[i]) : maxIdx;
    const safeLo = loIdx < 0 ? 0 : loIdx;
    const safeHi = hiIdx < 0 ? maxIdx : hiIdx;
    if (safeHi - safeLo > 1) {
      const candidate = prefix + ORDER_ALPHABET[Math.floor((safeLo + safeHi) / 2)];
      return (lo === null || candidate > lo) && (hi === null || candidate < hi) ? candidate : null;
    }
    if (safeHi < safeLo) return null;
    prefix += ORDER_ALPHABET[safeLo];
    if (hiActive && safeLo < safeHi) hiActive = false;
    if (hi !== null && prefix >= hi) return null;
  }
  return null;
}

function isWritableForReorder(engine: CanvasEngine, id: string): boolean {
  const { elements } = engine.document;
  const record = elements[id];
  const sceneEl = engine.scene.elements[id];
  if (!record || record.locked || sceneEl?.locked || sceneEl?.hasLockedDescendant) return false;
  let parentId = record.parentId;
  while (parentId !== null) {
    const parent = elements[parentId];
    if (!parent || parent.locked) return false;
    parentId = parent.parentId;
  }
  return true;
}

function reorderSiblings(
  siblings: readonly ElementRecord[],
  selected: ReadonlySet<string>,
  operation: CanvasReorderOperation,
): readonly ElementRecord[] {
  const next = [...siblings];
  if (operation === 'bring-to-front') {
    const rest = next.filter((el) => !selected.has(el.id));
    const moved = next.filter((el) => selected.has(el.id));
    return [...rest, ...moved];
  }
  if (operation === 'send-to-back') {
    const moved = next.filter((el) => selected.has(el.id));
    const rest = next.filter((el) => !selected.has(el.id));
    return [...moved, ...rest];
  }
  if (operation === 'bring-forward') {
    for (let i = next.length - 2; i >= 0; i -= 1) {
      if (selected.has(next[i].id) && !selected.has(next[i + 1].id)) {
        const tmp = next[i];
        next[i] = next[i + 1];
        next[i + 1] = tmp;
      }
    }
    return next;
  }
  for (let i = 1; i < next.length; i += 1) {
    if (selected.has(next[i].id) && !selected.has(next[i - 1].id)) {
      const tmp = next[i];
      next[i] = next[i - 1];
      next[i - 1] = tmp;
    }
  }
  return next;
}

const REORDER_LABELS: Readonly<Record<CanvasReorderOperation, string>> = Object.freeze({
  'bring-to-front': 'Bring to front',
  'send-to-back': 'Send to back',
  'bring-forward': 'Bring forward',
  'send-backward': 'Send backward',
});

export function applyCanvasReorder(
  engine: CanvasEngine,
  targetIds: readonly string[],
  operation: CanvasReorderOperation,
): Commit | null {
  const { elements } = engine.document;
  const byParent = new Map<string | null, Set<string>>();
  for (const id of targetIds) {
    const record = elements[id];
    if (!record || !isWritableForReorder(engine, id)) continue;
    let bucket = byParent.get(record.parentId);
    if (!bucket) {
      bucket = new Set<string>();
      byParent.set(record.parentId, bucket);
    }
    bucket.add(id);
  }
  if (byParent.size === 0) return null;

  const updates: { id: string; parentId: string | null; order: string }[] = [];
  for (const [parentId, selected] of byParent.entries()) {
    const siblings = Object.values(elements)
      .filter((el) => el.parentId === parentId)
      .sort(compareOrder);
    if (siblings.length < 2) continue;
    const reordered = reorderSiblings(siblings, selected, operation);
    const changed = reordered.some((el, idx) => el.id !== siblings[idx].id);
    if (!changed) continue;
    const hasLockedSibling = reordered.some((el) => !isWritableForReorder(engine, el.id));
    if (!hasLockedSibling) {
      for (let idx = 0; idx < reordered.length; idx += 1) {
        const el = reordered[idx];
        const nextOrder = formatOrderKey(idx);
        if (el.order !== nextOrder) {
          updates.push({ id: el.id, parentId, order: nextOrder });
        }
      }
      continue;
    }
    // Preserve locked siblings' existing order keys and place unlocked runs strictly between them.
    let idx = 0;
    while (idx < reordered.length) {
      if (!isWritableForReorder(engine, reordered[idx].id)) {
        idx += 1;
        continue;
      }
      const runStart = idx;
      while (idx < reordered.length && isWritableForReorder(engine, reordered[idx].id)) idx += 1;
      const runEnd = idx;
      let prevKey: string | null = runStart > 0 ? reordered[runStart - 1].order : null;
      const hiKey: string | null = runEnd < reordered.length ? reordered[runEnd].order : null;
      for (let pos = runStart; pos < runEnd; pos += 1) {
        const el = reordered[pos];
        const nextOrder = orderKeyBetween(prevKey, hiKey);
        if (!nextOrder) break;
        prevKey = nextOrder;
        if (el.order !== nextOrder) {
          updates.push({ id: el.id, parentId, order: nextOrder });
        }
      }
    }
  }
  if (updates.length === 0) return null;
  return engine.transaction(REORDER_LABELS[operation], (tx) => {
    for (const item of updates) {
      tx.reparent(item.id, item.parentId, item.order);
    }
  });
}

export function applyCanvasFlip(
  engine: CanvasEngine,
  targetIds: readonly string[],
  axis: CanvasFlipAxis,
): Commit | null {
  const { elements } = engine.document;
  const { elements: sceneElements } = engine.scene;
  const validIds: string[] = [];
  for (const id of targetIds) {
    const record = elements[id];
    const sceneEl = sceneElements[id];
    if (!record || !sceneEl || record.locked || sceneEl.locked || sceneEl.hasLockedDescendant || sceneEl.connection) continue;
    validIds.push(id);
  }
  if (validIds.length === 0) return null;
  const bounds = selectionBounds(engine.scene, validIds);
  if (!bounds) return null;
  const pivot: Point = [bounds[0] + bounds[2] / 2, bounds[1] + bounds[3] / 2];
  const matrix = axis === 'x'
    ? ([-1, 0, 0, 1, 0, 0] as const)
    : ([1, 0, 0, -1, 0, 0] as const);
  return engine.transaction(axis === 'x' ? 'Flip horizontal' : 'Flip vertical', (tx) => {
    tx.transformSelection(validIds, matrix, pivot);
  });
}
