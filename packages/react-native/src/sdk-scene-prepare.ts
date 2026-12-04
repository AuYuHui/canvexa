import {
  getEditableCanvasImageCrop, getEditableCanvasPath, getElementDrawBounds, isScenePointVisible,
  sameEndpoint, shapeBounds, singleShape, type CanvasEngine, type DrawInstruction, type ImagePaint,
  type Point, type Rect, type ShapeMask, type StrokePath,
} from '@canvexa/core';
import { ClipOp, PaintStyle, Skia, type SkPath, type SkPicture, type SkTypefaceFontProvider } from 'react-native-skia';
import { PixelRatio } from 'react-native';
import type { SceneConnectionPort } from './sdk-reconnect.js';
import { hasDistinctThumbnail, imageKey, originalImageKey } from './sdk-image-cache.js';
import { paintCanvasParagraph } from './sdk-paragraph.js';
import { type CanvasAppearanceProgram } from './sdk-appearance-playback.js';
import { prepareCanvasRasterSource } from './sdk-raster-source.js';
import { buildViewIndex, VIEW_INDEX_CELL_SIZE, type ViewIndex } from './sdk-view-index.js';
import { createCanvasShapeShader } from './shader-effect.js';
import {
  type CanvasSceneOptions, type CanvasSceneSource, type ImagePart, type SdkPreparationCache,
  type SdkScene, type StaticCellBatch,
} from './sdk-scene-types.js';
import {
  drawShape, drawStroke, getPreviewShader, prepareClip, prepareShapePath, prepareStroke,
  type PreparedBitmapMask, type PreparedContainerLayer, type PreparedPaintNode,
} from './sdk-scene-paint.js';

const paragraphFontKeys = new WeakMap<SkTypefaceFontProvider, number>();
let nextParagraphFontKey = 0;

const implicitPolicyPictures = new WeakMap<CanvasSceneSource, ReadonlyMap<string, SkPicture>>();
const maximumPolicyPictures = 2048;

export const noClips: readonly number[] = [];

const defaultPlaceholder = '#37485e';

interface DisposableHandle {
  dispose(): void;
}

function isDisposable(value: unknown): value is DisposableHandle {
  return typeof value === 'object' && value !== null && typeof (value as DisposableHandle).dispose === 'function';
}

/** Collects all unique scene-owned Skia handles (SkPicture & SkPath) in a prepared SdkScene. */
export function collectOwnedSceneHandles(scene: SdkScene): Set<DisposableHandle> {
  const handles = new Set<DisposableHandle>();
  const add = (handle: unknown) => {
    if (isDisposable(handle)) handles.add(handle);
  };
  for (const node of scene.nodes) {
    const paintNode = node as PreparedPaintNode;
    add(node.picture);
    add(node.clip?.path);
    add(paintNode.containerLayer?.vectorMask?.path);
    add(node.connection?.preparedPath);
    add(node.connection?.labelPicture);
    for (const variant of node.lod ?? []) add(variant.picture);
    for (const part of node.imageParts ?? []) {
      if (part.kind === 'picture') add(part.picture);
      else add(part.clip);
    }
  }
  for (const batch of scene.staticBatches ?? []) {
    if (batch) add(batch.picture);
  }
  return handles;
}

/** Explicitly disposes every unique scene-owned SkPicture and SkPath not retained in `keep`. */
export function disposeCanvasScene(scene: SdkScene, keep?: ReadonlySet<unknown>): number {
  let disposed = 0;
  for (const handle of collectOwnedSceneHandles(scene)) {
    if (keep?.has(handle)) continue;
    try {
      handle.dispose();
    } catch {
      // Ignore already-disposed handles.
    }
    disposed += 1;
  }
  return disposed;
}

