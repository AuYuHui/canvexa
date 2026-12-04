import {
  resolveConnectorMarkers, type ConnectorControlHandle, type ConnectorMarker, type ConnectorStyle,
  type Point, type Rect, type StrokePath,
} from '@canvexa/core';
import { PaintStyle, Skia, type SkCanvas, type SkColor, type SkPaint } from 'react-native-skia';
import {
  mapSelectionPoint, selectionControls, selectionEdgeHandles, selectionSkewHandles,
  type SelectionAffine,
} from './sdk-selection-transform.js';

const freeformBlue = Skia.Color('#007AFF');
const freeformBorder = Skia.Color('rgba(0, 122, 255, 0.45)');
const freeformGreen = Skia.Color('#34C759');
const handleWhite = Skia.Color('#FFFFFF');
const handleShadow = Skia.Color('rgba(15, 23, 42, 0.16)');
const badgeShadow = Skia.Color('rgba(15, 23, 42, 0.14)');
const badgeRing = Skia.Color('rgba(15, 23, 42, 0.10)');

export function drawCircularHandle(
  canvas: SkCanvas,
  paint: SkPaint,
  x: number,
  y: number,
  radiusDp: number,
  fillColor: SkColor,
  zoom: number,
): void {
  'worklet';
  const invZoom = 1 / Math.max(1e-6, zoom);
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(handleShadow);
  canvas.drawCircle(x, y + invZoom, (radiusDp + 1.7) * invZoom, paint);
  paint.setColor(handleWhite);
  canvas.drawCircle(x, y, (radiusDp + 1.5) * invZoom, paint);
  paint.setColor(fillColor);
  canvas.drawCircle(x, y, radiusDp * invZoom, paint);
  paint.setStyle(PaintStyle.Stroke);
}

export function drawFreeformSelectionControls(
  canvas: SkCanvas,
  rect: Rect,
  zoom: number,
  handlePaint: SkPaint,
  affine: SelectionAffine | undefined,
  skew: boolean,
  edgeHandles: boolean,
  showRotationHandle: boolean,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  const controls = selectionControls(rect, zoom);
  const corners = (affine ? controls.corners.map((point) => mapSelectionPoint(affine.matrix, point)) : controls.corners)
    .map(([x, y]): Point => [x - ox, y - oy]);
  handlePaint.setStyle(PaintStyle.Stroke);
  handlePaint.setColor(freeformBorder);
  handlePaint.setStrokeWidth(1 / zoom);
  for (let i = 0; i < corners.length; i += 1) {
    canvas.drawLine(...corners[i], ...corners[(i + 1) % corners.length], handlePaint);
  }
  if (skew) {
    const radius = 5 / zoom;
    handlePaint.setColor(freeformBlue);
    handlePaint.setStrokeWidth(1.5 / zoom);
    for (const { handle: grip } of selectionSkewHandles(rect)) {
      const [wx, wy] = affine ? mapSelectionPoint(affine.matrix, grip) : grip;
      const x = wx - ox, y = wy - oy;
      canvas.drawLine(x - radius, y, x, y - radius, handlePaint);
      canvas.drawLine(x, y - radius, x + radius, y, handlePaint);
      canvas.drawLine(x + radius, y, x, y + radius, handlePaint);
      canvas.drawLine(x, y + radius, x - radius, y, handlePaint);
    }
    return;
  }
  if (rect[2] > 0 && rect[3] > 0) {
    for (const [x, y] of corners) {
      drawCircularHandle(canvas, handlePaint, x, y, 4.5, freeformBlue, zoom);
    }
    if (edgeHandles) {
      for (const { handle } of selectionEdgeHandles(rect)) {
        const [wx, wy] = affine ? mapSelectionPoint(affine.matrix, handle) : handle;
        drawCircularHandle(canvas, handlePaint, wx - ox, wy - oy, 4.5, freeformBlue, zoom);
      }
    }
  }
  if (showRotationHandle) {
    const stemRaw = affine ? mapSelectionPoint(affine.matrix, controls.middleTop) : controls.middleTop;
    const rotateRaw = affine ? mapSelectionPoint(affine.matrix, controls.rotate) : controls.rotate;
    const stem: Point = [stemRaw[0] - ox, stemRaw[1] - oy];
    const rotate: Point = [rotateRaw[0] - ox, rotateRaw[1] - oy];
    handlePaint.setStyle(PaintStyle.Stroke);
    handlePaint.setColor(freeformBorder);
    handlePaint.setStrokeWidth(1 / zoom);
    canvas.drawLine(...stem, ...rotate, handlePaint);
    drawCircularHandle(canvas, handlePaint, rotate[0], rotate[1], 4.5, freeformBlue, zoom);
  }
}

