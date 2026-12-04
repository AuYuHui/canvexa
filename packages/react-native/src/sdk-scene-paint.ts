import {
  shapeLayerBounds, type BlendMode as CanvasBlendMode, type Matrix2D, type Point, type Rect,
  type ShapeContour, type ShapeDraw, type ShapeEffects, type StrokePath, type VectorShapeMask,
} from '@canvexa/core';
import {
  BlendMode, ClipOp, FillType, PaintStyle, Skia, StrokeCap, StrokeJoin, TileMode, type SkCanvas, type SkImage,
  type SkColorFilter, type SkImageFilter, type SkPaint, type SkPath, type SkPathBuilder, type SkShader,
} from 'react-native-skia';
import { type AnimatedImageSnapshot } from './animated-image-playback.js';
import { imageRectangles, type ImageSnapshot } from './sdk-image-cache.js';
import { createCanvasShapeShader } from './shader-effect.js';
import { type ImagePart, type Node } from './sdk-scene-types.js';

export interface PreparedBitmapMask {
  readonly key: string;
  readonly originalKey?: string;
  readonly bootstrap: SkImage | null;
  readonly mode: 'alpha' | 'luminance';
  readonly bounds: Rect;
}

export interface PreparedContainerLayer {
  readonly isolated: boolean;
  readonly blend?: CanvasBlendMode;
  readonly opacity: number;
  readonly bounds: Rect | null;
  readonly vectorMask?: { readonly path: SkPath; readonly mask: VectorShapeMask };
  readonly bitmapMask?: PreparedBitmapMask;
}

export interface PreparedPaintNode extends Node {
  readonly containerLayer?: PreparedContainerLayer;
  readonly isolationChain?: readonly number[];
  readonly layerOpacity?: number;
  readonly shapeBitmapMask?: PreparedBitmapMask;
  readonly shapeVectorMask?: VectorShapeMask;
  readonly shapeEffects?: ShapeEffects;
}

export function toSkiaBlendMode(mode: CanvasBlendMode | undefined): BlendMode {
  'worklet';
  switch (mode) {
    case 'multiply': return BlendMode.Multiply;
    case 'screen': return BlendMode.Screen;
    case 'overlay': return BlendMode.Overlay;
    case 'darken': return BlendMode.Darken;
    case 'lighten': return BlendMode.Lighten;
    case 'color-dodge': return BlendMode.ColorDodge;
    case 'color-burn': return BlendMode.ColorBurn;
    case 'hard-light': return BlendMode.HardLight;
    case 'soft-light': return BlendMode.SoftLight;
    case 'difference': return BlendMode.Difference;
    case 'exclusion': return BlendMode.Exclusion;
    case 'normal':
    default:
      return BlendMode.SrcOver;
  }
}

const previewShaders = new WeakMap<NonNullable<ShapeDraw['shaderFill']>, SkShader>();

export function getPreviewShader(shader: NonNullable<ShapeDraw['shaderFill']>): SkShader {
  const retained = previewShaders.get(shader);
  if (retained) return retained;
  const prepared = createCanvasShapeShader(shader);
  previewShaders.set(shader, prepared);
  return prepared;
}

export function createSdkPaints(api: typeof Skia) {
  'worklet';
  const portPaint = api.Paint();
  portPaint.setAntiAlias(true);
  portPaint.setColor(api.Color('#ffd166'));
  const translucentPortPaint = portPaint.copy();
  const linePaint = api.Paint();
  linePaint.setAntiAlias(true);
  linePaint.setStyle(PaintStyle.Stroke);
  linePaint.setStrokeCap(StrokeCap.Round);
  linePaint.setStrokeJoin(StrokeJoin.Round);
  const handlePaint = api.Paint();
  handlePaint.setAntiAlias(true);
  handlePaint.setStyle(PaintStyle.Stroke);
  const marqueePaint = api.Paint();
  marqueePaint.setColor(api.Color('#3189f52b'));
  const pathEditPaint = api.Paint();
  pathEditPaint.setAntiAlias(true);
  const cropShade = api.Paint();
  cropShade.setColor(api.Color('#10172299'));
  const textHighlight = api.Paint();
  textHighlight.setColor(api.Color('#6faeff55'));
  textHighlight.setAntiAlias(true);
  const textHandle = api.Paint();
  textHandle.setColor(api.Color('#a8cdff'));
  textHandle.setAntiAlias(true);
  return { portPaint, translucentPortPaint, linePaint, handlePaint, marqueePaint,
    appearancePaint: api.Paint(),
    pathEditPaint, cropShade, textHighlight, textHandle,
    imagePaint: api.Paint(), imageLayerPaint: api.Paint(), imageBackingPaint: api.Paint(), blendPaint: api.Paint() };
}

