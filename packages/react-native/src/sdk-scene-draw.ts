import {
  connectorControlHandles, imageCropHandles, imageCropRect, multiplyMatrix2D, pathControlHandles,
  type ConnectorControlHandle, type Matrix2D, type Point, type Rect, type ShapeDraw,
} from '@canvexa/core';
import { BlendMode, ClipOp, FilterMode, MipmapMode, Skia, type SkCanvas, type SkPaint } from 'react-native-skia';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { drawCanvasAppearance } from './sdk-appearance-playback.js';
import { canvasNodeRaster } from './sdk-raster-plan.js';
import { canvasLodLevel } from './sdk-render-lod.js';
import { mapSelectionPoint, selectionControls, selectionSkewHandles, type SelectionAffine } from './sdk-selection-transform.js';
import { overlapsView, queryViewIndex } from './sdk-view-index.js';
import { type Node, type SdkDrawCounts, type SdkRenderFrame, type SdkScene } from './sdk-scene-types.js';
import { createSdkPaints, drawImageParts, drawShape, drawStroke } from './sdk-scene-paint.js';
import { noClips } from './sdk-scene-prepare.js';
import { effectiveConnectorPath, effectiveDecorations, effectiveNodeMatrix, insideClips, position, textSelectionNode } from './sdk-scene-query.js';

const selectedLineColor = Skia.Color('#8db7ff');
const validReconnectColor = Skia.Color('#59dfa2');
const spacingGuideColor = Skia.Color('#f2a9ff');
const invalidReconnectColor = Skia.Color('#ff856e');

const interactionPaints = createSdkPaints(Skia);

function concatAffine(canvas: SkCanvas, [a, b, c, d, x, y]: Matrix2D) {
  'worklet';
  canvas.concat([a, c, x, b, d, y, 0, 0, 1]);
}

function pushNodeClip(canvas: SkCanvas, node: Node, moved: boolean, delta: Point, affine?: SelectionAffine) {
  'worklet';
  canvas.save();
  if (!node.clip) return;
  if (moved && affine) {
    concatAffine(canvas, affine.matrix);
    canvas.clipPath(node.clip.path, ClipOp.Intersect, true);
    concatAffine(canvas, affine.inverse);
    return;
  }
  if (moved) canvas.translate(delta[0], delta[1]);
  canvas.clipPath(node.clip.path, ClipOp.Intersect, true);
  if (moved) canvas.translate(-delta[0], -delta[1]);
}

