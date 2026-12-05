import {
  connectorControlHandles, imageCropHandles, imageCropRect, multiplyMatrix2D, pathControlHandles,
  shapeBounds,
  type CameraPose, type ConnectorControlHandle, type Matrix2D, type Point, type Rect, type ShapeDraw,
  type StrokePath, type VectorShapeMask,
} from '@canvexa/core';
import { BlendMode, ClipOp, FilterMode, MipmapMode, Skia, type SkCanvas, type SkPaint } from 'react-native-skia';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { drawCanvasAppearance } from './sdk-appearance-playback.js';
import { canvasNodeRaster } from './sdk-raster-plan.js';
import { canvasLodLevel } from './sdk-render-lod.js';
import { mapSelectionPoint, selectionControls, selectionSkewHandles, type SelectionAffine } from './sdk-selection-transform.js';
import { queryViewIndex } from './sdk-view-index.js';
import { type Node, type SdkDrawCounts, type SdkRenderFrame, type SdkScene } from './sdk-scene-types.js';
import {
  applyBitmapMask, createSdkPaints, drawImageParts, drawShape, drawStroke, drawWithEffectsLayer,
  prepareShapePath, toSkiaBlendMode, type PreparedContainerLayer, type PreparedPaintNode,
} from './sdk-scene-paint.js';
import { noClips } from './sdk-scene-prepare.js';
import {
  effectiveConnectorControlPlan, effectiveConnectorPath, effectiveDecorations, effectiveNodeMatrix,
  insideClips, position, selectedPortBadgeCenter, textSelectionNode,
} from './sdk-scene-query.js';
import {
  computePortOutwardNormal, drawConnectorControlHandles, drawConnectorMarkers,
  drawFreeformCropControls, drawFreeformSelectionControls, drawHoverFeedback, drawLassoPath,
  drawParametricHandles, drawPixelEraserCursor, drawSelectedPortBadge, drawSnapDistancePill,
  drawStraightedgeRuler,
} from './sdk-scene-draw-chrome.js';
import { drawFreeformPathEditChrome } from './sdk-path-edit.js';

export const FLOATING_ORIGIN_THRESHOLD = 1024;

export interface FloatingOriginTransform {
  readonly origin: Point;
  readonly camera: CameraPose;
}

/**
 * Computes a camera-relative floating origin anchor in JS float64 precision.
 * Subtracting `origin` from world coordinates and folding `origin * zoom` into
 * `camera.x / camera.y` keeps Skia float32 transforms near zero across ±1,000,000
 * world coordinates and zoom 1/64..32 (visual error <= 0.5 dp) without mutating Document/Scene.
 */
export function computeFloatingOrigin(
  camera: CameraPose,
  viewportSize: readonly [number, number],
  threshold?: number,
): FloatingOriginTransform {
  'worklet';
  const zoom = camera.zoom;
  if (!Number.isFinite(zoom) || zoom <= 0) {
    return { origin: [0, 0], camera };
  }
  const limit = threshold !== undefined ? threshold : 1024;
  const centerX = (viewportSize[0] * 0.5 - camera.x) / zoom;
  const centerY = (viewportSize[1] * 0.5 - camera.y) / zoom;
  if (!Number.isFinite(centerX) || !Number.isFinite(centerY)
    || (Math.abs(centerX) < limit && Math.abs(centerY) < limit)) {
    return { origin: [0, 0], camera };
  }
  const ox = Math.round(centerX);
  const oy = Math.round(centerY);
  return {
    origin: [ox, oy],
    camera: {
      x: camera.x + ox * zoom,
      y: camera.y + oy * zoom,
      zoom,
    },
  };
}

/** Relocates a StrokePath into camera-relative floating-origin space in float64 precision. */
export function relocateStrokePath(stroke: StrokePath, ox: number, oy: number): StrokePath {
  'worklet';
  if (ox === 0 && oy === 0) return stroke;
  return {
    from: [stroke.from[0] - ox, stroke.from[1] - oy],
    segments: stroke.segments.map((segment) => {
      switch (segment.kind) {
        case 'line':
          return { kind: 'line', to: [segment.to[0] - ox, segment.to[1] - oy] };
        case 'quad':
          return {
            kind: 'quad',
            control: [segment.control[0] - ox, segment.control[1] - oy],
            to: [segment.to[0] - ox, segment.to[1] - oy],
          };
        case 'cubic':
          return {
            kind: 'cubic',
            control1: [segment.control1[0] - ox, segment.control1[1] - oy],
            control2: [segment.control2[0] - ox, segment.control2[1] - oy],
            to: [segment.to[0] - ox, segment.to[1] - oy],
          };
      }
    }),
  };
}

const selectedLineColor = Skia.Color('#8db7ff');
const validReconnectColor = Skia.Color('#59dfa2');
const spacingGuideColor = Skia.Color('#f2a9ff');
const freeformGuideColor = Skia.Color('#E5C138');
const parentGroupOutlineColor = Skia.Color('rgba(148, 163, 184, 0.65)');
const invalidReconnectColor = Skia.Color('#ff856e');

const interactionPaints = createSdkPaints(Skia);

type AncestorLayer = {
  readonly index: number;
  readonly clip: boolean;
  readonly isolate: boolean;
};

function concatAffine(canvas: SkCanvas, [a, b, c, d, x, y]: Matrix2D) {
  'worklet';
  canvas.concat([a, c, x, b, d, y, 0, 0, 1]);
}

