import type { Point } from '@canvexa/core';

export type RecognizedShapeKind =
  | 'circle'
  | 'ellipse'
  | 'rounded-rect'
  | 'diamond'
  | 'triangle'
  | 'pentagon'
  | 'hexagon'
  | 'star'
  | 'cloud'
  | 'heart';

export type RecognizedDrawnShape =
  | { readonly kind: 'line'; readonly from: Point; readonly to: Point }
  | { readonly kind: 'arrow'; readonly from: Point; readonly to: Point }
  | { readonly kind: 'polyline-90'; readonly points: readonly [Point, Point, Point] }
  | {
    readonly kind: 'arc';
    readonly from: Point;
    readonly control: Point;
    readonly to: Point;
    readonly center: Point;
    readonly radius: number;
    readonly startAngle: number;
    readonly endAngle: number;
  }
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
    const curr = pts[i];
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

function simplifyClosedCorners(pts: readonly Point[], epsilon: number, minTurnDeg = 24): Point[] {
  if (pts.length < 4) return [...pts];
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
    if (turnDeg >= minTurnDeg) {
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

function isConvexPolygon(vertices: readonly Point[]): boolean {
  if (vertices.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const c = vertices[(i + 2) % vertices.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) <= 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return sign !== 0;
}

/** Detects a hand-drawn single-stroke arrow (straight shaft + compact backward V-tip barb(s)). */
function detectArrow(world: readonly Point[], diag: number): RecognizedDrawnShape | null {
  if (world.length < 5) return null;
  const first = world[0];
  const last = world[world.length - 1];

  let tipIdx = 0;
  let maxTipDist = 0;
  for (let i = 2; i < world.length - 1; i += 1) {
    const d = dist(first, world[i]);
    if (d > maxTipDist) {
      maxTipDist = d;
      tipIdx = i;
    }
  }
  if (tipIdx < 2 || tipIdx >= world.length - 1) return null;
  if (maxTipDist < Math.max(MIN_EXTENT_DP, diag * 0.62)) return null;
  if (dist(first, last) < maxTipDist * 0.35) return null;

  const tip = world[tipIdx];
  const shaft = world.slice(0, tipIdx + 1);
  const shaftLen = pathLength(shaft);
  if (shaftLen / maxTipDist > 1.15) return null;

  let maxShaftDev = 0;
  for (let i = 1; i < shaft.length - 1; i += 1) {
    const dev = pointToSegmentDist(shaft[i], first, tip);
    if (dev > maxShaftDev) maxShaftDev = dev;
  }
  if (maxShaftDev / maxTipDist > 0.09) return null;

  const tail = world.slice(tipIdx);
  const tailLen = pathLength(tail);
  if (tailLen < maxTipDist * 0.12 || tailLen > maxTipDist * 1.45) return null;

  const ux = (tip[0] - first[0]) / maxTipDist;
  const uy = (tip[1] - first[1]) / maxTipDist;
  let maxBackProj = 0;
  let maxPerp = 0;
  for (let i = 1; i < tail.length; i += 1) {
    const dx = tail[i][0] - tip[0];
    const dy = tail[i][1] - tip[1];
    const dTip = Math.hypot(dx, dy);
    if (dTip > maxTipDist * 0.56) return null;
    const back = -(dx * ux + dy * uy);
    const perp = Math.abs(dx * -uy + dy * ux);
    if (back > maxBackProj) maxBackProj = back;
    if (perp > maxPerp) maxPerp = perp;
  }

  if (maxBackProj < maxTipDist * 0.08 || maxPerp < maxTipDist * 0.06) return null;
  if (maxPerp > maxTipDist * 0.48) return null;

  return { kind: 'arrow', from: first, to: tip };
}

/** Detects an open L-shaped 90-degree two-segment polyline bend. */
function detectPolyline90(world: readonly Point[], diag: number, totalLen: number): RecognizedDrawnShape | null {
  if (world.length < 3) return null;
  const simplified = douglasPeucker(world, diag * 0.075);
  if (simplified.length !== 3) return null;
  const [p0, corner, p2] = simplified;
  const leg1 = dist(p0, corner);
  const leg2 = dist(corner, p2);
  if (leg1 < Math.max(18, diag * 0.22) || leg2 < Math.max(18, diag * 0.22)) return null;

  const v1x = corner[0] - p0[0];
  const v1y = corner[1] - p0[1];
  const v2x = p2[0] - corner[0];
  const v2y = p2[1] - corner[1];
  const cosAngle = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (leg1 * leg2)));
  const turnDeg = (Math.acos(cosAngle) * 180) / Math.PI;
  if (turnDeg < 62 || turnDeg > 118) return null;

  if (totalLen / (leg1 + leg2) > 1.16) return null;

  let errSum = 0;
  for (const p of world) {
    errSum += Math.min(pointToSegmentDist(p, p0, corner), pointToSegmentDist(p, corner, p2));
  }
  if (errSum / world.length > diag * 0.055) return null;

  return { kind: 'polyline-90', points: [p0, corner, p2] };
}

/** Algebraic Kasa least-squares circle fit for open circular arc recognition. */
function fitCircleKasa(pts: readonly Point[]): { cx: number; cy: number; r: number } | null {
  const n = pts.length;
  if (n < 5) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;

  let suu = 0;
  let suv = 0;
  let svv = 0;
  let suuu = 0;
  let svvv = 0;
  let suvv = 0;
  let svuu = 0;

  for (const [x, y] of pts) {
    const u = x - mx;
    const v = y - my;
    const uu = u * u;
    const vv = v * v;
    suu += uu;
    suv += u * v;
    svv += vv;
    suuu += uu * u;
    svvv += vv * v;
    suvv += u * vv;
    svuu += v * uu;
  }

  const det = suu * svv - suv * suv;
  if (Math.abs(det) <= 1e-6) return null;
  const rhs1 = 0.5 * (suuu + suvv);
  const rhs2 = 0.5 * (svvv + svuu);
  const uc = (rhs1 * svv - rhs2 * suv) / det;
  const vc = (suu * rhs2 - suv * rhs1) / det;
  const r = Math.sqrt(Math.max(0, uc * uc + vc * vc + (suu + svv) / n));
  if (!Number.isFinite(r) || r < 14 || r > 5000) return null;
  return { cx: mx + uc, cy: my + vc, r };
}

function normalizeDeltaAngle(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Detects a smooth open circular arc (rejecting S-curves, wavy squiggles, and sharp bends). */
function detectArc(world: readonly Point[], totalLen: number): RecognizedDrawnShape | null {
  if (world.length < 6) return null;
  const first = world[0];
  const last = world[world.length - 1];
  const chord = dist(first, last);
  if (chord < MIN_EXTENT_DP * 0.75) return null;

  let maxDev = 0;
  for (let i = 1; i < world.length - 1; i += 1) {
    const d = pointToSegmentDist(world[i], first, last);
    if (d > maxDev) maxDev = d;
  }
  if (maxDev / chord < 0.1) return null;

  const sampled = resamplePolyline(world, 32);
  const fit = fitCircleKasa(sampled);
  if (!fit) return null;

  let radErrSum = 0;
  let netSweep = 0;
  let absSweep = 0;
  let prevAngle = Math.atan2(sampled[0][1] - fit.cy, sampled[0][0] - fit.cx);
  const startAngle = prevAngle;

  for (let i = 0; i < sampled.length; i += 1) {
    const [x, y] = sampled[i];
    const r = Math.hypot(x - fit.cx, y - fit.cy);
    radErrSum += Math.abs(r - fit.r);
    if (i > 0) {
      const ang = Math.atan2(y - fit.cy, x - fit.cx);
      const da = normalizeDeltaAngle(ang - prevAngle);
      netSweep += da;
      absSweep += Math.abs(da);
      prevAngle = ang;
    }
  }

  const radErr = radErrSum / (sampled.length * fit.r);
  if (radErr > 0.1) return null;
  if (absSweep <= 1e-6 || Math.abs(netSweep) / absSweep < 0.92) return null;

  const sweepDeg = (Math.abs(netSweep) * 180) / Math.PI;
  if (sweepDeg < 38 || sweepDeg > 285) return null;

  const idealLen = fit.r * Math.abs(netSweep);
  if (totalLen < idealLen * 0.85 || totalLen > idealLen * 1.18) return null;

  const midAngle = startAngle + netSweep * 0.5;
  const midPt: Point = [fit.cx + fit.r * Math.cos(midAngle), fit.cy + fit.r * Math.sin(midAngle)];
  const control: Point = [
    2 * midPt[0] - 0.5 * (first[0] + last[0]),
    2 * midPt[1] - 0.5 * (first[1] + last[1]),
  ];

  return {
    kind: 'arc',
    from: first,
    control,
    to: last,
    center: [fit.cx, fit.cy],
    radius: fit.r,
    startAngle,
    endAngle: startAngle + netSweep,
  };
}

/** Computes cyclic radial peak/valley extrema on a closed resampled contour. */
function analyzeRadialExtrema(sampled: readonly Point[], cx: number, cy: number): {
  readonly peaks: number[];
  readonly valleys: number[];
  readonly radii: number[];
} {
  const n = sampled.length;
  const raw = sampled.map(([x, y]) => Math.hypot(x - cx, y - cy));
  const smoothed = raw.map((_, i) => (
    raw[(i - 1 + n) % n] * 0.25 + raw[i] * 0.5 + raw[(i + 1) % n] * 0.25
  ));

  const peaks: number[] = [];
  const valleys: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = smoothed[(i - 1 + n) % n];
    const curr = smoothed[i];
    const next = smoothed[(i + 1) % n];
    if (curr > prev && curr >= next) peaks.push(i);
    if (curr < prev && curr <= next) valleys.push(i);
  }
  return { peaks, valleys, radii: smoothed };
}

/** Counts distinct concave inward cusp clusters along a closed loop. */
function countConcaveCusps(sampled: readonly Point[], orientationSign: number): {
  readonly cuspCount: number;
  readonly cuspIndices: number[];
} {
  const n = sampled.length;
  const step = 2;
  const concaveMask: boolean[] = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i += 1) {
    const prev = sampled[(i - step + n) % n];
    const curr = sampled[i];
    const next = sampled[(i + step) % n];
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 <= 1e-6 || l2 <= 1e-6) continue;
    const cross = v1x * v2y - v1y * v2x;
    const dot = v1x * v2x + v1y * v2y;
    const turnDeg = (Math.atan2(Math.abs(cross), dot) * 180) / Math.PI;
    if (cross * orientationSign < 0 && turnDeg >= 16) {
      concaveMask[i] = true;
    }
  }

  const clusters: number[] = [];
  let i = 0;
  while (i < n) {
    if (!concaveMask[i]) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < n && concaveMask[i]) i += 1;
    clusters.push(Math.floor((start + i - 1) * 0.5));
  }
  // Merge wrap-around cluster if both index 0 and n-1 are concave.
  if (clusters.length >= 2 && concaveMask[0] && concaveMask[n - 1]) {
    clusters.pop();
  }
  return { cuspCount: clusters.length, cuspIndices: clusters };
}

