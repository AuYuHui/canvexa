import {
  resolveConnectorMarkers, type ConnectorControlHandle, type ConnectorMarker, type ConnectorStyle,
  type Point, type Rect, type StrokePath,
} from '@canvexa/core';
import { PaintStyle, Skia, type SkCanvas, type SkColor, type SkPaint } from 'react-native-skia';
import type { CanvasHoverFeedback } from './canvas-hover-cursor.js';
import {
  RULER_HALF_HEIGHT_DP, RULER_HALF_WIDTH_DP, type CanvasRulerRenderState,
} from './canvas-straightedge.js';
import type { CanvasParametricHandleDescriptor } from './canvas-view-special-handles.js';
import type { CanvasElementHandleMode } from './sdk-scene-types.js';
import {
  mapSelectionPoint, selectionControls, selectionEdgeHandles, selectionSkewHandles,
  type SelectionAffine,
} from './sdk-selection-transform.js';

const freeformBlue = Skia.Color('#007AFF');
const freeformBorder = Skia.Color('rgba(0, 122, 255, 0.45)');
const lassoFill = Skia.Color('rgba(0, 122, 255, 0.08)');
const hoverBlueHalo = Skia.Color('rgba(0, 122, 255, 0.22)');
const hoverGreenHalo = Skia.Color('rgba(52, 199, 89, 0.25)');
const cursorDark = Skia.Color('#111827');
const cursorShadow = Skia.Color('rgba(15, 23, 42, 0.24)');
const hoverPenDot = Skia.Color('rgba(15, 23, 42, 0.55)');
const freeformGreen = Skia.Color('#34C759');
const handleWhite = Skia.Color('#FFFFFF');
const lockedGray = Skia.Color('#9CA3AF');
const lockedBorder = Skia.Color('rgba(156, 163, 175, 0.55)');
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

