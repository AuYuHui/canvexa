import type { Point, PortDefinition, Rect } from './types.js';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function pointInsideBox(p: Point, box: Box): boolean {
  'worklet';
  return p[0] > box.left && p[0] < box.right && p[1] > box.top && p[1] < box.bottom;
}

function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  'worklet';
  const eps = 1e-4;
  if (Math.abs(a[0] - b[0]) <= eps) {
    const x = (a[0] + b[0]) * 0.5;
    if (x <= box.left + eps || x >= box.right - eps) return false;
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    return maxY > box.top + eps && minY < box.bottom - eps;
  }
  if (Math.abs(a[1] - b[1]) <= eps) {
    const y = (a[1] + b[1]) * 0.5;
    if (y <= box.top + eps || y >= box.bottom - eps) return false;
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    return maxX > box.left + eps && minX < box.right - eps;
  }
  // Fallback AABB check for non-orthogonal segment
  const minX = Math.min(a[0], b[0]);
  const maxX = Math.max(a[0], b[0]);
  const minY = Math.min(a[1], b[1]);
  const maxY = Math.max(a[1], b[1]);
  return maxX > box.left + eps && minX < box.right - eps && maxY > box.top + eps && minY < box.bottom - eps;
}

function polylineHitsBoxes(points: readonly Point[], boxes: readonly Box[]): boolean {
  'worklet';
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    for (let j = 0; j < boxes.length; j += 1) {
      if (segmentHitsBox(a, b, boxes[j])) return true;
    }
  }
  return false;
}

function simplifyOrthogonal(points: readonly Point[]): Point[] {
  'worklet';
  const dedup: Point[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.abs(pt[0] - prev[0]) > 1e-4 || Math.abs(pt[1] - prev[1]) > 1e-4) {
      dedup.push(pt);
    }
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i += 1) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a[0] - b[0]) <= 1e-4 && Math.abs(b[0] - c[0]) <= 1e-4;
    const sameY = Math.abs(a[1] - b[1]) <= 1e-4 && Math.abs(b[1] - c[1]) <= 1e-4;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function uniqueSorted(values: number[]): number[] {
  'worklet';
  values.sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 0.5) out.push(v);
  }
  return out;
}

