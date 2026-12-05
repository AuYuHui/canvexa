import type { PathSegment, Point, ShapeContour } from './types.js';

export type BooleanPathOperation = 'unite' | 'intersect' | 'subtract' | 'exclude';

export interface BooleanPathOptions {
  readonly flatness?: number;
  readonly maxSegmentsPerContour?: number;
}

const DEFAULT_FLATNESS = 1.0;
const MAX_SUBDIV_DEPTH = 5;
const MAX_CONTOUR_SEGMENTS = 128;
const MAX_SHAPE_CONTOURS = 16;
const MAX_TOTAL_SEGMENTS = 512;
const SNAP_EPS = 1e-4;
const COORD_EPS = 1e-6;
const TWO_PI = Math.PI * 2;

function distSq(a: Point, b: Point): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function flattenQuad(p0: Point, p1: Point, p2: Point, flatness: number, depth: number, out: Point[]): void {
  if (depth >= MAX_SUBDIV_DEPTH || pointToSegmentDist(p1, p0, p2) <= flatness) {
    out.push(p2);
    return;
  }
  const q0: Point = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];
  const q1: Point = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
  const r: Point = [(q0[0] + q1[0]) * 0.5, (q0[1] + q1[1]) * 0.5];
  flattenQuad(p0, q0, r, flatness, depth + 1, out);
  flattenQuad(r, q1, p2, flatness, depth + 1, out);
}

function flattenCubic(
  p0: Point, p1: Point, p2: Point, p3: Point, flatness: number, depth: number, out: Point[],
): void {
  const d1 = pointToSegmentDist(p1, p0, p3);
  const d2 = pointToSegmentDist(p2, p0, p3);
  if (depth >= MAX_SUBDIV_DEPTH || Math.max(d1, d2) <= flatness) {
    out.push(p3);
    return;
  }
  const m01: Point = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];
  const m12: Point = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
  const m23: Point = [(p2[0] + p3[0]) * 0.5, (p2[1] + p3[1]) * 0.5];
  const q0: Point = [(m01[0] + m12[0]) * 0.5, (m01[1] + m12[1]) * 0.5];
  const q1: Point = [(m12[0] + m23[0]) * 0.5, (m12[1] + m23[1]) * 0.5];
  const r: Point = [(q0[0] + q1[0]) * 0.5, (q0[1] + q1[1]) * 0.5];
  flattenCubic(p0, m01, q0, r, flatness, depth + 1, out);
  flattenCubic(r, q1, m23, p3, flatness, depth + 1, out);
}

function cleanRing(raw: readonly Point[]): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const p = raw[i];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const prev = pts[pts.length - 1];
    if (!prev || distSq(prev, p) > COORD_EPS * COORD_EPS) {
      pts.push([p[0], p[1]]);
    }
  }
  while (pts.length > 1 && distSq(pts[0], pts[pts.length - 1]) <= COORD_EPS * COORD_EPS) {
    pts.pop();
  }
  return pts;
}

function signedArea(ring: readonly Point[]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return area * 0.5;
}

/** Adaptively flattens a ShapeContour (lines/quads/cubics) into clean closed polygon ring(s). */
export function flattenContourToPolygons(contour: ShapeContour, flatness = DEFAULT_FLATNESS): readonly Point[][] {
  const tol = Number.isFinite(flatness) && flatness > 0 ? flatness : DEFAULT_FLATNESS;
  const pts: Point[] = [[contour.from[0], contour.from[1]]];
  let cur: Point = contour.from;
  for (let i = 0; i < contour.segments.length; i += 1) {
    const seg = contour.segments[i];
    if (seg.kind === 'line') {
      pts.push([seg.to[0], seg.to[1]]);
    } else if (seg.kind === 'quad') {
      flattenQuad(cur, seg.control, seg.to, tol, 0, pts);
    } else {
      flattenCubic(cur, seg.control1, seg.control2, seg.to, tol, 0, pts);
    }
    cur = seg.to;
  }
  const ring = cleanRing(pts);
  if (ring.length < 3 || Math.abs(signedArea(ring)) < 1e-4) return [];
  return [ring];
}

