import type { Point, TransformCommand, TransformGuard, TransformReceipt } from '@canvexa/core';

interface Drag {
  readonly delta: Point;
  readonly ended: boolean;
}

export interface DragQueue {
  readonly guard: TransformGuard | null;
  readonly items: readonly Drag[];
  readonly sequence: number;
  readonly sent: boolean;
}

export interface Delivery {
  readonly receipt: TransformReceipt;
  readonly incorporated: boolean;
}

const limit = 8;
const origin = 'pointer';

export const emptyDragQueue: DragQueue = { guard: null, items: [], sequence: 0, sent: false };

export function startDrag(state: DragQueue, guard: TransformGuard): DragQueue {
  'worklet';
  const last = state.items[state.items.length - 1];
  if (state.items.length >= limit || (last && !last.ended)) return state;
  const current = state.guard?.chain[0];
  const target = guard.chain[0];
  if (!target || (current && (current.id !== target.id || current.elementGeneration !== target.elementGeneration))) return state;
  return { ...state, guard: state.guard ?? guard, items: [...state.items, { delta: [0, 0], ended: false }] };
}

export function updateDrag(state: DragQueue, delta: Point): DragQueue {
  'worklet';
  const last = state.items[state.items.length - 1];
  if (!last || last.ended || (last.delta[0] === delta[0] && last.delta[1] === delta[1])) return state;
  return { ...state, items: [...state.items.slice(0, -1), { delta, ended: false }] };
}

export function finishDrag(state: DragQueue, canceled: boolean): DragQueue {
  'worklet';
  const last = state.items[state.items.length - 1];
  if (!last || last.ended) return state;
  const items = state.items.slice(0, -1);
  if (!canceled && (last.delta[0] !== 0 || last.delta[1] !== 0)) items.push({ ...last, ended: true });
  return { ...state, items, guard: items.length ? state.guard : null };
}

export function dragOffset(state: DragQueue): Point {
  'worklet';
  let x = 0;
  let y = 0;
  for (const { delta } of state.items) {
    x += delta[0];
    y += delta[1];
  }
  return [x, y];
}

export function nextDragCommand(state: DragQueue): TransformCommand | null {
  'worklet';
  const first = state.items[0];
  if (state.sent || !state.guard || !first?.ended) return null;
  return { originId: origin, sequence: state.sequence + 1, guard: state.guard, delta: first.delta };
}

export function consumeDelivery(state: DragQueue, { receipt, incorporated }: Delivery): DragQueue {
  'worklet';
  if (!state.sent || receipt.sequence !== state.sequence || receipt.originId !== origin ||
    receipt.documentGeneration !== state.guard?.documentGeneration) return state;
  if (receipt.status === 'rejected' || !incorporated) {
    return { ...emptyDragQueue, sequence: state.sequence };
  }
  const items = state.items.slice(1);
  return { ...state, items, sent: false, guard: items.length ? receipt.target : null };
}