function nearestIndex(sorted: readonly number[], value: number): number {
  'worklet';
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < sorted.length; i += 1) {
    const d = Math.abs(sorted[i] - value);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Deterministic obstacle-avoiding orthogonal elbow router (Hanan grid + minimum-bend Dijkstra).
 * Returns the classic fast-path 1/2-bend orthogonal polyline when unobstructed, and routes cleanly
 * around node bodies & intermediate boxes when obstacles intersect the direct elbow path.
 */
export function routeOrthogonalAvoidObstacles(
  start: Point,
  startNormal: Point | undefined,
  end: Point,
  endNormal: Point | undefined,
  obstacles: readonly Rect[],
  stubDp?: number,
): Point[] {
  'worklet';
  const baseStub = stubDp ?? 20;
  const dist = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const reach = Math.min(baseStub, Math.max(8, dist / 3));
  const sourceAxis = startNormal && Math.abs(startNormal[1]) > Math.abs(startNormal[0]) ? 1 : 0;
  const targetAxis = endNormal
    ? (Math.abs(endNormal[1]) > Math.abs(endNormal[0]) ? 1 : 0)
    : sourceAxis;

  const a: [number, number] = [start[0], start[1]];
  const b: [number, number] = [end[0], end[1]];
  if (startNormal) a[sourceAxis] += Math.sign(startNormal[sourceAxis]) * reach;
  if (endNormal) b[targetAxis] += Math.sign(endNormal[targetAxis]) * reach;

  // Classic unobstructed fast path (matches legacy stepPoints geometry cleanly).
  const mid = (a[sourceAxis] + b[sourceAxis]) * 0.5;
  const directBody: Point[] = sourceAxis !== targetAxis
    ? [a, sourceAxis === 0 ? [b[0], a[1]] : [a[0], b[1]], b]
    : sourceAxis === 0
      ? [a, [mid, a[1]], [mid, b[1]], b]
      : [a, [a[0], mid], [b[0], mid], b];

  if (obstacles.length === 0) {
    return simplifyOrthogonal([start, ...directBody, end]);
  }

  // Filter nearby obstacles within a generous search corridor around a..b (cap at 24 for O(1) latency).
  const pad = Math.max(120, baseStub * 4);
  const hullMinX = Math.min(start[0], a[0], b[0], end[0]) - pad;
  const hullMaxX = Math.max(start[0], a[0], b[0], end[0]) + pad;
  const hullMinY = Math.min(start[1], a[1], b[1], end[1]) - pad;
  const hullMaxY = Math.max(start[1], a[1], b[1], end[1]) + pad;

  const margin = 10;
  const boxes: Box[] = [];
  for (let i = 0; i < obstacles.length && boxes.length < 24; i += 1) {
    const [ox, oy, ow, oh] = obstacles[i];
    if (ow <= 0 || oh <= 0) continue;
    if (ox + ow < hullMinX || ox > hullMaxX || oy + oh < hullMinY || oy > hullMaxY) continue;
    // Shrink padding if the stub endpoint lies inside the inflated margin so a & b remain navigable.
    const inflated: Box = { left: ox - margin, top: oy - margin, right: ox + ow + margin, bottom: oy + oh + margin };
    const tight: Box = { left: ox + 0.5, top: oy + 0.5, right: ox + ow - 0.5, bottom: oy + oh - 0.5 };
    const box = pointInsideBox(a, inflated) || pointInsideBox(b, inflated) ? tight : inflated;
    if (!pointInsideBox(a, box) && !pointInsideBox(b, box)) {
      boxes.push(box);
    }
  }

  if (boxes.length === 0 || !polylineHitsBoxes(directBody, boxes)) {
    return simplifyOrthogonal([start, ...directBody, end]);
  }

  // Build deterministic Hanan orthogonal grid from stub endpoints + obstacle boundary corridors.
  const rawXs: number[] = [a[0], b[0], (a[0] + b[0]) * 0.5];
  const rawYs: number[] = [a[1], b[1], (a[1] + b[1]) * 0.5];
  const gutter = 4;
  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i];
    rawXs.push(box.left - gutter, box.right + gutter);
    rawYs.push(box.top - gutter, box.bottom + gutter);
  }
  const xs = uniqueSorted(rawXs);
  const ys = uniqueSorted(rawYs);
  const nx = xs.length;
  const ny = ys.length;
  const startXi = nearestIndex(xs, a[0]);
  const startYi = nearestIndex(ys, a[1]);
  const endXi = nearestIndex(xs, b[0]);
  const endYi = nearestIndex(ys, b[1]);

  // State index: ((yi * nx + xi) << 1) | dir (dir 0 = arrived horizontally, 1 = arrived vertically)
  const totalStates = nx * ny * 2;
  const distArr = new Float64Array(totalStates);
  const prevArr = new Int32Array(totalStates);
  const visited = new Uint8Array(totalStates);
  distArr.fill(Infinity);
  prevArr.fill(-1);

  const s0 = ((startYi * nx + startXi) << 1) | 0;
  const s1 = ((startYi * nx + startXi) << 1) | 1;
  distArr[s0] = sourceAxis === 0 ? 0 : 1;
  distArr[s1] = sourceAxis === 1 ? 0 : 1;

  // Compact binary min-heap (indices + priorities) — zero GC churn, worklet-safe.
  const heapState: number[] = [s0, s1];
  const heapCost: number[] = [distArr[s0], distArr[s1]];
  const pushHeap = (state: number, cost: number) => {
    let idx = heapState.length;
    heapState.push(state);
    heapCost.push(cost);
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heapCost[parent] <= cost) break;
      heapState[idx] = heapState[parent];
      heapCost[idx] = heapCost[parent];
      idx = parent;
    }
    heapState[idx] = state;
    heapCost[idx] = cost;
  };
  const popHeap = (): number => {
    const top = heapState[0];
    const lastState = heapState.pop()!;
    const lastCost = heapCost.pop()!;
    if (heapState.length > 0) {
      let idx = 0;
      const len = heapState.length;
      for (;;) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && heapCost[left] < lastCost) smallest = left;
        if (right < len && heapCost[right] < (smallest === idx ? lastCost : heapCost[left])) smallest = right;
        if (smallest === idx) break;
        heapState[idx] = heapState[smallest];
        heapCost[idx] = heapCost[smallest];
        idx = smallest;
      }
      heapState[idx] = lastState;
      heapCost[idx] = lastCost;
    }
    return top;
  };

  const turnPenalty = 18;
  const targetCell = endYi * nx + endXi;
  let foundState = -1;

  while (heapState.length > 0) {
    const cur = popHeap();
    if (visited[cur]) continue;
    visited[cur] = 1;
    const cell = cur >> 1;
    const dir = cur & 1;
    if (cell === targetCell) {
      foundState = cur;
      break;
    }
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    const curPt: Point = [xs[xi], ys[yi]];
    const curCost = distArr[cur];

    // Explore 4 orthogonal grid neighbors.
    for (let step = 0; step < 4; step += 1) {
      const nxi = step === 0 ? xi - 1 : step === 1 ? xi + 1 : xi;
      const nyi = step === 2 ? yi - 1 : step === 3 ? yi + 1 : yi;
      if (nxi < 0 || nxi >= nx || nyi < 0 || nyi >= ny) continue;
      const nextPt: Point = [xs[nxi], ys[nyi]];
      let blocked = false;
      for (let bi = 0; bi < boxes.length; bi += 1) {
        if (segmentHitsBox(curPt, nextPt, boxes[bi])) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const moveDir = step < 2 ? 0 : 1;
      const edgeLen = moveDir === 0 ? Math.abs(xs[nxi] - xs[xi]) : Math.abs(ys[nyi] - ys[yi]);
      const nextCost = curCost + edgeLen + (moveDir !== dir ? turnPenalty : 0);
      const nextState = ((nyi * nx + nxi) << 1) | moveDir;
      if (nextCost < distArr[nextState]) {
        distArr[nextState] = nextCost;
        prevArr[nextState] = cur;
        pushHeap(nextState, nextCost);
      }
    }
  }

  if (foundState < 0) {
    return simplifyOrthogonal([start, ...directBody, end]);
  }

  const routed: Point[] = [];
  let cursor = foundState;
  while (cursor >= 0) {
    const cell = cursor >> 1;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    routed.push([xs[xi], ys[yi]]);
    cursor = prevArr[cursor];
  }
  routed.reverse();
  return simplifyOrthogonal([start, a, ...routed, b, end]);
}

