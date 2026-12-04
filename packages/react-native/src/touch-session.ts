import type { Point } from '@canvexa/core';

export type CanvasPointerType = 'touch' | 'pen' | 'mouse';
export type CanvasMouseButton = 'none' | 'primary' | 'secondary' | 'auxiliary' | 'back' | 'forward';

export interface CanvasContact {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX: number;
  readonly absoluteY: number;
  readonly pointerType?: CanvasPointerType;
  readonly pressure?: number | null;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
  readonly buttons?: number;
  readonly button?: number;
}

export interface CanvasTouchPacket {
  readonly kind: 'down' | 'move' | 'up' | 'cancel';
  /** Time on the receiving UI runtime's monotonic clock. */
  readonly timestamp: number;
  readonly allTouches: readonly CanvasContact[];
  readonly changedTouches: readonly CanvasContact[];
}

type Single = {
  readonly owner: 'pending' | 'motion';
  readonly start: CanvasContact;
  readonly last?: CanvasContact;
  readonly startedAt: number;
};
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

export interface RawCanvasPointerInput {
  readonly id?: number;
  readonly pointerId?: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX?: number;
  readonly absoluteY?: number;
  /** String ('touch'|'pen'|'stylus'|'mouse') or RNGH numeric PointerType (0=TOUCH, 1=STYLUS, 2=MOUSE). */
  readonly pointerType?: CanvasPointerType | 'stylus' | number;
  /** Android/Web normalized pressure in [0, 1]. */
  readonly pressure?: number;
  /** iOS UIKit UITouch.force (paired with maximumPossibleForce). */
  readonly force?: number;
  readonly maximumPossibleForce?: number;
  /** Stylus tilt in degrees [-90, 90]. */
  readonly tiltX?: number;
  readonly tiltY?: number;
  /** iOS Apple Pencil altitudeAngle in radians [0, π/2] (π/2 = perpendicular). */
  readonly altitudeAngle?: number;
  /** iOS Apple Pencil azimuthAngle in radians [-π, π]. */
  readonly azimuthAngle?: number;
  /** Mouse button bitmask (bit 0=primary, 1=secondary, 2=auxiliary, 3=back, 4=forward). */
  readonly buttons?: number;
  /** Discrete mouse button index (0=primary, 1=auxiliary, 2=secondary, 3=back, 4=forward). */
  readonly button?: number;
  readonly timestamp?: number;
}

export interface NormalizedCanvasPointer {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX: number;
  readonly absoluteY: number;
  readonly pointerType: CanvasPointerType;
  readonly pressure: number | null;
  readonly tiltX: number;
  readonly tiltY: number;
  readonly altitudeAngle: number;
  readonly azimuthAngle: number;
  readonly buttons: number;
  readonly primaryButton: CanvasMouseButton;
  readonly timestamp: number;
}

export interface CanvasHoverPacket {
  readonly kind: 'enter' | 'move' | 'leave' | 'down' | 'cancel';
  readonly pointer: RawCanvasPointerInput;
}

export interface CanvasHoverState {
  readonly active: boolean;
  readonly pointer: NormalizedCanvasPointer | null;
}

export interface CanvasHoverStep {
  readonly state: CanvasHoverState;
  readonly changed: boolean;
}

export type CanvasDragPinchMode = 'idle' | 'pending' | 'dragging' | 'pinch' | 'draining';

export interface CanvasDragPinchState {
  readonly mode: CanvasDragPinchMode;
  readonly touchSession: CanvasTouchSession | null;
  readonly activePointerId: number | null;
  readonly pinchIds: readonly [number, number] | null;
  readonly lastDragDelta: Point | null;
  readonly dragCancelledByPinch: boolean;
}

export interface CanvasDragPinchTransition {
  readonly state: CanvasDragPinchState;
  readonly effect?: CanvasTouchEffect;
  readonly cancelDrag: boolean;
  readonly pinchTakeover: boolean;
}

export const CANVAS_LONG_PRESS_MS = 500;
const slop = 4;
const HALF_PI = Math.PI / 2;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const drain: CanvasTouchSession = { owner: 'drain' };
const idle: CanvasTouchStep = { session: null };

function clamp(value: number, min: number, max: number): number {
  'worklet';
  return value < min ? min : value > max ? max : value;
}

