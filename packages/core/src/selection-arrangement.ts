import { MAX_ELEMENTS } from './document.js';
import type { Point, Rect, SceneSnapshot } from './types.js';
import { check, compareKeys } from './validation.js';

export const SELECTION_ARRANGEMENT_LABELS = {
  'align-left': 'Align left', 'align-center-x': 'Align horizontal centers', 'align-right': 'Align right',
  'align-top': 'Align top', 'align-center-y': 'Align vertical centers', 'align-bottom': 'Align bottom',
  'distribute-x': 'Distribute horizontally', 'distribute-y': 'Distribute vertically',
  'distribute-evenly': 'Distribute evenly',
} as const;

export type SelectionArrangement = keyof typeof SELECTION_ARRANGEMENT_LABELS;
export type SelectionArrangementOperation = SelectionArrangement;

function merge(first: Rect | undefined, [x, y, w, h]: Rect): Rect {
  if (!first) return [x, y, w, h];
  const left = Math.min(first[0], x), top = Math.min(first[1], y);
  return [left, top, Math.max(first[0] + first[2], x + w) - left, Math.max(first[1] + first[3], y + h) - top];
}

function distributeEvenlyPlan(rects: readonly { readonly id: string; readonly bounds: Rect }[]): { readonly id: string; readonly delta: Point }[] {
  // Detect 2D row clusters (>= 4 items forming >= 2 distinct vertical bands each with >= 2 items).
  if (rects.length >= 4) {
    const byY = [...rects].sort((a, b) => a.bounds[1] - b.bounds[1] || a.bounds[0] - b.bounds[0] || compareKeys(a.id, b.id));
    const rows: Array<typeof byY> = [];
    for (const item of byY) {
      const cy = item.bounds[1] + item.bounds[3] * 0.5;
      const lastRow = rows[rows.length - 1];
      if (lastRow) {
        const rowMinY = Math.min(...lastRow.map((r) => r.bounds[1]));
        const rowMaxY = Math.max(...lastRow.map((r) => r.bounds[1] + r.bounds[3]));
        if (cy >= rowMinY && cy <= rowMaxY) {
          lastRow.push(item);
          continue;
        }
      }
      rows.push([item]);
    }
    if (rows.length >= 2 && rows.every((r) => r.length >= 2)) {
      const rowSpans = rows.map((row) => ({
        row,
        top: Math.min(...row.map((r) => r.bounds[1])),
        height: Math.max(...row.map((r) => r.bounds[1] + r.bounds[3])) - Math.min(...row.map((r) => r.bounds[1])),
      }));
      const totalSpanY = (rowSpans[rowSpans.length - 1].top + rowSpans[rowSpans.length - 1].height) - rowSpans[0].top;
      const occupiedY = rowSpans.reduce((sum, r) => sum + r.height, 0);
      const gapY = Math.max(16, (totalSpanY - occupiedY) / Math.max(1, rows.length - 1));
      const deltas = new Map<string, [number, number]>();
      let cursorY = rowSpans[0].top;
      for (const { row, top, height } of rowSpans) {
        const dy = cursorY - top;
        const sortedX = [...row].sort((a, b) => a.bounds[0] - b.bounds[0] || compareKeys(a.id, b.id));
        const spanX = (sortedX[sortedX.length - 1].bounds[0] + sortedX[sortedX.length - 1].bounds[2]) - sortedX[0].bounds[0];
        const occupiedX = sortedX.reduce((sum, r) => sum + r.bounds[2], 0);
        const rawGapX = (spanX - occupiedX) / Math.max(1, sortedX.length - 1);
        const gapX = rawGapX >= 0 ? rawGapX : 16;
        let cursorX = sortedX[0].bounds[0];
        for (const item of sortedX) {
          deltas.set(item.id, [cursorX - item.bounds[0], dy]);
          cursorX += item.bounds[2] + gapX;
        }
        cursorY += height + gapY;
      }
      return [...deltas].map(([id, delta]) => ({ id, delta }));
    }
  }

  // 1D dominant spread axis distribution.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { bounds } of rects) {
    if (bounds[0] < minX) minX = bounds[0];
    if (bounds[0] + bounds[2] > maxX) maxX = bounds[0] + bounds[2];
    if (bounds[1] < minY) minY = bounds[1];
    if (bounds[1] + bounds[3] > maxY) maxY = bounds[1] + bounds[3];
  }
  const axis: 0 | 1 = (maxX - minX) >= (maxY - minY) ? 0 : 1;
  const sorted = [...rects].sort((a, b) => a.bounds[axis] - b.bounds[axis] || compareKeys(a.id, b.id));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const span = (last.bounds[axis] + last.bounds[axis + 2]) - first.bounds[axis];
  const occupied = sorted.reduce((sum, item) => sum + item.bounds[axis + 2], 0);
  const rawGap = (span - occupied) / (sorted.length - 1);
  const gap = rawGap >= 0 ? rawGap : 16;
  let cursor = first.bounds[axis] + first.bounds[axis + 2] + gap;
  return sorted.slice(1).map((item, idx) => {
    // Keep anchor endpoint fixed when gap >= 0; shift all followers cleanly if separating crowded overlap.
    const targetStart = rawGap >= 0 && idx === sorted.length - 2 ? item.bounds[axis] : cursor;
    const offset = targetStart - item.bounds[axis];
    cursor = targetStart + item.bounds[axis + 2] + gap;
    return { id: item.id, delta: (axis === 0 ? [offset, 0] : [0, offset]) as Point };
  });
}

