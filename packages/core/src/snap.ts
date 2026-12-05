import type { Point, Rect } from './types.js';

export interface SnapEdges {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

export interface CanvasSnap {
  readonly edges: SnapEdges;
  readonly gridSpacing?: number;
  readonly smart?: readonly [SmartSnapAxis, SmartSnapAxis];
}

export interface SnapOptions {
  readonly edges?: boolean;
  readonly centers?: boolean;
  readonly spacing?: boolean;
  readonly sizes?: boolean;
  readonly grid?: boolean;
}

export interface SnapMatch {
  readonly position: number;
  readonly correction: number;
}

interface SnapTargets {
  readonly positions: readonly number[];
  readonly bounds: readonly Rect[];
}

interface SmartSnapAxis {
  readonly starts: SnapTargets;
  readonly centers: SnapTargets;
  readonly ends: SnapTargets;
}

export interface SnapGuideSegment {
  readonly kind: 'alignment' | 'spacing' | 'size';
  readonly start: Point;
  readonly end: Point;
  readonly distance?: number;
}

export const SNAP_TOLERANCE_DP = 6;

/** Index the two outer edges on each axis once, before sampling a gesture. */
export function createSnapEdges(bounds: readonly Rect[]): SnapEdges {
  'worklet';
  const x = new Set<number>();
  const y = new Set<number>();
  for (const [left, top, width, height] of bounds) {
    x.add(left);
    x.add(left + width);
    y.add(top);
    y.add(top + height);
  }
  return { x: [...x].sort((a, b) => a - b), y: [...y].sort((a, b) => a - b) };
}

function lowerBound(sorted: readonly number[], value: number, includeEqual = false): number {
  'worklet';
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (sorted[middle] < value || (includeEqual && sorted[middle] === value)) low = middle + 1;
    else high = middle;
  }
  return low;
}

function indexTargets(bounds: readonly Rect[], axis: 0 | 1, anchor: number): SnapTargets {
  'worklet';
  const sorted = bounds.map((box) => ({ box, position: box[axis] + box[axis + 2] * anchor }));
  const cross = axis === 0 ? 1 : 0;
  sorted.sort((a, b) => a.position - b.position || a.box[cross] - b.box[cross]);
  return { positions: sorted.map(({ position }) => position), bounds: sorted.map(({ box }) => box) };
}

export function createSmartSnap(bounds: readonly Rect[], gridSpacing?: number): CanvasSnap {
  'worklet';
  const x = { starts: indexTargets(bounds, 0, 0), centers: indexTargets(bounds, 0, 0.5), ends: indexTargets(bounds, 0, 1) };
  const y = { starts: indexTargets(bounds, 1, 0), centers: indexTargets(bounds, 1, 0.5), ends: indexTargets(bounds, 1, 1) };
  return { edges: createSnapEdges(bounds), gridSpacing, smart: [x, y] };
}

/** Find the smallest correction within the screen-space tolerance. Edges win grid ties. */
export function snapAxis(
  positions: readonly number[], sortedEdges: readonly number[], zoom: number, gridSpacing?: number,
): SnapMatch | null {
  'worklet';
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  const tolerance = SNAP_TOLERANCE_DP / zoom;
  const useGrid = gridSpacing !== undefined && Number.isFinite(gridSpacing) && gridSpacing > 0;
  let best: SnapMatch | null = null;
  let bestDistance = tolerance;
  let bestIsEdge = false;
  for (const raw of positions) {
    if (!Number.isFinite(raw)) continue;
    const index = lowerBound(sortedEdges, raw);
    const grid = useGrid ? Math.round(raw / gridSpacing) * gridSpacing : undefined;
    const candidates = [sortedEdges[index - 1], sortedEdges[index], grid];
    for (let i = 0; i < candidates.length; i += 1) {
      const position = candidates[i];
      if (position === undefined || !Number.isFinite(position)) continue;
      const correction = position - raw;
      const distance = Math.abs(correction);
      const isEdge = i < 2;
      if (distance > bestDistance) continue;
      if (best && distance === bestDistance && (bestIsEdge !== isEdge ? bestIsEdge : best.position <= position)) continue;
      best = { position, correction };
      bestDistance = distance;
      bestIsEdge = isEdge;
    }
  }
  return best;
}

interface SmartMatch extends SnapMatch {
  readonly reference?: Rect;
  readonly pair?: readonly [Rect, Rect];
}

function targetAt(targets: SnapTargets, position: number): Rect | undefined {
  'worklet';
  const index = lowerBound(targets.positions, position);
  return targets.positions[index] === position ? targets.bounds[index] : undefined;
}