function pairOf(first: CanvasContact, second: CanvasContact): Pair {
  'worklet';
  return {
    ids: [first.id, second.id],
    focus: [(first.x + second.x) / 2, (first.y + second.y) / 2],
    span: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

function orderedPair(live: readonly CanvasContact[], primaryId?: number): Pair {
  'worklet';
  if (primaryId !== undefined && live[1].id === primaryId && live[0].id !== primaryId) {
    return pairOf(live[1], live[0]);
  }
  return pairOf(live[0], live[1]);
}

/**
 * Runs once per original touch packet. Only the captured pointer or the designated pair can act.
 * Handles iOS and Android 2nd-finger drag->pinch takeover (including reversed contact arrays
 * and incremental 2nd-touch down packets) without losing capture or replaying ghost drags.
 */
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
    const primaryId = session ? session.start.id : undefined;
    const pair = orderedPair(live, primaryId);
    return {
      session: { ...pair, owner: 'pinch' },
      effect: { kind: 'pinch-start', ids: pair.ids, interrupted: session?.owner ?? null },
    };
  }
  // iOS incremental 2nd-finger down packet where allTouches contains only the newly added touch.
  if (session && session.owner !== 'pinch' && kind === 'down' && live.length === 1 && live[0].id !== session.start.id) {
    const first = session.last ?? session.start;
    const pair = pairOf(first, live[0]);
    return {
      session: { ...pair, owner: 'pinch' },
      effect: { kind: 'pinch-start', ids: pair.ids, interrupted: session.owner },
    };
  }
  if (!session) {
    const start = live[0];
    return start ? { session: { owner: 'pending', start, last: start, startedAt: timestamp }, effect: { kind: 'capture', contact: start } } : idle;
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
  if (kind !== 'move' || (!moved && session.owner === 'pending')) {
    return { session: { ...session, last: contact } };
  }
  return { session: { ...session, owner: 'motion', last: contact }, effect: { kind: 'motion', contact, delta } };
}

/** Normalizes string or RNGH numeric pointer types to `'touch' | 'pen' | 'mouse'` (worklet-safe). */
export function normalizeCanvasPointerType(value: unknown): CanvasPointerType {
  'worklet';
  if (value === 'pen' || value === 'stylus' || value === 1) return 'pen';
  if (value === 'mouse' || value === 2) return 'mouse';
  return 'touch';
}

/**
 * Normalizes Android/Web `pressure` or iOS UIKit `force` / `maximumPossibleForce` into `[0, 1]`.
 * Returns `null` when pressure data is absent or non-finite.
 */
export function normalizeCanvasPressure(
  pressure?: number,
  force?: number,
  maximumPossibleForce?: number,
): number | null {
  'worklet';
  if (typeof pressure === 'number' && Number.isFinite(pressure) && pressure >= 0) {
    return clamp(pressure, 0, 1);
  }
  if (typeof force === 'number' && Number.isFinite(force) && force >= 0) {
    const maxForce = typeof maximumPossibleForce === 'number' && Number.isFinite(maximumPossibleForce) && maximumPossibleForce > 0
      ? maximumPossibleForce : 1;
    return clamp(force / maxForce, 0, 1);
  }
  return null;
}

/**
 * Normalizes stylus tilt between Cartesian degrees (`tiltX`, `tiltY` in `[-90, 90]`)
 * and Apple Pencil spherical angles (`altitudeAngle` in `[0, π/2]`, `azimuthAngle` in `[-π, π]`).
 */
export function normalizeStylusTilt(input: {
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
}): {
  readonly tiltX: number;
  readonly tiltY: number;
  readonly altitudeAngle: number;
  readonly azimuthAngle: number;
} {
  'worklet';
  const hasTilt = typeof input.tiltX === 'number' && Number.isFinite(input.tiltX)
    && typeof input.tiltY === 'number' && Number.isFinite(input.tiltY);
  const hasAngles = typeof input.altitudeAngle === 'number' && Number.isFinite(input.altitudeAngle);

  if (hasTilt) {
    const tiltX = clamp(input.tiltX as number, -90, 90);
    const tiltY = clamp(input.tiltY as number, -90, 90);
    if (hasAngles) {
      const altitudeAngle = clamp(input.altitudeAngle as number, 0, HALF_PI);
      const azimuthAngle = typeof input.azimuthAngle === 'number' && Number.isFinite(input.azimuthAngle)
        ? input.azimuthAngle : 0;
      return { tiltX, tiltY, altitudeAngle, azimuthAngle };
    }
    const txRad = tiltX * DEG_TO_RAD;
    const tyRad = tiltY * DEG_TO_RAD;
    const tanX = Math.tan(txRad);
    const tanY = Math.tan(tyRad);
    const altitudeAngle = (tiltX === 0 && tiltY === 0)
      ? HALF_PI
      : clamp(Math.atan(1 / Math.hypot(tanX, tanY)), 0, HALF_PI);
    const azimuthAngle = (tiltX === 0 && tiltY === 0) ? 0 : Math.atan2(tanY, tanX);
    return { tiltX, tiltY, altitudeAngle, azimuthAngle };
  }

  if (hasAngles) {
    const altitudeAngle = clamp(input.altitudeAngle as number, 0, HALF_PI);
    const azimuthAngle = typeof input.azimuthAngle === 'number' && Number.isFinite(input.azimuthAngle)
      ? input.azimuthAngle : 0;
    const cosAlt = Math.cos(altitudeAngle);
    const sinAlt = Math.sin(altitudeAngle);
    if (sinAlt <= 1e-6) {
      const tiltX = clamp(Math.cos(azimuthAngle) * 90, -90, 90);
      const tiltY = clamp(Math.sin(azimuthAngle) * 90, -90, 90);
      return { tiltX, tiltY, altitudeAngle, azimuthAngle };
    }
    const tiltX = clamp(Math.atan2(cosAlt * Math.cos(azimuthAngle), sinAlt) * RAD_TO_DEG, -90, 90);
    const tiltY = clamp(Math.atan2(cosAlt * Math.sin(azimuthAngle), sinAlt) * RAD_TO_DEG, -90, 90);
    return { tiltX, tiltY, altitudeAngle, azimuthAngle };
  }

  return { tiltX: 0, tiltY: 0, altitudeAngle: HALF_PI, azimuthAngle: 0 };
}

/** Resolves primary active mouse button from W3C `buttons` bitmask or discrete `button` index (worklet-safe). */
export function normalizeMouseButton(buttons?: number, button?: number): {
  readonly buttons: number;
  readonly primaryButton: CanvasMouseButton;
} {
  'worklet';
  let mask = typeof buttons === 'number' && Number.isFinite(buttons) && buttons >= 0 ? Math.floor(buttons) : 0;
  if (mask === 0 && typeof button === 'number' && Number.isFinite(button) && button >= 0) {
    if (button === 0) mask = 1;
    else if (button === 1) mask = 4;
    else if (button === 2) mask = 2;
    else if (button === 3) mask = 8;
    else if (button === 4) mask = 16;
  }
  const primaryButton: CanvasMouseButton = (mask & 1) ? 'primary'
    : (mask & 2) ? 'secondary'
      : (mask & 4) ? 'auxiliary'
        : (mask & 8) ? 'back'
          : (mask & 16) ? 'forward'
            : 'none';
  return { buttons: mask, primaryButton };
}

/** Normalizes raw touch/mouse/Apple Pencil input into a worklet-safe DTO (§2 P1 Input, §7). */
export function normalizeCanvasPointer(raw: RawCanvasPointerInput): NormalizedCanvasPointer {
  'worklet';
  const id = typeof raw.id === 'number' && Number.isFinite(raw.id)
    ? raw.id : typeof raw.pointerId === 'number' && Number.isFinite(raw.pointerId) ? raw.pointerId : 0;
  const x = Number.isFinite(raw.x) ? raw.x : 0;
  const y = Number.isFinite(raw.y) ? raw.y : 0;
  const absoluteX = typeof raw.absoluteX === 'number' && Number.isFinite(raw.absoluteX) ? raw.absoluteX : x;
  const absoluteY = typeof raw.absoluteY === 'number' && Number.isFinite(raw.absoluteY) ? raw.absoluteY : y;
  const pointerType = normalizeCanvasPointerType(raw.pointerType);
  const pressure = normalizeCanvasPressure(raw.pressure, raw.force, raw.maximumPossibleForce);
  const tilt = normalizeStylusTilt(raw);
  const buttonInfo = normalizeMouseButton(raw.buttons, raw.button);
  const timestamp = typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) ? raw.timestamp : 0;
  return {
    id, x, y, absoluteX, absoluteY, pointerType, pressure,
    tiltX: tilt.tiltX, tiltY: tilt.tiltY, altitudeAngle: tilt.altitudeAngle, azimuthAngle: tilt.azimuthAngle,
    buttons: buttonInfo.buttons, primaryButton: buttonInfo.primaryButton, timestamp,
  };
}