/** Disposes cached SkPictures and SkPaths not carried over into `keep` and clears the cache maps. */
export function disposePreparationCache(cache: SdkPreparationCache, keep?: SdkPreparationCache): number {
  const retained = new Set<unknown>();
  if (keep) {
    for (const picture of keep.pictures.values()) retained.add(picture);
    for (const path of keep.strokes.values()) retained.add(path);
    for (const picture of keep.policyPictures?.values() ?? []) retained.add(picture);
  }
  const seen = new Set<DisposableHandle>();
  const collect = (map?: ReadonlyMap<string, unknown>) => {
    if (!map) return;
    for (const value of map.values()) {
      if (!retained.has(value) && isDisposable(value)) seen.add(value);
    }
  };
  collect(cache.pictures);
  collect(cache.strokes);
  collect(cache.policyPictures);
  let disposed = 0;
  for (const handle of seen) {
    try {
      handle.dispose();
    } catch {
      // Ignore already-disposed handles.
    }
    disposed += 1;
  }
  cache.pictures = new Map();
  cache.strokes = new Map();
  cache.policyPictures = new Map();
  return disposed;
}

/** Clears implicit policy picture references associated with an engine source, optionally disposing them. */
export function clearImplicitPolicyPictures(engine: CanvasSceneSource, dispose = false): number {
  const existing = implicitPolicyPictures.get(engine);
  implicitPolicyPictures.delete(engine);
  if (!existing || !dispose) return 0;
  const seen = new Set<DisposableHandle>();
  for (const picture of existing.values()) {
    if (isDisposable(picture)) seen.add(picture);
  }
  let disposed = 0;
  for (const handle of seen) {
    try { handle.dispose(); } catch { /* ignore */ }
    disposed += 1;
  }
  return disposed;
}

function prepareBitmapMask(
  mask: ShapeMask | undefined,
  fallbackBounds: Rect | null,
  engine: CanvasSceneSource,
  bootstrapImage: CanvasSceneOptions['bootstrapImage'],
): PreparedBitmapMask | undefined {
  if (!mask || mask.kind !== 'bitmap') return undefined;
  const asset = engine.document.assets[mask.assetId];
  const key = asset ? imageKey(engine.scene.stamp, asset) : '';
  const bounds = mask.bounds ?? fallbackBounds ?? [0, 0, 0, 0];
  return {
    key,
    ...(asset && hasDistinctThumbnail(asset) ? { originalKey: originalImageKey(key) } : {}),
    bootstrap: asset ? bootstrapImage?.(asset) ?? null : null,
    mode: mask.mode ?? 'alpha',
    bounds,
  };
}

function preparePicture(
  draw: readonly DrawInstruction[], bounds: Rect | null, opacity = 1, origin?: Point, fonts?: SkTypefaceFontProvider,
): SkPicture | null {
  if (!draw.length || opacity === 0) return null;
  const recorder = Skia.PictureRecorder();
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(-1_000_000, -1_000_000, 2_000_000, 2_000_000));
    if (origin && bounds) {
      canvas.translate(-origin[0], -origin[1]);
      canvas.clipRect(Skia.XYWHRect(...bounds), ClipOp.Intersect, true);
    }
    if (opacity < 1) {
      paint.setAlphaf(opacity);
      canvas.saveLayer(paint, bounds ? Skia.XYWHRect(...bounds) : undefined);
      paint.setAlphaf(1);
    }
    for (const item of draw) {
      switch (item.kind) {
        case 'rect':
          paint.setColor(Skia.Color(item.fill));
          canvas.drawRect(Skia.XYWHRect(...item.rect), paint);
          break;
        case 'line':
          paint.setColor(Skia.Color(item.color));
          paint.setStrokeWidth(item.width);
          canvas.drawLine(...item.from, ...item.to, paint);
          break;
        case 'path':
          paint.setStyle(PaintStyle.Stroke);
          paint.setColor(Skia.Color(item.color));
          paint.setStrokeWidth(item.width);
          drawStroke(canvas, item, paint);
          paint.setStyle(PaintStyle.Fill);
          break;
        case 'shape': {
          const shader = item.shaderFill ? createCanvasShapeShader(item.shaderFill) : undefined;
          try { drawShape(canvas, item, paint, shader); } finally { shader?.dispose(); }
          break;
        }
        case 'text':
          paintCanvasParagraph(canvas, item, bounds, fonts && { fonts });
          break;
      }
    }
    if (opacity < 1) canvas.restore();
    return recorder.finishRecordingAsPicture();
  } finally {
    paint.dispose();
    recorder.dispose();
  }
}

