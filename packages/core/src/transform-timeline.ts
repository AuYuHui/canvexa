import { CONDITION_LIMIT, WORLD_LIMIT, identity, invert, multiply, point, transform } from './math.js';
import { sampleTransformTransition, type TransformTransition } from './transform-motion.js';
import type { Matrix2D, PathSegment, Point } from './types.js';
import { check, copyJson, id, isObject } from './validation.js';

export type TimelineEasing = 'linear' | 'ease-in-out';
type TransformChannels = Partial<TransformTransition>;

export type TransformTimeline =
  | { readonly kind: 'tween'; readonly durationMs: number; readonly to: TransformChannels; readonly easing?: TimelineEasing }
  | { readonly kind: 'spring'; readonly durationMs: number; readonly to: TransformChannels;
      readonly frequencyHz: number; readonly dampingRatio: number }
  | { readonly kind: 'keyframes'; readonly frames: readonly { readonly atMs: number; readonly to: TransformChannels;
      readonly easing?: TimelineEasing }[] }
  | { readonly kind: 'path'; readonly durationMs: number; readonly segments: readonly PathSegment[]; readonly easing?: TimelineEasing }
  | { readonly kind: 'sequence' | 'parallel'; readonly children: readonly TransformTimeline[] };

const channels = ['translation', 'rotation', 'scale'] as const;
type Channel = typeof channels[number];
type Curve = { readonly kind: TimelineEasing }
  | { readonly kind: 'spring'; readonly frequencyHz: number; readonly dampingRatio: number }
  | { readonly kind: 'path'; readonly segments: readonly PathSegment[]; readonly easing: TimelineEasing };
type Segment = { readonly start: number; readonly end: number; readonly from: Point; readonly to: Point; readonly curve: Curve };
export interface PreparedTransformTimeline {
  readonly durationMs: number;
  readonly tracks: Readonly<Record<Channel, readonly Segment[]>>;
}

const durationLimit = 60_000;
const zero = Object.freeze([0, 0] as const);
const startValues: Readonly<Record<Channel, Point>> = Object.freeze({ translation: zero, rotation: zero, scale: Object.freeze([1, 1] as const) });

function requireTimeline(condition: unknown, message: string): asserts condition {
  check(condition, 'INVALID_TIMELINE', message);
}

function timelineDuration(value: unknown): number {
  requireTimeline(typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= durationLimit,
    'Timeline duration must be within 0–60000 ms');
  return value;
}

function easing(value: unknown): TimelineEasing {
  requireTimeline(value === undefined || value === 'linear' || value === 'ease-in-out', 'Unsupported timeline easing');
  return value ?? 'linear';
}

function channelValues(value: unknown): Partial<Record<Channel, Point>> {
  requireTimeline(isObject(value), 'Timeline target must contain transform channels');
  const fields = Object.keys(value);
  requireTimeline(fields.length && fields.every((name) => name === 'translation' || name === 'rotation' || name === 'scale'),
    'Expected translation, rotation or scale channels');
  const output: Partial<Record<Channel, Point>> = {};
  if ('translation' in value) output.translation = point(value.translation, 'timeline translation');
  if ('rotation' in value) {
    requireTimeline(typeof value.rotation === 'number' && Math.abs(value.rotation) <= WORLD_LIMIT, 'Invalid timeline rotation');
    output.rotation = [value.rotation, 0];
  }
  if ('scale' in value) {
    const scale = point(value.scale, 'timeline scale');
    const smaller = Math.min(...scale);
    requireTimeline(smaller >= 1 / WORLD_LIMIT && Math.max(...scale) <= smaller * CONDITION_LIMIT, 'Invalid timeline scale');
    output.scale = scale;
  }
  return output;
}

function readPath(value: unknown): readonly PathSegment[] {
  requireTimeline(Array.isArray(value) && value.length > 0 && value.length <= 32, 'Expected 1–32 path segments');
  return Object.freeze(value.map((segment: unknown): PathSegment => {
    requireTimeline(isObject(segment), 'Invalid timeline path segment');
    const to = point(segment.to, 'timeline path destination');
    switch (segment.kind) {
      case 'line': return Object.freeze({ kind: 'line', to });
      case 'quad': return Object.freeze({ kind: 'quad', control: point(segment.control, 'timeline path control'), to });
      case 'cubic': return Object.freeze({ kind: 'cubic', control1: point(segment.control1, 'timeline path first control'),
        control2: point(segment.control2, 'timeline path second control'), to });
      default: requireTimeline(false, 'Unsupported timeline path segment');
    }
  }));
}