/**
 * Worklet-safe hover session tracker for mouse and Apple Pencil/stylus hover.
 * Touch pointers never enter hover, and press/leave/cancel immediately clear hover state.
 */
export function advanceCanvasHover(
  state: CanvasHoverState | null,
  packet: CanvasHoverPacket,
): CanvasHoverStep {
  'worklet';
  const prev: CanvasHoverState = state ?? { active: false, pointer: null };
  const normalized = normalizeCanvasPointer(packet.pointer);
  if (packet.kind === 'leave' || packet.kind === 'down' || packet.kind === 'cancel' || normalized.pointerType === 'touch') {
    if (!prev.active && prev.pointer === null) return { state: prev, changed: false };
    return { state: { active: false, pointer: null }, changed: true };
  }
  const changed = !prev.active
    || prev.pointer === null
    || prev.pointer.id !== normalized.id
    || prev.pointer.pointerType !== normalized.pointerType
    || prev.pointer.x !== normalized.x
    || prev.pointer.y !== normalized.y;
  return { state: { active: true, pointer: normalized }, changed };
}

export function createCanvasDragPinchState(): CanvasDragPinchState {
  'worklet';
  return {
    mode: 'idle',
    touchSession: null,
    activePointerId: null,
    pinchIds: null,
    lastDragDelta: null,
    dragCancelledByPinch: false,
  };
}