function pointInRingEvenOdd(p: Point, ring: readonly Point[]): boolean {
  const px = p[0], py = p[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if ((yi > py) !== (yj > py)) {
      const xCross = xi + ((py - yi) * (xj - xi)) / (yj - yi);
      if (px < xCross) inside = !inside;
    }
  }
  return inside;
}

function pointInRingsEvenOdd(p: Point, rings: readonly (readonly Point[])[]): boolean {
  let inside = false;
  for (let i = 0; i < rings.length; i += 1) {
    if (pointInRingEvenOdd(p, rings[i])) inside = !inside;
  }
  return inside;
}

interface RawEdge {
  readonly a: Point;
  readonly b: Point;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly splits: number[];
}

function makeEdge(a: Point, b: Point): RawEdge {
  return {
    a,
    b,
    minX: Math.min(a[0], b[0]),
    maxX: Math.max(a[0], b[0]),
    minY: Math.min(a[1], b[1]),
    maxY: Math.max(a[1], b[1]),
    splits: [0, 1],
  };
}

function collectEdges(rings: readonly (readonly Point[])[], out: RawEdge[]): void {
  for (let r = 0; r < rings.length; r += 1) {
    const ring = rings[r];
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (distSq(a, b) > COORD_EPS * COORD_EPS) out.push(makeEdge(a, b));
    }
  }
}

function intersectEdges(e1: RawEdge, e2: RawEdge): void {
  if (e1.maxX + SNAP_EPS < e2.minX || e2.maxX + SNAP_EPS < e1.minX
    || e1.maxY + SNAP_EPS < e2.minY || e2.maxY + SNAP_EPS < e1.minY) {
    return;
  }
  const ax = e1.b[0] - e1.a[0], ay = e1.b[1] - e1.a[1];
  const bx = e2.b[0] - e2.a[0], by = e2.b[1] - e2.a[1];
  const lenA2 = ax * ax + ay * ay;
  const lenB2 = bx * bx + by * by;
  const cross = ax * by - ay * bx;
  const qpx = e2.a[0] - e1.a[0], qpy = e2.a[1] - e1.a[1];

  if (Math.abs(cross) <= 1e-8 * Math.sqrt(lenA2 * lenB2)) {
    // Parallel: check collinearity via perpendicular distance from e2.a to e1.
    const perp = Math.abs(qpx * ay - qpy * ax) / Math.sqrt(lenA2);
    if (perp > SNAP_EPS) return;
    const t0 = ((e2.a[0] - e1.a[0]) * ax + (e2.a[1] - e1.a[1]) * ay) / lenA2;
    const t1 = ((e2.b[0] - e1.a[0]) * ax + (e2.b[1] - e1.a[1]) * ay) / lenA2;
    if (t0 > COORD_EPS && t0 < 1 - COORD_EPS) e1.splits.push(t0);
    if (t1 > COORD_EPS && t1 < 1 - COORD_EPS) e1.splits.push(t1);
    const u0 = ((e1.a[0] - e2.a[0]) * bx + (e1.a[1] - e2.a[1]) * by) / lenB2;
    const u1 = ((e1.b[0] - e2.a[0]) * bx + (e1.b[1] - e2.a[1]) * by) / lenB2;
    if (u0 > COORD_EPS && u0 < 1 - COORD_EPS) e2.splits.push(u0);
    if (u1 > COORD_EPS && u1 < 1 - COORD_EPS) e2.splits.push(u1);
    return;
  }

  const t = (qpx * by - qpy * bx) / cross;
  const u = (qpx * ay - qpy * ax) / cross;
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    const ct = Math.max(0, Math.min(1, t));
    const cu = Math.max(0, Math.min(1, u));
    if (ct > COORD_EPS && ct < 1 - COORD_EPS) e1.splits.push(ct);
    if (cu > COORD_EPS && cu < 1 - COORD_EPS) e2.splits.push(cu);
  }
}

