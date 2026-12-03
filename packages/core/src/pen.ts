import { WORLD_LIMIT } from './math.js';
import type { PathSegment, Point, StrokePath } from './types.js';

export const MAX_PEN_POINTS = 128;

export interface PenDraft {
  readonly origin: Point;
  readonly points: readonly Point[];
  readonly spacing: number;
}

const supported = ([x, y]: Point) => {
  'worklet';
  return Math.abs(x) <= WORLD_LIMIT && Math.abs(y) <= WORLD_LIMIT;
};

/** A single world-space stroke, stored relative to the contact origin. */
export function beginPenDraft(origin: Point, spacing: number): PenDraft | null {
  'worklet';
  if (!supported(origin) || !Number.isFinite(spacing) || spacing <= 0) return null;
  return { origin, spacing, points: [[0, 0]] };
}

export function appendPenSample(draft: PenDraft, position: Point, final = false): PenDraft {
  'worklet';
  if (!supported(position)) return draft;
  const local: Point = [position[0] - draft.origin[0], position[1] - draft.origin[1]];
  if (!supported(local)) return draft;
  const { points, spacing } = draft;
  const last = points[points.length - 1];
  const distance = Math.hypot(local[0] - last[0], local[1] - last[1]);
  if (!distance || (!final && distance < spacing)) return draft;
  if (points.length < MAX_PEN_POINTS) return { ...draft, points: [...points, local] };
  // Preserve the origin and room for the later part of a long stroke.
  return { ...draft, spacing: spacing * 2, points: [...points.filter((_, index) => index % 2 === 0), local] };
}

/** Use the same quadratic centerline for transient ink and the registered Pen element. */
export function penStroke(points: readonly Point[]): StrokePath | null {
  'worklet';
  if (points.length < 2 || points.length > MAX_PEN_POINTS) return null;
  const from = points[0];
  if (points.every(([x, y]) => x === from[0] && y === from[1])) return null;
  const segments: PathSegment[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const control = points[index], next = points[index + 1];
    segments.push({ kind: 'quad', control, to: [(control[0] + next[0]) / 2, (control[1] + next[1]) / 2] });
  }
  segments.push({ kind: 'line', to: points[points.length - 1] });
  return { from, segments };
}
