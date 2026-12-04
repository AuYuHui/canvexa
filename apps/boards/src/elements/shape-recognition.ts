import type { Point } from '@canvexa/core';

export type RecognizedShapeKind = 'ellipse' | 'rounded-rect' | 'diamond' | 'triangle';

export type RecognizedDrawnShape =
  | { readonly kind: 'line'; readonly from: Point; readonly to: Point }
  | {
    readonly kind: 'shape';
    readonly shapeKind: RecognizedShapeKind;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };

const MIN_EXTENT_DP = 24;
const RESAMPLE_COUNT = 64;

function dist(a: Point, b: Point): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function pathLength(pts: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += dist(pts[i - 1], pts[i]);
  }
  return total;
}

function resamplePolyline(pts: readonly Point[], count: number): Point[] {
  const total = pathLength(pts);
  if (total <= 1e-6 || pts.length < 2) return [...pts];
  const step = total / (count - 1);
  const out: Point[] = [pts[0]];
  let accum = 0;
  let prev = pts[0];

  for (let i = 1; i < pts.length; i += 1) {
    let curr = pts[i];
    let segLen = dist(prev, curr);
    while (accum + segLen >= step && out.length < count) {
      const remain = step - accum;
      const ratio = segLen > 1e-9 ? remain / segLen : 0;
      const next: Point = [prev[0] + (curr[0] - prev[0]) * ratio, prev[1] + (curr[1] - prev[1]) * ratio];
      out.push(next);
      prev = next;
      segLen = dist(prev, curr);
      accum = 0;
    }
    accum += segLen;
    prev = curr;
  }

  while (out.length < count) {
    out.push(pts[pts.length - 1]);
  }
  return out;
}