class VertexPool {
  readonly points: Point[] = [];
  private readonly buckets = new Map<string, number[]>();

  intern(p: Point): number {
    const gx = Math.round(p[0] / SNAP_EPS);
    const gy = Math.round(p[1] / SNAP_EPS);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = this.buckets.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const id = list[i];
          if (distSq(this.points[id], p) <= SNAP_EPS * SNAP_EPS) return id;
        }
      }
    }
    const id = this.points.length;
    this.points.push([p[0], p[1]]);
    const key = `${gx},${gy}`;
    const list = this.buckets.get(key);
    if (list) list.push(id);
    else this.buckets.set(key, [id]);
    return id;
  }
}

function evalBoolean(op: BooleanPathOperation, inA: boolean, inB: boolean): boolean {
  switch (op) {
    case 'unite': return inA || inB;
    case 'intersect': return inA && inB;
    case 'subtract': return inA && !inB;
    case 'exclude': return inA !== inB;
  }
}

function isNearOtherSegment(
  probe: Point,
  edges: readonly (readonly [number, number])[],
  pool: VertexPool,
  skipIdx: number,
  threshold: number,
): boolean {
  for (let i = 0; i < edges.length; i += 1) {
    if (i === skipIdx) continue;
    const [u, v] = edges[i];
    if (pointToSegmentDist(probe, pool.points[u], pool.points[v]) <= threshold) return true;
  }
  return false;
}

function traceBoundaryLoops(
  directedEdges: readonly (readonly [number, number])[],
  pool: VertexPool,
): Point[][] {
  const outgoing = new Map<number, number[]>();
  for (let i = 0; i < directedEdges.length; i += 1) {
    const from = directedEdges[i][0];
    const list = outgoing.get(from);
    if (list) list.push(i);
    else outgoing.set(from, [i]);
  }
  const used = new Uint8Array(directedEdges.length);
  const loops: Point[][] = [];

  for (let startIdx = 0; startIdx < directedEdges.length; startIdx += 1) {
    if (used[startIdx]) continue;
    const loopIds: number[] = [];
    let edgeIdx = startIdx;
    let guard = 0;
    while (edgeIdx >= 0 && !used[edgeIdx] && guard <= directedEdges.length + 1) {
      guard += 1;
      used[edgeIdx] = 1;
      const [u, v] = directedEdges[edgeIdx];
      loopIds.push(u);
      if (v === directedEdges[startIdx][0]) break;
      const candidates = outgoing.get(v);
      if (!candidates || candidates.length === 0) break;
      const pu = pool.points[u];
      const pv = pool.points[v];
      const backAngle = Math.atan2(pu[1] - pv[1], pu[0] - pv[0]);
      let bestIdx = -1;
      let bestTurn = Infinity;
      for (let c = 0; c < candidates.length; c += 1) {
        const cand = candidates[c];
        if (used[cand]) continue;
        const pw = pool.points[directedEdges[cand][1]];
        const outAngle = Math.atan2(pw[1] - pv[1], pw[0] - pv[0]);
        let turn = ((backAngle - outAngle) % TWO_PI + TWO_PI) % TWO_PI;
        if (turn <= 1e-9) turn = TWO_PI;
        if (turn < bestTurn) {
          bestTurn = turn;
          bestIdx = cand;
        }
      }
      edgeIdx = bestIdx;
    }
    if (loopIds.length >= 3) {
      const ring = loopIds.map((id) => pool.points[id]);
      if (Math.abs(signedArea(ring)) >= 1e-3) loops.push(ring);
    }
  }
  return loops;
}

function removeCollinear(ring: readonly Point[]): Point[] {
  let pts = cleanRing(ring);
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const next: Point[] = [];
    for (let i = 0; i < pts.length; i += 1) {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const cur = pts[i];
      const after = pts[(i + 1) % pts.length];
      if (pointToSegmentDist(cur, prev, after) <= 1e-3) {
        changed = true;
        continue;
      }
      next.push(cur);
    }
    pts = next;
  }
  return pts;
}