export function drawConnectorControlHandles(
  canvas: SkCanvas,
  handles: readonly [Point | null, Point | null] | null,
  routeHandles: readonly ConnectorControlHandle[] | undefined,
  zoom: number,
  handlePaint: SkPaint,
  endpointColor: SkColor,
  freeform: boolean,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  if (handles) {
    if (freeform) {
      for (const point of handles) {
        if (point) drawCircularHandle(canvas, handlePaint, point[0] - ox, point[1] - oy, 5, endpointColor, zoom);
      }
    } else {
      handlePaint.setStyle(PaintStyle.Stroke);
      handlePaint.setColor(endpointColor);
      handlePaint.setStrokeWidth(2 / zoom);
      for (const point of handles) {
        if (point) canvas.drawCircle(point[0] - ox, point[1] - oy, 8 / zoom, handlePaint);
      }
    }
  }
  if (routeHandles?.length) {
    for (const { world: [wx, wy] } of routeHandles) {
      drawCircularHandle(canvas, handlePaint, wx - ox, wy - oy, 5.5, freeformGreen, zoom);
    }
  }
}

export function computePortOutwardNormal(port: Point, worldBounds: Rect | null): Point {
  'worklet';
  if (!worldBounds) return [0, -1];
  const [bx, by, bw, bh] = worldBounds;
  const cx = bx + bw * 0.5;
  const cy = by + bh * 0.5;
  const rx = (port[0] - cx) / Math.max(1e-6, bw * 0.5);
  const ry = (port[1] - cy) / Math.max(1e-6, bh * 0.5);
  if (Math.abs(rx) >= Math.abs(ry)) return [rx >= 0 ? 1 : -1, 0];
  return [0, ry >= 0 ? 1 : -1];
}

export function drawSelectedPortBadge(
  canvas: SkCanvas,
  paint: SkPaint,
  centerX: number,
  centerY: number,
  nx: number,
  ny: number,
  zoom: number,
): void {
  'worklet';
  const invZoom = 1 / Math.max(1e-6, zoom);
  const radius = 10 * invZoom;
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(badgeShadow);
  canvas.drawCircle(centerX, centerY + 1.5 * invZoom, 10.5 * invZoom, paint);
  paint.setColor(handleWhite);
  canvas.drawCircle(centerX, centerY, radius, paint);
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(badgeRing);
  paint.setStrokeWidth(1 * invZoom);
  canvas.drawCircle(centerX, centerY, radius, paint);

  paint.setColor(freeformBlue);
  paint.setStrokeWidth(1.8 * invZoom);
  const tailX = centerX - nx * 4 * invZoom;
  const tailY = centerY - ny * 4 * invZoom;
  const tipX = centerX + nx * 4 * invZoom;
  const tipY = centerY + ny * 4 * invZoom;
  const px = -ny;
  const py = nx;
  const wingBaseX = centerX + nx * 0.6 * invZoom;
  const wingBaseY = centerY + ny * 0.6 * invZoom;
  const wingSpan = 3.2 * invZoom;
  canvas.drawLine(tailX, tailY, tipX, tipY, paint);
  canvas.drawLine(wingBaseX + px * wingSpan, wingBaseY + py * wingSpan, tipX, tipY, paint);
  canvas.drawLine(wingBaseX - px * wingSpan, wingBaseY - py * wingSpan, tipX, tipY, paint);
}

function unitDirection(from: Point, to: Point): Point | null {
  'worklet';
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) return null;
  return [dx / len, dy / len];
}

function connectorEndTangent(stroke: StrokePath, side: 'start' | 'end'): readonly [Point, Point] | null {
  'worklet';
  if (!stroke.segments.length) return null;
  if (side === 'start') {
    const tip = stroke.from;
    const first = stroke.segments[0];
    let dir: Point | null = null;
    if (first.kind === 'line') dir = unitDirection(first.to, tip);
    else if (first.kind === 'quad') dir = unitDirection(first.control, tip) ?? unitDirection(first.to, tip);
    else dir = unitDirection(first.control1, tip) ?? unitDirection(first.control2, tip) ?? unitDirection(first.to, tip);
    return dir ? [tip, dir] : null;
  }
  const lastIndex = stroke.segments.length - 1;
  const last = stroke.segments[lastIndex];
  const prevTo = lastIndex === 0 ? stroke.from : stroke.segments[lastIndex - 1].to;
  const tip = last.to;
  let dir: Point | null = null;
  if (last.kind === 'line') dir = unitDirection(prevTo, tip);
  else if (last.kind === 'quad') dir = unitDirection(last.control, tip) ?? unitDirection(prevTo, tip);
  else dir = unitDirection(last.control2, tip) ?? unitDirection(last.control1, tip) ?? unitDirection(prevTo, tip);
  return dir ? [tip, dir] : null;
}

