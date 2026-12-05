import { routeOrthogonalAvoidObstacles } from './connector-avoid.js';
import type { ConnectorGroupRoute, ConnectorRouteBoundary, ConnectorRoutePlan } from './connector-route.js';
import { localPoint, WORLD_LIMIT } from './math.js';
import type {
  Arrowhead, ConnectorAnchor, ConnectorDecorations, ConnectorMarker, ConnectorRoute, ConnectorStyle,
  Endpoint, PathSegment, Point, Rect, StrokePath,
} from './types.js';

export function sameEndpoint(a: Endpoint, b: Endpoint): boolean {
  'worklet';
  if ('point' in a) return 'point' in b && a.point[0] === b.point[0] && a.point[1] === b.point[1];
  return 'elementId' in b && a.elementId === b.elementId && a.portId === b.portId;
}

function toward(from: Point, to: Point, fraction: number): Point {
  'worklet';
  return [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
}

function stepPoints(source: ConnectorAnchor, target: ConnectorAnchor): Point[] {
  'worklet';
  const from = source.position;
  const to = target.position;
  const reach = Math.min(24, Math.hypot(to[0] - from[0], to[1] - from[1]) / 4);
  const sourceAxis = source.normal && Math.abs(source.normal[1]) > Math.abs(source.normal[0]) ? 1 : 0;
  const targetAxis = target.normal
    ? (Math.abs(target.normal[1]) > Math.abs(target.normal[0]) ? 1 : 0) : sourceAxis;
  const a: [number, number] = [...from];
  const b: [number, number] = [...to];
  if (source.normal) a[sourceAxis] += Math.sign(source.normal[sourceAxis]) * reach;
  if (target.normal) b[targetAxis] += Math.sign(target.normal[targetAxis]) * reach;
  if (sourceAxis !== targetAxis) {
    return [from, a, sourceAxis === 0 ? [b[0], a[1]] : [a[0], b[1]], b, to];
  }
  const center = (a[sourceAxis] + b[sourceAxis]) / 2;
  return sourceAxis === 0
    ? [from, a, [center, a[1]], [center, b[1]], b, to]
    : [from, a, [a[0], center], [b[0], center], b, to];
}

export function connectorControlWorld([x, y]: Point, [tx, ty]: Point, [along, across]: Point): Point {
  'worklet';
  const dx = tx - x, dy = ty - y;
  return [x + dx * along - dy * across, y + dy * along + dx * across];
}

/** Preserve the legacy projection at the world boundary for existing routes. */
export function projectConnectorControl(source: Point, target: Point, control: Point): Point {
  'worklet';
  const [x, y] = connectorControlWorld(source, target, control);
  return [Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, x)), Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, y))];
}

function boundaryExit(from: Point, opposite: Point, direction: Point, { matrix, bounds }: ConnectorRouteBoundary): Point | null {
  'worklet';
  const [x, y] = localPoint(matrix, ...from);
  const [left, top, width, height] = bounds;
  const right = left + width, bottom = top + height;
  const tolerance = 1e-8 * Math.max(1, width, height);
  if (x < left - tolerance || x > right + tolerance || y < top - tolerance || y > bottom + tolerance) return null;
  const [endX, endY] = localPoint(matrix, ...opposite);
  if (endX >= left - tolerance && endX <= right + tolerance && endY >= top - tolerance && endY <= bottom + tolerance) return null;
  const [a, b, c, d] = matrix;
  const [dx, dy] = localPoint([a, b, c, d, 0, 0], ...direction);
  const horizontal = dx === 0 ? Infinity : ((dx > 0 ? right : left) - x) / dx;
  const vertical = dy === 0 ? Infinity : ((dy > 0 ? bottom : top) - y) / dy;
  const distance = Math.max(0, Math.min(horizontal, vertical));
  if (!Number.isFinite(distance)) return null;
  return [
    Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, from[0] + direction[0] * distance)),
    Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, from[1] + direction[1] * distance)),
  ];
}