function appendContour(builder: SkPathBuilder, path: StrokePath) {
  'worklet';
  builder.moveTo(...path.from);
  for (const segment of path.segments) {
    switch (segment.kind) {
      case 'line':
        builder.lineTo(...segment.to);
        break;
      case 'quad':
        builder.quadTo(...segment.control, ...segment.to);
        break;
      case 'cubic':
        builder.cubicTo(...segment.control1, ...segment.control2, ...segment.to);
        break;
    }
  }
}

export function prepareStroke(stroke: StrokePath): SkPath {
  'worklet';
  const builder = Skia.PathBuilder.Make();
  try {
    appendContour(builder, stroke);
    return builder.detach();
  } finally {
    builder.dispose();
  }
}

export function drawStroke(canvas: SkCanvas, stroke: StrokePath, paint: SkPaint) {
  'worklet';
  const path = prepareStroke(stroke);
  try {
    canvas.drawPath(path, paint);
  } finally {
    path.dispose();
  }
}

export function prepareShapePath(contours: readonly ShapeContour[], fillRule: ShapeDraw['fillRule'], matrix?: Matrix2D): SkPath {
  'worklet';
  const builder = Skia.PathBuilder.Make();
  try {
    builder.setFillType(fillRule === 'evenodd' ? FillType.EvenOdd : FillType.Winding);
    for (const contour of contours) {
      appendContour(builder, contour);
      if (contour.closed) builder.close();
    }
    if (matrix) {
      const [a, b, c, d, tx, ty] = matrix;
      builder.transform([a, c, tx, b, d, ty, 0, 0, 1]);
    }
    return builder.detach();
  } finally {
    builder.dispose();
  }
}

