import { WORLD_LIMIT } from './math.js';
import type { PathSegment, Point, ShapeContour, ShapeDraw, StrokePath } from './types.js';

export const MAX_PEN_POINTS = 128;
export const MAX_PEN_DRAFT_POINTS = 512;

export type PenBrushKind =
  | 'pen'
  | 'monoline'
  | 'marker'
  | 'pencil'
  | 'crayon'
  | 'fountain'
  | 'reed'
  | 'watercolor'
  | 'fill';

export const PEN_BRUSH_KINDS: readonly PenBrushKind[] = Object.freeze([
  'pen',
  'monoline',
  'marker',
  'pencil',
  'crayon',
  'fountain',
  'reed',
  'watercolor',
  'fill',
]);

export function isPenBrushKind(value: unknown): value is PenBrushKind {
  'worklet';
  return value === 'pen'
    || value === 'monoline'
    || value === 'marker'
    || value === 'pencil'
    || value === 'crayon'
    || value === 'fountain'
    || value === 'reed'
    || value === 'watercolor'
    || value === 'fill';
}

export interface PenDraft {
  readonly origin: Point;
  readonly points: readonly Point[];
  readonly spacing: number;
  readonly pressures?: readonly number[];
  readonly maxPoints?: number;
}

export interface PenStrokeFragment {
  readonly points: Point[];
  readonly pressures?: number[];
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

function boundedCoordinate(value: number): number {
  'worklet';
  return Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, value));
}

function pointToSegmentDistSq(p: Point, a: Point, b: Point): number {
  'worklet';
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const ex = p[0] - a[0];
    const ey = p[1] - a[1];
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const px = a[0] + dx * t;
  const py = a[1] + dy * t;
  const ex = p[0] - px;
  const ey = p[1] - py;
  return ex * ex + ey * ey;
}

/** Iterative Ramer-Douglas-Peucker simplification preserving endpoints and paired pressures. */
export function simplifyPenPoints(
  points: readonly Point[],
  pressures: readonly number[] | undefined,
  tolerance: number,
  maxPoints?: number,
): PenStrokeFragment {
  'worklet';
  const n = points.length;
  const hasPressures = pressures !== undefined && pressures.length === n;
  if (n <= 2) {
    return {
      points: points.map(([x, y]): Point => [x, y]),
      ...(hasPressures ? { pressures: [...pressures!] } : {}),
    };
  }

  const runRdp = (tol: number): number[] => {
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const tolSq = tol * tol;
    const stack: number[] = [0, n - 1];
    while (stack.length >= 2) {
      const end = stack.pop()!;
      const start = stack.pop()!;
      let maxDistSq = -1;
      let maxIdx = -1;
      const a = points[start];
      const b = points[end];
      for (let i = start + 1; i < end; i += 1) {
        const dSq = pointToSegmentDistSq(points[i], a, b);
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          maxIdx = i;
        }
      }
      if (maxIdx > start && maxDistSq > tolSq) {
        keep[maxIdx] = 1;
        stack.push(start, maxIdx, maxIdx, end);
      }
    }
    const indices: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (keep[i]) indices.push(i);
    }
    return indices;
  };

  let tol = Math.max(0, Number.isFinite(tolerance) ? tolerance : 0);
  let indices = tol > 0 ? runRdp(tol) : points.map((_, i) => i);
  const cap = maxPoints !== undefined && maxPoints >= 2 ? Math.floor(maxPoints) : undefined;
  if (cap !== undefined && indices.length > cap) {
    // Progressively relax RDP tolerance, then uniformly decimate if still above cap.
    let stepTol = Math.max(tol, 0.5);
    for (let iter = 0; iter < 8 && indices.length > cap; iter += 1) {
      stepTol *= 1.8;
      indices = runRdp(stepTol);
    }
    if (indices.length > cap) {
      const reduced: number[] = [indices[0]];
      const innerSlots = cap - 2;
      const span = indices.length - 1;
      for (let k = 1; k <= innerSlots; k += 1) {
        reduced.push(indices[Math.round((k * span) / (cap - 1))]);
      }
      reduced.push(indices[indices.length - 1]);
      indices = reduced;
    }
  }

  return {
    points: indices.map((i): Point => [points[i][0], points[i][1]]),
    ...(hasPressures ? { pressures: indices.map((i) => pressures![i]) } : {}),
  };
}