/** Records appearance keyframes once on the author runtime. */
export function prepareCanvasAppearance(engine: Pick<CanvasEngine, 'prepareAppearanceTimeline'>, elementId: string): CanvasAppearanceProgram | null {
  const source = engine.prepareAppearanceTimeline(elementId);
  if (!source) return null;
  const { frames, opacity, ...identity } = source;
  const recordings: CanvasAppearanceProgram['frames'][number][] = [];
  try {
    for (const { draw, ...time } of frames) {
      const picture = preparePicture(draw, source.bounds, opacity);
      if (!picture) throw new Error('Appearance keyframe produced no Picture');
      recordings.push({ ...time, picture });
    }
    return { ...identity, frames: Object.freeze(recordings), pixelRatio: PixelRatio.get() };
  } catch (error) {
    for (const { picture } of recordings) picture.dispose();
    throw error;
  }
}

function prepareElementParts(
  element: CanvasEngine['scene']['elements'][string], engine: CanvasSceneSource, bootstrapImage: CanvasSceneOptions['bootstrapImage'],
  recordVisual: (draw: readonly DrawInstruction[], visualKey?: string) => SkPicture | null,
): ImagePart[] {
  const parts: ImagePart[] = [];
  let draws: DrawInstruction[] = [];
  const flush = (visualKey?: string) => {
    if (!draws.length) return;
    const picture = recordVisual(draws, visualKey);
    if (picture) parts.push({ kind: 'picture', picture });
    draws = [];
  };
  const addImage = (rect: Rect, clip: SkPath | null, paint: ImagePaint, fill?: string, animatedKey?: string) => {
    const asset = engine.document.assets[paint.assetId];
    const key = imageKey(engine.scene.stamp, asset);
    parts.push({ kind: 'image', key, bootstrap: bootstrapImage?.(asset) ?? null,
      ...(hasDistinctThumbnail(asset) ? { originalKey: originalImageKey(key) } : {}),
      ...(animatedKey ? { animatedKey } : {}),
      fit: paint.fit, crop: paint.crop, rect, clip, placeholder: Skia.Color(paint.placeholder ?? fill ?? defaultPlaceholder) });
  };
  const animatedAsset = element.media?.kind === 'animated-image' ? engine.document.assets[element.media.assetId] : undefined;
  for (const [index, item] of element.draw.entries()) {
    const visualKey = element.visualKeys?.[index];
    if (item.kind === 'image') {
      flush();
      addImage(item.rect, null, item, undefined, index === 0 && animatedAsset ? imageKey(engine.scene.stamp, animatedAsset) : undefined);
    } else if (item.kind === 'shape' && item.imageFill) {
      flush();
      addImage(shapeBounds({ ...item, stroke: undefined }), prepareShapePath(item.contours, item.fillRule), item.imageFill, item.fill);
      if (item.stroke) draws.push({ ...item, fill: undefined, imageFill: undefined, effects: undefined, mask: undefined });
    } else {
      draws.push(item);
    }
    if (visualKey !== undefined) flush(visualKey);
  }
  flush();
  return parts;
}