function drawShapeContent(canvas: SkCanvas, { contours, fill, gradientFill, fillRule, stroke, strokeContours }: ShapeDraw, paint: SkPaint,
  shader?: SkShader) {
  'worklet';
  const alignment = stroke?.alignment ?? 'center';
  const path = fill || gradientFill || !strokeContours || alignment !== 'center' ? prepareShapePath(contours, fillRule) : null;
  let dashed: SkPath | null = null;
  try {
    if ((fill || gradientFill) && path) {
      paint.setColor(Skia.Color(shader ? '#ffffff' : fill ?? '#ffffff'));
      if (shader) {
        try {
          paint.setShader(shader);
          canvas.drawPath(path, paint);
        } finally {
          paint.setShader(null);
        }
      } else if (gradientFill) {
        const colors = gradientFill.stops.map(({ color }) => Skia.Color(color));
        const offsets = gradientFill.stops.map(({ offset }) => offset);
        const [a, b, c, d, x, y] = gradientFill.matrix ?? [1, 0, 0, 1, 0, 0];
        const matrix = gradientFill.matrix ? Skia.Matrix([a, c, x, b, d, y, 0, 0, 1]) : undefined;
        try {
          const shader = gradientFill.kind === 'linear'
            ? Skia.Shader.MakeLinearGradient(Skia.Point(...gradientFill.from), Skia.Point(...gradientFill.to), colors, offsets, TileMode.Clamp, matrix)
            : Skia.Shader.MakeRadialGradient(Skia.Point(...gradientFill.center), gradientFill.radius, colors, offsets, TileMode.Clamp, matrix);
          try {
            paint.setShader(shader);
            canvas.drawPath(path, paint);
          } finally {
            paint.setShader(null);
            shader.dispose();
          }
        } finally {
          matrix?.dispose();
        }
      } else canvas.drawPath(path, paint);
    }
    if (stroke) {
      if (strokeContours?.length) dashed = prepareShapePath(strokeContours, 'nonzero');
      const outline = strokeContours ? dashed : path;
      if (outline) {
        paint.setStyle(PaintStyle.Stroke);
        paint.setColor(Skia.Color(stroke.color));
        paint.setStrokeWidth(stroke.width * (alignment === 'center' ? 1 : 2));
        paint.setStrokeCap(stroke.cap === 'butt' ? StrokeCap.Butt : stroke.cap === 'square' ? StrokeCap.Square : StrokeCap.Round);
        paint.setStrokeJoin(stroke.join === 'miter' ? StrokeJoin.Miter : stroke.join === 'bevel' ? StrokeJoin.Bevel : StrokeJoin.Round);
        if (stroke.join === 'miter') paint.setStrokeMiter(stroke.miterLimit ?? 4);
        if (alignment === 'center' || !path) canvas.drawPath(outline, paint);
        else {
          canvas.save();
          try {
            canvas.clipPath(path, alignment === 'inside' ? ClipOp.Intersect : ClipOp.Difference, true);
            canvas.drawPath(outline, paint);
          } finally {
            canvas.restore();
          }
        }
      }
    }
  } finally {
    paint.setStyle(PaintStyle.Fill);
    paint.setStrokeCap(StrokeCap.Butt);
    paint.setStrokeJoin(StrokeJoin.Miter);
    paint.setStrokeMiter(4);
    dashed?.dispose();
    path?.dispose();
  }
}

const grayscaleMatrix = [
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0, 0, 0, 1, 0,
];
const invertMatrix = [-1, 0, 0, 0, 1, 0, -1, 0, 0, 1, 0, 0, -1, 0, 1, 0, 0, 0, 1, 0];

/** Converts RGB luminance into alpha for Skia DstIn luminance bitmap masks. */
export const luminanceToAlphaMatrix = [
  0, 0, 0, 0, 0,
  0, 0, 0, 0, 0,
  0, 0, 0, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
];

/**
 * Applies a bitmap/image mask onto an already-isolated saveLayer using BlendMode.DstIn.
 * When the mask asset is pending/missing, degrades cleanly without punching out content or leaking paints.
 */
export function applyBitmapMask(
  canvas: SkCanvas,
  mask: PreparedBitmapMask,
  atlas: ImageSnapshot<SkImage> | undefined,
  preferThumbnails = false,
): boolean {
  'worklet';
  const base = (mask.key ? atlas?.images[mask.key] : undefined) ?? mask.bootstrap;
  const original = mask.originalKey ? atlas?.images[mask.originalKey] : undefined;
  const maskImage = preferThumbnails && base && mask.key && atlas?.thumbnails[mask.key] ? base : original ?? base;
  if (!maskImage) return false;
  const dstRect = Skia.XYWHRect(...mask.bounds);
  const srcRect = Skia.XYWHRect(0, 0, maskImage.width(), maskImage.height());
  const maskLayerPaint = Skia.Paint();
  const maskImagePaint = Skia.Paint();
  let luminanceFilter: SkColorFilter | undefined;
  let saved = false;
  try {
    maskLayerPaint.setBlendMode(BlendMode.DstIn);
    if (mask.mode === 'luminance') {
      luminanceFilter = Skia.ColorFilter.MakeMatrix(luminanceToAlphaMatrix);
      maskImagePaint.setColorFilter(luminanceFilter);
    }
    canvas.saveLayer(maskLayerPaint, dstRect);
    saved = true;
    canvas.drawImageRect(maskImage, srcRect, dstRect, maskImagePaint);
    return true;
  } finally {
    if (saved) canvas.restore();
    maskImagePaint.dispose();
    luminanceFilter?.dispose();
    maskLayerPaint.dispose();
  }
}