function compile(definition: unknown): PreparedTransformTimeline {
  const tracks: Record<Channel, Segment[]> = { translation: [], rotation: [], scale: [] };
  let nodes = 0;
  let segments = 0;
  const append = (values: Partial<Record<Channel, Point>>, start: number, end: number, curve: Curve) => {
    for (const channel of channels) {
      const to = values[channel];
      if (!to) continue;
      requireTimeline(++segments <= 256, 'Timeline exceeds the segment budget');
      const track = tracks[channel];
      track.push(Object.freeze({ start, end, from: track.at(-1)?.to ?? startValues[channel], to: Object.freeze(to),
        curve: Object.freeze(curve) }));
    }
  };
  const visit = (node: unknown, start: number, depth: number): number => {
    requireTimeline(depth <= 8 && ++nodes <= 128 && isObject(node), 'Timeline exceeds the structure budget');
    switch (node.kind) {
      case 'sequence':
      case 'parallel': {
        requireTimeline(Array.isArray(node.children) && node.children.length > 0 && node.children.length <= 32,
          'Expected 1–32 child timelines');
        let end = start;
        const used = new Set<Channel>();
        for (const child of node.children) {
          if (node.kind === 'sequence') {
            end = visit(child, end, depth + 1);
          } else {
            const counts = channels.map((channel) => tracks[channel].length);
            end = Math.max(end, visit(child, start, depth + 1));
            channels.forEach((channel, index) => {
              if (counts[index] === tracks[channel].length) return;
              requireTimeline(!used.has(channel), 'Parallel timelines must control distinct transform channels');
              used.add(channel);
            });
          }
        }
        return end;
      }
      case 'keyframes': {
        requireTimeline(Array.isArray(node.frames) && node.frames.length > 0 && node.frames.length <= 48,
          'Expected 1–48 keyframes');
        let offset = 0;
        let channelMask = 0;
        for (const frame of node.frames) {
          requireTimeline(isObject(frame), 'Invalid timeline keyframe');
          const at = timelineDuration(frame.atMs);
          requireTimeline(at > offset, 'Keyframe times must be strictly increasing');
          const values = channelValues(frame.to);
          const mask = channels.reduce((sum, channel, index) => sum + (values[channel] ? 1 << index : 0), 0);
          requireTimeline(!channelMask || channelMask === mask, 'Every keyframe must address the same channels');
          channelMask = mask;
          append(values, start + offset, start + at, { kind: easing(frame.easing) });
          offset = at;
        }
        return start + offset;
      }
      case 'path': {
        const end = start + timelineDuration(node.durationMs);
        const segments = readPath(node.segments);
        append({ translation: segments[segments.length - 1].to }, start, end, { kind: 'path', segments, easing: easing(node.easing) });
        return end;
      }
      case 'tween':
      case 'spring': {
        const end = start + timelineDuration(node.durationMs);
        let curve: Curve = { kind: easing(node.easing) };
        if (node.kind === 'spring') {
          const { frequencyHz, dampingRatio } = node;
          requireTimeline(typeof frequencyHz === 'number' && frequencyHz >= 0.25 && frequencyHz <= 20
            && typeof dampingRatio === 'number' && dampingRatio >= 0.1 && dampingRatio <= 4, 'Invalid timeline spring parameters');
          curve = { kind: 'spring', frequencyHz, dampingRatio };
        }
        append(channelValues(node.to), start, end, curve);
        return end;
      }
      default:
        requireTimeline(false, 'Unsupported timeline operation');
    }
  };
  const durationMs = visit(definition, 0, 0);
  requireTimeline(durationMs <= durationLimit, 'Compiled timeline exceeds 60000 ms');
  return Object.freeze({ durationMs, tracks: Object.freeze({ translation: Object.freeze(tracks.translation),
    rotation: Object.freeze(tracks.rotation), scale: Object.freeze(tracks.scale) }) });
}

export function readTransformTimeline(value: unknown): TransformTimeline | undefined {
  if (value === undefined) return undefined;
  const definition = copyJson(value);
  compile(definition);
  return definition as unknown as TransformTimeline;
}