function signedPolygonArea(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function douglasPeucker(pts: readonly Point[], epsilon: number): Point[] {
  if (pts.length <= 2) return [...pts];
  let maxDist = -1;
  let index = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = douglasPeucker(pts.slice(0, index + 1), epsilon);
    const right = douglasPeucker(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function simplifyClosedCorners(pts: readonly Point[], epsilon: number): Point[] {
  if (pts.length < 4) return [...pts];
  // Rotate start to the point farthest from the centroid so seam doesn't split an edge.
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p[0];
    cy += p[1];
  }
  cx /= pts.length;
  cy /= pts.length;

  let startIdx = 0;
  let maxR = -1;
  for (let i = 0; i < pts.length; i += 1) {
    const r = Math.hypot(pts[i][0] - cx, pts[i][1] - cy);
    if (r > maxR) {
      maxR = r;
      startIdx = i;
    }
  }

  const rotated: Point[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    rotated.push(pts[(startIdx + i) % pts.length]);
  }
  rotated.push(rotated[0]);

  const raw = douglasPeucker(rotated, epsilon);
  const vertices = raw.length > 1 ? raw.slice(0, -1) : raw;

  // Merge nearly collinear consecutive edges (turn < 26 deg).
  const merged: Point[] = [];
  for (let i = 0; i < vertices.length; i += 1) {
    const prev = vertices[(i - 1 + vertices.length) % vertices.length];
    const curr = vertices[i];
    const next = vertices[(i + 1) % vertices.length];
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 <= 1e-6 || l2 <= 1e-6) continue;
    const cosAngle = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    const turnDeg = (Math.acos(cosAngle) * 180) / Math.PI;
    if (turnDeg >= 26) {
      merged.push(curr);
    }
  }
  return merged;
}

function meanDistToClosedPolygon(pts: readonly Point[], vertices: readonly Point[]): number {
  if (vertices.length < 3 || pts.length === 0) return Infinity;
  let sum = 0;
  for (const p of pts) {
    let best = Infinity;
    for (let i = 0; i < vertices.length; i += 1) {
      const d = pointToSegmentDist(p, vertices[i], vertices[(i + 1) % vertices.length]);
      if (d < best) best = d;
    }
    sum += best;
  }
  return sum / pts.length;
}

/**
 * Recognizes a crisp geometric primitive (line, ellipse, rounded-rect, diamond, triangle)
 * from a hand-drawn polyline. Returns `null` for freehand squiggles or ambiguous strokes.
 */
export function recognizeDrawnShape(
  points: readonly Point[],
  origin: Point = [0, 0],
): RecognizedDrawnShape | null {
  if (points.length < 2) return null;

  const [ox, oy] = origin;
  const world: Point[] = points.map(([x, y]) => [x + ox, y + oy]);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of world) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (Math.max(width, height) < MIN_EXTENT_DP || diag < MIN_EXTENT_DP) return null;

  const totalLen = pathLength(world);
  if (totalLen < MIN_EXTENT_DP) return null;

  const first = world[0];
  const last = world[world.length - 1];
  const chordLen = dist(first, last);

  // 1. Straight line check: open stroke with < 8% perpendicular deviation from chord.
  if (chordLen >= MIN_EXTENT_DP && totalLen / chordLen <= 1.15) {
    let maxDev = 0;
    for (let i = 1; i < world.length - 1; i += 1) {
      const dev = pointToSegmentDist(world[i], first, last);
      if (dev > maxDev) maxDev = dev;
    }
    if (maxDev / chordLen < 0.08) {
      return { kind: 'line', from: first, to: last };
    }
  }

  // 2. Closed-loop 2D shape checks require >= 8 samples and a 2D bounding box >= 24dp.
  if (world.length < 8 || width < MIN_EXTENT_DP || height < MIN_EXTENT_DP) return null;

  const closeDist = dist(first, last);
  if (closeDist > Math.max(28, diag * 0.32)) return null;

  // Reject messy multi-loop scribbles or undershot arcs.
  const bboxPerimeter = 2 * (width + height);
  if (totalLen < bboxPerimeter * 0.55 || totalLen > bboxPerimeter * 1.45) return null;

  const closedLoop: Point[] = closeDist > 1 ? [...world, first] : world;
  const sampled = resamplePolyline(closedLoop, RESAMPLE_COUNT).slice(0, RESAMPLE_COUNT - 1);

  const area = Math.abs(signedPolygonArea(sampled));
  const bboxArea = width * height;
  const normArea = area / bboxArea;
  // Self-intersecting figure-8s or erratic zigzags collapse signed area well below 0.32.
  if (normArea < 0.32) return null;

  const cx = minX + width * 0.5;
  const cy = minY + height * 0.5;
  const rx = width * 0.5;
  const ry = height * 0.5;

  // Evaluate normalized boundary fit errors in [-1, 1]^2 unit space.
  let ellipseErrSum = 0;
  let rectErrSum = 0;
  let diamondErrSum = 0;
  const radii: number[] = [];

  for (const [x, y] of sampled) {
    const u = (x - cx) / rx;
    const v = (y - cy) / ry;
    const r = Math.hypot(u, v);
    radii.push(r);
    ellipseErrSum += Math.abs(r - 1);
    rectErrSum += Math.abs(Math.max(Math.abs(u), Math.abs(v)) - 1);
    diamondErrSum += Math.abs(Math.abs(u) + Math.abs(v) - 1);
  }

  const n = sampled.length;
  const ellipseErr = ellipseErrSum / n;
  const rectErr = rectErrSum / n;
  const diamondErr = diamondErrSum / n;

  const meanR = radii.reduce((acc, value) => acc + value, 0) / n;
  const varianceR = radii.reduce((acc, value) => acc + (value - meanR) * (value - meanR), 0) / n;
  const radialCV = meanR > 1e-6 ? Math.sqrt(varianceR) / meanR : 1;

  // Detect dominant corners via cyclic Douglas-Peucker simplification.
  const corners = simplifyClosedCorners(sampled, diag * 0.065);
  const triangleErr = corners.length === 3
    ? meanDistToClosedPolygon(sampled, corners) / (diag * 0.5)
    : Infinity;

  let bestShape: RecognizedShapeKind | null = null;
  let bestErr = 0.16;

  if (corners.length === 3 && normArea >= 0.34 && normArea <= 0.65 && triangleErr < 0.12) {
    bestShape = 'triangle';
    bestErr = triangleErr;
  }

  if (radialCV < 0.22 && normArea >= 0.62 && normArea <= 0.92 && ellipseErr < bestErr && ellipseErr < 0.12) {
    bestShape = 'ellipse';
    bestErr = ellipseErr;
  }

  if (normArea >= 0.72 && rectErr < bestErr && rectErr < 0.14) {
    bestShape = 'rounded-rect';
    bestErr = rectErr;
  }

  if (normArea >= 0.38 && normArea <= 0.64 && diamondErr < bestErr && diamondErr < 0.14) {
    bestShape = 'diamond';
  }

  if (!bestShape) return null;

  return {
    kind: 'shape',
    shapeKind: bestShape,
    x: minX,
    y: minY,
    width,
    height,
  };
}