/** Wraps content drawing in a bounded SkImageFilter saveLayer (blur/shadow/filter/colorMatrix) with deterministic disposal. */
export function drawWithEffectsLayer(
  canvas: SkCanvas,
  effects: ShapeEffects,
  bounds: Rect | null,
  drawContent: () => void,
): void {
  'worklet';
  const matrix = effects.colorMatrix ? [...effects.colorMatrix]
    : effects.filter === 'grayscale' ? grayscaleMatrix : effects.filter === 'invert' ? invertMatrix : undefined;
  if (!effects.shadow && !effects.blur && !matrix) {
    drawContent();
    return;
  }
  const filters: SkImageFilter[] = [];
  let colorFilter: SkColorFilter | undefined;
  let layer: SkPaint | undefined;
  let layerSaved = false;
  try {
    if (effects.blur) filters.push(Skia.ImageFilter.MakeBlur(effects.blur, effects.blur, TileMode.Decal));
    if (effects.shadow) {
      const { offset, sigma, color } = effects.shadow;
      filters.push(Skia.ImageFilter.MakeDropShadow(...offset, sigma, sigma, Skia.Color(color), filters.at(-1) ?? null));
    }
    if (matrix) {
      colorFilter = Skia.ColorFilter.MakeMatrix(matrix);
      filters.push(Skia.ImageFilter.MakeColorFilter(colorFilter, filters.at(-1) ?? null));
    }
    if (filters.length) {
      layer = Skia.Paint();
      layer.setImageFilter(filters[filters.length - 1]);
      canvas.saveLayer(layer, bounds ? Skia.XYWHRect(...bounds) : undefined);
      layerSaved = true;
    }
    drawContent();
  } finally {
    if (layerSaved) canvas.restore();
    layer?.dispose();
    for (const filter of filters.reverse()) filter.dispose();
    colorFilter?.dispose();
  }
}

export function drawShape(canvas: SkCanvas, shape: ShapeDraw, paint: SkPaint, shader?: SkShader) {
  'worklet';
  const { effects, mask } = shape;
  const vectorMask = mask && mask.kind !== 'bitmap' ? mask : undefined;
  const matrix = effects?.colorMatrix ? [...effects.colorMatrix]
    : effects?.filter === 'grayscale' ? grayscaleMatrix : effects?.filter === 'invert' ? invertMatrix : undefined;
  if (!vectorMask && !effects?.shadow && !effects?.blur && !matrix) {
    drawShapeContent(canvas, shape, paint, shader);
    return;
  }
  const filters: SkImageFilter[] = [];
  let colorFilter: SkColorFilter | undefined;
  let maskPath: SkPath | undefined;
  let maskSaved = false;
  let layer: SkPaint | undefined;
  let layerSaved = false;
  try {
    if (vectorMask) {
      maskPath = prepareShapePath(vectorMask.contours, vectorMask.fillRule);
      canvas.save();
      maskSaved = true;
      canvas.clipPath(maskPath, ClipOp.Intersect, true);
    }
    if (effects?.blur) filters.push(Skia.ImageFilter.MakeBlur(effects.blur, effects.blur, TileMode.Decal));
    if (effects?.shadow) {
      const { offset, sigma, color } = effects.shadow;
      filters.push(Skia.ImageFilter.MakeDropShadow(...offset, sigma, sigma, Skia.Color(color), filters.at(-1) ?? null));
    }
    if (matrix) {
      colorFilter = Skia.ColorFilter.MakeMatrix(matrix);
      filters.push(Skia.ImageFilter.MakeColorFilter(colorFilter, filters.at(-1) ?? null));
    }
    if (filters.length) {
      layer = Skia.Paint();
      layer.setImageFilter(filters[filters.length - 1]);
      canvas.saveLayer(layer, Skia.XYWHRect(...shapeLayerBounds(shape)));
      layerSaved = true;
    }
    drawShapeContent(canvas, shape, paint, shader);
  } finally {
    if (layerSaved) canvas.restore();
    if (maskSaved) canvas.restore();
    layer?.dispose();
    for (const filter of filters.reverse()) filter.dispose();
    colorFilter?.dispose();
    maskPath?.dispose();
  }
}