function privateBoundaryExit(anchor: ConnectorAnchor, opposite: Point, boundaries: readonly ConnectorRouteBoundary[], count: number): Point | null {
  'worklet';
  const { position } = anchor;
  const direction = anchor.normal ?? [opposite[0] - position[0], opposite[1] - position[1]];
  for (let index = count - 1; index >= 0; index -= 1) {
    const exit = boundaryExit(position, opposite, direction, boundaries[index]);
    if (exit) return exit;
  }
  return null;
}

function groupRoutePoints(source: ConnectorAnchor, target: ConnectorAnchor, [fromGroups, toGroups]: ConnectorGroupRoute): Point[] | null {
  'worklet';
  let fromCount = fromGroups.length, toCount = toGroups.length;
  while (fromCount > 0 && toCount > 0 && fromGroups[fromCount - 1].id === toGroups[toCount - 1].id) {
    fromCount -= 1;
    toCount -= 1;
  }
  const from = source.position, to = target.position;
  const exit = privateBoundaryExit(source, to, fromGroups, fromCount);
  const entry = privateBoundaryExit(target, from, toGroups, toCount);
  if (!exit && !entry) return null;
  const result: Point[] = [from];
  for (const point of [exit, entry, to]) {
    const last = result[result.length - 1];
    if (point && (point[0] !== last[0] || point[1] !== last[1])) result.push(point);
  }
  return result;
}

export function connectorPath(
  route: ConnectorRoute, source: ConnectorAnchor, target: ConnectorAnchor, cornerRadius: number, plan?: ConnectorRoutePlan,
  group?: ConnectorGroupRoute, obstacles?: readonly Rect[],
): StrokePath {
  'worklet';
  const from = source.position;
  const to = target.position;
  if (from[0] === to[0] && from[1] === to[1]) {
    return { from, segments: [{ kind: 'line', to }] };
  }
  if (plan) {
    const controls = plan.controls.map((control) => projectConnectorControl(from, to, control));
    if (plan.kind === 'quadratic') return { from, segments: [{ kind: 'quad', control: controls[0], to }] };
    if (plan.kind === 'cubic') return { from, segments: [{ kind: 'cubic', control1: controls[0], control2: controls[1], to }] };
    return { from, segments: [...controls, to].map((point) => ({ kind: 'line', to: point })) };
  }
  if (route === 'group-boundary') {
    const points = group && groupRoutePoints(source, target, group);
    if (points) return { from, segments: points.slice(1).map((to) => ({ kind: 'line', to })) };
    route = 'smoothstep';
  }
  if (route === 'bezier') {
    const distance = Math.hypot(to[0] - from[0], to[1] - from[1]) / 2;
    const direction = Math.sign(to[0] - from[0]) || 1;
    const [sx, sy] = source.normal ?? [direction, 0];
    const [tx, ty] = target.normal ?? [-direction, 0];
    return { from, segments: [{
      kind: 'cubic', to,
      control1: [from[0] + distance * sx, from[1] + distance * sy],
      control2: [to[0] + distance * tx, to[1] + distance * ty],
    }] };
  }
  if (route !== 'step' && route !== 'smoothstep') return { from, segments: [{ kind: 'line', to }] };
  const rawPoints = obstacles && obstacles.length > 0
    ? routeOrthogonalAvoidObstacles(source.position, source.normal, target.position, target.normal, obstacles)
    : stepPoints(source, target);
  const points = rawPoints.filter(([x, y], index, all) =>
    index === 0 || x !== all[index - 1][0] || y !== all[index - 1][1]);
  const segments: PathSegment[] = [];
  // Only perpendicular turns get rounded. Straight sections retain the exact endpoint.
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    if (route === 'step' || cornerRadius === 0 || a[0] === c[0] || a[1] === c[1]) {
      segments.push({ kind: 'line', to: b });
      continue;
    }
    const incoming = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const outgoing = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const radius = Math.min(cornerRadius, incoming / 2, outgoing / 2);
    segments.push({ kind: 'line', to: toward(b, a, radius / incoming) });
    segments.push({ kind: 'quad', control: b, to: toward(b, c, radius / outgoing) });
  }
  segments.push({ kind: 'line', to });
  return { from, segments };
}