/** Validate and flatten author data before transferring it to the UI Runtime. */
export function prepareTransformTimeline(timeline: TransformTimeline): PreparedTransformTimeline {
  return compile(copyJson(timeline));
}

export function easeTimelineProgress(progress: number, kind: TimelineEasing): number {
  'worklet';
  return kind === 'linear' ? progress : progress * progress * (3 - 2 * progress);
}

function spring(phase: number, damping: number): number {
  'worklet';
  if (Math.abs(damping - 1) < 0.0001) return 1 - Math.exp(-phase) * (1 + phase);
  if (damping < 1) {
    const damped = Math.sqrt(1 - damping * damping);
    return 1 - Math.exp(-phase * damping) * (Math.cos(damped * phase) + damping / damped * Math.sin(damped * phase));
  }
  const root = Math.sqrt(damping * damping - 1);
  const slow = -damping + root, fast = -damping - root;
  return 1 + (fast * Math.exp(slow * phase) - slow * Math.exp(fast * phase)) / (slow - fast);
}

function interpolate(from: Point, to: Point, progress: number): Point {
  'worklet';
  return [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress];
}

function samplePath(from: Point, segments: readonly PathSegment[], progress: number): Point {
  'worklet';
  const distance = progress * segments.length;
  const index = Math.min(segments.length - 1, Math.floor(distance));
  const segment = segments[index];
  const start = index ? segments[index - 1].to : from;
  const t = distance - index;
  if (segment.kind === 'line') return interpolate(start, segment.to, t);
  if (segment.kind === 'quad') return interpolate(interpolate(start, segment.control, t), interpolate(segment.control, segment.to, t), t);
  const a = interpolate(start, segment.control1, t), b = interpolate(segment.control1, segment.control2, t);
  const c = interpolate(segment.control2, segment.to, t);
  return interpolate(interpolate(a, b, t), interpolate(b, c, t), t);
}

function sampleTrack(track: readonly Segment[], channel: Channel, time: number): Point {
  'worklet';
  let low = 0, high = track.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (track[middle].start <= time) low = middle + 1;
    else high = middle;
  }
  const segment = track[low - 1];
  if (!segment) return startValues[channel];
  const { start, end, from, to, curve } = segment;
  if (time >= end) return to;
  const progress = (time - start) / (end - start);
  if (curve.kind === 'path') return samplePath(from, curve.segments, easeTimelineProgress(progress, curve.easing));
  let value: number;
  if (curve.kind === 'spring') {
    const response = spring((time - start) * (2 * Math.PI * curve.frequencyHz / 1000), curve.dampingRatio);
    const finishing = easeTimelineProgress(Math.max(0, (progress - 0.8) / 0.2), 'ease-in-out');
    value = response + (1 - response) * finishing;
  } else value = easeTimelineProgress(progress, curve.kind);
  if (channel === 'scale') return [from[0] * Math.pow(to[0] / from[0], value), from[1] * Math.pow(to[1] / from[1], value)];
  return interpolate(from, to, value);
}

/** Sample a relative author matrix without mutating the document or the timeline clock. */
export function sampleTransformTimeline(timeline: PreparedTransformTimeline, elapsedMs: number): Matrix2D | null {
  'worklet';
  if (!Number.isFinite(elapsedMs)) return null;
  const time = Math.max(0, Math.min(timeline.durationMs, elapsedMs));
  if (time === 0) return identity;
  return sampleTransformTransition({ translation: sampleTrack(timeline.tracks.translation, 'translation', time),
    rotation: sampleTrack(timeline.tracks.rotation, 'rotation', time)[0], scale: sampleTrack(timeline.tracks.scale, 'scale', time) }, 1);
}

export type TransformSlotInterruptReason = 'gesture' | 'external-edit' | 'cancel';
export type TransformTimelineResumePolicy = 'from-current' | 'restart' | 'continue-remaining';
export type TransformSlotStatus = 'playing' | 'interrupted' | 'completed' | 'cancelled';

export interface TransformSlotInterruption {
  readonly atMs: number;
  readonly capturedMatrix: Matrix2D;
  readonly reason: TransformSlotInterruptReason;
}