function drawConnectorMarker(
  canvas: SkCanvas,
  paint: SkPaint,
  marker: ConnectorMarker,
  tip: Point,
  dir: Point,
  strokeWidth: number,
  color: SkColor,
  ox: number,
  oy: number,
): void {
  'worklet';
  if (marker === 'none') return;
  const tx = tip[0] - ox;
  const ty = tip[1] - oy;
  const ux = dir[0];
  const uy = dir[1];
  const px = -uy;
  const py = ux;
  const size = Math.max(8, strokeWidth * 3.8);
  const halfWing = size * 0.56;

  if (marker === 'open-arrow') {
    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(color);
    paint.setStrokeWidth(strokeWidth);
    const bx = tx - ux * size;
    const by = ty - uy * size;
    canvas.drawLine(bx + px * halfWing, by + py * halfWing, tx, ty, paint);
    canvas.drawLine(tx, ty, bx - px * halfWing, by - py * halfWing, paint);
    return;
  }

  if (marker === 'bar') {
    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(color);
    paint.setStrokeWidth(strokeWidth);
    const barHalf = Math.max(5, strokeWidth * 2.4);
    canvas.drawLine(tx - px * barHalf, ty - py * barHalf, tx + px * barHalf, ty + py * barHalf, paint);
    return;
  }

  if (marker === 'dot' || marker === 'open-dot') {
    const r = Math.max(3.5, strokeWidth * 1.6);
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(marker === 'dot' ? color : handleWhite);
    canvas.drawCircle(tx, ty, r, paint);
    if (marker === 'open-dot') {
      paint.setStyle(PaintStyle.Stroke);
      paint.setColor(color);
      paint.setStrokeWidth(strokeWidth);
      canvas.drawCircle(tx, ty, r, paint);
    } else {
      paint.setStyle(PaintStyle.Stroke);
    }
    return;
  }

  // 'arrow' or 'barbed-arrow'
  const bx = tx - ux * size;
  const by = ty - uy * size;
  const lx = bx + px * halfWing;
  const ly = by + py * halfWing;
  const rx = bx - px * halfWing;
  const ry = by - py * halfWing;
  if (typeof Skia.PathBuilder?.Make === 'function') {
    const builder = Skia.PathBuilder.Make();
    let path: ReturnType<typeof builder.detach> | null = null;
    try {
      builder.moveTo(tx, ty);
      builder.lineTo(lx, ly);
      if (marker === 'barbed-arrow') {
        builder.lineTo(tx - ux * size * 0.68, ty - uy * size * 0.68);
      }
      builder.lineTo(rx, ry);
      builder.close();
      path = builder.detach();
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(color);
      canvas.drawPath(path, paint);
    } finally {
      paint.setStyle(PaintStyle.Stroke);
      path?.dispose();
      builder.dispose();
    }
  } else {
    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(color);
    paint.setStrokeWidth(strokeWidth);
    canvas.drawLine(lx, ly, tx, ty, paint);
    canvas.drawLine(tx, ty, rx, ry, paint);
  }
}

export function drawConnectorMarkers(
  canvas: SkCanvas,
  paint: SkPaint,
  stroke: StrokePath,
  style: ConnectorStyle,
  legacyArrows: readonly (readonly [Point, Point, Point])[],
  color: SkColor,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  if (style.startMarker === undefined && style.endMarker === undefined) {
    for (const [left, tip, right] of legacyArrows) {
      canvas.drawLine(left[0] - ox, left[1] - oy, tip[0] - ox, tip[1] - oy, paint);
      canvas.drawLine(tip[0] - ox, tip[1] - oy, right[0] - ox, right[1] - oy, paint);
    }
    return;
  }
  const [startMarker, endMarker] = resolveConnectorMarkers(style);
  if (startMarker !== 'none') {
    const startTangent = connectorEndTangent(stroke, 'start');
    if (startTangent) {
      drawConnectorMarker(canvas, paint, startMarker, startTangent[0], startTangent[1], style.width, color, ox, oy);
    }
  }
  if (endMarker !== 'none') {
    const endTangent = connectorEndTangent(stroke, 'end');
    if (endTangent) {
      drawConnectorMarker(canvas, paint, endMarker, endTangent[0], endTangent[1], style.width, color, ox, oy);
    }
  }
}