function rdpOpen(pts: readonly Point[], epsilon: number): Point[] {
  if (pts.length <= 2) return [...pts];
  const a = pts[0];
  const b = pts[pts.length - 1];
  let maxDist = -1;
  let split = 1;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = pointToSegmentDist(pts[i], a, b);
    if (d > maxDist) {
      maxDist = d;
      split = i;
    }
  }
  if (maxDist <= epsilon) return [a, b];
  const left = rdpOpen(pts.slice(0, split + 1), epsilon);
  const right = rdpOpen(pts.slice(split), epsilon);
  return [...left.slice(0, -1), ...right];
}

function fitRingToBudget(ring: readonly Point[], maxSegments: number): Point[] {
  let pts = removeCollinear(ring);
  if (pts.length <= maxSegments) return pts;
  let eps = 0.25;
  while (pts.length > maxSegments && eps <= 64) {
    const mid = Math.floor(pts.length / 2);
    const half1 = rdpOpen(pts.slice(0, mid + 1), eps);
    const half2 = rdpOpen([...pts.slice(mid), pts[0]], eps);
    const merged = cleanRing([...half1.slice(0, -1), ...half2.slice(0, -1)]);
    if (merged.length >= 3) pts = merged;
    eps *= 1.6;
  }
  if (pts.length > maxSegments) {
    const step = pts.length / maxSegments;
    const decimated: Point[] = [];
    for (let i = 0; i < maxSegments; i += 1) {
      decimated.push(pts[Math.floor(i * step)]);
    }
    return cleanRing(decimated);
  }
  return pts;
}

function ringToContour(ring: readonly Point[]): ShapeContour {
  const segments: PathSegment[] = [];
  for (let i = 1; i < ring.length; i += 1) {
    segments.push({ kind: 'line', to: [ring[i][0], ring[i][1]] });
  }
  return {
    from: [ring[0][0], ring[0][1]],
    segments,
    closed: true,
  };
}

function ringTopLeft(ring: readonly Point[]): Point {
  let minX = Infinity, minY = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    if (ring[i][0] < minX) minX = ring[i][0];
    if (ring[i][1] < minY) minY = ring[i][1];
  }
  return [minX, minY];
}

function flattenContourList(contours: readonly ShapeContour[], flatness: number): Point[][] {
  const rings: Point[][] = [];
  for (let i = 0; i < contours.length; i += 1) {
    const flat = flattenContourToPolygons(contours[i], flatness);
    for (let j = 0; j < flat.length; j += 1) rings.push([...flat[j]]);
  }
  return rings;
}