function buildStaticCellBatches(nodes: PreparedPaintNode[], viewIndex: ViewIndex): StaticCellBatch[] | undefined {
  if (typeof Skia.PictureRecorder !== 'function') return undefined;
  const batches: StaticCellBatch[] = [];
  const always = viewIndex.always;
  for (const key of Object.keys(viewIndex.cells)) {
    const members = viewIndex.cells[key];
    if (members.length < 4) continue;
    const sep = key.indexOf(',');
    if (sep < 0) continue;
    const cx = Number(key.slice(0, sep));
    const cy = Number(key.slice(sep + 1));
    const cellLeft = cx * VIEW_INDEX_CELL_SIZE;
    const cellTop = cy * VIEW_INDEX_CELL_SIZE;
    const eligible: number[] = [];
    let firstEligiblePos = -1;
    let lastEligiblePos = -1;
    let contiguous = true;
    for (let pos = 0; pos < members.length; pos += 1) {
      const nodeIndex = members[pos];
      const node = nodes[nodeIndex];
      const cb = node.cullBounds;
      const isStaticLeaf = cb !== null
        && node.picture !== null
        && !node.imageParts
        && !node.connection
        && node.ports.length === 0
        && !node.clip
        && node.clipChain.length === 0
        && !node.isolationChain?.length
        && !node.lod
        && !node.rasterSource
        && (!node.blend || node.blend === 'normal')
        && !node.shapeBitmapMask
        && !node.shapeEffects
        && node.opacity > 0
        && Math.floor(cb[0] / VIEW_INDEX_CELL_SIZE) === cx
        && Math.floor((cb[0] + cb[2]) / VIEW_INDEX_CELL_SIZE) === cx
        && Math.floor(cb[1] / VIEW_INDEX_CELL_SIZE) === cy
        && Math.floor((cb[1] + cb[3]) / VIEW_INDEX_CELL_SIZE) === cy;
      if (isStaticLeaf) {
        if (firstEligiblePos === -1) firstEligiblePos = pos;
        else if (pos !== lastEligiblePos + 1) {
          contiguous = false;
          break;
        }
        lastEligiblePos = pos;
        eligible.push(nodeIndex);
      }
    }
    if (!contiguous || eligible.length < 4) continue;
    const minIdx = eligible[0];
    const maxIdx = eligible[eligible.length - 1];
    let interleaved = false;
    for (let i = 0; i < always.length; i += 1) {
      const idx = always[i];
      if (idx > minIdx && idx < maxIdx) {
        interleaved = true;
        break;
      }
    }
    if (interleaved) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < eligible.length; i += 1) {
      const cb = nodes[eligible[i]].cullBounds!;
      if (cb[0] < minX) minX = cb[0];
      if (cb[1] < minY) minY = cb[1];
      if (cb[0] + cb[2] > maxX) maxX = cb[0] + cb[2];
      if (cb[1] + cb[3] > maxY) maxY = cb[1] + cb[3];
    }
    const recorder = Skia.PictureRecorder();
    let picture: SkPicture | null = null;
    try {
      const canvas = recorder.beginRecording(Skia.XYWHRect(minX - cellLeft - 32, minY - cellTop - 32, maxX - minX + 64, maxY - minY + 64));
      for (let i = 0; i < eligible.length; i += 1) {
        const node = nodes[eligible[i]];
        const [a, b, c, d, x, y] = node.matrix;
        canvas.save();
        if (a === 1 && b === 0 && c === 0 && d === 1) {
          canvas.translate(x - cellLeft, y - cellTop);
        } else {
          canvas.concat([a, c, x - cellLeft, b, d, y - cellTop, 0, 0, 1]);
        }
        canvas.drawPicture(node.picture!);
        canvas.restore();
      }
      picture = recorder.finishRecordingAsPicture();
    } finally {
      recorder.dispose();
    }
    if (!picture) continue;
    const batchId = batches.length;
    batches.push({
      origin: [cellLeft, cellTop],
      bounds: [minX, minY, maxX - minX, maxY - minY],
      picture,
      nodeIndices: eligible,
    });
    for (let i = 0; i < eligible.length; i += 1) {
      nodes[eligible[i]] = { ...nodes[eligible[i]], batchId };
    }
  }
  return batches.length ? batches : undefined;
}