/** Detects a 5-point star via alternating radial peaks and deep valleys. */
function isFivePointStar(
  sampled: readonly Point[],
  cx: number,
  cy: number,
  normArea: number,
): boolean {
  if (normArea < 0.22 || normArea > 0.62) return false;
  const { peaks, valleys, radii } = analyzeRadialExtrema(sampled, cx, cy);
  if (peaks.length < 5 || peaks.length > 6 || valleys.length < 5 || valleys.length > 6) return false;

  const meanR = radii.reduce((acc, v) => acc + v, 0) / radii.length;
  const prominentPeaks = peaks.filter((idx) => radii[idx] > meanR * 1.12);
  const prominentValleys = valleys.filter((idx) => radii[idx] < meanR * 0.88);
  if (prominentPeaks.length !== 5 || prominentValleys.length !== 5) return false;

  const meanPeak = prominentPeaks.reduce((acc, idx) => acc + radii[idx], 0) / 5;
  const meanValley = prominentValleys.reduce((acc, idx) => acc + radii[idx], 0) / 5;
  if (meanPeak <= 1e-6) return false;

  const valleyRatio = meanValley / meanPeak;
  if (valleyRatio < 0.24 || valleyRatio > 0.68) return false;

  const peakAngles = prominentPeaks
    .map((idx) => Math.atan2(sampled[idx][1] - cy, sampled[idx][0] - cx))
    .sort((a, b) => a - b);
  for (let i = 0; i < 5; i += 1) {
    const next = i === 4 ? peakAngles[0] + Math.PI * 2 : peakAngles[i + 1];
    const gapDeg = ((next - peakAngles[i]) * 180) / Math.PI;
    if (gapDeg < 42 || gapDeg > 105) return false;
  }
  return true;
}