/**
 * Deterministic single-finger drag -> 2nd-finger pinch takeover state machine for iOS & Android.
 * Guarantees that a 2nd finger landing mid-drag emits `cancelDrag: true` and `pinchTakeover: true`
 * cleanly, never committing a half-drag or leaving ghost drag state on lift/cancel.
 */
export function advanceCanvasDragPinch(
  state: CanvasDragPinchState | null,
  packet: CanvasTouchPacket,
): CanvasDragPinchTransition {
  'worklet';
  const prev = state ?? createCanvasDragPinchState();
  const step = advanceCanvasTouch(prev.touchSession, packet);
  const { session, effect } = step;

  if (!session) {
    const cancelDrag = prev.mode === 'dragging' && effect?.kind === 'cancel';
    return {
      state: createCanvasDragPinchState(),
      effect,
      cancelDrag,
      pinchTakeover: false,
    };
  }

  if (session.owner === 'pinch') {
    const pinchTakeover = effect?.kind === 'pinch-start';
    const cancelDrag = pinchTakeover && prev.mode === 'dragging';
    return {
      state: {
        mode: 'pinch',
        touchSession: session,
        activePointerId: null,
        pinchIds: session.ids,
        lastDragDelta: null,
        dragCancelledByPinch: cancelDrag || prev.dragCancelledByPinch,
      },
      effect,
      cancelDrag,
      pinchTakeover,
    };
  }

  if (session.owner === 'drain') {
    const cancelDrag = prev.mode === 'dragging' && effect?.kind === 'cancel';
    return {
      state: {
        mode: 'draining',
        touchSession: session,
        activePointerId: null,
        pinchIds: null,
        lastDragDelta: null,
        dragCancelledByPinch: prev.dragCancelledByPinch,
      },
      effect,
      cancelDrag,
      pinchTakeover: false,
    };
  }

  if (session.owner === 'motion') {
    const delta = effect?.kind === 'motion' ? effect.delta : prev.lastDragDelta;
    return {
      state: {
        mode: 'dragging',
        touchSession: session,
        activePointerId: session.start.id,
        pinchIds: null,
        lastDragDelta: delta,
        dragCancelledByPinch: false,
      },
      effect,
      cancelDrag: false,
      pinchTakeover: false,
    };
  }

  return {
    state: {
      mode: 'pending',
      touchSession: session,
      activePointerId: session.start.id,
      pinchIds: null,
      lastDragDelta: null,
      dragCancelledByPinch: false,
    },
    effect,
    cancelDrag: false,
    pinchTakeover: false,
  };
}
