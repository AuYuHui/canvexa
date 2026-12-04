import { hitLine, hitPath, segmentAt } from './connector.js';
import type { BitmapShapeMask, BlendMode, PathSegment, Point, Rect, ShapeContour, ShapeDraw, ShapeMask, VectorShapeMask } from './types.js';

export const BLEND_MODES: readonly BlendMode[] = Object.freeze([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
]);

export function isBlendMode(value: unknown): value is BlendMode {
  'worklet';
  return typeof value === 'string' && BLEND_MODES.includes(value as BlendMode);
}

export function isBitmapMask(mask: ShapeMask | undefined): mask is BitmapShapeMask {
  'worklet';
  return mask?.kind === 'bitmap';
}

export function isVectorMask(mask: ShapeMask | undefined): mask is VectorShapeMask {
  'worklet';
  return !!mask && mask.kind !== 'bitmap';
}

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

export function contourBounds(contours: readonly ShapeContour[]): Rect {
  'worklet';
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
  return [left, top, right - left, bottom - top];
}

function expand([x, y, width, height]: Rect, outset: number): Rect {
  'worklet';
  return [x - outset, y - outset, width + 2 * outset, height + 2 * outset];
}

/** Conservative local bounds before the final vector mask clips the composited result. */
export function shapeLayerBounds({ contours, stroke, effects }: ShapeDraw): Rect {
  'worklet';
  const strokeOutset = !stroke || stroke.alignment === 'inside' ? 0 : stroke.width / (stroke.alignment === 'outside' ? 1 : 2);
  const hasCorner = contours.some(({ closed, segments }) => closed || segments.length > 1);
  const miterOutset = stroke?.join === 'miter' && hasCorner ? (stroke.miterLimit ?? 4) : 1;
  const capOutset = stroke?.cap === 'square' ? Math.SQRT2 : 1;
  const geometry = expand(contourBounds(contours), strokeOutset * Math.max(miterOutset, capOutset));
  const blurOutset = effects?.blur ? Math.ceil(effects.blur * 3) + 2 : 0;
  const content = expand(geometry, blurOutset);
  if (!effects?.shadow) return content;
  const { offset, sigma } = effects.shadow;
  const [x, y, width, height] = expand(content, Math.ceil(sigma * 3) + 2);
  const left = Math.min(content[0], x + offset[0]), top = Math.min(content[1], y + offset[1]);
  const right = Math.max(content[0] + content[2], x + offset[0] + width);
  const bottom = Math.max(content[1] + content[3], y + offset[1] + height);
  return [left, top, right - left, bottom - top];
}

export function shapeBounds(shape: ShapeDraw): Rect {
  'worklet';
  const bounds = shapeLayerBounds(shape);
  if (!shape.mask) return bounds;
  const maskRect = shape.mask.kind === 'bitmap'
    ? shape.mask.bounds
    : contourBounds(shape.mask.contours);
  if (!maskRect) return bounds;
  const [x, y, width, height] = maskRect;
  const left = Math.max(x, bounds[0]), top = Math.max(y, bounds[1]);
  const right = Math.min(x + width, bounds[0] + bounds[2]), bottom = Math.min(y + height, bounds[1] + bounds[3]);
  return right <= left || bottom <= top ? [0, 0, 0, 0] : [left, top, right - left, bottom - top];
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

export function roundedRectContour(width: number, height: number, radii: readonly [number, number, number, number]): ShapeContour {
  const [tl, tr, br, bl] = radii;
  const scale = Math.min(1, width / (tl + tr), width / (bl + br), height / (tl + bl), height / (tr + br));
  const corners = [tl * scale, tr * scale, br * scale, bl * scale];
  const points: readonly Point[] = [[0, 0], [width, 0], [width, height], [0, height]];
  const directions: readonly Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const control = 4 / 3 * Math.tan(Math.PI / 8);
  const segments: PathSegment[] = [];
  for (let step = 1; step <= 4; step += 1) {
    const index = step % 4;
    const [x, y] = points[index];
    const [ix, iy] = directions[(index + 3) % 4];
    const [ox, oy] = directions[index];
    const radius = corners[index];
    segments.push({ kind: 'line', to: [x - ix * radius, y - iy * radius] });
    if (radius > 0) {
      const remaining = radius * (1 - control);
      segments.push({ kind: 'cubic', control1: [x - ix * remaining, y - iy * remaining],
        control2: [x + ox * remaining, y + oy * remaining], to: [x + ox * radius, y + oy * radius] });
    }
  }
  return { from: [corners[0], 0], segments, closed: true };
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

function insideContours(contours: readonly ShapeContour[], fillRule: ShapeDraw['fillRule'], x: number, y: number): boolean {
  'worklet';
  let winding = 0;
  for (const contour of contours) {
    const end = contour.segments[contour.segments.length - 1].to;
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

export function hitShapeMask(mask: ShapeMask, x: number, y: number): boolean {
  'worklet';
  if (mask.kind === 'bitmap') {
    if (!mask.bounds) return true;
    const [left, top, width, height] = mask.bounds;
    return x >= left && y >= top && x <= left + width && y <= top + height;
  }
  return insideContours(mask.contours, mask.fillRule, x, y);
}

function hitContourStroke(contours: readonly ShapeContour[], width: number, x: number, y: number): boolean {
  'worklet';
  return contours.some((contour) => {
    const end = contour.segments[contour.segments.length - 1].to;
    return hitPath(contour, width, x, y) || (contour.closed && hitLine(end, contour.from, width, x, y));
  });
}

export function hitShape({ contours, stroke, strokeContours, fill, gradientFill, imageFill, fillRule, mask }: ShapeDraw, x: number, y: number): boolean {
  'worklet';
  if (mask && !hitShapeMask(mask, x, y)) return false;
  const alignment = stroke?.alignment ?? 'center';
  const inside = alignment !== 'center' && insideContours(contours, fillRule, x, y);
  if (stroke) {
    const belongsToStrokeSide = alignment === 'center' || (alignment === 'inside' ? inside : !inside);
    const width = belongsToStrokeSide ? stroke.width * (alignment === 'center' ? 1 : 2) : alignment === 'outside' ? 0.00001 : 0;
    if (width && hitContourStroke(strokeContours ?? contours, width, x, y)) return true;
  }
  if (!fill && !gradientFill && !imageFill) return false;
  return alignment === 'center' ? insideContours(contours, fillRule, x, y) : inside;
}
