import { hitLine, hitPath, segmentAt } from './connector.js';
import type { PathSegment, Point, Rect, ShapeContour, ShapeDraw } from './types.js';

function extrema(from: Point, segment: PathSegment, axis: 0 | 1): number[] {
  'worklet';
  if (segment.kind === 'line') return [];
  const start = from[axis];
  const end = segment.to[axis];
  const control = segment.kind === 'quad' ? segment.control[axis] : segment.control1[axis];
  if (segment.kind === 'quad') {
    const t = (start - control) / (start + end - 2 * control);
    return t > 0 && t < 1 ? [t] : [];
  }
  const second = segment.control2[axis];
  const a = (end - start) + 3 * (control - second);
  const b = 2 * ((second - control) - (control - start));
  const c = control - start;
  if (a === 0) {
    const t = -c / b;
    return t > 0 && t < 1 ? [t] : [];
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const q = -(b + (b >= 0 ? 1 : -1) * Math.sqrt(discriminant)) / 2;
  const roots = q === 0 ? [-b / (2 * a)] : [q / a, c / q];
  return roots.filter((t) => t > 0 && t < 1).sort((left, right) => left - right);
}

export function shapeBounds({ contours, stroke }: ShapeDraw): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = ([x, y]: Point) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  for (const contour of contours) {
    let from = contour.from;
    include(from);
    for (const segment of contour.segments) {
      for (const t of extrema(from, segment, 0)) include(segmentAt(from, segment, t));
      for (const t of extrema(from, segment, 1)) include(segmentAt(from, segment, t));
      include(segment.to);
      from = segment.to;
    }
  }
  const outset = (stroke?.width ?? 0) / 2;
  return [left - outset, top - outset, right - left + 2 * outset, bottom - top + 2 * outset];
}

export function ellipseContour(width: number, height: number, startAngle: number, sweepAngle: number,
  closure: 'open' | 'chord' | 'pie'): ShapeContour {
  const start = (startAngle % 360) * Math.PI / 180;
  const count = Math.ceil(Math.abs(sweepAngle) / 90);
  const step = sweepAngle * Math.PI / (180 * count);
  const rx = width / 2, ry = height / 2;
  const factor = 4 / 3 * Math.tan(step / 4);
  const onEllipse = (angle: number): Point => [rx + rx * Math.cos(angle), ry + ry * Math.sin(angle)];
  const origin = onEllipse(start);
  const full = Math.abs(sweepAngle) === 360;
  const segments: PathSegment[] = [];
  if (!full && closure === 'pie') segments.push({ kind: 'line', to: origin });
  let from = origin;
  for (let index = 0; index < count; index += 1) {
    const a = start + index * step;
    const b = start + (index + 1) * step;
    const to = full && index === count - 1 ? origin : onEllipse(b);
    segments.push({ kind: 'cubic',
      control1: [from[0] - factor * rx * Math.sin(a), from[1] + factor * ry * Math.cos(a)],
      control2: [to[0] + factor * rx * Math.sin(b), to[1] - factor * ry * Math.cos(b)], to });
    from = to;
  }
  return { from: !full && closure === 'pie' ? [rx, ry] : origin, segments, closed: full || closure !== 'open' };
}

function segmentWinding(from: Point, segment: PathSegment, x: number, y: number): number {
  'worklet';
  if (segment.kind === 'line') {
    const [ax, ay] = from, [bx, by] = segment.to;
    if ((ay > y) === (by > y) || x >= ax + (bx - ax) * (y - ay) / (by - ay)) return 0;
    return by > ay ? 1 : -1;
  }
  let winding = 0;
  let previousT = 0;
  let previousY = from[1];
  // Each interval is monotone in y. The half-open crossing rule counts shared endpoints once.
  for (const t of [...extrema(from, segment, 1), 1]) {
    const toY = segmentAt(from, segment, t)[1];
    if ((previousY > y) !== (toY > y)) {
      const rising = previousY < toY;
      let low = previousT, high = t;
      for (let iteration = 0; iteration < 40; iteration += 1) {
        const middle = (low + high) / 2;
        if ((segmentAt(from, segment, middle)[1] < y) === rising) low = middle;
        else high = middle;
      }
      if (segmentAt(from, segment, (low + high) / 2)[0] > x) winding += rising ? 1 : -1;
    }
    previousT = t;
    previousY = toY;
  }
  return winding;
}

export function hitShape({ contours, stroke, fill, fillRule }: ShapeDraw, x: number, y: number): boolean {
  'worklet';
  let winding = 0;
  for (const contour of contours) {
    const end = contour.segments[contour.segments.length - 1].to;
    if (stroke && (hitPath(contour, stroke.width, x, y)
      || (contour.closed && hitLine(end, contour.from, stroke.width, x, y)))) return true;
    if (!fill) continue;
    if (hitPath(contour, 0.00001, x, y) || hitLine(end, contour.from, 0.00001, x, y)) return true;
    let from = contour.from;
    for (const segment of contour.segments) {
      winding += segmentWinding(from, segment, x, y);
      from = segment.to;
    }
    winding += segmentWinding(end, { kind: 'line', to: contour.from }, x, y);
  }
  return fillRule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
}