const neighborLimit = 12;

function nearestSpacingPeer(targets: SnapTargets, boundary: number, direction: -1 | 1, cross: 0 | 1, box: Rect): Rect | undefined {
  'worklet';
  const first = lowerBound(targets.positions, boundary, direction < 0) + (direction < 0 ? -1 : 0);
  for (let tried = 0; tried < neighborLimit; tried += 1) {
    const peer = targets.bounds[first + tried * direction];
    if (!peer) break;
    if (peer[cross] < box[cross] + box[cross + 2] && box[cross] < peer[cross] + peer[cross + 2]) return peer;
  }
  return undefined;
}

function smarterAxis(box: Rect, axis: 0 | 1, zoom: number, snap: CanvasSnap, targets: SmartSnapAxis, options?: SnapOptions): SmartMatch | null {
  'worklet';
  const allowEdges = options?.edges !== false;
  const allowCenters = options?.centers !== false;
  const allowSpacing = options?.spacing !== false;
  const allowGrid = options?.grid !== false;
  if (!allowEdges && !allowCenters && !allowSpacing && !allowGrid) return null;
  const cross = axis === 0 ? 1 : 0;
  const start = box[axis], size = box[axis + 2], end = start + size;
  let best: SmartMatch | null = null;
  if (allowEdges || allowGrid) {
    const edge = snapAxis(
      [start, end],
      allowEdges ? (axis === 0 ? snap.edges.x : snap.edges.y) : [],
      zoom,
      allowGrid ? snap.gridSpacing : undefined,
    );
    if (edge) {
      best = {
        ...edge,
        ...(allowEdges ? { reference: targetAt(targets.starts, edge.position) ?? targetAt(targets.ends, edge.position) } : {}),
      };
    }
  }
  if (allowCenters) {
    const center = snapAxis([start + size / 2], targets.centers.positions, zoom);
    if (center && (!best || Math.abs(center.correction) < Math.abs(best.correction))) {
      best = { ...center, reference: targetAt(targets.centers, center.position) };
    }
  }
  if (!allowSpacing) return best;
  const tolerance = SNAP_TOLERANCE_DP / zoom;
  const before = nearestSpacingPeer(targets.ends, start + tolerance, -1, cross, box);
  const after = nearestSpacingPeer(targets.starts, end - tolerance, 1, cross, box);
  if (!before || !after || before === after || size <= 0) return best;
  const lower = before[axis] + before[axis + 2];
  const gap = (after[axis] - lower - size) / 2;
  const position = lower + gap;
  const correction = position - start;
  const sharedLane = Math.max(box[cross], before[cross], after[cross]) <
    Math.min(box[cross] + box[cross + 2], before[cross] + before[cross + 2], after[cross] + after[cross + 2]);
  if (gap > 0 && sharedLane && Math.abs(correction) <= tolerance && (!best || Math.abs(correction) < Math.abs(best.correction))) {
    return { position, correction, pair: [before, after] };
  }
  return best;
}

function smartSegments(match: SmartMatch, axis: 0 | 1, box: Rect): readonly SnapGuideSegment[] {
  'worklet';
  const cross = axis === 0 ? 1 : 0;
  if (match.reference) {
    const start = Math.min(box[cross], match.reference[cross]);
    const end = Math.max(box[cross] + box[cross + 2], match.reference[cross] + match.reference[cross + 2]);
    return [{ kind: 'alignment', start: axis === 0 ? [match.position, start] : [start, match.position],
      end: axis === 0 ? [match.position, end] : [end, match.position] }];
  }
  if (!match.pair) return [];
  const [before, after] = match.pair;
  const laneStart = Math.max(box[cross], before[cross], after[cross]);
  const laneEnd = Math.min(box[cross] + box[cross + 2], before[cross] + before[cross + 2], after[cross] + after[cross + 2]);
  const coordinate = laneStart + (laneEnd - laneStart) * 2 / 3;
  const start = before[axis] + before[axis + 2];
  const near = box[axis], far = box[axis] + box[axis + 2], end = after[axis];
  const gapBefore = Math.round(Math.max(0, near - start));
  const gapAfter = Math.round(Math.max(0, end - far));
  return axis === 0
    ? [{ kind: 'spacing', start: [start, coordinate], end: [near, coordinate], distance: gapBefore },
      { kind: 'spacing', start: [far, coordinate], end: [end, coordinate], distance: gapAfter }]
    : [{ kind: 'spacing', start: [coordinate, start], end: [coordinate, near], distance: gapBefore },
      { kind: 'spacing', start: [coordinate, far], end: [coordinate, end], distance: gapAfter }];
}