export interface TransformTimelineSlot {
  readonly elementId: string;
  readonly timeline: PreparedTransformTimeline;
  readonly originMatrix: Matrix2D;
  readonly elapsedMs: number;
  readonly status: TransformSlotStatus;
  /** Spec §4.5 / §8.4: interrupted animations never auto-resume on pointer-up. */
  readonly autoResume: false;
  readonly interrupted?: TransformSlotInterruption;
  readonly resumedFromMs?: number;
  readonly resumeAnchorInverse?: Matrix2D;
  readonly resumePolicy?: TransformTimelineResumePolicy;
}

export interface ResumeTransformTimelineOptions {
  readonly currentMatrix?: Matrix2D;
  readonly elapsedMs?: number;
}

function isTransformTimelineSlot(value: PreparedTransformTimeline | TransformTimelineSlot): value is TransformTimelineSlot {
  return isObject(value) && 'timeline' in value && 'elementId' in value && 'status' in value;
}

function assertValidMatrix(matrix: Matrix2D): Matrix2D {
  return transform({ matrix }).matrix;
}

function assertNonNegativeFinite(value: number, label: string): number {
  requireTimeline(typeof value === 'number' && Number.isFinite(value) && value >= 0, `${label} must be a non-negative finite number`);
  return value;
}

/** Creates an active playback slot for a prepared transform timeline (§4.5, §8.4). */
export function createTransformTimelineSlot(
  timeline: PreparedTransformTimeline,
  elementId: string,
  originMatrix: Matrix2D = identity,
  elapsedMs = 0,
): TransformTimelineSlot {
  id(elementId, 'element ID');
  requireTimeline(isObject(timeline) && typeof timeline.durationMs === 'number' && isObject(timeline.tracks),
    'Expected a prepared transform timeline');
  const validatedOrigin = assertValidMatrix(originMatrix);
  const clamped = Math.min(timeline.durationMs, assertNonNegativeFinite(elapsedMs, 'elapsedMs'));
  return Object.freeze({
    elementId,
    timeline,
    originMatrix: validatedOrigin,
    elapsedMs: clamped,
    status: clamped >= timeline.durationMs ? 'completed' : 'playing',
    autoResume: false,
  });
}

/**
 * Cancels the active transform animation slot when a gesture or external edit takes over (§4.5, §8.4).
 * Captures the currently visible matrix as the gesture origin and disables auto-resume (`autoResume: false`).
 */
export function interruptTransformSlot(
  timelineOrSlot: PreparedTransformTimeline | TransformTimelineSlot,
  elementId: string,
  capturedMatrix: Matrix2D,
  reason: TransformSlotInterruptReason = 'gesture',
  atMs?: number,
): TransformTimelineSlot {
  id(elementId, 'element ID');
  requireTimeline(reason === 'gesture' || reason === 'external-edit' || reason === 'cancel',
    'Unsupported transform slot interruption reason');
  const validatedCaptured = assertValidMatrix(capturedMatrix);
  const isSlot = isTransformTimelineSlot(timelineOrSlot);
  if (isSlot) {
    requireTimeline(timelineOrSlot.elementId === elementId, 'Transform slot elementId mismatch');
  }
  const timeline = isSlot ? timelineOrSlot.timeline : timelineOrSlot;
  requireTimeline(isObject(timeline) && typeof timeline.durationMs === 'number' && isObject(timeline.tracks),
    'Expected a prepared transform timeline or slot');
  const originMatrix = isSlot ? timelineOrSlot.originMatrix : identity;
  const resolvedAtMs = Math.min(
    timeline.durationMs,
    assertNonNegativeFinite(atMs ?? (isSlot ? timelineOrSlot.elapsedMs : 0), 'interruption elapsedMs'),
  );

  return Object.freeze({
    elementId,
    timeline,
    originMatrix,
    elapsedMs: resolvedAtMs,
    status: 'interrupted',
    autoResume: false,
    interrupted: Object.freeze({
      atMs: resolvedAtMs,
      capturedMatrix: validatedCaptured,
      reason,
    }),
  });
}

/**
 * Explicitly resumes a transform timeline using a declared policy (§4.5, §8.4).
 * - `'from-current'`: plays the full authored relative timeline anchored at the current matrix (`elapsedMs = 0`).
 * - `'restart'`: restarts from `elapsedMs = 0` at the original origin matrix (or `options.currentMatrix` if provided).
 * - `'continue-remaining'`: continues from the interrupted timestamp over the remaining duration anchored continuously at the current matrix with zero jump.
 */