/**
 * Dynamic `'auto'` port resolution: selects the cleanest facing compatible port on a node
 * toward `targetPoint` using outward normal alignment and distance tie-breaking.
 */
export function resolveAutoPort(
  ports: readonly PortDefinition[],
  sourceBounds: Rect | null,
  targetPoint: Point,
  role: 'source' | 'target',
): PortDefinition | undefined {
  'worklet';
  const eligible = ports.filter((port) =>
    role === 'source' ? port.direction !== 'input' : port.direction !== 'output',
  );
  if (eligible.length === 0) return undefined;
  if (eligible.length === 1) return eligible[0];

  let cx = 0;
  let cy = 0;
  if (sourceBounds && sourceBounds[2] > 0 && sourceBounds[3] > 0) {
    cx = sourceBounds[0] + sourceBounds[2] * 0.5;
    cy = sourceBounds[1] + sourceBounds[3] * 0.5;
  } else {
    for (let i = 0; i < eligible.length; i += 1) {
      cx += eligible[i].position[0];
      cy += eligible[i].position[1];
    }
    cx /= eligible.length;
    cy /= eligible.length;
  }

  const dx = targetPoint[0] - cx;
  const dy = targetPoint[1] - cy;
  const dLen = Math.hypot(dx, dy);
  const ux = dLen > 1e-6 ? dx / dLen : 1;
  const uy = dLen > 1e-6 ? dy / dLen : 0;

  let best = eligible[0];
  let bestScore = -Infinity;
  for (let i = 0; i < eligible.length; i += 1) {
    const port = eligible[i];
    let nx = port.normal?.[0] ?? (port.position[0] - cx);
    let ny = port.normal?.[1] ?? (port.position[1] - cy);
    const nLen = Math.hypot(nx, ny);
    if (nLen > 1e-6) {
      nx /= nLen;
      ny /= nLen;
    } else {
      nx = 0;
      ny = 0;
    }
    const facing = nx * ux + ny * uy;
    const distToTarget = Math.hypot(targetPoint[0] - port.position[0], targetPoint[1] - port.position[1]);
    // Primary weight on outward normal facing the opposite endpoint; gentle tie-break on shorter distance.
    const score = facing * 1000 - distToTarget * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = port;
    }
  }
  return best;
}