/** Detects a heart silhouette: top-center concave dip flanked by two upper lobes + pointed bottom tip. */
function isHeartShape(
  sampled: readonly Point[],
  minX: number,
  minY: number,
  width: number,
  height: number,
  normArea: number,
  cuspCount: number,
): boolean {
  if (normArea < 0.48 || normArea > 0.84) return false;
  const aspect = width / height;
  if (aspect < 0.68 || aspect > 1.55) return false;
  if (cuspCount < 1 || cuspCount > 2) return false;

  let leftTopMinY = 1;
  let rightTopMinY = 1;
  let centerTopMinY = 1;
  let bottomMinX = 1;
  let bottomMaxX = 0;
  let bottomCount = 0;
  let upperMinX = 1;
  let upperMaxX = 0;
  let upperCount = 0;

  for (const [x, y] of sampled) {
    const nx = (x - minX) / width;
    const ny = (y - minY) / height;
    if (ny < 0.48) {
      if (nx < 0.42 && ny < leftTopMinY) leftTopMinY = ny;
      if (nx > 0.58 && ny < rightTopMinY) rightTopMinY = ny;
      if (nx >= 0.44 && nx <= 0.56 && ny < centerTopMinY) centerTopMinY = ny;
    }
    if (ny >= 0.14 && ny <= 0.48) {
      if (nx < upperMinX) upperMinX = nx;
      if (nx > upperMaxX) upperMaxX = nx;
      upperCount += 1;
    }
    if (ny >= 0.82) {
      if (nx < bottomMinX) bottomMinX = nx;
      if (nx > bottomMaxX) bottomMaxX = nx;
      bottomCount += 1;
    }
  }

  if (bottomCount === 0 || upperCount === 0) return false;
  const cleftDip = centerTopMinY - Math.max(leftTopMinY, rightTopMinY);
  if (cleftDip < 0.065) return false;

  const upperSpan = upperMaxX - upperMinX;
  const bottomSpan = bottomMaxX - bottomMinX;
  if (upperSpan < 0.72 || bottomSpan > 0.42) return false;

  const bottomCenter = (bottomMinX + bottomMaxX) * 0.5;
  return bottomCenter >= 0.34 && bottomCenter <= 0.66;
}