export function prepareClip([x, y, width, height]: Rect, [a, b, c, d, tx, ty]: Matrix2D): SkPath {
  const world = ([x, y]: Point): Point => [a * x + c * y + tx, b * x + d * y + ty];
  const builder = Skia.PathBuilder.Make();
  try {
    builder.moveTo(...world([x, y]));
    builder.lineTo(...world([x + width, y]));
    builder.lineTo(...world([x + width, y + height]));
    builder.lineTo(...world([x, y + height]));
    builder.close();
    return builder.detach();
  } finally {
    builder.dispose();
  }
}

function drawCropShade(canvas: SkCanvas, [x, y, w, h]: Rect, [left, top, width, height]: Rect, paint: SkPaint) {
  'worklet';
  const right = Math.max(0, 1 - left - width), bottom = Math.max(0, 1 - top - height);
  const bands = [[x, y, w, top * h], [x, y + (1 - bottom) * h, w, bottom * h],
    [x, y + top * h, left * w, height * h], [x + (1 - right) * w, y + top * h, right * w, height * h]] as const;
  for (const rect of bands) if (rect[2] && rect[3]) canvas.drawRect(Skia.XYWHRect(...rect), paint);
}

export function drawImageParts(canvas: SkCanvas, parts: readonly ImagePart[], atlas: ImageSnapshot<SkImage> | undefined,
  animated: AnimatedImageSnapshot<SkImage> | undefined,
  density: { scale: Point; values: Record<string, number> } | null,
  imagePaint: SkPaint, imageBackingPaint: SkPaint, cropWindow?: { crop: Rect; shade: SkPaint },
  thumbnailsFirst = false): readonly [number, number, number] {
  'worklet';
  let imageDraws = 0;
  let originalDraws = 0;
  let placeholderDraws = 0;
  for (const part of parts) {
    if (part.kind === 'picture') {
      canvas.drawPicture(part.picture);
      continue;
    }
    const rect = part.rect;
    if (!rect[2] || !rect[3]) continue;
    const base = atlas?.images[part.key] ?? part.bootstrap;
    const original = part.originalKey ? atlas?.images[part.originalKey] : undefined;
    const current = part.animatedKey ? animated?.images[part.animatedKey] : undefined;
    const image = current ?? (thumbnailsFirst && base && atlas?.thumbnails[part.key] ? base : original ?? base);
    if (density && part.originalKey && base && atlas?.thumbnails[part.key]) {
      const [src, dst] = imageRectangles(base.width(), base.height(), rect, cropWindow?.crop ?? part.crop, part.fit);
      const pixels = Math.max(density.scale[0] * dst[2] / src[2], density.scale[1] * dst[3] / src[3]);
      if (Number.isFinite(pixels)) density.values[part.key] = Math.max(density.values[part.key] ?? 0, pixels);
    }
    if (part.clip) {
      canvas.save();
      canvas.clipPath(part.clip, ClipOp.Intersect, true);
    }
    if (!image || (!cropWindow && part.fit === 'contain')) {
      imageBackingPaint.setColor(part.placeholder);
      canvas.drawRect(Skia.XYWHRect(...rect), imageBackingPaint);
    }
    if (image) {
      const [source, destination] = imageRectangles(image.width(), image.height(), rect,
        cropWindow ? undefined : part.crop, cropWindow ? 'stretch' : part.fit);
      canvas.drawImageRect(image, Skia.XYWHRect(...source), Skia.XYWHRect(...destination), imagePaint);
      imageDraws += 1;
      if (original && image === original && !current) originalDraws += 1;
    } else placeholderDraws += 1;
    if (cropWindow) drawCropShade(canvas, rect, cropWindow.crop, cropWindow.shade);
    if (part.clip) canvas.restore();
  }
  return [imageDraws, originalDraws, placeholderDraws];
}