function invertAffine([a, b, c, d, e, f]: Matrix2D): Matrix2D | null {
  'worklet';
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function pushNodeClip(canvas: SkCanvas, node: Node, moved: boolean, delta: Point, affine?: SelectionAffine, ox = 0, oy = 0) {
  'worklet';
  canvas.save();
  if (!node.clip) return;
  if (ox === 0 && oy === 0) {
    if (moved && affine) {
      concatAffine(canvas, affine.matrix);
      canvas.clipPath(node.clip.path, ClipOp.Intersect, true);
      concatAffine(canvas, affine.inverse);
      return;
    }
    if (moved) canvas.translate(delta[0], delta[1]);
    canvas.clipPath(node.clip.path, ClipOp.Intersect, true);
    if (moved) canvas.translate(-delta[0], -delta[1]);
    return;
  }
  const matrix = moved && affine ? multiplyMatrix2D(affine.matrix, node.matrix) : node.matrix;
  const [a, b, c, d, x, y] = matrix;
  const [tx, ty] = position([x, y], moved && !affine, delta);
  const relocated: Matrix2D = [a, b, c, d, tx - ox, ty - oy];
  const inv = invertAffine(relocated);
  if (!inv) {
    canvas.translate(-ox, -oy);
    if (moved) canvas.translate(delta[0], delta[1]);
    canvas.clipPath(node.clip.path, ClipOp.Intersect, true);
    if (moved) canvas.translate(-delta[0], -delta[1]);
    canvas.translate(ox, oy);
    return;
  }
  concatAffine(canvas, relocated);
  if (node.clip.shape && node.clip.shape.kind !== 'bitmap') {
    const localPath = prepareShapePath(node.clip.shape.contours, node.clip.shape.fillRule);
    try {
      canvas.clipPath(localPath, ClipOp.Intersect, true);
    } finally {
      localPath.dispose();
    }
  } else {
    canvas.clipRect(Skia.XYWHRect(...node.clip.bounds), ClipOp.Intersect, true);
  }
  concatAffine(canvas, inv);
}

function pushContainerVectorMask(
  canvas: SkCanvas,
  node: Node,
  vectorMask: NonNullable<PreparedContainerLayer['vectorMask']>,
  moved: boolean,
  delta: Point,
  affine: SelectionAffine | undefined,
  ox: number,
  oy: number,
) {
  'worklet';
  canvas.save();
  if (ox === 0 && oy === 0) {
    if (moved && affine) {
      concatAffine(canvas, affine.matrix);
      canvas.clipPath(vectorMask.path, ClipOp.Intersect, true);
      concatAffine(canvas, affine.inverse);
      return;
    }
    if (moved) canvas.translate(delta[0], delta[1]);
    canvas.clipPath(vectorMask.path, ClipOp.Intersect, true);
    if (moved) canvas.translate(-delta[0], -delta[1]);
    return;
  }
  const matrix = moved && affine ? multiplyMatrix2D(affine.matrix, node.matrix) : node.matrix;
  const [a, b, c, d, x, y] = matrix;
  const [tx, ty] = position([x, y], moved && !affine, delta);
  const relocated: Matrix2D = [a, b, c, d, tx - ox, ty - oy];
  const inv = invertAffine(relocated);
  if (!inv) {
    canvas.translate(-ox, -oy);
    if (moved) canvas.translate(delta[0], delta[1]);
    canvas.clipPath(vectorMask.path, ClipOp.Intersect, true);
    if (moved) canvas.translate(-delta[0], -delta[1]);
    canvas.translate(ox, oy);
    return;
  }
  concatAffine(canvas, relocated);
  const localPath = prepareShapePath(vectorMask.mask.contours, vectorMask.mask.fillRule);
  try {
    canvas.clipPath(localPath, ClipOp.Intersect, true);
  } finally {
    localPath.dispose();
  }
  concatAffine(canvas, inv);
}

function mergeAncestorLayers(clipChain: readonly number[], isolationChain: readonly number[] | undefined): AncestorLayer[] {
  'worklet';
  if (!isolationChain?.length) {
    const layers: AncestorLayer[] = [];
    for (let i = 0; i < clipChain.length; i += 1) {
      layers.push({ index: clipChain[i], clip: true, isolate: false });
    }
    return layers;
  }
  const layers: AncestorLayer[] = [];
  let ci = 0;
  let ii = 0;
  while (ci < clipChain.length || ii < isolationChain.length) {
    const cVal = ci < clipChain.length ? clipChain[ci] : Infinity;
    const iVal = ii < isolationChain.length ? isolationChain[ii] : Infinity;
    if (cVal === iVal) {
      layers.push({ index: cVal, clip: true, isolate: true });
      ci += 1;
      ii += 1;
    } else if (cVal < iVal) {
      layers.push({ index: cVal, clip: true, isolate: false });
      ci += 1;
    } else {
      layers.push({ index: iVal, clip: false, isolate: true });
      ii += 1;
    }
  }
  return layers;
}

function pushAncestorLayer(
  canvas: SkCanvas,
  scene: SdkScene,
  entry: AncestorLayer,
  moved: readonly boolean[],
  delta: Point,
  affine: SelectionAffine | undefined,
  ox: number,
  oy: number,
) {
  'worklet';
  const owner = scene.nodes[entry.index] as PreparedPaintNode;
  if (entry.clip) {
    pushNodeClip(canvas, owner, moved[entry.index], delta, affine, ox, oy);
  }
  if (entry.isolate && owner.containerLayer) {
    const layer = owner.containerLayer;
    if (layer.vectorMask) {
      pushContainerVectorMask(canvas, owner, layer.vectorMask, moved[entry.index], delta, affine, ox, oy);
    }
    const layerPaint = Skia.Paint();
    try {
      layerPaint.setAlphaf(layer.opacity);
      layerPaint.setBlendMode(toSkiaBlendMode(layer.blend));
      const wb = owner.worldBounds;
      const boundsRect = wb && !moved[entry.index] && !affine && owner.clip
        ? Skia.XYWHRect(wb[0] - ox, wb[1] - oy, wb[2], wb[3])
        : undefined;
      canvas.saveLayer(layerPaint, boundsRect);
    } finally {
      layerPaint.dispose();
    }
  }
}

function popAncestorLayer(
  canvas: SkCanvas,
  scene: SdkScene,
  entry: AncestorLayer,
  frame: SdkRenderFrame,
  ox: number,
  oy: number,
) {
  'worklet';
  const owner = scene.nodes[entry.index] as PreparedPaintNode;
  if (entry.isolate && owner.containerLayer) {
    const layer = owner.containerLayer;
    if (layer.bitmapMask) {
      const matrix = frame.affine && frame.moved[entry.index]
        ? multiplyMatrix2D(frame.affine.matrix, owner.matrix)
        : owner.matrix;
      const [a, b, c, d, x, y] = matrix;
      const [tx, ty] = position([x, y], frame.moved[entry.index] && !frame.affine, frame.delta);
      canvas.save();
      try {
        concatAffine(canvas, [a, b, c, d, tx - ox, ty - oy]);
        applyBitmapMask(canvas, layer.bitmapMask, frame.imageAtlas, frame.preferImageThumbnails);
      } finally {
        canvas.restore();
      }
    }
    canvas.restore();
    if (layer.vectorMask) canvas.restore();
  }
  if (entry.clip) {
    canvas.restore();
  }
}

function applyVectorShapeMask(canvas: SkCanvas, mask: VectorShapeMask) {
  'worklet';
  const maskPath = prepareShapePath(mask.contours, mask.fillRule);
  try {
    canvas.save();
    canvas.clipPath(maskPath, ClipOp.Intersect, true);
  } finally {
    maskPath.dispose();
  }
}

function drawSelectionControls(canvas: SkCanvas, rect: Rect, zoom: number, handlePaint: SkPaint, affine?: SelectionAffine, skew = false,
  ox = 0, oy = 0, selectionStyle: SdkRenderFrame['selectionStyle'] = 'classic', edgeHandles = false, showRotationHandle = true,
  handleMode: SdkRenderFrame['selectionHandleMode'] = 'default', cornerRadiusKnob?: Point, locked = false) {
  'worklet';
  if (selectionStyle === 'freeform') {
    drawFreeformSelectionControls(
      canvas, rect, zoom, handlePaint, affine, skew, edgeHandles, showRotationHandle, ox, oy, handleMode, cornerRadiusKnob, locked,
    );
    return;
  }
  const controls = selectionControls(rect, zoom);
  const corners = (affine ? controls.corners.map((point) => mapSelectionPoint(affine.matrix, point)) : controls.corners)
    .map(([x, y]): Point => [x - ox, y - oy]);
  handlePaint.setColor(selectedLineColor);
  handlePaint.setStrokeWidth(1.5 / zoom);
  for (let i = 0; i < corners.length; i += 1) canvas.drawLine(...corners[i], ...corners[(i + 1) % corners.length], handlePaint);
  if (skew) {
    const radius = 5 / zoom;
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
    const side = 8 / zoom;
    for (const [x, y] of corners) canvas.drawRect(Skia.XYWHRect(x - side / 2, y - side / 2, side, side), handlePaint);
  }
  if (showRotationHandle) {
    const stemRaw = affine ? mapSelectionPoint(affine.matrix, controls.middleTop) : controls.middleTop;
    const rotateRaw = affine ? mapSelectionPoint(affine.matrix, controls.rotate) : controls.rotate;
    const stem: Point = [stemRaw[0] - ox, stemRaw[1] - oy];
    const rotate: Point = [rotateRaw[0] - ox, rotateRaw[1] - oy];
    canvas.drawLine(...stem, ...rotate, handlePaint);
    canvas.drawCircle(...rotate, 5 / zoom, handlePaint);
  }
}

function drawPathControls(canvas: SkCanvas, scene: SdkScene, index: number, shape: ShapeDraw, zoom: number, paint: SkPaint,
  ox = 0, oy = 0) {
  'worklet';
  const node = scene.nodes[index];
  for (const owner of node.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, [0, 0], undefined, ox, oy);
  const handles = pathControlHandles(shape, node.matrix, node.pathControls);
  paint.setColor(selectedLineColor);
  paint.setStrokeWidth(1 / zoom);
  for (const { anchor, world } of handles) {
    if (anchor) canvas.drawLine(anchor[0] - ox, anchor[1] - oy, world[0] - ox, world[1] - oy, paint);
  }
  paint.setStrokeWidth(2 / zoom);
  for (const { anchor, world: [wx, wy] } of handles) {
    const x = wx - ox, y = wy - oy;
    if (anchor) canvas.drawCircle(x, y, 5 / zoom, paint);
    else canvas.drawRect(Skia.XYWHRect(x - 4 / zoom, y - 4 / zoom, 8 / zoom, 8 / zoom), paint);
  }
  for (let exit = node.clipChain.length; exit > 0; exit -= 1) canvas.restore();
}

function drawCropControls(canvas: SkCanvas, scene: SdkScene, index: number, crop: Rect, zoom: number, paint: SkPaint,
  ox = 0, oy = 0, isFreeform = false) {
  'worklet';
  const node = scene.nodes[index];
  if (!node.imageCrop) return;
  for (const owner of node.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, [0, 0], undefined, ox, oy);
  const handles = imageCropHandles(imageCropRect(node.imageCrop.rect, crop), node.matrix);
  if (isFreeform) {
    drawFreeformCropControls(canvas, handles, zoom, paint, ox, oy);
  } else {
    paint.setColor(selectedLineColor);
    paint.setStrokeWidth(1.5 / zoom);
    const size = 7 / zoom;
    for (let i = 0; i < handles.length; i += 1) {
      const x = handles[i].world[0] - ox;
      const y = handles[i].world[1] - oy;
      if (i % 2 === 0) {
        const next = handles[(i + 2) % handles.length].world;
        canvas.drawLine(x, y, next[0] - ox, next[1] - oy, paint);
      }
      canvas.drawRect(Skia.XYWHRect(x - size / 2, y - size / 2, size, size), paint);
    }
  }
  for (let exit = node.clipChain.length; exit > 0; exit -= 1) canvas.restore();
}

function drawTopInteraction(canvas: SkCanvas, frame: SdkRenderFrame, selectedIndices: readonly number[],
  handles: readonly [Point | null, Point | null] | null, routeHandles: readonly ConnectorControlHandle[] | undefined,
  { linePaint, handlePaint, marqueePaint, pathEditPaint }: ReturnType<typeof createSdkPaints>, ox = 0, oy = 0) {
  'worklet';
  const { scene, moved, delta, marquee, transformBox, affine, reconnect, connecting, zoom, viewport,
    snapGuides, snapGuideSegments, penPreview, contentOnly, skewHandles } = frame;
  const editing = contentOnly ? undefined : frame.pathControls;
  const cropping = contentOnly ? undefined : frame.cropControls;
  if (connecting && !contentOnly) {
    const color = connecting.candidate ? (connecting.valid ? validReconnectColor : invalidReconnectColor) : selectedLineColor;
    const source = connecting.source.anchor.position;
    linePaint.setColor(color);
    linePaint.setStrokeWidth(2 / zoom);
    canvas.drawLine(source[0] - ox, source[1] - oy, connecting.anchor.position[0] - ox, connecting.anchor.position[1] - oy, linePaint);
    handlePaint.setColor(color);
    handlePaint.setStrokeWidth(2 / zoom);
    canvas.drawCircle(source[0] - ox, source[1] - oy, 8 / zoom, handlePaint);
    if (connecting.candidate) {
      canvas.drawCircle(connecting.candidate.anchor.position[0] - ox, connecting.candidate.anchor.position[1] - oy, 8 / zoom, handlePaint);
    }
  }
  if (penPreview && !contentOnly) {
    canvas.save();
    try {
      canvas.translate(penPreview.origin[0] - ox, penPreview.origin[1] - oy);
      if ('shape' in penPreview) drawShape(canvas, penPreview.shape, pathEditPaint);
      else {
        linePaint.setColor(Skia.Color(penPreview.color));
        linePaint.setStrokeWidth(penPreview.width);
        if (penPreview.contours && penPreview.contours.length > 1) {
          for (let i = 0; i < penPreview.contours.length; i += 1) {
            drawStroke(canvas, penPreview.contours[i], linePaint);
          }
        } else {
          drawStroke(canvas, penPreview.path, linePaint);
        }
      }
    } finally {
      canvas.restore();
    }
  }
  const hovered = !contentOnly && frame.hoveredIndex !== undefined ? scene.nodes[frame.hoveredIndex] : null;
  if (hovered?.worldBounds && !frame.selectedElements?.[hovered.id]) {
    for (const owner of hovered.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, delta, undefined, ox, oy);
    handlePaint.setColor(Skia.Color('#ffcd66'));
    handlePaint.setStrokeWidth(1.5 / zoom);
    const [hx, hy, hw, hh] = hovered.worldBounds;
    canvas.drawRect(Skia.XYWHRect(hx - ox, hy - oy, hw, hh), handlePaint);
    for (let exit = hovered.clipChain.length; exit > 0; exit -= 1) canvas.restore();
  }
  if (selectedIndices.length) {
    handlePaint.setColor(selectedLineColor);
    handlePaint.setStrokeWidth(2 / zoom);
    for (const selectedIndex of selectedIndices) {
      const selectedNode = scene.nodes[selectedIndex];
      if (!selectedNode.worldBounds) continue;
      const [x, y, width, height] = selectedNode.worldBounds;
      const [left, top] = position([x, y], moved[selectedIndex], delta);
      for (const owner of selectedNode.clipChain) pushNodeClip(canvas, scene.nodes[owner], moved[owner], delta, undefined, ox, oy);
      canvas.drawRect(Skia.XYWHRect(left - ox, top - oy, width, height), handlePaint);
      for (let exit = selectedNode.clipChain.length; exit > 0; exit -= 1) canvas.restore();
    }
  }
  if (handles || routeHandles?.length) {
    const endpointColor = reconnect?.candidate
      ? (reconnect.valid ? validReconnectColor : invalidReconnectColor)
      : (frame.selectionStyle === 'freeform' ? Skia.Color('#007AFF') : selectedLineColor);
    drawConnectorControlHandles(
      canvas, handles, routeHandles, zoom, handlePaint, endpointColor, frame.selectionStyle === 'freeform', ox, oy,
    );
  }
  const isFreeformStyle = frame.selectionStyle === 'freeform';
  if (snapGuides && viewport) {
    const [x, y] = snapGuides;
    const [left, top, width, height] = viewport;
    handlePaint.setColor(isFreeformStyle ? freeformGuideColor : validReconnectColor);
    handlePaint.setStrokeWidth(1 / zoom);
    if (x !== null) canvas.drawLine(x - ox, top - oy, x - ox, top - oy + height, handlePaint);
    if (y !== null) canvas.drawLine(left - ox, y - oy, left - ox + width, y - oy, handlePaint);
  }
  if (snapGuideSegments?.length) {
    const tick = 4 / zoom;
    handlePaint.setStrokeWidth(1 / zoom);
    for (const { start, end, kind, distance } of snapGuideSegments) {
      const guideColor = isFreeformStyle
        ? freeformGuideColor
        : (kind === 'size' ? freeformGuideColor : kind === 'spacing' ? spacingGuideColor : validReconnectColor);
      handlePaint.setColor(guideColor);
      const sx = start[0] - ox, sy = start[1] - oy;
      const ex = end[0] - ox, ey = end[1] - oy;
      canvas.drawLine(sx, sy, ex, ey, handlePaint);
      if (kind === 'spacing' || kind === 'size') {
        const [dx, dy] = Math.abs(start[0] - end[0]) < 1e-3 ? [tick, 0] : [0, tick];
        canvas.drawLine(sx - dx, sy - dy, sx + dx, sy + dy, handlePaint);
        canvas.drawLine(ex - dx, ey - dy, ex + dx, ey + dy, handlePaint);
        if (distance !== undefined && distance > 0 && typeof drawSnapDistancePill === 'function') {
          drawSnapDistancePill(canvas, handlePaint, (sx + ex) * 0.5, (sy + ey) * 0.5, distance, zoom, isFreeformStyle);
        }
      }
    }
  }
  if (!contentOnly && frame.parentGroupBounds) {
    const [gx, gy, gw, gh] = frame.parentGroupBounds;
    handlePaint.setColor(parentGroupOutlineColor);
    handlePaint.setStrokeWidth(1 / zoom);
    canvas.drawRect(Skia.XYWHRect(gx - ox, gy - oy, gw, gh), handlePaint);
  }
  if (transformBox) {
    const showRotation = frame.showRotationHandle ?? (frame.selectionStyle !== 'freeform');
    drawSelectionControls(
      canvas, transformBox, zoom, handlePaint, affine, skewHandles, ox, oy,
      frame.selectionStyle ?? 'classic', frame.selectionEdgeHandles === true, showRotation,
      frame.selectionHandleMode ?? 'default', frame.cornerRadiusKnob, frame.selectionLocked === true,
    );
  }
  if (!contentOnly && !frame.selectionLocked && !cropping && !frame.freeformPathEdit && frame.parametricHandles?.length) {
    drawParametricHandles(canvas, frame.parametricHandles, zoom, handlePaint, ox, oy);
  }
  if (!contentOnly && frame.freeformPathEdit) {
    drawFreeformPathEditChrome(canvas, scene, frame.freeformPathEdit, zoom, handlePaint, ox, oy);
  }
  if (!contentOnly && frame.lassoPoints && frame.lassoPoints.length >= 2) {
    drawLassoPath(canvas, frame.lassoPoints, zoom, handlePaint, ox, oy);
  }
  if (!contentOnly && frame.hoverFeedback) {
    drawHoverFeedback(canvas, frame.hoverFeedback, zoom, handlePaint, frame.renderCustomHoverCursor === true, ox, oy);
  }
  if (editing) {
    const shape = editing.preview?.shape ?? scene.nodes[editing.index].shape;
    if (shape) drawPathControls(canvas, scene, editing.index, shape, zoom, handlePaint, ox, oy);
  }
  if (cropping) {
    const crop = cropping.preview?.crop ?? scene.nodes[cropping.index].imageCrop?.crop;
    if (crop) drawCropControls(canvas, scene, cropping.index, crop, zoom, handlePaint, ox, oy, isFreeformStyle);
  }
  if (marquee) {
    const rect = Skia.XYWHRect(marquee[0] - ox, marquee[1] - oy, marquee[2], marquee[3]);
    canvas.drawRect(rect, marqueePaint);
    handlePaint.setColor(selectedLineColor);
    handlePaint.setStrokeWidth(1 / zoom);
    canvas.drawRect(rect, handlePaint);
  }
  if (!contentOnly && frame.pixelEraserCursor && typeof drawPixelEraserCursor === 'function') {
    drawPixelEraserCursor(canvas, frame.pixelEraserCursor.center, frame.pixelEraserCursor.radius, zoom, handlePaint, ox, oy);
  }
  if (!contentOnly && frame.ruler?.visible && typeof drawStraightedgeRuler === 'function') {
    drawStraightedgeRuler(canvas, frame.ruler, zoom, handlePaint, ox, oy);
  }
}

export function drawSdkScene(
  canvas: SkCanvas, frame: SdkRenderFrame,
  countRoutes: boolean,
  paints?: ReturnType<typeof createSdkPaints>,
  origin?: Point,
): SdkDrawCounts | null {
  'worklet';
  const ox = origin ? origin[0] : 0;
  const oy = origin ? origin[1] : 0;
  const { scene, moved, movedIndices, delta, selectedConnection, selectedElements, transformBox, affine, reconnect,
    zoom, imageAtlas, animatedImageAtlas, viewport, imageDensityScale, contentOnly, pathControls,
    cropControls, connectorControls, textSelection, showPorts = true } = frame;
  const { portPaint, translucentPortPaint, linePaint, appearancePaint,
    imagePaint, imageLayerPaint, imageBackingPaint, blendPaint, pathEditPaint, cropShade, textHighlight, textHandle } = paints ?? interactionPaints;
  let handles: readonly [Point | null, Point | null] | null = null;
  let routeHandles: readonly ConnectorControlHandle[] | undefined;
  const selectedIndices: number[] = [];
  let rebuiltRoutes = 0;
  let reusedRoutes = 0;
  let paintedNodes = 0;
  let imageDraws = 0;
  let originalDraws = 0;
  let placeholderDraws = 0;
  let rasterDraws = 0;
  const imageDensities: Record<string, number> | undefined = imageDensityScale === undefined ? undefined : {};
  let activeLayers: AncestorLayer[] = [];
  const editing = contentOnly ? undefined : pathControls;
  const cropping = contentOnly ? undefined : cropControls;
  const selectingText = !contentOnly && textSelection && textSelectionNode(scene, textSelection.layout) ? textSelection : undefined;
  const appearance = !contentOnly && frame.appearance && sameCanvasSceneStamp(scene.stamp, frame.appearance.program.stamp) ? frame.appearance : undefined;
  const candidates = viewport && scene.viewIndex ? queryViewIndex(scene.viewIndex, viewport,
    editing?.preview ? [...movedIndices, editing.index] : movedIndices) : null;
  const total = candidates?.length ?? scene.nodes.length;
  const staticBatches = scene.staticBatches;
  let dirtyBatches: Record<number, true> | null = null;
  let drawnBatches: Record<number, true> | null = null;
  if (staticBatches?.length) {
    drawnBatches = {};
    if (movedIndices.length) {
      dirtyBatches = {};
      if (affine) {
        for (let b = 0; b < staticBatches.length; b += 1) dirtyBatches[b] = true;
      } else {
        for (let i = 0; i < movedIndices.length; i += 1) {
          const movedNode = scene.nodes[movedIndices[i]];
          const bid = movedNode?.batchId;
          if (bid !== undefined) dirtyBatches[bid] = true;
          const cb = movedNode?.cullBounds;
          if (cb) {
            const mx0 = cb[0] + delta[0], my0 = cb[1] + delta[1], mx1 = mx0 + cb[2], my1 = my0 + cb[3];
            for (let b = 0; b < staticBatches.length; b += 1) {
              if (dirtyBatches[b]) continue;
              const batch = staticBatches[b];
              if (!batch) continue;
              const bb = batch.bounds;
              if (mx1 >= bb[0] && mx0 <= bb[0] + bb[2] && my1 >= bb[1] && my0 <= bb[1] + bb[3]) {
                dirtyBatches[b] = true;
              }
            }
          }
        }
      }
    }
    if (editing !== undefined) {
      const bid = scene.nodes[editing.index]?.batchId;
      if (bid !== undefined) (dirtyBatches ??= {})[bid] = true;
    }
    if (cropping !== undefined) {
      const bid = scene.nodes[cropping.index]?.batchId;
      if (bid !== undefined) (dirtyBatches ??= {})[bid] = true;
    }
    if (selectingText !== undefined) {
      const bid = scene.nodes[selectingText.layout.nodeIndex]?.batchId;
      if (bid !== undefined) (dirtyBatches ??= {})[bid] = true;
    }
    if (appearance !== undefined || frame.raster !== undefined) {
      dirtyBatches = {};
      for (let b = 0; b < staticBatches.length; b += 1) dirtyBatches[b] = true;
    }
  }
  const vLeft = viewport ? viewport[0] : 0;
  const vTop = viewport ? viewport[1] : 0;
  const vRight = viewport ? viewport[0] + viewport[2] : 0;
  const vBottom = viewport ? viewport[1] + viewport[3] : 0;
  const dxGlobal = delta[0];
  const dyGlobal = delta[1];
  for (let offset = 0; offset < total; offset += 1) {
    const index = candidates ? candidates[offset] : offset;
    const node = scene.nodes[index];
    const paintNode = node as PreparedPaintNode;
    const liveFreeformShape = frame.freeformPathEdit?.index === index && node.shape
      && frame.freeformPathEdit.contours !== node.shape.contours
      ? { ...node.shape, contours: frame.freeformPathEdit.contours }
      : undefined;
    const preview = editing?.index === index
      ? editing.preview
      : liveFreeformShape
        ? { shape: liveFreeformShape, bounds: shapeBounds(liveFreeformShape) }
        : undefined;
    if (!node.opacity) continue;
    const isMoved = moved[index] === true;
    if (viewport && node.cullBounds && !preview && !(affine && isMoved)) {
      const cb = node.cullBounds;
      const nx = cb[0] + (isMoved ? dxGlobal : 0);
      const ny = cb[1] + (isMoved ? dyGlobal : 0);
      if (nx + cb[2] < vLeft || nx > vRight || ny + cb[3] < vTop || ny > vBottom) continue;
    }
    if (!transformBox && editing?.index !== index && cropping?.index !== index
      && frame.freeformPathEdit?.index !== index && selectingText?.layout.nodeIndex !== index
      && selectedElements?.[node.id] === true
      && !node.connection && node.opacity > 0 && node.worldBounds) selectedIndices.push(index);
    if (countRoutes && (node.connection || node.picture || node.imageParts || node.ports.length)) paintedNodes += 1;

    if (node.clipChain.length === 0 && !paintNode.isolationChain?.length) {
      if (activeLayers.length > 0) {
        for (let exit = activeLayers.length - 1; exit >= 0; exit -= 1) {
          popAncestorLayer(canvas, scene, activeLayers[exit], frame, ox, oy);
        }
        activeLayers = [];
      }
    } else {
      const nextLayers = mergeAncestorLayers(node.clipChain, paintNode.isolationChain);
      let common = 0;
      while (common < activeLayers.length && common < nextLayers.length
        && activeLayers[common].index === nextLayers[common].index
        && activeLayers[common].clip === nextLayers[common].clip
        && activeLayers[common].isolate === nextLayers[common].isolate) {
        common += 1;
      }
      if (common !== activeLayers.length || common !== nextLayers.length) {
        for (let exit = activeLayers.length - 1; exit >= common; exit -= 1) {
          popAncestorLayer(canvas, scene, activeLayers[exit], frame, ox, oy);
        }
        for (let enter = common; enter < nextLayers.length; enter += 1) {
          pushAncestorLayer(canvas, scene, nextLayers[enter], moved, delta, affine, ox, oy);
        }
        activeLayers = nextLayers;
      }
    }

    if (staticBatches && node.batchId !== undefined && !dirtyBatches?.[node.batchId]) {
      const batch = staticBatches[node.batchId];
      if (batch) {
        if (!drawnBatches![node.batchId]) {
          drawnBatches![node.batchId] = true;
          canvas.save();
          canvas.translate(batch.origin[0] - ox, batch.origin[1] - oy);
          canvas.drawPicture(batch.picture);
          canvas.restore();
        }
        continue;
      }
    }

    if (node.connection) {
      const { route, color, style, labelPicture } = node.connection;
      const selected = selectedElements?.[node.id] === true || selectedConnection === node.id;
      const movingEnd = reconnect?.connectorId === node.id ? reconnect : null;
      const routeEdit = !contentOnly && !movingEnd && connectorControls?.id === node.id ? connectorControls : undefined;
      const stroke = routeEdit?.preview?.path ?? effectiveConnectorPath(scene, node.connection, moved, delta, movingEnd, affine, !!affine && moved[index]);
      if (countRoutes) {
        if (stroke === node.connection.path) reusedRoutes += 1;
        else rebuiltRoutes += 1;
      }
      const { arrows, labelBounds } = routeEdit?.preview?.decorations ?? effectiveDecorations(node.connection, stroke);
      const lineColor = movingEnd?.candidate ? (movingEnd.valid ? validReconnectColor : invalidReconnectColor)
        : (selected ? selectedLineColor : color);
      linePaint.setColor(lineColor);
      if (routeEdit && !node.locked) {
        const effectivePlan = routeEdit.preview?.routePlan ?? effectiveConnectorControlPlan(node.connection);
        if (effectivePlan) {
          routeHandles = connectorControlHandles({ ...node.connection, routePlan: effectivePlan });
        }
      }
      if (selectedConnection === node.id && !node.locked) {
        const { sourceIndex, targetIndex } = node.connection;
        const start = stroke.from;
        const end = stroke.segments[stroke.segments.length - 1].to;
        const source = scene.nodes[sourceIndex];
        const target = scene.nodes[targetIndex];
        handles = [
          movingEnd?.side === 'source' || (!source?.locked && source?.opacity !== 0 && insideClips(scene, source?.clipChain ?? noClips, start, moved, delta)) ? start : null,
          movingEnd?.side === 'target' || (!target?.locked && target?.opacity !== 0 && insideClips(scene, target?.clipChain ?? noClips, end, moved, delta)) ? end : null,
        ];
      }
      linePaint.setStrokeWidth(style.width);
      const dash = style.dash && style.dash.length >= 2 && typeof Skia.PathEffect?.MakeDash === 'function'
        ? Skia.PathEffect.MakeDash([...style.dash], 0)
        : null;
      if (dash) linePaint.setPathEffect(dash);
      try {
        if (route === 'straight') {
          canvas.drawLine(stroke.from[0] - ox, stroke.from[1] - oy, stroke.segments[0].to[0] - ox, stroke.segments[0].to[1] - oy, linePaint);
        } else if (ox === 0 && oy === 0 && stroke === node.connection.path && node.connection.preparedPath) {
          canvas.drawPath(node.connection.preparedPath, linePaint);
        } else {
          drawStroke(canvas, ox === 0 && oy === 0 ? stroke : relocateStrokePath(stroke, ox, oy), linePaint);
        }
      } finally {
        if (dash) {
          linePaint.setPathEffect(null);
          dash.dispose();
        }
      }
      drawConnectorMarkers(canvas, linePaint, stroke, style, arrows, lineColor, ox, oy);
      if (labelPicture && labelBounds) {
        canvas.save();
        canvas.translate(labelBounds[0] - ox, labelBounds[1] - oy);
        canvas.drawPicture(labelPicture);
        canvas.restore();
        if (selected) canvas.drawRect(Skia.XYWHRect(labelBounds[0] - ox, labelBounds[1] - oy, labelBounds[2], labelBounds[3]), linePaint);
      }
    }
    if (node.picture || node.imageParts) {
      const animated = !preview && appearance?.program.id === node.id
        && appearance.program.elementGeneration === node.elementGeneration ? appearance : undefined;
      const lodPicture = node.lod?.[canvasLodLevel(frame, node, index) - 1]?.picture;
      const placement = frame.raster && !preview && !lodPicture && !animated
        ? canvasNodeRaster(frame, node, index, frame.raster.camera, frame.raster.pixelRatio) : null;
      const raster = placement && frame.raster?.entries[placement.key];
      const matrix = affine && isMoved ? multiplyMatrix2D(affine.matrix, node.matrix) : node.matrix;
      const a = matrix[0], b = matrix[1], c = matrix[2], d = matrix[3];
      const tx = matrix[4] + (isMoved && !affine ? dxGlobal : 0) - ox;
      const ty = matrix[5] + (isMoved && !affine ? dyGlobal : 0) - oy;
      const drawOpacity = paintNode.layerOpacity ?? node.opacity;
      const hasBlend = !!node.blend && node.blend !== 'normal';
      const bitmapMask = paintNode.shapeBitmapMask;
      const needsOuterLayer = hasBlend || !!bitmapMask;
      canvas.save();
      if (a === 1 && b === 0 && c === 0 && d === 1) {
        canvas.translate(tx, ty);
      } else {
        canvas.concat([a, c, tx, b, d, ty, 0, 0, 1]);
      }
      if (needsOuterLayer) {
        blendPaint.setAlphaf(drawOpacity);
        blendPaint.setBlendMode(toSkiaBlendMode(node.blend));
        const bounds = preview?.bounds ?? node.bounds;
        canvas.saveLayer(blendPaint, bounds ? Skia.XYWHRect(...bounds) : undefined);
      }
      if (preview) {
        const layer = !needsOuterLayer && drawOpacity < 1;
        if (layer) {
          imageLayerPaint.setAlphaf(drawOpacity);
          canvas.saveLayer(imageLayerPaint, Skia.XYWHRect(...preview.bounds));
        }
        drawShape(canvas, preview.shape, pathEditPaint, node.previewShader);
        if (layer) canvas.restore();
      } else if (animated) drawCanvasAppearance(canvas, animated, appearancePaint, matrix, zoom);
      else if (raster) {
        canvas.drawImageRectOptions(raster.image, Skia.XYWHRect(0, 0, raster.width, raster.height), Skia.XYWHRect(...raster.rect),
          FilterMode.Nearest, MipmapMode.None);
        rasterDraws += 1;
      } else if (lodPicture || node.picture) canvas.drawPicture((lodPicture ?? node.picture)!);
      if (node.imageParts && !lodPicture && !raster && !animated) {
        const vectorMask = paintNode.shapeVectorMask;
        if (vectorMask) applyVectorShapeMask(canvas, vectorMask);
        const paintParts = () => {
          if (!needsOuterLayer && drawOpacity < 1) {
            imageLayerPaint.setAlphaf(drawOpacity);
            canvas.saveLayer(imageLayerPaint, node.bounds ? Skia.XYWHRect(...node.bounds) : undefined);
          }
          const density = imageDensities && imageDensityScale !== undefined
            ? { scale: [Math.hypot(a, b) * imageDensityScale, Math.hypot(c, d) * imageDensityScale] as Point, values: imageDensities } : null;
          const crop = cropping?.index === index ? cropping.preview?.crop ?? node.imageCrop?.crop : undefined;
          const counts = drawImageParts(canvas, node.imageParts!, imageAtlas, animatedImageAtlas, density, imagePaint, imageBackingPaint,
            crop ? { crop, shade: cropShade } : undefined, frame.preferImageThumbnails);
          imageDraws += counts[0];
          originalDraws += counts[1];
          placeholderDraws += counts[2];
          if (!needsOuterLayer && drawOpacity < 1) canvas.restore();
        };
        if (paintNode.shapeEffects) {
          drawWithEffectsLayer(canvas, paintNode.shapeEffects, node.bounds, paintParts);
        } else {
          paintParts();
        }
        if (vectorMask) canvas.restore();
      }
      if (bitmapMask) {
        applyBitmapMask(canvas, bitmapMask, imageAtlas, frame.preferImageThumbnails);
      }
      if (needsOuterLayer) {
        canvas.restore();
        blendPaint.setBlendMode(BlendMode.SrcOver);
        blendPaint.setAlphaf(1);
      }
      if (selectingText?.layout.nodeIndex === index && selectingText.range) {
        for (const rect of selectingText.range.rects) canvas.drawRect(Skia.XYWHRect(...rect), textHighlight);
      }
      canvas.restore();
    }
    if (selectingText?.layout.nodeIndex === index && selectingText.range) {
      const { anchor, focus, start, end } = selectingText.range;
      const matrix = effectiveNodeMatrix(node.matrix, moved[index], delta, affine);
      const caret = mapSelectionPoint(matrix, [focus.x, focus.bottom]);
      if (start === end) {
        linePaint.setColor(selectedLineColor);
        linePaint.setStrokeWidth(1.5 / zoom);
        const top = mapSelectionPoint(matrix, [focus.x, focus.top]);
        canvas.drawLine(top[0] - ox, top[1] - oy, caret[0] - ox, caret[1] - oy, linePaint);
      } else {
        const anchorPt = mapSelectionPoint(matrix, [anchor.x, anchor.bottom]);
        canvas.drawCircle(anchorPt[0] - ox, anchorPt[1] - oy, 3.5 / zoom, textHandle);
        canvas.drawCircle(caret[0] - ox, caret[1] - oy, 3.5 / zoom, textHandle);
      }
    }
    const isSelectedBadgeMode = showPorts === 'selected' && selectedElements?.[node.id] === true
      && (frame.selectionStyle !== 'freeform' || frame.selectionEdgeHandles === true);
    const drawNodePorts = showPorts === true || isSelectedBadgeMode;
    if (!contentOnly && drawNodePorts && node.opacity > 0 && node.ports.length) {
      if (isSelectedBadgeMode) {
        const badgePaint = (paints ?? interactionPaints).handlePaint;
        for (const port of node.ports) {
          const point = position(port, moved[index], delta, affine);
          if (!node.clipChain.length || insideClips(scene, node.clipChain, point, moved, delta, affine)) {
            const normal = computePortOutwardNormal(port, node.worldBounds);
            const badge = selectedPortBadgeCenter(point, normal, zoom);
            drawSelectedPortBadge(canvas, badgePaint, badge[0] - ox, badge[1] - oy, normal[0], normal[1], zoom);
          }
        }
      } else {
        const paint = node.opacity === 1 ? portPaint : translucentPortPaint;
        if (paint === translucentPortPaint) paint.setAlphaf(node.opacity);
        for (const port of node.ports) {
          const point = position(port, moved[index], delta, affine);
          if (!node.clipChain.length || insideClips(scene, node.clipChain, point, moved, delta, affine)) {
            canvas.drawCircle(point[0] - ox, point[1] - oy, 5, paint);
          }
        }
      }
    }
  }
  for (let exit = activeLayers.length - 1; exit >= 0; exit -= 1) {
    popAncestorLayer(canvas, scene, activeLayers[exit], frame, ox, oy);
  }
  drawTopInteraction(canvas, frame, selectedIndices, handles, routeHandles, paints ?? interactionPaints, ox, oy);
  return countRoutes ? { rebuiltRoutes, reusedRoutes, candidateNodes: total, paintedNodes, imageDraws, originalDraws, placeholderDraws, rasterDraws,
    imageDensities } : null;
}