function drawSelectionControls(canvas: SkCanvas, rect: Rect, zoom: number, handlePaint: SkPaint, affine?: SelectionAffine, skew = false) {
  'worklet';
  const controls = selectionControls(rect, zoom);
  const corners = affine ? controls.corners.map((point) => mapSelectionPoint(affine.matrix, point)) : controls.corners;
  handlePaint.setColor(selectedLineColor);
  handlePaint.setStrokeWidth(1.5 / zoom);
  for (let i = 0; i < corners.length; i += 1) canvas.drawLine(...corners[i], ...corners[(i + 1) % corners.length], handlePaint);
  if (skew) {
    const radius = 5 / zoom;
    for (const { handle: grip } of selectionSkewHandles(rect)) {
      const [x, y] = affine ? mapSelectionPoint(affine.matrix, grip) : grip;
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
  const stem = affine ? mapSelectionPoint(affine.matrix, controls.middleTop) : controls.middleTop;
  const rotate = affine ? mapSelectionPoint(affine.matrix, controls.rotate) : controls.rotate;
  canvas.drawLine(...stem, ...rotate, handlePaint);
  canvas.drawCircle(...rotate, 5 / zoom, handlePaint);
}

function drawPathControls(canvas: SkCanvas, scene: SdkScene, index: number, shape: ShapeDraw, zoom: number, paint: SkPaint) {
  'worklet';
  const node = scene.nodes[index];
  for (const owner of node.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, [0, 0]);
  const handles = pathControlHandles(shape, node.matrix, node.pathControls);
  paint.setColor(selectedLineColor);
  paint.setStrokeWidth(1 / zoom);
  for (const { anchor, world } of handles) if (anchor) canvas.drawLine(...anchor, ...world, paint);
  paint.setStrokeWidth(2 / zoom);
  for (const { anchor, world: [x, y] } of handles) {
    if (anchor) canvas.drawCircle(x, y, 5 / zoom, paint);
    else canvas.drawRect(Skia.XYWHRect(x - 4 / zoom, y - 4 / zoom, 8 / zoom, 8 / zoom), paint);
  }
  for (let exit = node.clipChain.length; exit > 0; exit -= 1) canvas.restore();
}

function drawCropControls(canvas: SkCanvas, scene: SdkScene, index: number, crop: Rect, zoom: number, paint: SkPaint) {
  'worklet';
  const node = scene.nodes[index];
  if (!node.imageCrop) return;
  for (const owner of node.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, [0, 0]);
  const handles = imageCropHandles(imageCropRect(node.imageCrop.rect, crop), node.matrix);
  paint.setColor(selectedLineColor);
  paint.setStrokeWidth(1.5 / zoom);
  const size = 7 / zoom;
  for (let index = 0; index < handles.length; index += 1) {
    const [x, y] = handles[index].world;
    if (index % 2 === 0) canvas.drawLine(x, y, ...handles[(index + 2) % handles.length].world, paint);
    canvas.drawRect(Skia.XYWHRect(x - size / 2, y - size / 2, size, size), paint);
  }
  for (let exit = node.clipChain.length; exit > 0; exit -= 1) canvas.restore();
}

function drawTopInteraction(canvas: SkCanvas, frame: SdkRenderFrame, selectedIndices: readonly number[],
  handles: readonly [Point | null, Point | null] | null, routeHandles: readonly ConnectorControlHandle[] | undefined,
  { linePaint, handlePaint, marqueePaint, pathEditPaint }: ReturnType<typeof createSdkPaints>) {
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
    canvas.drawLine(...source, ...connecting.anchor.position, linePaint);
    handlePaint.setColor(color);
    handlePaint.setStrokeWidth(2 / zoom);
    canvas.drawCircle(...source, 8 / zoom, handlePaint);
    if (connecting.candidate) canvas.drawCircle(...connecting.candidate.anchor.position, 8 / zoom, handlePaint);
  }
  if (penPreview && !contentOnly) {
    canvas.save();
    try {
      canvas.translate(...penPreview.origin);
      if ('shape' in penPreview) drawShape(canvas, penPreview.shape, pathEditPaint);
      else {
        linePaint.setColor(Skia.Color(penPreview.color));
        linePaint.setStrokeWidth(penPreview.width);
        drawStroke(canvas, penPreview.path, linePaint);
      }
    } finally {
      canvas.restore();
    }
  }
  const hovered = !contentOnly && frame.hoveredIndex !== undefined ? scene.nodes[frame.hoveredIndex] : null;
  if (hovered?.worldBounds && !frame.selectedElements?.[hovered.id]) {
    for (const owner of hovered.clipChain) pushNodeClip(canvas, scene.nodes[owner], false, delta);
    handlePaint.setColor(Skia.Color('#ffcd66'));
    handlePaint.setStrokeWidth(1.5 / zoom);
    canvas.drawRect(Skia.XYWHRect(...hovered.worldBounds), handlePaint);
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
      for (const owner of selectedNode.clipChain) pushNodeClip(canvas, scene.nodes[owner], moved[owner], delta);
      canvas.drawRect(Skia.XYWHRect(left, top, width, height), handlePaint);
      for (let exit = selectedNode.clipChain.length; exit > 0; exit -= 1) canvas.restore();
    }
  }
  if (handles) {
    handlePaint.setColor(reconnect?.candidate ? (reconnect.valid ? validReconnectColor : invalidReconnectColor) : selectedLineColor);
    handlePaint.setStrokeWidth(2 / zoom);
    for (const point of handles) if (point) canvas.drawCircle(...point, 8 / zoom, handlePaint);
  }
  if (routeHandles?.length) {
    handlePaint.setColor(selectedLineColor);
    handlePaint.setStrokeWidth(2 / zoom);
    const size = 8 / zoom;
    for (const { world: [x, y] } of routeHandles) {
      canvas.drawRect(Skia.XYWHRect(x - size / 2, y - size / 2, size, size), handlePaint);
    }
  }
  if (snapGuides && viewport) {
    const [x, y] = snapGuides;
    const [left, top, width, height] = viewport;
    handlePaint.setColor(validReconnectColor);
    handlePaint.setStrokeWidth(1 / zoom);
    if (x !== null) canvas.drawLine(x, top, x, top + height, handlePaint);
    if (y !== null) canvas.drawLine(left, y, left + width, y, handlePaint);
  }
  if (snapGuideSegments?.length) {
    const tick = 4 / zoom;
    handlePaint.setStrokeWidth(1 / zoom);
    for (const { start, end, kind } of snapGuideSegments) {
      handlePaint.setColor(kind === 'spacing' ? spacingGuideColor : validReconnectColor);
      canvas.drawLine(...start, ...end, handlePaint);
      if (kind === 'spacing') {
        const [dx, dy] = start[0] === end[0] ? [tick, 0] : [0, tick];
        for (const [x, y] of [start, end]) canvas.drawLine(x - dx, y - dy, x + dx, y + dy, handlePaint);
      }
    }
  }
  if (transformBox) drawSelectionControls(canvas, transformBox, zoom, handlePaint, affine, skewHandles);
  if (editing) {
    const shape = editing.preview?.shape ?? scene.nodes[editing.index].shape;
    if (shape) drawPathControls(canvas, scene, editing.index, shape, zoom, handlePaint);
  }
  if (cropping) {
    const crop = cropping.preview?.crop ?? scene.nodes[cropping.index].imageCrop?.crop;
    if (crop) drawCropControls(canvas, scene, cropping.index, crop, zoom, handlePaint);
  }
  if (marquee) {
    const rect = Skia.XYWHRect(...marquee);
    canvas.drawRect(rect, marqueePaint);
    handlePaint.setColor(selectedLineColor);
    handlePaint.setStrokeWidth(1 / zoom);
    canvas.drawRect(rect, handlePaint);
  }
}

