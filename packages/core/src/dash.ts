import { segmentAt } from './connector.js';
import type { PathSegment, Point, ShapeContour } from './types.js';
import { check } from './validation.js';

const piecesLimit = 8_192;
const samplesLimit = 16_384;

function mix([ax, ay]: Point, [bx, by]: Point, t: number): Point {
  'worklet';
  return Object.freeze([ax + (bx - ax) * t, ay + (by - ay) * t]);
}

function split(from: Point, segment: PathSegment, t: number): readonly [PathSegment, PathSegment] {
  'worklet';
  if (segment.kind === 'line') return [{ kind: 'line', to: mix(from, segment.to, t) }, segment];
  if (segment.kind === 'quad') {
    const a = mix(from, segment.control, t);
    const b = mix(segment.control, segment.to, t);
    return [{ kind: 'quad', control: a, to: mix(a, b, t) }, { ...segment, control: b }];
  }
  const a = mix(from, segment.control1, t);
  const b = mix(segment.control1, segment.control2, t);
  const c = mix(segment.control2, segment.to, t);
  const d = mix(a, b, t);
  const e = mix(b, c, t);
  return [{ kind: 'cubic', control1: a, control2: d, to: mix(d, e, t) }, { ...segment, control1: e, control2: c }];
}

function distance([ax, ay]: Point, [bx, by]: Point): number {
  'worklet';
  return Math.hypot(bx - ax, by - ay);
}

interface Sample {
  readonly t: number;
  readonly at: number;
  readonly point: Point;
}

function sampleCurve(from: Point, segment: PathSegment, tolerance: number, addSample: () => boolean): Sample[] | null {
  'worklet';
  const samples: Sample[] = [{ t: 0, at: 0, point: from }];
  const visit = (from: Point, curve: PathSegment, low: number, high: number, depth: number): boolean => {
    const chord = distance(from, curve.to);
    const polygon = curve.kind === 'line' ? chord : curve.kind === 'quad'
      ? distance(from, curve.control) + distance(curve.control, curve.to)
      : distance(from, curve.control1) + distance(curve.control1, curve.control2) + distance(curve.control2, curve.to);
    if (depth === 16 || polygon - chord <= tolerance * (high - low)) {
      if (!addSample()) return false;
      const at = samples[samples.length - 1].at + (chord + polygon) / 2;
      samples.push({ t: high, at, point: curve.to });
      return true;
    }
    const middle = (low + high) / 2;
    const [left, right] = split(from, curve, 0.5);
    return visit(from, left, low, middle, depth + 1) && visit(left.to, right, middle, high, depth + 1);
  };
  return visit(from, segment, 0, 1, 0) ? samples : null;
}

function parameterAt(from: Point, segment: PathSegment, samples: readonly Sample[], length: number): number {
  'worklet';
  if (length <= 0) return 0;
  const total = samples[samples.length - 1].at;
  if (length >= total) return 1;
  if (segment.kind === 'line') return length / total;
  let low = 0, high = samples.length - 1;
  while (high - low > 1) {
    const mid = (high + low) >>> 1;
    if (length < samples[mid].at) high = mid;
    else low = mid;
  }
  const start = samples[low], end = samples[high];
  const fraction = (length - start.at) / (end.at - start.at);
  const dx = end.point[0] - start.point[0], dy = end.point[1] - start.point[1];
  const target = (dx * dx + dy * dy) * fraction;
  // Invert measured distance within a nearly straight leaf. Collinear Béziers can have uneven speed.
  let left = start.t, right = end.t;
  for (let iteration = 0; iteration < 26; iteration += 1) {
    const mid = (left + right) / 2;
    const [x, y] = segmentAt(from, segment, mid);
    if ((x - start.point[0]) * dx + (y - start.point[1]) * dy < target) left = mid;
    else right = mid;
  }
  return (left + right) / 2;
}

interface DashRun {
  from: Point;
  segments: PathSegment[];
  closed?: boolean;
}

export function previewDashContours(contours: readonly ShapeContour[], intervals: readonly number[], offset: number): readonly ShapeContour[] | null {
  'worklet';
  const cycle = intervals.reduce((sum, interval) => sum + interval, 0);
  const tolerance = Math.min(0.05, Math.min(...intervals) / 32);
  let phase = offset % cycle;
  if (phase < 0) phase += cycle;
  let phaseIndex = 0;
  while (phaseIndex < intervals.length && phase >= intervals[phaseIndex]) {
    phase -= intervals[phaseIndex];
    phaseIndex += 1;
  }
  if (phaseIndex === intervals.length) {
    phase = 0;
    phaseIndex = 0;
  }
  const compiled: DashRun[] = [];
  let samples = 0, pieces = 0;
  const addSample = () => ++samples <= samplesLimit;
  for (const contour of contours) {
    const runs: DashRun[] = [];
    let index = phaseIndex;
    let remaining = intervals[index] - phase;
    let active: DashRun | undefined;
    let from = contour.from;
    const end = contour.segments[contour.segments.length - 1].to;
    const segments: readonly PathSegment[] = contour.closed && distance(end, from) > 0
      ? [...contour.segments, { kind: 'line', to: from }] : contour.segments;
    for (const segment of segments) {
      const table = sampleCurve(from, segment, tolerance, addSample);
      if (!table) return null;
      const length = table[table.length - 1].at;
      let at = 0;
      while (at < length) {
        if (++pieces > piecesLimit) return null;
        const advance = Math.min(remaining, length - at);
        if (index % 2 === 0) {
          const start = parameterAt(from, segment, table, at);
          const finish = parameterAt(from, segment, table, at + advance);
          const prefix = finish === 1 ? segment : split(from, segment, finish)[0];
          const [before, visible] = start === 0 ? [undefined, prefix] : split(from, prefix, start / finish);
          if (!active) {
            active = { from: before?.to ?? from, segments: [] };
            runs.push(active);
          }
          active.segments.push(visible);
        }
        at += advance;
        remaining -= advance;
        if (remaining <= 1e-9) {
          active = undefined;
          index = (index + 1) % intervals.length;
          remaining = intervals[index];
        }
      }
      from = segment.to;
    }
    const first = runs[0], last = runs[runs.length - 1];
    if (contour.closed && first && distance(first.from, contour.from) === 0
      && distance(last.segments[last.segments.length - 1].to, contour.from) === 0) {
      if (first === last) first.closed = true;
      else {
        last.segments.push(...first.segments);
        runs.shift();
      }
    }
    compiled.push(...runs);
  }
  return Object.freeze(compiled.map(({ from, segments, closed }) => Object.freeze({
    from, segments: Object.freeze(segments.map((segment) => Object.freeze(segment))), ...(closed ? { closed: true } : {}),
  })));
}

export function dashContours(contours: readonly ShapeContour[], intervals: readonly number[], offset: number): readonly ShapeContour[] {
  const result = previewDashContours(contours, intervals, offset);
  check(result, 'INVALID_DEFINITION', 'Dash geometry budget exceeded');
  return result;
}