export function prepareCanvasScene(
  engine: CanvasSceneSource, { bootstrapImage, indexViewport = false, selectionTools = false, prepareLod = true, prepareRaster = true,
    cache, report, paragraphFonts }: CanvasSceneOptions = {},
): SdkScene {
  const scene = engine.scene;
  const { order, elements, stamp } = scene;
  const indices = new Map(order.map((id, index) => [id, index]));
  const index = (id: string) => indices.get(id) ?? -1;
  const pictures = new Map<string, SkPicture>();
  const policyPictures = new Map<string, SkPicture>();
  const previousPolicyPictures = cache ? cache.policyPictures : implicitPolicyPictures.get(engine);
  const lodNodes: number[] = [];
  const rasterNodes: number[] = [];
  const imageNodeSet = new Set<number>();
  const strokes = new Map<string, SkPath>();
  const nodeIsolationChains: (readonly number[])[] = [];
  const isolatedAncestorAlphas: number[] = [];
  let pictureBuilds = 0;
  let strokeBuilds = 0;
  let visualPictureBuilds = 0;
  let visualPicturesReused = 0;
  let policyPicturesReused = 0;
  let fontKey = 0;
  if (paragraphFonts) {
    fontKey = paragraphFontKeys.get(paragraphFonts) ?? ++nextParagraphFontKey;
    paragraphFontKeys.set(paragraphFonts, fontKey);
  }
  const record = (draw: readonly DrawInstruction[], bounds: Rect | null, opacity = 1, origin?: Point, visual?: readonly unknown[],
    policyKey?: readonly unknown[] | null) => {
    if (!draw.length || opacity === 0) return null;
    const next = policyKey ? policyPictures : pictures;
    const previous = policyKey ? previousPolicyPictures : cache?.pictures;
    const reusable = policyKey ? next.size < maximumPolicyPictures : policyKey !== null && cache && (indexViewport || visual);
    const key = reusable ? JSON.stringify([draw, bounds, opacity, origin, policyKey, visual,
      fontKey && draw.some((item) => item.kind === 'text') ? fontKey : 0]) : '';
    const retained = key ? next.get(key) ?? previous?.get(key) : undefined;
    if (retained) {
      next.set(key, retained);
      if (visual) visualPicturesReused += 1;
      if (policyKey) policyPicturesReused += 1;
      return retained;
    }
    const picture = preparePicture(draw, bounds, opacity, origin, paragraphFonts);
    if (picture) {
      pictureBuilds += 1;
      if (visual) visualPictureBuilds += 1;
      if (key) next.set(key, picture);
    }
    return picture;
  };
  const stroke = (path: StrokePath) => {
    const key = cache && indexViewport ? JSON.stringify(path) : '';
    const retained = strokes.get(key) ?? cache?.strokes.get(key);
    if (retained) {
      strokes.set(key, retained);
      return retained;
    }
    const next = prepareStroke(path);
    strokeBuilds += 1;
    if (key) strokes.set(key, next);
    return next;
  };
  const nodes = order.map((id, nodeIndex): PreparedPaintNode => {
    const element = elements[id];
    const recordSource = engine.document.elements[id];
    const parentIndex = element.parentId === null ? -1 : index(element.parentId);
    const renderPolicy = element.renderPolicy;
    const reusable = renderPolicy?.cache === 'picture' || renderPolicy?.cache === 'raster';
    const pictureScope = reusable ? [stamp.documentId, stamp.documentGeneration, stamp.registryRevision,
      stamp.metricsRevision, recordSource.type, recordSource.version, id, element.elementGeneration] : undefined;
    const cacheKey = (unit: string | number) => renderPolicy?.cache === 'none' ? null : pictureScope && [...pictureScope, unit];
    const selectionBounds = selectionTools ? getElementDrawBounds(scene, id) : null;
    const transformBounds = selectionTools && element.effectiveOpacity !== 0 && element.draw.length ? element.worldBounds : null;
    const item = element.draw[0];
    const connection = element.hiddenByCollapse ? undefined : element.connection;
    const imageCrop = selectionTools && (item?.kind === 'image' || (item?.kind === 'shape' && !!item.imageFill))
      && getEditableCanvasImageCrop(engine, id);
    const labelBounds = connection?.decorations?.labelBounds;
    const opacity = element.effectiveOpacity ?? 1;

    // Cross-element container isolation, group blend, and container mask.
    const needsContainerLayer = opacity > 0 && (
      element.isolation === 'isolate'
      || (element.blend !== undefined && element.blend !== 'normal')
      || element.mask !== undefined
    );
    let containerLayer: PreparedContainerLayer | undefined;
    if (needsContainerLayer) {
      const containerBitmapMask = prepareBitmapMask(element.mask, element.bounds, engine, bootstrapImage);
      if (containerBitmapMask && containerBitmapMask.key && (!containerBitmapMask.bootstrap || !!containerBitmapMask.originalKey)) {
        imageNodeSet.add(nodeIndex);
      }
      const containerVectorMask = element.mask && element.mask.kind !== 'bitmap'
        ? {
          mask: element.mask,
          path: prepareShapePath(element.mask.contours, element.mask.fillRule, element.worldMatrix),
        }
        : undefined;
      containerLayer = {
        isolated: true,
        ...(element.blend ? { blend: element.blend } : {}),
        opacity: element.opacity ?? 1,
        bounds: element.bounds,
        ...(containerVectorMask ? { vectorMask: containerVectorMask } : {}),
        ...(containerBitmapMask ? { bitmapMask: containerBitmapMask } : {}),
      };
    }
    const parentIsolation = parentIndex >= 0 ? nodeIsolationChains[parentIndex] : noClips;
    const isolationChain = containerLayer ? [...parentIsolation, nodeIndex] : parentIsolation;
    nodeIsolationChains[nodeIndex] = isolationChain;
    const parentIsolatedAlpha = parentIndex >= 0 ? isolatedAncestorAlphas[parentIndex] : 1;
    const selfIsolatedAlpha = containerLayer ? parentIsolatedAlpha * containerLayer.opacity : parentIsolatedAlpha;
    isolatedAncestorAlphas[nodeIndex] = selfIsolatedAlpha;
    const drawOpacity = opacity === 0 ? 0 : selfIsolatedAlpha > 0 ? Math.min(1, opacity / selfIsolatedAlpha) : 0;

    const useParts = element.visualKeys?.length || element.draw.some((entry) => entry.kind === 'image' || (entry.kind === 'shape' && !!entry.imageFill));
    let part = 0;
    const imageParts = opacity !== 0 && useParts ? prepareElementParts(element, engine, bootstrapImage, (draw, visualKey) => {
      if (visualKey === undefined && !pictureScope) return preparePicture(draw, element.bounds, 1, undefined, paragraphFonts);
      const implicitWidth = draw.some((entry) => entry.kind === 'text' && entry.maxWidth === undefined && !entry.paragraph);
      return record(draw, implicitWidth ? element.bounds : null, 1, undefined, visualKey === undefined ? undefined :
        [stamp.documentGeneration, stamp.registryRevision, id, element.elementGeneration, visualKey],
        cacheKey(visualKey === undefined ? `part:${part++}` : `visual:${visualKey}`));
    }) : null;
    if (imageParts?.some((part) => part.kind === 'image' && (!part.bootstrap || !!part.originalKey))) imageNodeSet.add(nodeIndex);

    const shapeBitmapMask = opacity !== 0 && item?.kind === 'shape'
      ? prepareBitmapMask(item.mask, element.bounds ?? shapeBounds(item), engine, bootstrapImage)
      : undefined;
    if (shapeBitmapMask && shapeBitmapMask.key && (!shapeBitmapMask.bootstrap || !!shapeBitmapMask.originalKey)) {
      imageNodeSet.add(nodeIndex);
    }
    const shapeVectorMask = opacity !== 0 && item?.kind === 'shape' && item.imageFill && item.mask && item.mask.kind !== 'bitmap'
      ? item.mask
      : undefined;
    const shapeEffects = opacity !== 0 && item?.kind === 'shape' && item.imageFill && item.effects
      && (item.effects.blur || item.effects.shadow || item.effects.filter || item.effects.colorMatrix)
      ? item.effects
      : undefined;

    const blend = item?.kind === 'shape' ? item.effects?.blend : undefined;
    const usesOuterLayer = (!!blend && blend !== 'normal') || !!shapeBitmapMask;
    const pictureOpacity = usesOuterLayer && drawOpacity ? 1 : drawOpacity;
    const picture = !connection && !imageParts ? record(element.draw, element.bounds, pictureOpacity, undefined, undefined, cacheKey('detail')) : null;
    const rasterSource = prepareRaster && renderPolicy?.cache === 'raster' && opacity && !connection && !blend && !shapeBitmapMask && !element.media
      ? prepareCanvasRasterSource(element.draw, picture ? [picture] : (imageParts ?? []).flatMap((part) => part.kind === 'picture' ? [part.picture] : []), drawOpacity)
      : undefined;
    if (rasterSource) rasterNodes.push(nodeIndex);
    const lod = prepareLod && opacity ? renderPolicy?.lod?.map(({ enterBelowDp, exitAboveDp, draw }, tier) => ({
      enterBelowDp, exitAboveDp, picture: record(draw, element.bounds, pictureOpacity, undefined, undefined, cacheKey(tier))!,
    })) : undefined;
    if (lod) lodNodes.push(nodeIndex);
    const editablePath = selectionTools ? getEditableCanvasPath(engine, id) : null;
    let cullBounds: Rect | null = null;
    const hasVisualOverflow = element.draw.some((draw) => draw.kind === 'text'
      || (draw.kind === 'shape' && (!!draw.effects?.shadow || !!draw.effects?.blur || draw.stroke?.alignment === 'outside')));
    if (indexViewport && !connection && element.worldBounds && !hasVisualOverflow) {
      const [x, y, w, h] = element.worldBounds;
      let left = x, top = y, right = x + w, bottom = y + h;
      for (const { position: [px, py] } of element.ports) {
        left = Math.min(left, px - 5); top = Math.min(top, py - 5);
        right = Math.max(right, px + 5); bottom = Math.max(bottom, py + 5);
      }
      cullBounds = [left, top, right - left, bottom - top];
    }
    return {
      id,
      elementGeneration: element.elementGeneration,
      group: recordSource.type === 'group' && element.status === 'ready',
      ...(element.locked ? { locked: true } : {}),
      ...(element.hasLockedDescendant ? { hasLockedDescendant: true } : {}),
      parentIndex,
      matrix: element.worldMatrix,
      bounds: element.bounds,
      worldBounds: element.worldBounds,
      cullBounds,
      ...(selectionBounds ? { selectionBounds } : {}),
      ...(transformBounds ? { transformBounds } : {}),
      ...(selectionBounds && element.status === 'ready' && !connection ? { snapTarget: true } : {}),
      clipChain: element.clipChain?.map(index) ?? noClips,
      ...(isolationChain.length ? { isolationChain } : {}),
      ...(containerLayer ? { containerLayer } : {}),
      opacity,
      ...(drawOpacity !== opacity ? { layerOpacity: drawOpacity } : {}),
      ...(blend ? { blend } : {}),
      ...(shapeBitmapMask ? { shapeBitmapMask } : {}),
      ...(shapeVectorMask ? { shapeVectorMask } : {}),
      ...(shapeEffects ? { shapeEffects } : {}),
      clip: opacity && element.clip && element.worldClipBounds ? {
        bounds: element.clip, worldBounds: element.worldClipBounds, shape: element.clipShape,
        path: element.clipShape ? prepareShapePath(element.clipShape.contours, element.clipShape.fillRule, element.worldMatrix)
          : prepareClip(element.clip, element.worldMatrix),
      } : null,
      picture,
      ...(lod ? { lod } : {}),
      ...(rasterSource ? { rasterSource } : {}),
      imageParts,
      shape: singleShape(element.draw),
      ...(editablePath ? { pathEditable: true as const,
        ...(element.pathControls ? { pathControls: element.pathControls } : {}) } : {}),
      ...(editablePath?.shaderFill ? { previewShader: getPreviewShader(editablePath.shaderFill) } : {}),
      ...(imageCrop ? { imageCrop } : {}),
      ports: opacity ? element.ports.map(({ position }) => position) : [],
      connectionIndices: (engine.getConnections?.(id) ?? []).filter((connectionId) => !elements[connectionId].hiddenByCollapse)
        .map((connectionId) => indices.get(connectionId))
        .filter((index) => index !== undefined),
      connection: connection?.anchors && connection.decorations && (item?.kind === 'line' || item?.kind === 'path') ? {
        route: connection.route, anchors: connection.anchors, style: connection.style,
        ...(connection.routePlan ? { routePlan: connection.routePlan } : {}),
        source: connection.source, target: connection.target,
        color: Skia.Color(item.color), decorations: connection.decorations, label: connection.label,
        path: item.kind === 'path' ? item : { from: item.from, segments: [{ kind: 'line', to: item.to }] },
        preparedPath: item.kind === 'path' ? stroke(item) : null,
        labelPicture: labelBounds ? record(element.draw.slice(-2), labelBounds, 1, [labelBounds[0], labelBounds[1]]) : null,
        sourceIndex: 'elementId' in connection.source ? index(connection.source.elementId) : -1,
        targetIndex: 'elementId' in connection.target ? index(connection.target.elementId) : -1,
        visibleHandles: [
          !element.locked && (!('elementId' in connection.source) || (!elements[connection.source.elementId].locked
            && isScenePointVisible(scene, connection.source.elementId, connection.anchors[0].position))),
          !element.locked && (!('elementId' in connection.target) || (!elements[connection.target.elementId].locked
            && isScenePointVisible(scene, connection.target.elementId, connection.anchors[1].position))),
        ],
      } : null,
      guard: !element.connection && element.status === 'ready' && !element.hiddenByCollapse
        && !element.locked && !element.hasLockedDescendant && !element.layoutDragDisabled
        ? engine.captureTransform?.(id) ?? null : null,
      textEditable: element.textEditable,
      ...(element.runtimeHit ? { runtimeHit: element.runtimeHit } : {}),
      ...(element.visualHits ? { visualHits: element.visualHits } : {}),
    };
  });
  const imageNodes = [...imageNodeSet];
  const reconnectPorts = engine.getConnections ? order.flatMap((id) => {
    const element = elements[id];
    if (element.status !== 'ready' || element.locked) return [];
    return element.ports.filter(({ position }) => isScenePointVisible(scene, id, position)).map((port): SceneConnectionPort => {
      const endpoint = { elementId: id, portId: port.id };
      let occupied = 0;
      for (const connectionId of engine.getConnections!(id, port.id)) {
        const connection = elements[connectionId].connection;
        if (connection && sameEndpoint(connection.source, endpoint)) occupied += 1;
        if (connection && sameEndpoint(connection.target, endpoint)) occupied += 1;
      }
      return { endpoint, elementGeneration: element.elementGeneration, sceneIndex: index(id),
        anchor: port, direction: port.direction, maxConnections: port.maxConnections, occupied };
    });
  }).sort((a, b) => a.anchor.position[0] - b.anchor.position[0]) : [];
  const viewIndex = indexViewport ? buildViewIndex(nodes.flatMap((node, index) =>
    node.picture || node.imageParts || node.connection || node.ports.length ? [{ index, bounds: node.cullBounds }] : [])) : undefined;
  const staticBatches = viewIndex ? buildStaticCellBatches(nodes, viewIndex) : undefined;
  if (cache) {
    cache.pictures = pictures;
    cache.strokes = strokes;
    cache.policyPictures = policyPictures;
  } else if (policyPictures.size || previousPolicyPictures) {
    if (policyPictures.size) implicitPolicyPictures.set(engine, policyPictures);
    else implicitPolicyPictures.delete(engine);
  }
  report?.({ pictureBuilds, strokeBuilds, visualPictureBuilds, visualPicturesReused, policyPicturesReused });
  const animatedImages = nodes.flatMap((node, index) => {
    const media = elements[node.id].media;
    const part = node.imageParts?.[0];
    return media?.kind === 'animated-image' && part?.kind === 'image' && part.animatedKey
      ? [{ index, source: { key: part.animatedKey, asset: engine.document.assets[media.assetId] } }] : [];
  });
  return { stamp, nodes, reconnectPorts, hasVisualRegions: nodes.some((node) => !!node.visualHits),
    ...(lodNodes.length ? { lodNodes } : {}),
    ...(rasterNodes.length ? { rasterNodes } : {}),
    ...(imageNodes.length ? { imageNodes } : {}),
    ...(viewIndex ? { viewIndex } : {}),
    ...(staticBatches ? { staticBatches } : {}),
    ...(animatedImages.length ? { animatedImages } : {}),
    ...(scene.runtimeHits ? { runtimeHits: scene.runtimeHits } : {}) };
}
