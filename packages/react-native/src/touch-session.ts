import type { Point } from '@canvexa/core';

export interface CanvasContact {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX: number;
  readonly absoluteY: number;
}

export interface CanvasTouchPacket {
  readonly kind: 'down' | 'move' | 'up' | 'cancel';
  /** Time on the receiving UI runtime's monotonic clock. */
  readonly timestamp: number;
  readonly allTouches: readonly CanvasContact[];
  readonly changedTouches: readonly CanvasContact[];
}

type Single = { readonly owner: 'pending' | 'motion'; readonly start: CanvasContact; readonly startedAt: number };
type Pair = { readonly ids: readonly [number, number]; readonly focus: Point; readonly span: number };
type Pinch = Pair & { readonly owner: 'pinch' };
export type CanvasTouchSession = Single | Pinch | { readonly owner: 'drain' };

export type CanvasTouchEffect =
  | { readonly kind: 'capture'; readonly contact: CanvasContact }
  | { readonly kind: 'motion' | 'release'; readonly contact: CanvasContact; readonly delta: Point }
  | { readonly kind: 'tap' | 'long-press'; readonly contact: CanvasContact; readonly duration: number }
  | { readonly kind: 'pinch-start'; readonly ids: Pair['ids']; readonly interrupted: Single['owner'] | null }
  | { readonly kind: 'pinch'; readonly previous: Point; readonly focus: Point; readonly ratio: number }
  | { readonly kind: 'pinch-end' }
  | { readonly kind: 'cancel'; readonly owner: CanvasTouchSession['owner']; readonly reason: 'system' | 'contact-limit' | 'missing-pointer' };

export interface CanvasTouchStep {
  readonly session: CanvasTouchSession | null;
  readonly effect?: CanvasTouchEffect;
}

export const CANVAS_LONG_PRESS_MS = 500;
const slop = 4;
const drain: CanvasTouchSession = { owner: 'drain' };
const idle: CanvasTouchStep = { session: null };

function pairOf(first: CanvasContact, second: CanvasContact): Pair {
  'worklet';
  return { ids: [first.id, second.id], focus: [(first.x + second.x) / 2, (first.y + second.y) / 2],
    span: Math.hypot(second.x - first.x, second.y - first.y) };
}

/** Runs once per original touch packet. Only the captured pointer or the designated pair can act. */
export function advanceCanvasTouch(session: CanvasTouchSession | null, packet: CanvasTouchPacket): CanvasTouchStep {
  'worklet';
  const { kind, allTouches, changedTouches, timestamp } = packet;
  if (kind === 'cancel') return session ? { session: null, effect: { kind: 'cancel', owner: session.owner, reason: 'system' } } : idle;
  const live = kind === 'up' ? allTouches.filter(({ id }) => !changedTouches.some((touch) => touch.id === id)) : allTouches;
  if (session?.owner === 'drain') return live.length ? { session } : idle;
  if (live.length > 2) {
    return { session: drain, ...(session ? { effect: { kind: 'cancel', owner: session.owner, reason: 'contact-limit' } } : {}) };
  }
  if (!session && kind !== 'down') return idle;
  if (live.length === 2 && (!session || session.owner !== 'pinch')) {
    const pair = pairOf(live[0], live[1]);
    return { session: { ...pair, owner: 'pinch' },
      effect: { kind: 'pinch-start', ids: pair.ids, interrupted: session?.owner ?? null } };
  }
  if (!session) {
    const start = live[0];
    return start ? { session: { owner: 'pending', start, startedAt: timestamp }, effect: { kind: 'capture', contact: start } } : idle;
  }
  if (session.owner === 'pinch') {
    const first = live.find(({ id }) => id === session.ids[0]);
    const second = live.find(({ id }) => id === session.ids[1]);
    if (!first || !second) return { session: live.length ? drain : null, effect: { kind: 'pinch-end' } };
    const pair = pairOf(first, second);
    const next = { ...pair, owner: 'pinch' } as const;
    const ratio = session.span > 0 && pair.span > 0 ? pair.span / session.span : 1;
    return { session: next, effect: { kind: 'pinch', previous: session.focus, focus: pair.focus, ratio } };
  }
  const ending = kind === 'up' && changedTouches.find(({ id }) => id === session.start.id);
  const contact = ending || live.find(({ id }) => id === session.start.id);
  if (!contact) return { session: live.length ? drain : null, effect: { kind: 'cancel', owner: session.owner, reason: 'missing-pointer' } };
  const delta: Point = [contact.x - session.start.x, contact.y - session.start.y];
  const moved = Math.hypot(...delta) >= slop;
  if (ending) {
    const next = live.length ? drain : null;
    if (session.owner === 'motion') return { session: next, effect: { kind: 'release', contact, delta } };
    if (moved) return { session: next };
    const duration = Math.max(0, timestamp - session.startedAt);
    return { session: next, effect: { kind: duration >= CANVAS_LONG_PRESS_MS ? 'long-press' : 'tap', contact, duration } };
  }
  if (kind !== 'move' || (!moved && session.owner === 'pending')) return { session };
  return { session: { ...session, owner: 'motion' }, effect: { kind: 'motion', contact, delta } };
}