/**
 * Equal-size smart snap during corner/edge resize: detects equal-width and equal-height matches
 * with peer elements and returns paired `'size'` dimension bracket guides with exact numeric readouts.
 */
export function solveResizeSizeSnap(
  activeBounds: Rect,
  peerBounds: readonly Rect[],
  options?: { readonly tolerance?: number; readonly enabled?: boolean },
): { readonly width?: number; readonly height?: number; readonly guides: readonly SnapGuideSegment[] } {
  'worklet';
  if (options?.enabled === false || peerBounds.length === 0) return { guides: [] };
  const tol = options?.tolerance !== undefined && Number.isFinite(options.tolerance) && options.tolerance > 0
    ? options.tolerance
    : SNAP_TOLERANCE_DP;
  const [ax, ay, aw, ah] = activeBounds;
  const acx = ax + aw * 0.5;
  const acy = ay + ah * 0.5;

  let bestWPeer: Rect | null = null;
  let bestWDiff = tol + 1e-6;
  let bestWDist = Infinity;
  let bestHPeer: Rect | null = null;
  let bestHDiff = tol + 1e-6;
  let bestHDist = Infinity;

  for (let i = 0; i < peerBounds.length; i += 1) {
    const peer = peerBounds[i];
    const [px, py, pw, ph] = peer;
    const dist = Math.hypot(px + pw * 0.5 - acx, py + ph * 0.5 - acy);
    const wDiff = Math.abs(aw - pw);
    if (pw > 0 && wDiff <= tol && (wDiff < bestWDiff - 1e-4 || (Math.abs(wDiff - bestWDiff) <= 1e-4 && dist < bestWDist))) {
      bestWDiff = wDiff;
      bestWDist = dist;
      bestWPeer = peer;
    }
    const hDiff = Math.abs(ah - ph);
    if (ph > 0 && hDiff <= tol && (hDiff < bestHDiff - 1e-4 || (Math.abs(hDiff - bestHDiff) <= 1e-4 && dist < bestHDist))) {
      bestHDiff = hDiff;
      bestHDist = dist;
      bestHPeer = peer;
    }
  }

  const guides: SnapGuideSegment[] = [];
  const offset = 10;
  let width: number | undefined;
  let height: number | undefined;
  if (bestWPeer) {
    width = bestWPeer[2];
    const dist = Math.round(width);
    const aY = ay + ah + offset;
    const pY = bestWPeer[1] + bestWPeer[3] + offset;
    guides.push(
      { kind: 'size', start: [ax, aY], end: [ax + width, aY], distance: dist },
      { kind: 'size', start: [bestWPeer[0], pY], end: [bestWPeer[0] + width, pY], distance: dist },
    );
  }
  if (bestHPeer) {
    height = bestHPeer[3];
    const dist = Math.round(height);
    const aX = ax + (width ?? aw) + offset;
    const pX = bestHPeer[0] + bestHPeer[2] + offset;
    guides.push(
      { kind: 'size', start: [aX, ay], end: [aX, ay + height], distance: dist },
      { kind: 'size', start: [pX, bestHPeer[1]], end: [pX, bestHPeer[1] + height], distance: dist },
    );
  }
  return { ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), guides };
}

/** Find alignment and a centered gap using indexed peers from the same gesture baseline. */
export function solveSmartSnap(box: Rect, zoom: number, snap: CanvasSnap, options?: SnapOptions): {
  readonly correction: Point;
  readonly guides?: readonly [number | null, number | null];
  readonly guideSegments?: readonly SnapGuideSegment[];
} {
  'worklet';
  if (!snap.smart || !Number.isFinite(zoom) || zoom <= 0) return { correction: [0, 0] };
  const x = smarterAxis(box, 0, zoom, snap, snap.smart[0], options);
  const y = smarterAxis(box, 1, zoom, snap, snap.smart[1], options);
  const correction: Point = [x?.correction ?? 0, y?.correction ?? 0];
  const moved: Rect = [box[0] + correction[0], box[1] + correction[1], box[2], box[3]];
  const xSegments = x ? smartSegments(x, 0, moved) : [];
  const ySegments = y ? smartSegments(y, 1, moved) : [];
  const gridX = xSegments.length ? null : x?.position ?? null;
  const gridY = ySegments.length ? null : y?.position ?? null;
  return { correction, ...(gridX !== null || gridY !== null ? { guides: [gridX, gridY] } : {}),
    ...(xSegments.length || ySegments.length ? { guideSegments: [...xSegments, ...ySegments] } : {}) };
}