export function drawLockedHandle(
  canvas: SkCanvas,
  paint: SkPaint,
  x: number,
  y: number,
  radiusDp: number,
  zoom: number,
): void {
  'worklet';
  const invZoom = 1 / Math.max(1e-6, zoom);
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(handleShadow);
  canvas.drawCircle(x, y + invZoom, (radiusDp + 1.5) * invZoom, paint);
  paint.setColor(handleWhite);
  canvas.drawCircle(x, y, (radiusDp + 1.2) * invZoom, paint);
  paint.setColor(lockedGray);
  canvas.drawCircle(x, y, radiusDp * invZoom, paint);
  const arm = radiusDp * 0.46 * invZoom;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(1.35 * invZoom);
  canvas.drawLine(x - arm, y - arm, x + arm, y + arm, paint);
  canvas.drawLine(x + arm, y - arm, x - arm, y + arm, paint);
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
  handleMode: CanvasElementHandleMode = 'default',
  cornerRadiusKnob?: Point,
  locked = false,
): void {
  'worklet';
  const controls = selectionControls(rect, zoom);
  const corners = (affine ? controls.corners.map((point) => mapSelectionPoint(affine.matrix, point)) : controls.corners)
    .map(([x, y]): Point => [x - ox, y - oy]);
  handlePaint.setStyle(PaintStyle.Stroke);
  handlePaint.setColor(locked ? lockedBorder : freeformBorder);
  handlePaint.setStrokeWidth(1 / zoom);
  for (let i = 0; i < corners.length; i += 1) {
    canvas.drawLine(...corners[i], ...corners[(i + 1) % corners.length], handlePaint);
  }
  if (locked) {
    if (rect[2] > 0 && rect[3] > 0) {
      for (const [x, y] of corners) {
        drawLockedHandle(canvas, handlePaint, x, y, 5, zoom);
      }
      for (const { handle } of selectionEdgeHandles(rect)) {
        const [wx, wy] = affine ? mapSelectionPoint(affine.matrix, handle) : handle;
        drawLockedHandle(canvas, handlePaint, wx - ox, wy - oy, 5, zoom);
      }
    }
    return;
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
    if (handleMode === 'textbox') {
      for (const grip of selectionEdgeHandles(rect)) {
        if (grip.axis !== 'x') continue;
        const [wx, wy] = affine ? mapSelectionPoint(affine.matrix, grip.handle) : grip.handle;
        drawCircularHandle(canvas, handlePaint, wx - ox, wy - oy, 4.5, freeformBlue, zoom);
      }
      const [brx, bry] = corners[2];
      drawCircularHandle(canvas, handlePaint, brx, bry, 5, freeformGreen, zoom);
    } else if (handleMode === 'four-corner') {
      for (const [x, y] of corners) {
        drawCircularHandle(canvas, handlePaint, x, y, 4.5, freeformBlue, zoom);
      }
    } else {
      for (const [x, y] of corners) {
        drawCircularHandle(canvas, handlePaint, x, y, 4.5, freeformBlue, zoom);
      }
      if (edgeHandles) {
        for (const { handle } of selectionEdgeHandles(rect)) {
          const [wx, wy] = affine ? mapSelectionPoint(affine.matrix, handle) : handle;
          drawCircularHandle(canvas, handlePaint, wx - ox, wy - oy, 4.5, freeformBlue, zoom);
        }
      }
      if (handleMode === 'rounded-rect' && cornerRadiusKnob) {
        const [kx, ky] = affine ? mapSelectionPoint(affine.matrix, cornerRadiusKnob) : cornerRadiusKnob;
        drawCircularHandle(canvas, handlePaint, kx - ox, ky - oy, 5, freeformGreen, zoom);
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

export function drawParametricHandles(
  canvas: SkCanvas,
  handles: readonly CanvasParametricHandleDescriptor[],
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  for (let i = 0; i < handles.length; i += 1) {
    const [wx, wy] = handles[i].point;
    drawCircularHandle(canvas, paint, wx - ox, wy - oy, 5, freeformGreen, zoom);
  }
}

export function drawFreeformCropControls(
  canvas: SkCanvas,
  handles: readonly { readonly world: Point }[],
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  const invZoom = 1 / Math.max(1e-6, zoom);
  const dash = typeof Skia.PathEffect?.MakeDash === 'function'
    ? Skia.PathEffect.MakeDash([5 * invZoom, 4 * invZoom], 0)
    : null;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(cursorDark);
  paint.setStrokeWidth(1.5 * invZoom);
  if (dash) paint.setPathEffect(dash);
  try {
    for (let i = 0; i < handles.length; i += 2) {
      const a = handles[i].world;
      const b = handles[(i + 2) % handles.length].world;
      canvas.drawLine(a[0] - ox, a[1] - oy, b[0] - ox, b[1] - oy, paint);
    }
  } finally {
    if (dash) {
      paint.setPathEffect(null);
      dash.dispose();
    }
  }
  for (let i = 0; i < handles.length; i += 1) {
    const [wx, wy] = handles[i].world;
    drawCircularHandle(canvas, paint, wx - ox, wy - oy, 4.5, cursorDark, zoom);
  }
}

export function drawLassoPath(
  canvas: SkCanvas,
  points: readonly Point[],
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  if (points.length < 2) return;
  const invZoom = 1 / Math.max(1e-6, zoom);
  if (typeof Skia.PathBuilder?.Make === 'function') {
    const builder = Skia.PathBuilder.Make();
    let path: ReturnType<typeof builder.detach> | null = null;
    const dash = typeof Skia.PathEffect?.MakeDash === 'function'
      ? Skia.PathEffect.MakeDash([6 * invZoom, 4 * invZoom], 0)
      : null;
    try {
      builder.moveTo(points[0][0] - ox, points[0][1] - oy);
      for (let i = 1; i < points.length; i += 1) {
        builder.lineTo(points[i][0] - ox, points[i][1] - oy);
      }
      if (points.length >= 3) builder.close();
      path = builder.detach();
      if (points.length >= 3) {
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(lassoFill);
        canvas.drawPath(path, paint);
      }
      paint.setStyle(PaintStyle.Stroke);
      paint.setColor(freeformBlue);
      paint.setStrokeWidth(1.6 * invZoom);
      if (dash) paint.setPathEffect(dash);
      canvas.drawPath(path, paint);
    } finally {
      if (dash) {
        paint.setPathEffect(null);
        dash.dispose();
      }
      paint.setStyle(PaintStyle.Stroke);
      path?.dispose();
      builder.dispose();
    }
    return;
  }
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(freeformBlue);
  paint.setStrokeWidth(1.6 * invZoom);
  for (let i = 1; i < points.length; i += 1) {
    canvas.drawLine(points[i - 1][0] - ox, points[i - 1][1] - oy, points[i][0] - ox, points[i][1] - oy, paint);
  }
}

function drawTwoPassCursorPath(
  canvas: SkCanvas,
  path: ReturnType<ReturnType<typeof Skia.PathBuilder.Make>['detach']>,
  invZoom: number,
  paint: SkPaint,
): void {
  'worklet';
  canvas.save();
  canvas.translate(0, 0.8 * invZoom);
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(cursorShadow);
  paint.setStrokeWidth(3.6 * invZoom);
  canvas.drawPath(path, paint);
  canvas.restore();

  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(2.8 * invZoom);
  canvas.drawPath(path, paint);

  paint.setStyle(PaintStyle.Fill);
  paint.setColor(cursorDark);
  canvas.drawPath(path, paint);
  paint.setStyle(PaintStyle.Stroke);
}

function drawResizeArrowCursor(
  canvas: SkCanvas,
  wx: number,
  wy: number,
  angleRad: number,
  invZoom: number,
  paint: SkPaint,
): void {
  'worklet';
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const s = invZoom;
  // 19dp closed symmetrical double-headed arrow polygon along X-axis
  const verts: readonly (readonly [number, number])[] = [
    [-9.5, 0], [-4.6, -4.5], [-4.6, -1.15], [4.6, -1.15], [4.6, -4.5],
    [9.5, 0], [4.6, 4.5], [4.6, 1.15], [-4.6, 1.15], [-4.6, 4.5],
  ];
  if (typeof Skia.PathBuilder?.Make === 'function') {
    const builder = Skia.PathBuilder.Make();
    let path: ReturnType<typeof builder.detach> | null = null;
    try {
      for (let i = 0; i < verts.length; i += 1) {
        const lx = verts[i][0] * s;
        const ly = verts[i][1] * s;
        const px = wx + lx * cos - ly * sin;
        const py = wy + lx * sin + ly * cos;
        if (i === 0) builder.moveTo(px, py);
        else builder.lineTo(px, py);
      }
      builder.close();
      path = builder.detach();
      drawTwoPassCursorPath(canvas, path, invZoom, paint);
    } finally {
      path?.dispose();
      builder.dispose();
    }
    return;
  }
  const dx = 9 * s * cos;
  const dy = 9 * s * sin;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(3.4 * s);
  canvas.drawLine(wx - dx, wy - dy, wx + dx, wy + dy, paint);
  paint.setColor(cursorDark);
  paint.setStrokeWidth(1.6 * s);
  canvas.drawLine(wx - dx, wy - dy, wx + dx, wy + dy, paint);
}

function drawRotateArcCursor(
  canvas: SkCanvas,
  wx: number,
  wy: number,
  cornerIndex: number | undefined,
  invZoom: number,
  paint: SkPaint,
): void {
  'worklet';
  // Orient curved double-headed arc tangentially around the hovered corner
  const baseAngle = cornerIndex === 0 ? (-3 * Math.PI) / 4
    : cornerIndex === 1 ? -Math.PI / 4
    : cornerIndex === 2 ? Math.PI / 4
    : cornerIndex === 3 ? (3 * Math.PI) / 4
    : -Math.PI / 2;
  const cosB = Math.cos(baseAngle);
  const sinB = Math.sin(baseAngle);
  const s = invZoom;
  const cx = -7.8;
  const rMid = 9.2;
  const rOut = rMid + 1.15;
  const rIn = rMid - 1.15;
  const halfSweep = 0.68; // ~39° each side (~78° ribbon + 2 arrowheads ~= 18dp chord)
  const tipSweep = 1.02;  // ~58° to arrowhead tip
  const wingIn = rMid - 4.1;
  const wingOut = rMid + 4.1;

  if (typeof Skia.PathBuilder?.Make === 'function') {
    const builder = Skia.PathBuilder.Make();
    let path: ReturnType<typeof builder.detach> | null = null;
    try {
      const addPt = (lx: number, ly: number, first: boolean) => {
        const px = wx + (lx * cosB - ly * sinB) * s;
        const py = wy + (lx * sinB + ly * cosB) * s;
        if (first) builder.moveTo(px, py);
        else builder.lineTo(px, py);
      };
      // Start at negative-angle tip -> outer wing -> outer arc -> positive outer wing -> positive tip
      addPt(cx + rMid * Math.cos(-tipSweep), rMid * Math.sin(-tipSweep), true);
      addPt(cx + wingOut * Math.cos(-halfSweep), wingOut * Math.sin(-halfSweep), false);
      const steps = 6;
      for (let i = 0; i <= steps; i += 1) {
        const a = -halfSweep + (2 * halfSweep * i) / steps;
        addPt(cx + rOut * Math.cos(a), rOut * Math.sin(a), false);
      }
      addPt(cx + wingOut * Math.cos(halfSweep), wingOut * Math.sin(halfSweep), false);
      addPt(cx + rMid * Math.cos(tipSweep), rMid * Math.sin(tipSweep), false);
      addPt(cx + wingIn * Math.cos(halfSweep), wingIn * Math.sin(halfSweep), false);
      for (let i = steps; i >= 0; i -= 1) {
        const a = -halfSweep + (2 * halfSweep * i) / steps;
        addPt(cx + rIn * Math.cos(a), rIn * Math.sin(a), false);
      }
      addPt(cx + wingIn * Math.cos(-halfSweep), wingIn * Math.sin(-halfSweep), false);
      builder.close();
      path = builder.detach();
      drawTwoPassCursorPath(canvas, path, invZoom, paint);
    } finally {
      path?.dispose();
      builder.dispose();
    }
    return;
  }
  const span = 7 * s;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(3.2 * s);
  canvas.drawLine(wx - span, wy, wx + span, wy, paint);
  paint.setColor(cursorDark);
  paint.setStrokeWidth(1.6 * s);
  canvas.drawLine(wx - span, wy, wx + span, wy, paint);
}

function drawCrosshairCursor(
  canvas: SkCanvas,
  wx: number,
  wy: number,
  invZoom: number,
  paint: SkPaint,
  penWidth: number | undefined,
): void {
  'worklet';
  const arm = 9 * invZoom;
  const gap = 1.6 * invZoom;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(3.4 * invZoom);
  canvas.drawLine(wx - arm, wy, wx - gap, wy, paint);
  canvas.drawLine(wx + gap, wy, wx + arm, wy, paint);
  canvas.drawLine(wx, wy - arm, wx, wy - gap, paint);
  canvas.drawLine(wx, wy + gap, wx, wy + arm, paint);

  paint.setColor(cursorDark);
  paint.setStrokeWidth(1.5 * invZoom);
  canvas.drawLine(wx - arm, wy, wx - gap, wy, paint);
  canvas.drawLine(wx + gap, wy, wx + arm, wy, paint);
  canvas.drawLine(wx, wy - arm, wx, wy - gap, paint);
  canvas.drawLine(wx, wy + gap, wx, wy + arm, paint);

  if (penWidth !== undefined && penWidth > 0) {
    const r = Math.max(1.5 * invZoom, Math.min(6 * invZoom, penWidth * 0.5));
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(hoverPenDot);
    canvas.drawCircle(wx, wy, r, paint);
    paint.setStyle(PaintStyle.Stroke);
  }
}

function drawEraserCursor(
  canvas: SkCanvas,
  wx: number,
  wy: number,
  invZoom: number,
  paint: SkPaint,
): void {
  'worklet';
  const r = 8 * invZoom;
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(handleWhite);
  paint.setStrokeWidth(3.4 * invZoom);
  canvas.drawCircle(wx, wy, r, paint);
  paint.setColor(cursorDark);
  paint.setStrokeWidth(1.5 * invZoom);
  canvas.drawCircle(wx, wy, r, paint);
}

export function drawHoverFeedback(
  canvas: SkCanvas,
  feedback: CanvasHoverFeedback,
  zoom: number,
  paint: SkPaint,
  renderCustomCursor = false,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  const invZoom = 1 / Math.max(1e-6, zoom);
  const { targetKind, targetPoint, worldPoint, cursor, cornerIndex, penWidth } = feedback;

  // 1. Subtle handle highlight halo (always drawn when hovering handles/knobs/ports)
  if (targetPoint && (targetKind === 'corner' || targetKind === 'edge'
    || targetKind === 'connector-handle' || targetKind === 'connector-port')) {
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(hoverBlueHalo);
    canvas.drawCircle(targetPoint[0] - ox, targetPoint[1] - oy, 9 * invZoom, paint);
    paint.setStyle(PaintStyle.Stroke);
  } else if (targetPoint && (targetKind === 'corner-radius' || targetKind === 'textbox-scale'
    || targetKind === 'connector-bend')) {
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(hoverGreenHalo);
    canvas.drawCircle(targetPoint[0] - ox, targetPoint[1] - oy, 9.5 * invZoom, paint);
    paint.setStyle(PaintStyle.Stroke);
  }

  // 2. Crisp 2-pass macOS/Figma-grade Skia vector cursor (iPadOS/iOS when native blob is hidden)
  const wx = worldPoint[0] - ox;
  const wy = worldPoint[1] - oy;
  if (renderCustomCursor) {
    if (cursor === 'ew-resize') {
      drawResizeArrowCursor(canvas, wx, wy, 0, invZoom, paint);
      return;
    }
    if (cursor === 'ns-resize') {
      drawResizeArrowCursor(canvas, wx, wy, Math.PI * 0.5, invZoom, paint);
      return;
    }
    if (cursor === 'nwse-resize') {
      drawResizeArrowCursor(canvas, wx, wy, Math.PI * 0.25, invZoom, paint);
      return;
    }
    if (cursor === 'nesw-resize') {
      drawResizeArrowCursor(canvas, wx, wy, -Math.PI * 0.25, invZoom, paint);
      return;
    }
    if (cursor === 'rotate') {
      drawRotateArcCursor(canvas, wx, wy, cornerIndex, invZoom, paint);
      return;
    }
    if (cursor === 'crosshair') {
      drawCrosshairCursor(canvas, wx, wy, invZoom, paint, penWidth);
      return;
    }
    if (cursor === 'eraser') {
      drawEraserCursor(canvas, wx, wy, invZoom, paint);
      return;
    }
    return;
  }

  // 3. Minimal non-cursor tool reticles when platform renders native pointer icons (e.g. Android)
  if (cursor === 'eraser') {
    drawEraserCursor(canvas, wx, wy, invZoom, paint);
  } else if (penWidth !== undefined && penWidth > 0) {
    const r = Math.max(2 * invZoom, penWidth * 0.5);
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(hoverPenDot);
    canvas.drawCircle(wx, wy, r, paint);
    paint.setStyle(PaintStyle.Stroke);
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

const rulerBodyFill = Skia.Color('rgba(248, 250, 252, 0.88)');
const rulerBorderColor = Skia.Color('rgba(15, 23, 42, 0.28)');
const rulerTickColor = Skia.Color('rgba(51, 65, 85, 0.72)');
const rulerBadgeFill = Skia.Color('rgba(15, 23, 42, 0.86)');
const rulerBadgeText = Skia.Color('#F8FAFC');
const eraserCursorFill = Skia.Color('rgba(239, 68, 68, 0.14)');
const eraserCursorStroke = Skia.Color('rgba(239, 68, 68, 0.85)');
const freeformBadgeFill = Skia.Color('#E5C138');
const classicBadgeFill = Skia.Color('#0EA5E9');
const freeformBadgeInk = Skia.Color('#1E293B');

/** 7-segment vector digit (`0-9`) in screen dp for crisp Skia worklet angle badges without SkFont allocation. */
function drawRulerVectorDigit(canvas: SkCanvas, paint: SkPaint, digit: number, x: number, y: number, w: number, h: number): void {
  'worklet';
  const hm = h * 0.5;
  // Segments: top, top-right, bottom-right, bottom, bottom-left, top-left, middle
  const mask = digit === 0 ? 0b0111111
    : digit === 1 ? 0b0000110
      : digit === 2 ? 0b1011011
        : digit === 3 ? 0b1001111
          : digit === 4 ? 0b1100110
            : digit === 5 ? 0b1101101
              : digit === 6 ? 0b1111101
                : digit === 7 ? 0b0000111
                  : digit === 8 ? 0b1111111
                    : 0b1101111;
  if (mask & 1) canvas.drawLine(x, y, x + w, y, paint);
  if (mask & 2) canvas.drawLine(x + w, y, x + w, y + hm, paint);
  if (mask & 4) canvas.drawLine(x + w, y + hm, x + w, y + h, paint);
  if (mask & 8) canvas.drawLine(x, y + h, x + w, y + h, paint);
  if (mask & 16) canvas.drawLine(x, y + hm, x, y + h, paint);
  if (mask & 32) canvas.drawLine(x, y, x, y + hm, paint);
  if (mask & 64) canvas.drawLine(x, y + hm, x + w, y + hm, paint);
}

/** Draw the translucent calibrated Freeform straightedge bar (`500dp x 48dp` screen space) with tick marks & degree badge. */
export function drawStraightedgeRuler(
  canvas: SkCanvas,
  ruler: CanvasRulerRenderState,
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  if (!ruler.visible || !Number.isFinite(zoom) || zoom <= 0) return;
  const cx = (ruler.center[0] - ruler.cameraX) / zoom - ox;
  const cy = (ruler.center[1] - ruler.cameraY) / zoom - oy;
  const hw = RULER_HALF_WIDTH_DP;
  const hh = RULER_HALF_HEIGHT_DP;

  canvas.save();
  try {
    canvas.translate(cx, cy);
    canvas.scale(1 / zoom, 1 / zoom);
    canvas.rotate(ruler.angleDeg, 0, 0);

    const bodyRect = Skia.XYWHRect(-hw, -hh, hw * 2, hh * 2);
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(rulerBodyFill);
    canvas.drawRect(bodyRect, paint);

    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(rulerBorderColor);
    paint.setStrokeWidth(1.25);
    canvas.drawRect(bodyRect, paint);

    // Calibrated tick marks along both top and bottom straightedge edges.
    paint.setColor(rulerTickColor);
    for (let x = -hw + 10; x <= hw - 10; x += 10) {
      const dist = Math.abs(x);
      const isMajor = dist % 50 === 0;
      const isMedium = !isMajor && dist % 20 === 0;
      const len = isMajor ? 10 : isMedium ? 7 : 4.5;
      paint.setStrokeWidth(isMajor ? 1.25 : 0.9);
      canvas.drawLine(x, -hh, x, -hh + len, paint);
      canvas.drawLine(x, hh, x, hh - len, paint);
    }

    // Centered circular degree badge showing upright angle readout (e.g. 0°, 45°, 90°).
    canvas.rotate(-ruler.angleDeg, 0, 0);
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(rulerBadgeFill);
    canvas.drawCircle(0, 0, 17, paint);
    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(handleWhite);
    paint.setStrokeWidth(1.25);
    canvas.drawCircle(0, 0, 17, paint);

    const rounded = Math.abs(Math.round(ruler.angleDeg)) % 181;
    const digits: number[] = rounded >= 100
      ? [Math.floor(rounded / 100), Math.floor((rounded % 100) / 10), rounded % 10]
      : rounded >= 10
        ? [Math.floor(rounded / 10), rounded % 10]
        : [rounded];
    const dw = 5;
    const dh = 9;
    const gap = 2.5;
    const totalW = digits.length * dw + (digits.length - 1) * gap + 4;
    let cursorX = -totalW * 0.5;
    const topY = -dh * 0.5;
    paint.setColor(rulerBadgeText);
    paint.setStrokeWidth(1.3);
    for (let i = 0; i < digits.length; i += 1) {
      drawRulerVectorDigit(canvas, paint, digits[i], cursorX, topY, dw, dh);
      cursorX += dw + gap;
    }
    canvas.drawCircle(cursorX + 1, topY + 1.5, 1.5, paint);
  } finally {
    canvas.restore();
    paint.setStyle(PaintStyle.Stroke);
  }
}

/** Subtle live circular cursor showing pixel-eraser radius in world space. */
export function drawPixelEraserCursor(
  canvas: SkCanvas,
  center: Point,
  radius: number,
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  const cx = center[0] - ox;
  const cy = center[1] - oy;
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(eraserCursorFill);
  canvas.drawCircle(cx, cy, radius, paint);
  paint.setStyle(PaintStyle.Stroke);
  paint.setColor(eraserCursorStroke);
  paint.setStrokeWidth(1.5 / zoom);
  canvas.drawCircle(cx, cy, radius, paint);
}

/** Compact screen-space numeric distance pill (e.g. `24`, `180`) centered on spacing & equal-size guides. */
export function drawSnapDistancePill(
  canvas: SkCanvas,
  paint: SkPaint,
  cx: number,
  cy: number,
  distance: number,
  zoom: number,
  isFreeform: boolean,
): void {
  'worklet';
  const value = Math.max(0, Math.min(9999, Math.round(distance)));
  if (!Number.isFinite(zoom) || zoom <= 0) return;
  const digits: number[] = [];
  if (value === 0) {
    digits.push(0);
  } else {
    let rem = value;
    while (rem > 0) {
      digits.unshift(rem % 10);
      rem = Math.floor(rem / 10);
    }
  }
  const dw = 4.5;
  const dh = 8;
  const gap = 2;
  const textW = digits.length * dw + (digits.length - 1) * gap;
  const pillW = textW + 10;
  const pillH = 15;

  canvas.save();
  try {
    canvas.translate(cx, cy);
    canvas.scale(1 / zoom, 1 / zoom);
    const rect = Skia.XYWHRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH);
    paint.setStyle(PaintStyle.Fill);
    paint.setColor(isFreeform ? freeformBadgeFill : classicBadgeFill);
    canvas.drawRect(rect, paint);

    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(isFreeform ? freeformBadgeInk : handleWhite);
    paint.setStrokeWidth(1.2);
    let x = -textW * 0.5;
    const y = -dh * 0.5;
    for (let i = 0; i < digits.length; i += 1) {
      drawRulerVectorDigit(canvas, paint, digits[i], x, y, dw, dh);
      x += dw + gap;
    }
  } finally {
    canvas.restore();
    paint.setStyle(PaintStyle.Stroke);
  }
}