export function resumeTransformTimeline(
  timelineOrSlot: PreparedTransformTimeline | TransformTimelineSlot,
  elementId: string,
  policy: TransformTimelineResumePolicy,
  options?: ResumeTransformTimelineOptions,
): TransformTimelineSlot {
  id(elementId, 'element ID');
  requireTimeline(policy === 'from-current' || policy === 'restart' || policy === 'continue-remaining',
    'Expected resume policy to be from-current, restart, or continue-remaining');
  const isSlot = isTransformTimelineSlot(timelineOrSlot);
  if (isSlot) {
    requireTimeline(timelineOrSlot.elementId === elementId, 'Transform slot elementId mismatch');
  }
  const timeline = isSlot ? timelineOrSlot.timeline : timelineOrSlot;
  requireTimeline(isObject(timeline) && typeof timeline.durationMs === 'number' && isObject(timeline.tracks),
    'Expected a prepared transform timeline or slot');

  const priorOrigin = isSlot ? timelineOrSlot.originMatrix : identity;
  const captured = isSlot ? (timelineOrSlot.interrupted?.capturedMatrix ?? priorOrigin) : priorOrigin;
  const explicitCurrent = options?.currentMatrix === undefined ? undefined : assertValidMatrix(options.currentMatrix);

  if (policy === 'restart') {
    return Object.freeze({
      elementId,
      timeline,
      originMatrix: explicitCurrent ?? priorOrigin,
      elapsedMs: 0,
      status: 'playing',
      autoResume: false,
      resumePolicy: policy,
    });
  }

  if (policy === 'from-current') {
    return Object.freeze({
      elementId,
      timeline,
      originMatrix: explicitCurrent ?? captured,
      elapsedMs: 0,
      status: 'playing',
      autoResume: false,
      resumePolicy: policy,
    });
  }

  // policy === 'continue-remaining'
  const baseElapsed = options?.elapsedMs ?? (isSlot ? (timelineOrSlot.interrupted?.atMs ?? timelineOrSlot.elapsedMs) : 0);
  const resumedFromMs = Math.min(timeline.durationMs, assertNonNegativeFinite(baseElapsed, 'resume elapsedMs'));
  const anchorMatrix = explicitCurrent ?? captured;
  const sampleAtResume = sampleTransformTimeline(timeline, resumedFromMs) ?? identity;
  const resumeAnchorInverse = assertValidMatrix(invert(sampleAtResume));
  return Object.freeze({
    elementId,
    timeline,
    originMatrix: anchorMatrix,
    elapsedMs: resumedFromMs,
    status: resumedFromMs >= timeline.durationMs ? 'completed' : 'playing',
    autoResume: false,
    resumedFromMs,
    resumeAnchorInverse,
    resumePolicy: policy,
  });
}

/**
 * Advances a playing transform slot to `elapsedMs`.
 * Interrupted or cancelled slots are returned unchanged (never auto-resuming on clock ticks).
 */
export function advanceTransformSlot(slot: TransformTimelineSlot, elapsedMs: number): TransformTimelineSlot {
  if (slot.status !== 'playing') return slot;
  const nextMs = Math.min(slot.timeline.durationMs, assertNonNegativeFinite(elapsedMs, 'elapsedMs'));
  return Object.freeze({
    ...slot,
    elapsedMs: nextMs,
    status: nextMs >= slot.timeline.durationMs ? 'completed' : 'playing',
  });
}

/**
 * Evaluates a transform slot's resolved matrix at `elapsedMs` (worklet-safe).
 * For `'interrupted'` slots, always returns the captured interruption matrix and never advances.
 */
export function sampleTransformSlot(slot: TransformTimelineSlot, elapsedMs?: number): Matrix2D | null {
  'worklet';
  if (slot.status === 'interrupted') return slot.interrupted ? slot.interrupted.capturedMatrix : slot.originMatrix;
  if (slot.status === 'cancelled') return slot.originMatrix;
  const targetMs = elapsedMs === undefined ? slot.elapsedMs : elapsedMs;
  if (!Number.isFinite(targetMs)) return null;
  const sampled = sampleTransformTimeline(slot.timeline, targetMs);
  if (!sampled) return null;
  const relative = slot.resumeAnchorInverse ? multiply(sampled, slot.resumeAnchorInverse) : sampled;
  return multiply(relative, slot.originMatrix);
}