export function planSelectionArrangement(scene: SceneSnapshot, elementIds: readonly string[], operation: SelectionArrangement) {
  check(Object.hasOwn(SELECTION_ARRANGEMENT_LABELS, operation), 'INVALID_ARRANGEMENT', 'Unknown selection arrangement');
  check(Array.isArray(elementIds) && elementIds.length <= MAX_ELEMENTS, 'INVALID_SELECTION', 'Invalid arrangement selection');
  const selected = new Set(elementIds);
  for (const id of selected) {
    const node = scene.elements[id];
    check(node?.status === 'ready' && !node.connection && node.effectiveOpacity !== 0,
      'INVALID_SELECTION', 'Arrangement needs available drawable elements or groups');
    check(!node.locked && !node.hasLockedDescendant && !node.layoutDragDisabled, 'INVALID_SELECTION', 'Arrangement selection is locked or fixed in flow');
  }

  const rootOf = new Map<string, string>();
  const geometry = new Map<string, Rect | undefined>();
  for (const id of scene.order) {
    const node = scene.elements[id];
    const root = (node.parentId && rootOf.get(node.parentId)) || (selected.has(id) ? id : undefined);
    if (!root) continue;
    rootOf.set(id, root);
    if (!geometry.has(root)) geometry.set(root, undefined);
    if (node.status === 'ready' && node.effectiveOpacity !== 0 && node.worldBounds && node.draw.length) {
      geometry.set(root, merge(geometry.get(root), node.worldBounds));
    }
  }
  const distribute = operation === 'distribute-x' || operation === 'distribute-y' || operation === 'distribute-evenly';
  check(geometry.size >= (distribute ? 3 : 2), 'INVALID_SELECTION', 'Arrangement needs independent selection roots');
  if (operation === 'distribute-evenly') {
    const rects = [...geometry].map(([id, bounds]) => {
      check(bounds, 'INVALID_SELECTION', 'Arrangement selection has no drawable geometry');
      return { id, bounds };
    });
    return distributeEvenlyPlan(rects);
  }
  const axis = operation === 'align-top' || operation === 'align-center-y' || operation === 'align-bottom' || operation === 'distribute-y' ? 1 : 0;
  const items = [...geometry].map(([id, bounds]) => {
    check(bounds, 'INVALID_SELECTION', 'Arrangement selection has no drawable geometry');
    return { id, start: bounds[axis], size: bounds[axis + 2] };
  });
  const change = (id: string, offset: number) => ({ id, delta: (axis === 0 ? [offset, 0] : [0, offset]) as Point });
  if (distribute) {
    items.sort((a, b) => a.start - b.start || compareKeys(a.id, b.id));
    const last = items[items.length - 1];
    const span = last.start + last.size - items[0].start;
    const occupied = items.reduce((total, item) => total + item.size, 0);
    const gap = (span - occupied) / (items.length - 1);
    check(gap >= -1e-9, 'INVALID_ARRANGEMENT', 'Selection is too crowded for equal nonnegative gaps');
    let cursor = items[0].start + items[0].size + Math.max(0, gap);
    return items.slice(1, -1).map(({ id, start, size }) => {
      const result = change(id, cursor - start);
      cursor += size + Math.max(0, gap);
      return result;
    });
  }
  const min = items.reduce((limit, { start }) => Math.min(limit, start), Infinity);
  const max = items.reduce((limit, { start, size }) => Math.max(limit, start + size), -Infinity);
  const anchor = operation === 'align-left' || operation === 'align-top' ? 0
    : operation === 'align-right' || operation === 'align-bottom' ? 1 : 0.5;
  const position = min + (max - min) * anchor;
  return items.map(({ id, start, size }) => change(id, position - (start + size * anchor)));
}