export function beginPenDraft(
  origin: Point,
  spacing: number,
  pressure?: number,
  maxPoints?: number,
): PenDraft | null {
  'worklet';
  if (!supported(origin) || !Number.isFinite(spacing) || spacing <= 0) return null;
  const initial = normalizePressure(pressure);
  const resolvedMax = maxPoints !== undefined && Number.isFinite(maxPoints)
    ? Math.max(MAX_PEN_POINTS, Math.min(MAX_PEN_DRAFT_POINTS, Math.floor(maxPoints)))
    : undefined;
  return {
    origin,
    spacing,
    points: [[0, 0]],
    ...(initial === undefined ? {} : { pressures: [initial] }),
    ...(resolvedMax !== undefined && resolvedMax !== MAX_PEN_POINTS ? { maxPoints: resolvedMax } : {}),
  };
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
  const limit = draft.maxPoints ?? MAX_PEN_POINTS;
  if (points.length < limit) {
    return {
      ...draft,
      points: [...points, local],
      ...(pressures ? { pressures: [...pressures, tail] } : {}),
    };
  }
  // Preserve the origin and room for the later part of a long stroke.
  return {
    ...draft,
    spacing: spacing * 2,
    points: [...points.filter((_, index) => index % 2 === 0), local],
    ...(pressures ? { pressures: [...pressures.filter((_, index) => index % 2 === 0), tail] } : {}),
  };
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

/**
 * Smooth quadratic centerline chunked into <= 128-segment contours (up to 512 total points).
 * For <= 128 open points this matches `penStroke(points)` identically.
 */
export function penStrokeContours(points: readonly Point[], closed = false): ShapeContour[] | null {
  'worklet';
  if (points.length < 2 || points.length > MAX_PEN_DRAFT_POINTS) return null;
  const from = points[0];
  if (points.every(([x, y]) => x === from[0] && y === from[1])) return null;

  if (closed) {
    const fitted = points.length > MAX_PEN_POINTS
      ? simplifyPenPoints(points, undefined, 1.25, MAX_PEN_POINTS).points
      : points;
    const base = penStroke(fitted);
    if (!base) return null;
    return [{ ...base, closed: true }];
  }

  if (points.length <= MAX_PEN_POINTS) {
    const single = penStroke(points);
    return single ? [single] : null;
  }

  const allSegments: PathSegment[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const control = points[index];
    const next = points[index + 1];
    allSegments.push({ kind: 'quad', control, to: [(control[0] + next[0]) / 2, (control[1] + next[1]) / 2] });
  }
  allSegments.push({ kind: 'line', to: points[points.length - 1] });

  const contours: ShapeContour[] = [];
  const chunkSize = MAX_PEN_POINTS;
  for (let start = 0; start < allSegments.length; start += chunkSize) {
    const slice = allSegments.slice(start, start + chunkSize);
    const chunkFrom = start === 0 ? from : allSegments[start - 1].to;
    contours.push({ from: chunkFrom, segments: slice });
  }
  return contours;
}

/** Filled pressure geometry shared by the UI preview and the authored Pen definition. */
export function penPressureShape(
  points: readonly Point[],
  pressures: readonly number[],
  width: number,
  fill: string,
): ShapeDraw | null {
  'worklet';
  if (
    points.length < 2
    || points.length > MAX_PEN_DRAFT_POINTS
    || pressures.length !== points.length
    || !Number.isFinite(width)
    || width <= 0
    || !points.every(supported)
    || pressures.some((value) => !(value >= 0 && value <= 1))
  ) {
    return null;
  }
  const reduced = points.length > 250
    ? simplifyPenPoints(points, pressures, 0.75, 250)
    : { points, pressures };
  const usePoints = reduced.points;
  const usePressures = reduced.pressures ?? pressures;

  const samples: { point: Point; radius: number }[] = [];
  usePoints.forEach((point, index) => {
    const previous = samples[samples.length - 1]?.point;
    if (!previous || point[0] !== previous[0] || point[1] !== previous[1]) {
      samples.push({ point, radius: width * (0.25 + 0.75 * usePressures[index]) / 2 });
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
    const len = Math.hypot(dx, dy) || 1;
    const scale = radius / len;
    const nx = -dy * scale, ny = dx * scale;
    return [[boundedCoordinate(x + nx), boundedCoordinate(y + ny)], [boundedCoordinate(x - nx), boundedCoordinate(y - ny)]];
  });
  const contours: ShapeContour[] = [];
  // Adjacent contours share a cross-section and fit the existing path validator (<= 128 segs/contour, <= 512 total).
  for (let start = 0; start < edge.length - 1; start += 63) {
    const part = edge.slice(start, start + 64);
    const outline = [...part.map(([left]) => left), ...part.reverse().map(([, right]) => right)];
    contours.push({ from: outline[0], segments: outline.slice(1).map((to) => ({ kind: 'line', to })), closed: true });
  }
  return { kind: 'shape', contours, fill, fillRule: 'nonzero' };
}

/**
 * Calligraphic angled-nib ribbon geometry for Fountain & Reed pens.
 * Width reacts to stroke tangent vs `nibAngleDeg` (parallel = thin hairline, perpendicular = broad stroke).
 */
export function penCalligraphyShape(
  points: readonly Point[],
  pressures: readonly number[] | undefined,
  width: number,
  fill: string,
  nibAngleDeg = 35,
  contrast: 'fountain' | 'reed' = 'fountain',
): ShapeDraw | null {
  'worklet';
  if (
    points.length < 2
    || points.length > MAX_PEN_DRAFT_POINTS
    || !Number.isFinite(width)
    || width <= 0
    || !points.every(supported)
    || (pressures !== undefined && (pressures.length !== points.length || pressures.some((v) => !(v >= 0 && v <= 1))))
  ) {
    return null;
  }
  const reduced = points.length > 240
    ? simplifyPenPoints(points, pressures, 0.75, 240)
    : { points, pressures };
  const usePoints = reduced.points;
  const usePressures = reduced.pressures;

  const samples: { point: Point; pressure: number }[] = [];
  for (let i = 0; i < usePoints.length; i += 1) {
    const pt = usePoints[i];
    const prev = samples[samples.length - 1]?.point;
    if (!prev || pt[0] !== prev[0] || pt[1] !== prev[1]) {
      samples.push({ point: pt, pressure: usePressures ? usePressures[i] : 0.75 });
    }
  }
  if (samples.length < 2) return null;

  const angleRad = ((Number.isFinite(nibAngleDeg) ? nibAngleDeg : 35) * Math.PI) / 180;
  const nibX = Math.cos(angleRad);
  const nibY = Math.sin(angleRad);
  const minRatio = contrast === 'reed' ? 0.14 : 0.28;
  const baseHalf = width * (contrast === 'reed' ? 0.68 : 0.58);

  const edge = samples.map(({ point: [x, y], pressure }, index): readonly [Point, Point] => {
    const from = samples[Math.max(0, index - 1)].point;
    const to = samples[Math.min(samples.length - 1, index + 1)].point;
    let dx = to[0] - from[0];
    let dy = to[1] - from[1];
    if (dx === 0 && dy === 0) {
      dx = to[0] - x;
      dy = to[1] - y;
    }
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const sinTheta = Math.abs(tx * nibY - ty * nibX);
    const angleWeight = minRatio + (1 - minRatio) * sinTheta;
    const pressureWeight = contrast === 'reed' ? 0.72 + 0.28 * pressure : 0.45 + 0.55 * pressure;
    const half = baseHalf * angleWeight * pressureWeight;
    const nx = -ty * half;
    const ny = tx * half;
    return [
      [boundedCoordinate(x + nx), boundedCoordinate(y + ny)],
      [boundedCoordinate(x - nx), boundedCoordinate(y - ny)],
    ];
  });

  const contours: ShapeContour[] = [];
  for (let start = 0; start < edge.length - 1; start += 63) {
    const part = edge.slice(start, start + 64);
    const outline = [...part.map(([left]) => left), ...part.reverse().map(([, right]) => right)];
    contours.push({ from: outline[0], segments: outline.slice(1).map((to) => ({ kind: 'line', to })), closed: true });
  }
  return { kind: 'shape', contours, fill, fillRule: 'nonzero' };
}

function hasDistinctPoints(points: readonly Point[]): boolean {
  if (points.length < 2) return false;
  const [x0, y0] = points[0];
  for (let i = 1; i < points.length; i += 1) {
    if (points[i][0] !== x0 || points[i][1] !== y0) return true;
  }
  return false;
}

/**
 * Pixel / partial stroke eraser: carves any points/segments within `radius` of segment `a -> b`,
 * subdividing long segments inside the capsule AABB so even a 2-point straight line splits cleanly.
 */
export function erasePenStrokeBySegment(
  points: readonly Point[],
  pressures: readonly number[] | undefined,
  a: Point,
  b: Point,
  radius: number,
): PenStrokeFragment[] {
  const hasPressures = pressures !== undefined && pressures.length === points.length;
  if (points.length < 2) return [];
  if (!Number.isFinite(radius) || radius <= 0) {
    return [{
      points: points.map(([x, y]): Point => [x, y]),
      ...(hasPressures ? { pressures: [...pressures!] } : {}),
    }];
  }

  const rSq = radius * radius;
  const minX = Math.min(a[0], b[0]) - radius;
  const maxX = Math.max(a[0], b[0]) + radius;
  const minY = Math.min(a[1], b[1]) - radius;
  const maxY = Math.max(a[1], b[1]) + radius;
  const step = Math.max(1, radius * 0.25);

  const densePts: Point[] = [[points[0][0], points[0][1]]];
  const densePressures: number[] | undefined = hasPressures ? [pressures![0]] : undefined;

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const segMinX = Math.min(p0[0], p1[0]);
    const segMaxX = Math.max(p0[0], p1[0]);
    const segMinY = Math.min(p0[1], p1[1]);
    const segMaxY = Math.max(p0[1], p1[1]);
    const overlaps = segMaxX >= minX && segMinX <= maxX && segMaxY >= minY && segMinY <= maxY;
    if (overlaps) {
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (len > step) {
        const count = Math.min(256, Math.ceil(len / step));
        const pr0 = hasPressures ? pressures![i] : 0;
        const pr1 = hasPressures ? pressures![i + 1] : 0;
        for (let s = 1; s < count; s += 1) {
          const t = s / count;
          densePts.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]);
          if (densePressures) densePressures.push(pr0 + (pr1 - pr0) * t);
        }
      }
    }
    densePts.push([p1[0], p1[1]]);
    if (densePressures) densePressures.push(pressures![i + 1]);
  }

  const fragments: PenStrokeFragment[] = [];
  let curPts: Point[] = [];
  let curPressures: number[] | undefined = hasPressures ? [] : undefined;

  const flush = () => {
    if (hasDistinctPoints(curPts)) {
      if (curPts.length > MAX_PEN_DRAFT_POINTS) {
        fragments.push(simplifyPenPoints(curPts, curPressures, 0.5, MAX_PEN_DRAFT_POINTS));
      } else {
        fragments.push({
          points: curPts,
          ...(curPressures ? { pressures: curPressures } : {}),
        });
      }
    }
    curPts = [];
    curPressures = hasPressures ? [] : undefined;
  };

  for (let i = 0; i < densePts.length; i += 1) {
    const pt = densePts[i];
    if (pointToSegmentDistSq(pt, a, b) <= rSq) {
      flush();
    } else {
      curPts.push(pt);
      if (curPressures && densePressures) curPressures.push(densePressures[i]);
    }
  }
  flush();

  return fragments;
}

/** Circle specialization of `erasePenStrokeBySegment` for single-point eraser taps. */
export function erasePenStrokeByCircle(
  points: readonly Point[],
  pressures: readonly number[] | undefined,
  center: Point,
  radius: number,
): PenStrokeFragment[] {
  return erasePenStrokeBySegment(points, pressures, center, center, radius);
}