/** Detects a lobed cloud contour via concave inward cusps between convex puffs (both scalloped & cumulus). */
function isCloudShape(
  sampled: readonly Point[],
  minX: number,
  minY: number,
  width: number,
  height: number,
  normArea: number,
  cuspCount: number,
  ellipseErr: number,
): boolean {
  if (cuspCount < 2 || cuspCount > 12) return false;
  if (normArea < 0.52 || normArea > 0.88) return false;
  if (ellipseErr < 0.04) return false;
  const aspect = width / height;
  if (aspect < 0.72 || aspect > 2.8) return false;

  const cx = minX + width * 0.5;
  const cy = minY + height * 0.5;
  const { peaks, valleys, radii } = analyzeRadialExtrema(sampled, cx, cy);
  if (cuspCount >= 3) {
    if (peaks.length < 4 || valleys.length < 3) return false;
    const meanPeak = peaks.reduce((acc, idx) => acc + radii[idx], 0) / peaks.length;
    const meanValley = valleys.reduce((acc, idx) => acc + radii[idx], 0) / valleys.length;
    if (meanPeak <= 1e-6) return false;
    const valleyRatio = meanValley / meanPeak;
    return valleyRatio >= 0.54 && valleyRatio <= 0.96;
  }

  // Classic flat-bottom cumulus cloud: 2 upper shoulder cusps + wide bottom base (>= 0.48 width).
  let bottomMinX = 1;
  let bottomMaxX = 0;
  let bottomCount = 0;
  for (const [x, y] of sampled) {
    const ny = (y - minY) / height;
    if (ny >= 0.8) {
      const nx = (x - minX) / width;
      if (nx < bottomMinX) bottomMinX = nx;
      if (nx > bottomMaxX) bottomMaxX = nx;
      bottomCount += 1;
    }
  }
  return bottomCount >= 3 && bottomMaxX - bottomMinX >= 0.48 && peaks.length >= 3;
}