export function drawSdkScene(
  canvas: SkCanvas, frame: SdkRenderFrame,
  countRoutes: boolean,
  paints?: ReturnType<typeof createSdkPaints>,
): SdkDrawCounts | null {
  'worklet';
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
  let clips = noClips;
  const editing = contentOnly ? undefined : pathControls;
  const cropping = contentOnly ? undefined : cropControls;
  const selectingText = !contentOnly && textSelection && textSelectionNode(scene, textSelection.layout) ? textSelection : undefined;
  const appearance = !contentOnly && frame.appearance && sameCanvasSceneStamp(scene.stamp, frame.appearance.program.stamp) ? frame.appearance : undefined;
  const candidates = viewport && scene.viewIndex ? queryViewIndex(scene.viewIndex, viewport,
    editing?.preview ? [...movedIndices, editing.index] : movedIndices) : null;
  const total = candidates?.length ?? scene.nodes.length;
  for (let offset = 0; offset < total; offset += 1) {
    const index = candidates ? candidates[offset] : offset;
    const node = scene.nodes[index];
    const preview = editing?.index === index ? editing.preview : undefined;
    if (!node.opacity) continue;
    if (viewport && node.cullBounds && !preview && !(affine && moved[index])
      && !overlapsView(node.cullBounds, viewport, moved[index] ? delta : [0, 0])) continue;
    if (!transformBox && editing?.index !== index && cropping?.index !== index && selectingText?.layout.nodeIndex !== index
      && selectedElements?.[node.id] === true
      && !node.connection && node.opacity > 0 && node.worldBounds) selectedIndices.push(index);
    if (countRoutes && (node.connection || node.picture || node.imageParts || node.ports.length)) paintedNodes += 1;
    const chain = node.clipChain;
    if (clips[clips.length - 1] !== chain[chain.length - 1]) {
      let common = 0;
      while (common < clips.length && common < chain.length && clips[common] === chain[common]) common += 1;
      for (let exit = clips.length; exit > common; exit -= 1) canvas.restore();
      for (let enter = common; enter < chain.length; enter += 1) {
        const ownerIndex = chain[enter];
        pushNodeClip(canvas, scene.nodes[ownerIndex], moved[ownerIndex], delta, affine);
      }
      clips = chain;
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
      linePaint.setColor(movingEnd?.candidate ? (movingEnd.valid ? validReconnectColor : invalidReconnectColor)
        : (selected ? selectedLineColor : color));
      if (routeEdit && !node.locked) {
        routeHandles = connectorControlHandles(routeEdit.preview
          ? { ...node.connection, routePlan: routeEdit.preview.routePlan } : node.connection);
      } else if (selectedConnection === node.id && !node.locked) {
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
      if (route === 'straight') canvas.drawLine(...stroke.from, ...stroke.segments[0].to, linePaint);
      else if (stroke === node.connection.path && node.connection.preparedPath) canvas.drawPath(node.connection.preparedPath, linePaint);
      else drawStroke(canvas, stroke, linePaint);
      for (const [left, tip, right] of arrows) {
        canvas.drawLine(...left, ...tip, linePaint);
        canvas.drawLine(...tip, ...right, linePaint);
      }
      if (labelPicture && labelBounds) {
        canvas.save();
        canvas.translate(labelBounds[0], labelBounds[1]);
        canvas.drawPicture(labelPicture);
        canvas.restore();
        if (selected) canvas.drawRect(Skia.XYWHRect(...labelBounds), linePaint);
      }
    }
    if (node.picture || node.imageParts) {
      const animated = !preview && appearance?.program.id === node.id
        && appearance.program.elementGeneration === node.elementGeneration ? appearance : undefined;
      const lodPicture = node.lod?.[canvasLodLevel(frame, node, index) - 1]?.picture;
      const placement = frame.raster && !preview && !lodPicture && !animated
        ? canvasNodeRaster(frame, node, index, frame.raster.camera, frame.raster.pixelRatio) : null;
      const raster = placement && frame.raster?.entries[placement.key];
      const matrix = affine && moved[index] ? multiplyMatrix2D(affine.matrix, node.matrix) : node.matrix;
      const [a, b, c, d, x, y] = matrix;
      const [tx, ty] = position([x, y], moved[index] && !affine, delta);
      canvas.save();
      canvas.concat([a, c, tx, b, d, ty, 0, 0, 1]);
      if (node.blend) {
        blendPaint.setAlphaf(node.opacity);
        blendPaint.setBlendMode(node.blend === 'multiply' ? BlendMode.Multiply : BlendMode.Screen);
        const bounds = preview?.bounds ?? node.bounds;
        canvas.saveLayer(blendPaint, bounds ? Skia.XYWHRect(...bounds) : undefined);
      }
      if (preview) {
        const layer = !node.blend && node.opacity < 1;
        if (layer) {
          imageLayerPaint.setAlphaf(node.opacity);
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
        if (!node.blend && node.opacity < 1) {
          imageLayerPaint.setAlphaf(node.opacity);
          canvas.saveLayer(imageLayerPaint, node.bounds ? Skia.XYWHRect(...node.bounds) : undefined);
        }
        const density = imageDensities && imageDensityScale !== undefined
          ? { scale: [Math.hypot(a, b) * imageDensityScale, Math.hypot(c, d) * imageDensityScale] as Point, values: imageDensities } : null;
        const crop = cropping?.index === index ? cropping.preview?.crop ?? node.imageCrop?.crop : undefined;
        const counts = drawImageParts(canvas, node.imageParts, imageAtlas, animatedImageAtlas, density, imagePaint, imageBackingPaint,
          crop ? { crop, shade: cropShade } : undefined, frame.preferImageThumbnails);
        imageDraws += counts[0];
        originalDraws += counts[1];
        placeholderDraws += counts[2];
        if (!node.blend && node.opacity < 1) canvas.restore();
      }
      if (node.blend) canvas.restore();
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
        canvas.drawLine(...mapSelectionPoint(matrix, [focus.x, focus.top]), ...caret, linePaint);
      } else {
        canvas.drawCircle(...mapSelectionPoint(matrix, [anchor.x, anchor.bottom]), 3.5 / zoom, textHandle);
        canvas.drawCircle(...caret, 3.5 / zoom, textHandle);
      }
    }
    if (!contentOnly && showPorts && node.opacity > 0 && node.ports.length) {
      const paint = node.opacity === 1 ? portPaint : translucentPortPaint;
      if (paint === translucentPortPaint) paint.setAlphaf(node.opacity);
      for (const port of node.ports) {
        const point = position(port, moved[index], delta, affine);
        if (!chain.length || insideClips(scene, chain, point, moved, delta, affine)) canvas.drawCircle(...point, 5, paint);
      }
    }
  }
  for (let exit = clips.length; exit > 0; exit -= 1) canvas.restore();
  drawTopInteraction(canvas, frame, selectedIndices, handles, routeHandles, paints ?? interactionPaints);
  return countRoutes ? { rebuiltRoutes, reusedRoutes, candidateNodes: total, paintedNodes, imageDraws, originalDraws, placeholderDraws, rasterDraws,
    imageDensities } : null;
}