function ringsBooleanOp(
  op: BooleanPathOperation,
  ringsA: readonly (readonly Point[])[],
  ringsB: readonly (readonly Point[])[],
): Point[][] {
  if (ringsA.length === 0 && ringsB.length === 0) return [];
  if (op === 'intersect' && (ringsA.length === 0 || ringsB.length === 0)) return [];
  if (op === 'subtract' && ringsA.length === 0) return [];
  if ((op === 'unite' || op === 'exclude') && ringsA.length === 0) return ringsB.map((r) => [...r]);
  if ((op === 'unite' || op === 'subtract' || op === 'exclude') && ringsB.length === 0) return ringsA.map((r) => [...r]);

  const rawEdges: RawEdge[] = [];
  collectEdges(ringsA, rawEdges);
  collectEdges(ringsB, rawEdges);
  for (let i = 0; i < rawEdges.length; i += 1) {
    for (let j = i + 1; j < rawEdges.length; j += 1) {
      intersectEdges(rawEdges[i], rawEdges[j]);
    }
  }

  const pool = new VertexPool();
  const seenUndirected = new Set<string>();
  const atomicEdges: (readonly [number, number])[] = [];

  for (let i = 0; i < rawEdges.length; i += 1) {
    const edge = rawEdges[i];
    edge.splits.sort((a, b) => a - b);
    let prevT = edge.splits[0];
    for (let s = 1; s < edge.splits.length; s += 1) {
      const nextT = edge.splits[s];
      if (nextT - prevT <= COORD_EPS) continue;
      const p1: Point = [
        edge.a[0] + (edge.b[0] - edge.a[0]) * prevT,
        edge.a[1] + (edge.b[1] - edge.a[1]) * prevT,
      ];
      const p2: Point = [
        edge.a[0] + (edge.b[0] - edge.a[0]) * nextT,
        edge.a[1] + (edge.b[1] - edge.a[1]) * nextT,
      ];
      prevT = nextT;
      const v1 = pool.intern(p1);
      const v2 = pool.intern(p2);
      if (v1 === v2) continue;
      const key = v1 < v2 ? `${v1}:${v2}` : `${v2}:${v1}`;
      if (seenUndirected.has(key)) continue;
      seenUndirected.add(key);
      atomicEdges.push([v1, v2]);
    }
  }

  const directedBoundary: (readonly [number, number])[] = [];
  for (let i = 0; i < atomicEdges.length; i += 1) {
    const [u, v] = atomicEdges[i];
    const p = pool.points[u];
    const q = pool.points[v];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    if (len <= SNAP_EPS) continue;
    const mx = (p[0] + q[0]) * 0.5;
    const my = (p[1] + q[1]) * 0.5;
    const nx = -dy / len;
    const ny = dx / len;
    let delta = Math.max(1e-4, Math.min(1e-2, len * 0.05));
    for (let shrink = 0; shrink < 4; shrink += 1) {
      const lProbe: Point = [mx + nx * delta, my + ny * delta];
      const rProbe: Point = [mx - nx * delta, my - ny * delta];
      if (!isNearOtherSegment(lProbe, atomicEdges, pool, i, delta * 0.25)
        && !isNearOtherSegment(rProbe, atomicEdges, pool, i, delta * 0.25)) {
        break;
      }
      delta *= 0.25;
    }
    const leftPt: Point = [mx + nx * delta, my + ny * delta];
    const rightPt: Point = [mx - nx * delta, my - ny * delta];
    const keepLeft = evalBoolean(op, pointInRingsEvenOdd(leftPt, ringsA), pointInRingsEvenOdd(leftPt, ringsB));
    const keepRight = evalBoolean(op, pointInRingsEvenOdd(rightPt, ringsA), pointInRingsEvenOdd(rightPt, ringsB));
    if (keepLeft && !keepRight) directedBoundary.push([u, v]);
    else if (!keepLeft && keepRight) directedBoundary.push([v, u]);
  }

  return traceBoundaryLoops(directedBoundary, pool);
}

function finalizeRingsToContours(rings: readonly (readonly Point[])[], maxSegmentsPerContour: number): ShapeContour[] {
  const limit = Math.max(8, Math.min(MAX_CONTOUR_SEGMENTS, Math.floor(maxSegmentsPerContour)));
  const cleaned = rings
    .map((ring) => fitRingToBudget(ring, limit))
    .filter((ring) => ring.length >= 3 && Math.abs(signedArea(ring)) >= 1e-3);

  cleaned.sort((a, b) => {
    const areaDiff = Math.abs(signedArea(b)) - Math.abs(signedArea(a));
    if (Math.abs(areaDiff) > 1e-3) return areaDiff;
    const ta = ringTopLeft(a);
    const tb = ringTopLeft(b);
    return ta[1] - tb[1] || ta[0] - tb[0];
  });

  const capped = cleaned.slice(0, MAX_SHAPE_CONTOURS);
  let budgetLeft = MAX_TOTAL_SEGMENTS;
  const out: ShapeContour[] = [];
  for (let i = 0; i < capped.length; i += 1) {
    const remainingContours = capped.length - i;
    const perLimit = Math.min(limit, Math.max(4, Math.floor(budgetLeft / remainingContours)));
    const fitted = capped[i].length > perLimit ? fitRingToBudget(capped[i], perLimit) : capped[i];
    if (fitted.length < 3 || fitted.length - 1 > budgetLeft) continue;
    budgetLeft -= fitted.length - 1;
    out.push(ringToContour(fitted));
  }
  return out;
}