function segmentPoints(segment: PathSegment): readonly Point[] {
  'worklet';
  return segment.kind === 'cubic' ? [segment.control1, segment.control2, segment.to]
    : segment.kind === 'quad' ? [segment.control, segment.to] : [segment.to];
}

export function pathBounds({ from, segments }: StrokePath): Rect {
  'worklet';
  let [left, top] = from;
  let [right, bottom] = from;
  for (const segment of segments) {
    for (const [x, y] of segmentPoints(segment)) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return [left, top, right - left, bottom - top];
}

export function segmentAt(from: Point, segment: PathSegment, t: number): Point {
  'worklet';
  if (segment.kind === 'line') return toward(from, segment.to, t);
  if (segment.kind === 'quad') {
    return toward(toward(from, segment.control, t), toward(segment.control, segment.to, t), t);
  }
  const middle = toward(segment.control1, segment.control2, t);
  return toward(toward(toward(from, segment.control1, t), middle, t),
    toward(middle, toward(segment.control2, segment.to, t), t), t);
}

export function connectorPathMidpoint(path: StrokePath): Point {
  'worklet';
  const lengths: number[] = [];
  const points: Point[] = [path.from];
  let length = 0;
  let from = path.from;
  for (const segment of path.segments) {
    const divisions = segment.kind === 'line' ? 1 : 16;
    let previous = from;
    for (let step = 1; step <= divisions; step += 1) {
      const next = segmentAt(from, segment, step / divisions);
      const distance = Math.hypot(next[0] - previous[0], next[1] - previous[1]);
      length += distance;
      lengths.push(length);
      points.push(next);
      previous = next;
    }
    from = segment.to;
  }
  const half = length / 2;
  for (let i = 0; i < lengths.length; i += 1) {
    if (lengths[i] < half) continue;
    const start = i > 0 ? lengths[i - 1] : 0;
    return lengths[i] > start ? toward(points[i], points[i + 1], (half - start) / (lengths[i] - start)) : points[i];
  }
  return path.from;
}

function arrowhead(points: readonly Point[], atSource: boolean, size: number): Arrowhead | null {
  'worklet';
  const index = atSource ? 0 : points.length - 1;
  const step = atSource ? 1 : -1;
  const tip = points[index];
  for (let i = index + step; i >= 0 && i < points.length; i += step) {
    const [x, y] = points[i];
    const dx = x - tip[0], dy = y - tip[1];
    const distance = Math.hypot(dx, dy);
    if (distance === 0) continue;
    const scale = Math.min(size, distance) / distance;
    const bx = tip[0] + dx * scale, by = tip[1] + dy * scale;
    const wx = -dy * scale / 2, wy = dx * scale / 2;
    return [[bx + wx, by + wy], tip, [bx - wx, by - wy]];
  }
  return null;
}

export const connectorLabelAppearance = {
  width: 96, height: 24, padding: 6, size: 14, foreground: '#eef5ff', background: '#24334e',
} as const;

export function resolveConnectorMarkers(style: ConnectorStyle): readonly [ConnectorMarker, ConnectorMarker] {
  'worklet';
  if (style.startMarker !== undefined || style.endMarker !== undefined) {
    return [style.startMarker ?? 'none', style.endMarker ?? 'none'];
  }
  const { arrowheads } = style;
  if (arrowheads === 'both') return ['open-arrow', 'open-arrow'];
  if (arrowheads === 'source') return ['open-arrow', 'none'];
  if (arrowheads === 'target') return ['none', 'open-arrow'];
  return ['none', 'none'];
}

export function connectorDecorations(path: StrokePath, style: ConnectorStyle, label?: string): ConnectorDecorations {
  'worklet';
  let labelBounds: Rect | null = null;
  if (label) {
    const [x, y] = connectorPathMidpoint(path);
    const { width, height } = connectorLabelAppearance;
    labelBounds = [x - width / 2, y - height / 2, width, height];
  }
  const arrows: Arrowhead[] = [];
  const { arrowSize = 12 } = style;
  const [startMarker, endMarker] = resolveConnectorMarkers(style);
  if (startMarker !== 'none' || endMarker !== 'none') {
    const points = [path.from];
    for (const segment of path.segments) points.push(...segmentPoints(segment));
    const source = startMarker !== 'none' && arrowhead(points, true, arrowSize);
    const target = endMarker !== 'none' && arrowhead(points, false, arrowSize);
    if (source) arrows.push(source);
    if (target) arrows.push(target);
  }
  return { labelBounds, arrows };
}

export function connectorBounds(path: StrokePath, { labelBounds, arrows }: ConnectorDecorations): Rect {
  'worklet';
  let [left, top, width, height] = pathBounds(path);
  let right = left + width, bottom = top + height;
  if (labelBounds) {
    const [x, y, w, h] = labelBounds;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  for (const arrow of arrows) {
    for (const [x, y] of arrow) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return [left, top, right - left, bottom - top];
}

export function hitLine([ax, ay]: Point, [bx, by]: Point, width: number, x: number, y: number): boolean {
  'worklet';
  const dx = bx - ax;
  const dy = by - ay;
  const magnitude = dx * dx + dy * dy;
  const t = magnitude ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / magnitude)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) <= width / 2;
}

function hitCurve(from: Point, c1: Point, c2: Point, to: Point, width: number, x: number, y: number): boolean {
  'worklet';
  const halfWidth = width / 2;
  const flatWidth = Math.max(width / 16, 0.0001);
  const stack = [{ a: from, b: c1, c: c2, d: to, depth: 0 }];
  while (stack.length) {
    const curve = stack.pop();
    if (!curve) break;
    const { a, b, c, d, depth } = curve;
    if (x < Math.min(a[0], b[0], c[0], d[0]) - halfWidth || x > Math.max(a[0], b[0], c[0], d[0]) + halfWidth
      || y < Math.min(a[1], b[1], c[1], d[1]) - halfWidth || y > Math.max(a[1], b[1], c[1], d[1]) + halfWidth) continue;
    if (depth === 16 || (hitLine(a, d, flatWidth, ...b) && hitLine(a, d, flatWidth, ...c))) {
      if (hitLine(a, d, width, x, y)) return true;
      continue;
    }
    const ab = toward(a, b, 0.5);
    const bc = toward(b, c, 0.5);
    const cd = toward(c, d, 0.5);
    const abc = toward(ab, bc, 0.5);
    const bcd = toward(bc, cd, 0.5);
    const center = toward(abc, bcd, 0.5);
    stack.push({ a, b: ab, c: abc, d: center, depth: depth + 1 });
    stack.push({ a: center, b: bcd, c: cd, d, depth: depth + 1 });
  }
  return false;
}

export function hitPath(path: StrokePath, width: number, x: number, y: number): boolean {
  'worklet';
  let from = path.from;
  for (const segment of path.segments) {
    switch (segment.kind) {
      case 'line':
        if (hitLine(from, segment.to, width, x, y)) return true;
        break;
      case 'quad':
        if (hitCurve(from, toward(from, segment.control, 2 / 3), toward(segment.to, segment.control, 2 / 3),
          segment.to, width, x, y)) return true;
        break;
      case 'cubic':
        if (hitCurve(from, segment.control1, segment.control2, segment.to, width, x, y)) return true;
        break;
    }
    from = segment.to;
  }
  return false;
}

export function hitConnector(path: StrokePath, { labelBounds, arrows }: ConnectorDecorations, width: number, x: number, y: number): boolean {
  'worklet';
  if (labelBounds) {
    const [left, top, w, h] = labelBounds;
    if (x >= left && x <= left + w && y >= top && y <= top + h) return true;
  }
  for (const [left, tip, right] of arrows) {
    if (hitLine(left, tip, width, x, y) || hitLine(tip, right, width, x, y)) return true;
  }
  return hitPath(path, width, x, y);
}