/**
 * Recognizes 13 clean geometric families (`line`, `arrow`, `polyline-90`, `arc`, `circle`,
 * `ellipse`, `rounded-rect`, `diamond`, `triangle`, `pentagon`, `hexagon`, `star`, `cloud`,
 * `heart`) from a hand-drawn polyline. Returns `null` for tiny strokes or random scribbles.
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

  // 1. Straight line check.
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

  // 2. Single-stroke arrow check (shaft + compact backward barb(s) near tip).
  const arrow = detectArrow(world, diag);
  if (arrow) return arrow;

  const closeDist = dist(first, last);
  const isClosed = world.length >= 8
    && width >= MIN_EXTENT_DP
    && height >= MIN_EXTENT_DP
    && closeDist <= Math.max(28, diag * 0.32);

  // 3. Open-stroke primitives: 90-degree L-bend polyline and smooth circular arc.
  if (!isClosed) {
    const bend = detectPolyline90(world, diag, totalLen);
    if (bend) return bend;
    return detectArc(world, totalLen);
  }

  // 4. Closed-loop sanity checks (reject multi-loop spirals and self-intersecting figure-8s).
  const bboxPerimeter = 2 * (width + height);
  if (totalLen < bboxPerimeter * 0.55 || totalLen > bboxPerimeter * 2.15) return null;

  const closedLoop: Point[] = closeDist > 1 ? [...world, first] : world;
  const sampled = resamplePolyline(closedLoop, RESAMPLE_COUNT).slice(0, RESAMPLE_COUNT - 1);

  const signedArea = signedPolygonArea(sampled);
  const area = Math.abs(signedArea);
  const bboxArea = width * height;
  const normArea = area / bboxArea;
  if (normArea < 0.24) return null;

  const cx = minX + width * 0.5;
  const cy = minY + height * 0.5;
  const rx = width * 0.5;
  const ry = height * 0.5;

  // Verify single revolution around centroid (rejects multi-turn spirals and figure-8s).
  let winding = 0;
  let prevAng = Math.atan2(sampled[0][1] - cy, sampled[0][0] - cx);
  for (let i = 1; i <= sampled.length; i += 1) {
    const p = sampled[i % sampled.length];
    const ang = Math.atan2(p[1] - cy, p[0] - cx);
    winding += normalizeDeltaAngle(ang - prevAng);
    prevAng = ang;
  }
  const turns = Math.abs(winding) / (Math.PI * 2);
  if (turns < 0.72 || turns > 1.28) return null;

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

  const orientationSign = signedArea >= 0 ? 1 : -1;
  const { cuspCount } = countConcaveCusps(sampled, orientationSign);

  const shapeBox = { x: minX, y: minY, width, height };

  // 5. Distinctive non-convex silhouettes: Star, Heart, Cloud.
  if (isFivePointStar(sampled, cx, cy, normArea)) {
    return { kind: 'shape', shapeKind: 'star', ...shapeBox };
  }
  if (isHeartShape(sampled, minX, minY, width, height, normArea, cuspCount)) {
    return { kind: 'shape', shapeKind: 'heart', ...shapeBox };
  }
  if (isCloudShape(sampled, minX, minY, width, height, normArea, cuspCount, ellipseErr)) {
    return { kind: 'shape', shapeKind: 'cloud', ...shapeBox };
  }

  // 6. Convex polygons & Circle/Ellipse classification.
  const cornersCoarse = simplifyClosedCorners(sampled, diag * 0.065, 26);
  const cornersFine = simplifyClosedCorners(sampled, diag * 0.042, 22);

  const triangleErr = cornersCoarse.length === 3
    ? meanDistToClosedPolygon(sampled, cornersCoarse) / (diag * 0.5)
    : Infinity;
  const pentagonErr = cornersFine.length === 5 && isConvexPolygon(cornersFine)
    ? meanDistToClosedPolygon(sampled, cornersFine) / (diag * 0.5)
    : Infinity;
  const hexagonErr = cornersFine.length === 6 && isConvexPolygon(cornersFine)
    ? meanDistToClosedPolygon(sampled, cornersFine) / (diag * 0.5)
    : Infinity;

  let bestShape: RecognizedShapeKind | null = null;
  let bestErr = 0.16;

  if (cornersCoarse.length === 3 && normArea >= 0.34 && normArea <= 0.65 && triangleErr < 0.12) {
    bestShape = 'triangle';
    bestErr = triangleErr;
  }

  if (pentagonErr < 0.085 && normArea >= 0.56 && normArea <= 0.84 && pentagonErr < ellipseErr * 0.9 && pentagonErr < bestErr) {
    bestShape = 'pentagon';
    bestErr = pentagonErr;
  }

  if (hexagonErr < 0.085 && normArea >= 0.62 && normArea <= 0.88 && hexagonErr < ellipseErr * 0.9 && hexagonErr < bestErr) {
    bestShape = 'hexagon';
    bestErr = hexagonErr;
  }

  if (radialCV < 0.22 && normArea >= 0.62 && normArea <= 0.92 && ellipseErr < bestErr && ellipseErr < 0.12) {
    const aspect = width / height;
    bestShape = aspect >= 0.82 && aspect <= 1.22 ? 'circle' : 'ellipse';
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
    ...shapeBox,
  };
}