/**
 * Computes a deterministic planar 2D boolean CSG operation (`unite`, `intersect`, `subtract`, `exclude`)
 * between two sets of closed `ShapeContour`s, producing core-valid closed `ShapeContour[]` (for `evenodd` fill).
 */
export function booleanPathOp(
  op: BooleanPathOperation,
  contoursA: readonly ShapeContour[],
  contoursB: readonly ShapeContour[],
  options?: BooleanPathOptions,
): ShapeContour[] {
  const flatness = options?.flatness ?? DEFAULT_FLATNESS;
  const maxSegs = options?.maxSegmentsPerContour ?? MAX_CONTOUR_SEGMENTS;
  const ringsA = flattenContourList(contoursA, flatness);
  const ringsB = flattenContourList(contoursB, flatness);
  const resultRings = ringsBooleanOp(op, ringsA, ringsB);
  return finalizeRingsToContours(resultRings, maxSegs);
}

/** Folds 2+ contour sets left-to-right under a single 2D boolean path operation. */
export function booleanCombineContourSets(
  op: BooleanPathOperation,
  sets: readonly (readonly ShapeContour[])[],
  options?: BooleanPathOptions,
): ShapeContour[] {
  if (sets.length === 0) return [];
  const flatness = options?.flatness ?? DEFAULT_FLATNESS;
  const maxSegs = options?.maxSegmentsPerContour ?? MAX_CONTOUR_SEGMENTS;
  let acc = flattenContourList(sets[0], flatness);
  for (let i = 1; i < sets.length; i += 1) {
    const next = flattenContourList(sets[i], flatness);
    acc = ringsBooleanOp(op, acc, next);
  }
  return finalizeRingsToContours(acc, maxSegs);
}

/**
 * Splits a multi-contour compound path into independent shape contour groups:
 * - If 2+ top-level outer contours exist, pairs each outer contour with its direct holes.
 * - If 1 outer contour contains holes (e.g. a single donut), breaks all contours apart individually.
 */
export function breakApartPathContours(contours: readonly ShapeContour[]): ShapeContour[][] {
  if (contours.length === 0) return [];
  if (contours.length === 1) return [[contours[0]]];

  const items = contours.map((contour, index) => {
    const rings = flattenContourToPolygons(contour, DEFAULT_FLATNESS);
    const ring = rings[0] ?? [contour.from];
    return { contour, index, ring, area: Math.abs(signedArea(ring)), sample: ring[0] };
  });

  const parentOf = new Array<number>(items.length).fill(-1);
  const depthOf = new Array<number>(items.length).fill(0);

  for (let i = 0; i < items.length; i += 1) {
    let bestParent = -1;
    let bestArea = Infinity;
    let depth = 0;
    for (let j = 0; j < items.length; j += 1) {
      if (i === j || items[j].ring.length < 3) continue;
      if (items[j].area > items[i].area + 1e-4 && pointInRingEvenOdd(items[i].sample, items[j].ring)) {
        depth += 1;
        if (items[j].area < bestArea) {
          bestArea = items[j].area;
          bestParent = j;
        }
      }
    }
    parentOf[i] = bestParent;
    depthOf[i] = depth;
  }

  const outers = items.filter((_, i) => depthOf[i] % 2 === 0);
  if (outers.length <= 1) {
    return contours.map((c) => [c]);
  }

  const groups = new Map<number, ShapeContour[]>();
  for (const outer of outers) groups.set(outer.index, [outer.contour]);
  for (let i = 0; i < items.length; i += 1) {
    if (depthOf[i] % 2 === 1) {
      const parent = parentOf[i];
      const bucket = parent >= 0 ? groups.get(parent) : undefined;
      if (bucket) bucket.push(items[i].contour);
      else groups.set(i, [items[i].contour]);
    }
  }
  return [...groups.values()];
}
