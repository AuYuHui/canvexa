import { CONDITION_LIMIT, WORLD_LIMIT, identity, point } from './math.js';
import { sampleTransformTransition, type TransformTransition } from './transform-motion.js';
import type { Matrix2D, PathSegment, Point } from './types.js';
import { check, copyJson, isObject } from './validation.js';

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
