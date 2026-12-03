import { MAX_ELEMENTS } from './document.js';
import type { Point, Rect, SceneSnapshot } from './types.js';
import { check, compareKeys } from './validation.js';

export const SELECTION_ARRANGEMENT_LABELS = {
  'align-left': 'Align left', 'align-center-x': 'Align horizontal centers', 'align-right': 'Align right',
  'align-top': 'Align top', 'align-center-y': 'Align vertical centers', 'align-bottom': 'Align bottom',
  'distribute-x': 'Distribute horizontally', 'distribute-y': 'Distribute vertically',
} as const;

export type SelectionArrangement = keyof typeof SELECTION_ARRANGEMENT_LABELS;

function merge(first: Rect | undefined, [x, y, w, h]: Rect): Rect {
  if (!first) return [x, y, w, h];
  const left = Math.min(first[0], x), top = Math.min(first[1], y);
  return [left, top, Math.max(first[0] + first[2], x + w) - left, Math.max(first[1] + first[3], y + h) - top];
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
  const distribute = operation === 'distribute-x' || operation === 'distribute-y';
  check(geometry.size >= (distribute ? 3 : 2), 'INVALID_SELECTION', 'Arrangement needs independent selection roots');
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
