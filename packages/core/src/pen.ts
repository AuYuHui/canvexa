import { WORLD_LIMIT } from './math.js';
import type { PathSegment, Point, ShapeContour, ShapeDraw, StrokePath } from './types.js';

export const MAX_PEN_POINTS = 128;

export interface PenDraft {
  readonly origin: Point;
  readonly points: readonly Point[];
  readonly spacing: number;
  readonly pressures?: readonly number[];
}

const supported = ([x, y]: Point) => {
  'worklet';
  return Math.abs(x) <= WORLD_LIMIT && Math.abs(y) <= WORLD_LIMIT;
};

/** A single world-space stroke, stored relative to the contact origin. */
function normalizePressure(pressure: number | undefined): number | undefined {
  'worklet';
  return pressure !== undefined && Number.isFinite(pressure) && pressure >= 0 ? Math.min(1, pressure) : undefined;
}

export function beginPenDraft(origin: Point, spacing: number, pressure?: number): PenDraft | null {
  'worklet';
  if (!supported(origin) || !Number.isFinite(spacing) || spacing <= 0) return null;
  const initial = normalizePressure(pressure);
  return { origin, spacing, points: [[0, 0]], ...(initial === undefined ? {} : { pressures: [initial] }) };
}

export function appendPenSample(draft: PenDraft, position: Point, final = false, pressure?: number): PenDraft {
  'worklet';
  if (!supported(position)) return draft;
  const local: Point = [position[0] - draft.origin[0], position[1] - draft.origin[1]];
  if (!supported(local)) return draft;
  const { points, spacing } = draft;
  const last = points[points.length - 1];
  const distance = Math.hypot(local[0] - last[0], local[1] - last[1]);
  if (!distance || (!final && distance < spacing)) return draft;
  const sample = normalizePressure(pressure);
  const pressures = draft.pressures ?? (sample === undefined ? undefined : points.map(() => sample));
  const tail = sample ?? pressures?.[pressures.length - 1] ?? 1;
  if (points.length < MAX_PEN_POINTS) return { ...draft, points: [...points, local],
    ...(pressures ? { pressures: [...pressures, tail] } : {}) };
  // Preserve the origin and room for the later part of a long stroke.
  return { ...draft, spacing: spacing * 2, points: [...points.filter((_, index) => index % 2 === 0), local],
    ...(pressures ? { pressures: [...pressures.filter((_, index) => index % 2 === 0), tail] } : {}) };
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

function boundedCoordinate(value: number): number {
  'worklet';
  return Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, value));
}

/** Filled pressure geometry shared by the UI preview and the authored Pen definition. */
export function penPressureShape(points: readonly Point[], pressures: readonly number[], width: number, fill: string): ShapeDraw | null {
  'worklet';
  if (points.length < 2 || points.length > MAX_PEN_POINTS || pressures.length !== points.length
    || !Number.isFinite(width) || width <= 0 || !points.every(supported) || pressures.some((value) => !(value >= 0 && value <= 1))) return null;
  const samples: { point: Point; radius: number }[] = [];
  points.forEach((point, index) => {
    const previous = samples[samples.length - 1]?.point;
    if (!previous || point[0] !== previous[0] || point[1] !== previous[1]) {
      samples.push({ point, radius: width * (0.25 + 0.75 * pressures[index]) / 2 });
    }
  });
  if (samples.length < 2) return null;
  const edge = samples.map(({ point: [x, y], radius }, index): readonly [Point, Point] => {
    const from = samples[Math.max(0, index - 1)].point;
    const to = samples[Math.min(samples.length - 1, index + 1)].point;
    let dx = to[0] - from[0], dy = to[1] - from[1];
    if (dx === 0 && dy === 0) {
      dx = to[0] - x;
      dy = to[1] - y;
    }
    const scale = radius / Math.hypot(dx, dy);
    const nx = -dy * scale, ny = dx * scale;
    return [[boundedCoordinate(x + nx), boundedCoordinate(y + ny)], [boundedCoordinate(x - nx), boundedCoordinate(y - ny)]];
  });
  const contours: ShapeContour[] = [];
  // Adjacent contours share a cross-section and fit the existing path validator.
  for (let start = 0; start < edge.length - 1; start += 63) {
    const part = edge.slice(start, start + 64);
    const outline = [...part.map(([left]) => left), ...part.reverse().map(([, right]) => right)];
    contours.push({ from: outline[0], segments: outline.slice(1).map((to) => ({ kind: 'line', to })), closed: true });
  }
  return { kind: 'shape', contours, fill, fillRule: 'nonzero' };
}
