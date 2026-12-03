import {
  canProjectAffine, connectorBounds, connectorControlHandles, connectorDecorations, connectorPath, connectorPathMidpoint, getEditableCanvasImageCrop,
  getEditableCanvasPath, getElementDrawBounds,
  hitAffineClip, hitAffineRect, hitAffineShape, hitCompositeRegion, hitConnector, imageCropHandles, imageCropRect,
  isScenePointVisible, localPoint, multiplyMatrix2D, pathControlHandles, sameEndpoint, sameRuntimeHit, shapeBounds, shapeLayerBounds, singleShape,
  type AssetRecord, type CanvasEngine, type CanvasImageCrop, type CanvasLodThresholds, type CompositeHitRegion, type ConnectorAnchor, type ConnectorDecorations, type ConnectorRoute,
  type ConnectorControlHandle, type ConnectorControlPreview, type ConnectorGroupRoute, type ConnectorRouteBoundary, type ConnectorRoutePlan,
  type ConnectorStyle,
  type DrawInstruction, type Endpoint, type ImageCropGesture, type ImageCropPreview, type ImagePaint, type Matrix2D,
  type PathControlDefinition, type PathControlHandle, type PathControlPreview, type Point, type Rect,
  type RuntimeHitDescriptor, type SceneStamp, type ShapeContour, type ShapeDraw, type ShapeEffects, type ShapeMask,
  type SnapGuideSegment, type StrokePath, type TransformGuard,
} from '@canvexa/core';
import {
  BlendMode, ClipOp, FillType, FilterMode, MipmapMode, PaintStyle, Skia, StrokeCap, StrokeJoin, TileMode, type SkCanvas, type SkColor, type SkImage,
  type SkColorFilter, type SkImageFilter, type SkPaint, type SkPath, type SkPathBuilder, type SkPicture, type SkShader,
  type SkTypefaceFontProvider,
} from 'react-native-skia';
import { PixelRatio } from 'react-native';
import { CANVAS_ANIMATED_IMAGE_LIMITS, type AnimatedImageSnapshot, type AnimatedImageSource } from './animated-image-playback.js';
import type { ConnectPreview, ReconnectPreview, SceneConnectionPort } from './sdk-reconnect.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { canvasGroupAllows, type CanvasGroupScope } from './sdk-group-editing.js';
import { hasDistinctThumbnail, imageKey, imageRectangles, originalImageKey, type ImageSnapshot } from './sdk-image-cache.js';
import { paintCanvasParagraph } from './sdk-paragraph.js';
import { drawCanvasAppearance, type CanvasAppearancePreview, type CanvasAppearanceProgram } from './sdk-appearance-playback.js';
import { canvasNodeRaster, type CanvasRasterFrame, type CanvasRasterSource } from './sdk-raster-plan.js';
import { prepareCanvasRasterSource } from './sdk-raster-source.js';
import { canvasLodLevel, type CanvasLodState } from './sdk-render-lod.js';
import { mapSelectionPoint, selectionControls, selectionSkewHandles, type SelectionAffine, type SnapGuides } from './sdk-selection-transform.js';
import { nearestCanvasTextCaret, type CanvasTextCaret, type CanvasTextRange, type CanvasTextSelectionLayout } from './sdk-text-selection.js';
import { buildViewIndex, overlapsView, queryViewIndex, type ViewIndex } from './sdk-view-index.js';
import { createCanvasShapeShader } from './shader-effect.js';
import { runUiHit, type UiHitProgram, type UiHitRuntime } from './ui-hit-runtime.js';

const previewShaders = new WeakMap<NonNullable<ShapeDraw['shaderFill']>, SkShader>();
const paragraphFontKeys = new WeakMap<SkTypefaceFontProvider, number>();
let nextParagraphFontKey = 0;

function getPreviewShader(shader: NonNullable<ShapeDraw['shaderFill']>): SkShader {
  const retained = previewShaders.get(shader);
  if (retained) return retained;
  const prepared = createCanvasShapeShader(shader);
  previewShaders.set(shader, prepared);
  return prepared;
}

interface Connection {
  readonly route: ConnectorRoute;
  readonly routePlan?: ConnectorRoutePlan;
  readonly anchors: readonly [ConnectorAnchor, ConnectorAnchor];
  readonly source: Endpoint;
  readonly target: Endpoint;
  readonly path: StrokePath;
  readonly decorations: ConnectorDecorations;
  readonly preparedPath: SkPath | null;
  readonly label?: string;
  readonly labelPicture: SkPicture | null;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  readonly visibleHandles: readonly [boolean, boolean];
  readonly color: SkColor;
  readonly style: ConnectorStyle;
}

interface Node {
  readonly id: string;
  readonly elementGeneration: number;
  readonly group: boolean;
  readonly locked?: true;
  readonly hasLockedDescendant?: true;
  readonly parentIndex: number;
  readonly matrix: Matrix2D;
  readonly bounds: Rect | null;
  readonly worldBounds: Rect | null;
  readonly cullBounds: Rect | null;
  readonly selectionBounds?: Rect;
  readonly transformBounds?: Rect;
  readonly snapTarget?: true;
  readonly clipChain: readonly number[];
  readonly opacity: number;
  readonly blend?: ShapeEffects['blend'];
  readonly clip: { readonly bounds: Rect; readonly worldBounds: Rect; readonly path: SkPath; readonly shape?: ShapeMask } | null;
  readonly picture: SkPicture | null;
  readonly lod?: readonly (CanvasLodThresholds & { readonly picture: SkPicture })[];
  readonly rasterSource?: CanvasRasterSource;
  readonly imageParts: readonly ImagePart[] | null;
  readonly shape: ShapeDraw | null;
  readonly pathEditable?: true;
  readonly previewShader?: SkShader;
  readonly pathControls?: readonly PathControlDefinition[];
  readonly imageCrop?: CanvasImageCrop;
  readonly ports: readonly Point[];
  readonly connection: Connection | null;
  readonly connectionIndices: readonly number[];
  readonly guard: TransformGuard | null;
  readonly textEditable: boolean;
  readonly visualHits?: readonly CompositeHitRegion[];
  readonly runtimeHit?: RuntimeHitDescriptor;
}

type ImagePart = { readonly kind: 'picture'; readonly picture: SkPicture } | {
  readonly kind: 'image'; readonly key: string; readonly bootstrap: SkImage | null;
  readonly originalKey?: string;
  readonly animatedKey?: string;
  readonly rect: Rect; readonly clip: SkPath | null; readonly fit?: ImagePaint['fit'];
  readonly crop?: Rect; readonly placeholder: SkColor;
};

export interface SdkScene {
  readonly stamp: SceneStamp;
  readonly nodes: readonly Node[];
  readonly reconnectPorts: readonly SceneConnectionPort[];
  readonly hasVisualRegions: boolean;
  readonly lodNodes?: readonly number[];
  readonly rasterNodes?: readonly number[];
  readonly imageNodes?: readonly number[];
  readonly viewIndex?: ViewIndex;
  readonly animatedImages?: readonly { readonly index: number; readonly source: AnimatedImageSource }[];
  readonly runtimeHits?: readonly RuntimeHitDescriptor[];
  readonly uiHitPrograms?: readonly UiHitProgram[];
}

export interface SdkPreparationCache {
  pictures: ReadonlyMap<string, SkPicture>;
  strokes: ReadonlyMap<string, SkPath>;
  policyPictures?: ReadonlyMap<string, SkPicture>;
}

const implicitPolicyPictures = new WeakMap<CanvasSceneSource, ReadonlyMap<string, SkPicture>>();
const maximumPolicyPictures = 2048;

export interface SdkPreparationCounts {
  readonly pictureBuilds: number;
  readonly strokeBuilds: number;
  readonly visualPictureBuilds: number;
  readonly visualPicturesReused: number;
  readonly policyPicturesReused: number;
}

export interface SdkRenderFrame {
  readonly scene: SdkScene;
  readonly moved: readonly boolean[];
  readonly movedIndices: readonly number[];
  readonly delta: Point;
  readonly dragActive: boolean;
  readonly selectedConnection: string | null;
  readonly showPorts?: boolean;
  readonly selectedElements?: Readonly<Record<string, true>>;
  readonly hoveredIndex?: number;
  readonly marquee?: Rect;
  readonly transformBox?: Rect;
  readonly skewHandles?: true;
  readonly affine?: SelectionAffine;
  readonly appearance?: CanvasAppearancePreview;
  readonly penPreview?: { readonly origin: Point } & ({ readonly path: StrokePath; readonly width: number; readonly color: string }
    | { readonly shape: ShapeDraw; readonly tail: Point });
  readonly pathControls?: { readonly index: number; readonly preview?: PathControlPreview };
  readonly textSelection?: { readonly layout: CanvasTextSelectionLayout; readonly range?: CanvasTextRange };
  readonly connectorControls?: { readonly id: string; readonly preview?: ConnectorControlPreview };
  readonly cropControls?: { readonly index: number; readonly preview?: ImageCropPreview };
  readonly snapGuides?: SnapGuides;
  readonly snapGuideSegments?: readonly SnapGuideSegment[];
  readonly reconnect: ReconnectPreview | null;
  readonly connecting?: ConnectPreview;
  readonly zoom: number;
  readonly revision: number;
  readonly imageAtlas?: ImageSnapshot<SkImage>;
  readonly animatedImageAtlas?: AnimatedImageSnapshot<SkImage>;
  readonly viewport?: Rect;
  readonly imageDensityScale?: number;
  readonly preferImageThumbnails?: boolean;
  readonly contentOnly?: true;
  readonly lod?: CanvasLodState;
  readonly raster?: CanvasRasterFrame;
  readonly topology?: {
    readonly active: boolean;
    readonly movedNodes: number;
    readonly affectedRoutes: number;
    readonly dependencyMs: number;
    readonly inputAt: number | null;
    readonly validationMs: number;
  };
}

export interface CanvasToolbarTarget {
  readonly id: string;
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly elementGeneration: number;
}

export interface SdkDrawCounts {
  readonly rasterDraws?: number;
  readonly rebuiltRoutes: number;
  readonly reusedRoutes: number;
  readonly candidateNodes: number;
  readonly paintedNodes: number;
  readonly imageDraws: number;
  readonly originalDraws: number;
  readonly placeholderDraws: number;
  readonly imageDensities?: Readonly<Record<string, number>>;
}

export interface MovedNodes {
  readonly mask: readonly boolean[];
  readonly indices: readonly number[];
  readonly connections: readonly number[];
}

export const noMovedNodes: MovedNodes = { mask: [], indices: [], connections: [] };
const noClips: readonly number[] = [];

const selectedLineColor = Skia.Color('#8db7ff');
const validReconnectColor = Skia.Color('#59dfa2');
const spacingGuideColor = Skia.Color('#f2a9ff');
const invalidReconnectColor = Skia.Color('#ff856e');
const defaultPlaceholder = '#37485e';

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

const interactionPaints = createSdkPaints(Skia);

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

function prepareStroke(stroke: StrokePath): SkPath {
  'worklet';
  const builder = Skia.PathBuilder.Make();
  try {
    appendContour(builder, stroke);
    return builder.detach();
  } finally {
    builder.dispose();
  }
}

function drawStroke(canvas: SkCanvas, stroke: StrokePath, paint: SkPaint) {
  'worklet';
  const path = prepareStroke(stroke);
  try {
    canvas.drawPath(path, paint);
  } finally {
    path.dispose();
  }
}

function prepareShapePath(contours: readonly ShapeContour[], fillRule: ShapeDraw['fillRule'], matrix?: Matrix2D): SkPath {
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

function drawShape(canvas: SkCanvas, shape: ShapeDraw, paint: SkPaint, shader?: SkShader) {
  'worklet';
  const { effects, mask } = shape;
  const matrix = effects?.colorMatrix ? [...effects.colorMatrix]
    : effects?.filter === 'grayscale' ? grayscaleMatrix : effects?.filter === 'invert' ? invertMatrix : undefined;
  if (!mask && !effects?.shadow && !effects?.blur && !matrix) {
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
    if (mask) {
      maskPath = prepareShapePath(mask.contours, mask.fillRule);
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

function prepareClip([x, y, width, height]: Rect, [a, b, c, d, tx, ty]: Matrix2D): SkPath {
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

export type CanvasSceneSource = Pick<CanvasEngine, 'document' | 'scene'> & Partial<Pick<CanvasEngine, 'getConnections' | 'captureTransform'>>;

export interface CanvasSceneOptions {
  readonly bootstrapImage?: (asset: AssetRecord) => SkImage | null;
  /** A provider shared by the scene's paragraphs. Treat registrations as immutable after preparation. */
  readonly paragraphFonts?: SkTypefaceFontProvider;
  readonly indexViewport?: boolean;
  readonly selectionTools?: boolean;
  readonly prepareLod?: boolean;
  readonly prepareRaster?: boolean;
  readonly cache?: SdkPreparationCache;
  readonly report?: (counts: SdkPreparationCounts) => void;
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
      if (item.stroke) draws.push({ ...item, fill: undefined, imageFill: undefined });
    } else {
      draws.push(item);
    }
    if (visualKey !== undefined) flush(visualKey);
  }
  flush();
  return parts;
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
  const imageNodes: number[] = [];
  const strokes = new Map<string, SkPath>();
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
  const nodes = order.map((id, nodeIndex): Node => {
    const element = elements[id];
    const recordSource = engine.document.elements[id];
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
    const useParts = element.visualKeys?.length || element.draw.some((item) => item.kind === 'image' || (item.kind === 'shape' && !!item.imageFill));
    let part = 0;
    const imageParts = element.effectiveOpacity !== 0 && useParts ? prepareElementParts(element, engine, bootstrapImage, (draw, visualKey) => {
      if (visualKey === undefined && !pictureScope) return preparePicture(draw, element.bounds, 1, undefined, paragraphFonts);
      const implicitWidth = draw.some((item) => item.kind === 'text' && item.maxWidth === undefined && !item.paragraph);
      return record(draw, implicitWidth ? element.bounds : null, 1, undefined, visualKey === undefined ? undefined :
        [stamp.documentGeneration, stamp.registryRevision, id, element.elementGeneration, visualKey],
        cacheKey(visualKey === undefined ? `part:${part++}` : `visual:${visualKey}`));
    }) : null;
    if (imageParts?.some((part) => part.kind === 'image' && (!part.bootstrap || !!part.originalKey))) imageNodes.push(nodeIndex);
    const blend = item?.kind === 'shape' ? item.effects?.blend : undefined;
    const opacity = element.effectiveOpacity ?? 1;
    const pictureOpacity = blend && opacity ? 1 : opacity;
    const picture = !connection && !imageParts ? record(element.draw, element.bounds, pictureOpacity, undefined, undefined, cacheKey('detail')) : null;
    const rasterSource = prepareRaster && renderPolicy?.cache === 'raster' && opacity && !connection && !blend && !element.media
      ? prepareCanvasRasterSource(element.draw, picture ? [picture] : (imageParts ?? []).flatMap((part) => part.kind === 'picture' ? [part.picture] : []), opacity)
      : undefined;
    if (rasterSource) rasterNodes.push(nodeIndex);
    const lod = prepareLod && opacity ? renderPolicy?.lod?.map(({ enterBelowDp, exitAboveDp, draw }, tier) => ({
      enterBelowDp, exitAboveDp, picture: record(draw, element.bounds, pictureOpacity, undefined, undefined, cacheKey(tier))!,
    })) : undefined;
    if (lod) lodNodes.push(nodeIndex);
    const editablePath = selectionTools ? getEditableCanvasPath(engine, id) : null;
    let cullBounds: Rect | null = null;
    if (indexViewport && !connection && element.worldBounds && !element.draw.some((draw) => draw.kind === 'text')) {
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
      parentIndex: element.parentId === null ? -1 : index(element.parentId),
      matrix: element.worldMatrix,
      bounds: element.bounds,
      worldBounds: element.worldBounds,
      cullBounds,
      ...(selectionBounds ? { selectionBounds } : {}),
      ...(transformBounds ? { transformBounds } : {}),
      ...(selectionBounds && element.status === 'ready' && !connection ? { snapTarget: true } : {}),
      clipChain: element.clipChain?.map(index) ?? noClips,
      opacity,
      ...(blend ? { blend } : {}),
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
  if (cache) {
    cache.pictures = pictures;
    cache.strokes = strokes;
    cache.policyPictures = policyPictures;
  } else if (policyPictures.size || previousPolicyPictures) implicitPolicyPictures.set(engine, policyPictures);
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
    ...(viewIndex ? { viewIndex } : {}), ...(animatedImages.length ? { animatedImages } : {}),
    ...(scene.runtimeHits ? { runtimeHits: scene.runtimeHits } : {}) };
}

function drawCropShade(canvas: SkCanvas, [x, y, w, h]: Rect, [left, top, width, height]: Rect, paint: SkPaint) {
  'worklet';
  const right = Math.max(0, 1 - left - width), bottom = Math.max(0, 1 - top - height);
  const bands = [[x, y, w, top * h], [x, y + (1 - bottom) * h, w, bottom * h],
    [x, y + top * h, left * w, height * h], [x + (1 - right) * w, y + top * h, right * w, height * h]] as const;
  for (const rect of bands) if (rect[2] && rect[3]) canvas.drawRect(Skia.XYWHRect(...rect), paint);
}

function drawImageParts(canvas: SkCanvas, parts: readonly ImagePart[], atlas: ImageSnapshot<SkImage> | undefined,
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

export function movedNodes(scene: SdkScene, target: string | readonly string[] | undefined): MovedNodes {
  'worklet';
  if (target === undefined) return noMovedNodes;
  const targets = typeof target === 'string' ? null : new Set(target);
  const mask: boolean[] = [];
  const indices: number[] = [];
  const connections = new Set<number>();
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const { id, parentIndex, connectionIndices } = scene.nodes[index];
    const moved = (targets ? targets.has(id) : id === target) || (parentIndex >= 0 && mask[parentIndex]);
    mask.push(moved);
    if (!moved) continue;
    indices.push(index);
    for (const connectionIndex of connectionIndices) connections.add(connectionIndex);
  }
  return { mask, indices, connections: [...connections] };
}

function transformControlBounds(scene: SdkScene, node: Node, moved: readonly boolean[]): Rect | null {
  'worklet';
  if (!node.transformBounds) return null;
  const [x, y, width, height] = node.transformBounds;
  let left = x, top = y, right = x + width, bottom = y + height;
  // A stationary ancestor clips rendering, but cannot resize the selected objects' handles.
  for (const index of node.clipChain) {
    const clip = moved[index] ? scene.nodes[index].clip : null;
    if (!clip) continue;
    const [cx, cy, cw, ch] = clip.worldBounds;
    left = Math.max(left, cx); top = Math.max(top, cy);
    right = Math.min(right, cx + cw); bottom = Math.min(bottom, cy + ch);
  }
  return left <= right && top <= bottom ? [left, top, right - left, bottom - top] : null;
}

export function selectionLayout(scene: SdkScene, ids: readonly string[]): { bounds: Rect; moved: MovedNodes } | null {
  'worklet';
  if (!ids.length) return null;
  const moved = movedNodes(scene, ids);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let editable = false;
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (node.locked || node.hasLockedDescendant) return null;
    editable ||= !!node.guard || !!(node.connection && (node.connection.sourceIndex < 0 || node.connection.targetIndex < 0));
    const bounds = transformControlBounds(scene, node, moved.mask);
    if (!bounds) continue;
    const [x, y, width, height] = bounds;
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x + width); bottom = Math.max(bottom, y + height);
  }
  return !editable || left === Infinity ? null : { bounds: [left, top, right - left, bottom - top], moved };
}

function position(point: Point, moved: boolean | undefined, delta: Point, affine?: SelectionAffine): Point {
  'worklet';
  if (!moved) return point;
  return affine ? mapSelectionPoint(affine.matrix, point) : [point[0] + delta[0], point[1] + delta[1]];
}

function insideClips(scene: SdkScene, chain: readonly number[], [x, y]: Point, moved: readonly boolean[], [dx, dy]: Point,
  affine?: SelectionAffine): boolean {
  'worklet';
  for (const index of chain) {
    const owner = scene.nodes[index];
    const clip = owner.clip;
    const offset = moved[index];
    const p = affine && offset ? mapSelectionPoint(affine.inverse, [x, y]) : [x - (offset ? dx : 0), y - (offset ? dy : 0)] as const;
    if (!clip || !hitAffineClip(clip.bounds, clip.worldBounds, owner.matrix, clip.shape, ...p)) return false;
  }
  return true;
}

function textSelectionNode(scene: SdkScene, layout: CanvasTextSelectionLayout): Node | null {
  'worklet';
  if (!sameCanvasSceneStamp(scene.stamp, layout.stamp)) return null;
  const node = scene.nodes[layout.nodeIndex];
  return node?.id === layout.elementId && node.elementGeneration === layout.elementGeneration && node.opacity ? node : null;
}

function effectiveNodeMatrix(matrix: Matrix2D, moved: boolean, [dx, dy]: Point, affine?: SelectionAffine): Matrix2D {
  'worklet';
  if (!moved) return matrix;
  if (affine) return multiplyMatrix2D(affine.matrix, matrix);
  const [a, b, c, d, tx, ty] = matrix;
  return [a, b, c, d, tx + dx, ty + dy];
}

export function hitCanvasTextCaret(
  { scene, moved, delta, affine }: SdkRenderFrame, layout: CanvasTextSelectionLayout, pointer: Point, clampToText = false,
): CanvasTextCaret | null {
  'worklet';
  const node = textSelectionNode(scene, layout);
  if (!node) return null;
  const local = localPoint(effectiveNodeMatrix(node.matrix, moved[layout.nodeIndex], delta, affine), ...pointer);
  const [x, y, width, height] = layout.bounds;
  if (!clampToText && (local[0] < x || local[0] > x + width || local[1] < y || local[1] > y + height
    || !insideClips(scene, node.clipChain, pointer, moved, delta, affine))) return null;
  return nearestCanvasTextCaret(layout, local);
}

export function hitCanvasTextHandle(
  { scene, moved, delta, affine, zoom }: SdkRenderFrame, layout: CanvasTextSelectionLayout, range: CanvasTextRange, pointer: Point,
): 'anchor' | 'focus' | null {
  'worklet';
  const node = textSelectionNode(scene, layout);
  if (!node || range.start === range.end || !insideClips(scene, node.clipChain, pointer, moved, delta, affine)) return null;
  const matrix = effectiveNodeMatrix(node.matrix, moved[layout.nodeIndex], delta, affine);
  const anchor = mapSelectionPoint(matrix, [range.anchor.x, range.anchor.bottom]);
  const focus = mapSelectionPoint(matrix, [range.focus.x, range.focus.bottom]);
  const first = Math.hypot(pointer[0] - anchor[0], pointer[1] - anchor[1]);
  const last = Math.hypot(pointer[0] - focus[0], pointer[1] - focus[1]);
  return Math.min(first, last) > 10 / zoom ? null : first <= last ? 'anchor' : 'focus';
}

export function hitCanvasPathControl(scene: SdkScene, index: number, pointer: Point, zoom: number): PathControlHandle | null {
  'worklet';
  const node = scene.nodes[index];
  if (!node?.pathEditable || !node.shape || !insideClips(scene, node.clipChain, pointer, [], [0, 0])) return null;
  let distance = 14 / zoom;
  let result: PathControlHandle | null = null;
  for (const handle of pathControlHandles(node.shape, node.matrix, node.pathControls)) {
    const length = Math.hypot(handle.world[0] - pointer[0], handle.world[1] - pointer[1]);
    if (length < distance && insideClips(scene, node.clipChain, handle.world, [], [0, 0])) {
      result = handle;
      distance = length;
    }
  }
  return result;
}

export function hitCanvasImageCrop(scene: SdkScene, index: number, pointer: Point, zoom: number): ImageCropGesture | null {
  'worklet';
  const node = scene.nodes[index];
  if (!node?.imageCrop || !insideClips(scene, node.clipChain, pointer, [], [0, 0])) return null;
  const rect = imageCropRect(node.imageCrop.rect, node.imageCrop.crop);
  let nearest = 12 / zoom;
  let result: ImageCropGesture | null = null;
  for (const { grip, world } of imageCropHandles(rect, node.matrix)) {
    const distance = Math.hypot(world[0] - pointer[0], world[1] - pointer[1]);
    if (distance < nearest && insideClips(scene, node.clipChain, world, [], [0, 0])) {
      nearest = distance;
      result = { grip, start: pointer };
    }
  }
  if (result) return result;
  const [x, y] = localPoint(node.matrix, ...pointer);
  return x >= rect[0] && x <= rect[0] + rect[2] && y >= rect[1] && y <= rect[1] + rect[3]
    ? { grip: [0, 0], start: pointer } : null;
}

export function hitCanvasConnectorControl(node: Node, [x, y]: Point, zoom: number): ConnectorControlHandle | null {
  'worklet';
  if (!node.connection || node.locked || !node.opacity) return null;
  let closest = 12 / zoom;
  let result: ConnectorControlHandle | null = null;
  for (const handle of connectorControlHandles(node.connection)) {
    const distance = Math.hypot(handle.world[0] - x, handle.world[1] - y);
    if (distance < closest) {
      closest = distance;
      result = handle;
    }
  }
  return result;
}

function transformAnchor(anchor: ConnectorAnchor, matrix: Matrix2D): ConnectorAnchor {
  'worklet';
  const position = mapSelectionPoint(matrix, anchor.position);
  if (!anchor.normal) return { position };
  const [a, b, c, d] = matrix;
  const [x, y] = anchor.normal;
  const nx = a * x + c * y, ny = b * x + d * y;
  const scale = Math.hypot(nx, ny);
  return { position, normal: [nx / scale, ny / scale] };
}

function groupRouteBoundaries(scene: SdkScene, endpoint: number, moved: readonly boolean[], delta: Point,
  affine?: SelectionAffine): readonly ConnectorRouteBoundary[] {
  'worklet';
  const boundaries: ConnectorRouteBoundary[] = [];
  for (let index = scene.nodes[endpoint]?.parentIndex ?? -1; index >= 0; index = scene.nodes[index].parentIndex) {
    const { id, bounds, matrix } = scene.nodes[index];
    if (!bounds || bounds[2] <= 0 || bounds[3] <= 0) continue;
    const [a, b, c, d, x, y] = matrix;
    const effective: Matrix2D = !moved[index] ? matrix : affine ? multiplyMatrix2D(affine.matrix, matrix)
      : [a, b, c, d, x + delta[0], y + delta[1]];
    boundaries.push({ id, bounds, matrix: effective });
  }
  return boundaries;
}

function movingConnectorAnchor(anchor: ConnectorAnchor, moved: boolean, delta: Point, affine?: SelectionAffine): ConnectorAnchor {
  'worklet';
  if (!moved) return anchor;
  return affine ? transformAnchor(anchor, affine.matrix) : { ...anchor, position: position(anchor.position, true, delta) };
}

function effectiveConnectorPath(
  scene: SdkScene, connection: Connection, moved: readonly boolean[], delta: Point, reconnect?: ReconnectPreview | null,
  affine?: SelectionAffine, selected = false,
): StrokePath {
  'worklet';
  const { route, routePlan, sourceIndex, targetIndex, anchors: [source, target] } = connection;
  const sourceMoved = moved[sourceIndex] || (selected && sourceIndex < 0);
  const targetMoved = moved[targetIndex] || (selected && targetIndex < 0);
  if (!reconnect && ((!sourceMoved && !targetMoved) || (!affine && delta[0] === 0 && delta[1] === 0))) return connection.path;
  const reconnectIndex = reconnect?.valid ? reconnect.candidate?.sceneIndex ?? -1 : -1;
  const group: ConnectorGroupRoute | undefined = route === 'group-boundary' ? [
    groupRouteBoundaries(scene, reconnect?.side === 'source' ? reconnectIndex : sourceIndex, moved, delta, affine),
    groupRouteBoundaries(scene, reconnect?.side === 'target' ? reconnectIndex : targetIndex, moved, delta, affine),
  ] : undefined;
  const start = reconnect ? (reconnect.side === 'source' ? reconnect.anchor : source)
    : movingConnectorAnchor(source, sourceMoved, delta, affine);
  const end = reconnect ? (reconnect.side === 'target' ? reconnect.anchor : target)
    : movingConnectorAnchor(target, targetMoved, delta, affine);
  return connectorPath(route, start, end, connection.style.cornerRadius, routePlan, group);
}

function projectedToolbarBounds(matrix: Matrix2D, [x, y, width, height]: Rect): Rect {
  'worklet';
  const first = mapSelectionPoint(matrix, [x, y]);
  const second = mapSelectionPoint(matrix, [x + width, y]);
  const third = mapSelectionPoint(matrix, [x, y + height]);
  const fourth = mapSelectionPoint(matrix, [x + width, y + height]);
  const left = Math.min(first[0], second[0], third[0], fourth[0]), top = Math.min(first[1], second[1], third[1], fourth[1]);
  return [left, top, Math.max(first[0], second[0], third[0], fourth[0]) - left, Math.max(first[1], second[1], third[1], fourth[1]) - top];
}

function toolbarNodeBounds(node: Node, world: Rect, local: Rect, moved: boolean, delta: Point, affine?: SelectionAffine): Rect {
  'worklet';
  if (moved && affine) return projectedToolbarBounds(multiplyMatrix2D(affine.matrix, node.matrix), local);
  const [x, y] = position([world[0], world[1]], moved, delta);
  return [x, y, world[2], world[3]];
}

function intersectViewport([x, y, width, height]: Rect, [left, top, w, h]: Rect): Rect | null {
  'worklet';
  const a = Math.max(x, left), b = Math.max(y, top);
  const right = Math.min(x + width, left + w), bottom = Math.min(y + height, top + h);
  return right > a && bottom > b ? [a, b, right - a, bottom - b] : null;
}

export function visibleCanvasAnimatedImages({ scene, moved, delta, affine }: SdkRenderFrame, viewport: Rect): readonly AnimatedImageSource[] {
  'worklet';
  const sources = new Map<string, AnimatedImageSource>();
  for (const { index, source } of scene.animatedImages ?? []) {
    const node = scene.nodes[index];
    if (sources.has(source.key) || !node.opacity || !node.worldBounds || !node.bounds) continue;
    let visible = intersectViewport(viewport, toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine));
    for (const ownerIndex of node.clipChain) {
      if (!visible) break;
      const clipOwner = scene.nodes[ownerIndex];
      const clip = clipOwner.clip;
      if (clip) visible = intersectViewport(visible, toolbarNodeBounds(clipOwner, clip.worldBounds, clip.bounds, !!moved[ownerIndex], delta, affine));
    }
    if (visible) sources.set(source.key, source);
    if (sources.size >= CANVAS_ANIMATED_IMAGE_LIMITS.visible) break;
  }
  return [...sources.values()];
}

export function visibleCanvasImageKeys({ scene, moved, movedIndices, delta, affine }: SdkRenderFrame, viewport: Rect,
  maximum: number, thumbnailsOnly = false, exclude: readonly string[] = []): readonly string[] {
  'worklet';
  if (!scene.imageNodes?.length || maximum <= 0) return [];
  const candidates = scene.imageNodes.length <= 512 ? scene.imageNodes
    : scene.viewIndex ? queryViewIndex(scene.viewIndex, viewport, movedIndices) : scene.imageNodes;
  const keys = new Set<string>();
  const blocked = new Set(exclude);
  for (let i = 0; i < candidates.length && i < 1024 && keys.size < maximum; i += 1) {
    const index = candidates[i];
    const node = scene.nodes[index];
    if (!node.opacity || !node.worldBounds || !node.bounds || !node.imageParts) continue;
    let area = intersectViewport(viewport, toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine));
    for (const ownerIndex of node.clipChain) {
      if (!area) break;
      const owner = scene.nodes[ownerIndex];
      if (owner.clip) area = intersectViewport(area, toolbarNodeBounds(owner, owner.clip.worldBounds, owner.clip.bounds, !!moved[ownerIndex], delta, affine));
    }
    if (!area) continue;
    const matrix = moved[index] ? effectiveNodeMatrix(node.matrix, true, delta, affine) : node.matrix;
    for (const part of node.imageParts) {
      if (part.kind !== 'image' || blocked.has(part.key) || (!part.originalKey && (thumbnailsOnly || part.bootstrap))) continue;
      if (intersectViewport(area, projectedToolbarBounds(matrix, part.rect))) keys.add(part.key);
      if (keys.size >= maximum) break;
    }
  }
  return [...keys];
}

/** A world-space anchor from the active selected unit and the same transient pose used by its renderer. */
export function canvasSelectionToolbarBounds(
  { scene, selectedConnection, selectedElements, moved, delta, affine, reconnect, connectorControls, pathControls }: SdkRenderFrame,
  target: CanvasToolbarTarget,
): Rect | null {
  'worklet';
  if (scene.stamp.documentId !== target.documentId || scene.stamp.documentGeneration !== target.documentGeneration
    || (selectedConnection !== target.id && selectedElements?.[target.id] !== true)) return null;
  const index = scene.nodes.findIndex(({ id, elementGeneration }) => id === target.id && elementGeneration === target.elementGeneration);
  const node = scene.nodes[index];
  if (!node?.opacity || !node.worldBounds || !node.bounds) return null;
  if (node.connection) {
    const movingEnd = reconnect?.connectorId === node.id ? reconnect : undefined;
    const edit = connectorControls?.id === node.id && !movingEnd ? connectorControls.preview : undefined;
    const path = edit?.path ?? effectiveConnectorPath(scene, node.connection, moved, delta, movingEnd, affine, !!affine && moved[index]);
    const [x, y] = connectorPathMidpoint(path);
    return [x, y, 0, 0];
  }
  const preview = pathControls?.index === index ? pathControls.preview : undefined;
  const bounds = preview ? projectedToolbarBounds(node.matrix, preview.bounds)
    : toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine);
  const [bx, by, width, height] = bounds;
  let left = bx, top = by;
  let right = left + width, bottom = top + height;
  for (const ownerIndex of node.clipChain) {
    const owner = scene.nodes[ownerIndex];
    if (!owner.clip) return null;
    const [clipX, clipY, clipWidth, clipHeight] =
      toolbarNodeBounds(owner, owner.clip.worldBounds, owner.clip.bounds, !!moved[ownerIndex], delta, affine);
    left = Math.max(left, clipX);
    top = Math.max(top, clipY);
    right = Math.min(right, clipX + clipWidth);
    bottom = Math.min(bottom, clipY + clipHeight);
  }
  return left <= right && top <= bottom ? [left, top, right - left, bottom - top] : null;
}

function pointInWorld([x, y]: Point): boolean {
  'worklet';
  return Math.abs(x) <= 1_000_000 && Math.abs(y) <= 1_000_000;
}

export function canPreviewSelection(scene: SdkScene, moved: MovedNodes, matrix: Matrix2D, checkCondition = false): boolean {
  'worklet';
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (checkCondition && !canProjectAffine(multiplyMatrix2D(matrix, node.matrix))) return false;
    if (!pointInWorld(mapSelectionPoint(matrix, [node.matrix[4], node.matrix[5]]))) return false;
    for (const bounds of [node.worldBounds, node.clip?.worldBounds]) {
      if (!bounds) continue;
      const [x, y, width, height] = bounds;
      const right = x + width, bottom = y + height;
      if (!pointInWorld(mapSelectionPoint(matrix, [x, y])) || !pointInWorld(mapSelectionPoint(matrix, [right, y]))
        || !pointInWorld(mapSelectionPoint(matrix, [right, bottom])) || !pointInWorld(mapSelectionPoint(matrix, [x, bottom]))) return false;
    }
  }
  return true;
}

function effectiveDecorations(connection: Connection, path: StrokePath): ConnectorDecorations {
  'worklet';
  return path === connection.path ? connection.decorations : connectorDecorations(path, connection.style, connection.label);
}

function boundsFit([left, top, width, height]: Rect, dx: number, dy: number, limit: number): boolean {
  'worklet';
  return left + dx >= -limit && top + dy >= -limit && left + dx + width <= limit && top + dy + height <= limit;
}

export function canPreview(scene: SdkScene, moved: MovedNodes, [x, y]: Point): boolean {
  'worklet';
  const limit = 1_000_000;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return false;
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (Math.abs(node.matrix[4] + x) > limit || Math.abs(node.matrix[5] + y) > limit) return false;
    if ((node.worldBounds && !boundsFit(node.worldBounds, x, y, limit))
      || (node.clip && !boundsFit(node.clip.worldBounds, x, y, limit))) return false;
    for (const [px, py] of node.ports) {
      if (Math.abs(px + x) > limit || Math.abs(py + y) > limit) return false;
    }
  }
  for (const index of moved.connections) {
    const connection = scene.nodes[index].connection;
    if (!connection) continue;
    const path = effectiveConnectorPath(scene, connection, moved.mask, [x, y]);
    const [left, top, width, height] = connectorBounds(path, effectiveDecorations(connection, path));
    if (left < -limit || top < -limit || left + width > limit || top + height > limit
      || width > limit || height > limit) return false;
  }
  return true;
}

export function hitSdkScene({ scene, moved, delta, affine, reconnect, connectorControls }: SdkRenderFrame, [x, y]: Point,
  runtime?: UiHitRuntime, groupScope?: CanvasGroupScope | null): Node | null {
  'worklet';
  if (groupScope && (groupScope.documentGeneration !== scene.stamp.documentGeneration
    || groupScope.sceneRevision !== scene.stamp.sceneRevision)) return null;
  let runtimeAttempts = 0;
  for (let index = scene.nodes.length - 1; index >= 0; index -= 1) {
    const node = scene.nodes[index];
    if (!node.opacity) continue;
    const connection = node.connection;
    if (connection) {
      const preview = connectorControls?.id === node.id ? connectorControls.preview : undefined;
      const movingEnd = reconnect?.connectorId === node.id ? reconnect : null;
      const path = preview?.path ?? effectiveConnectorPath(scene, connection, moved, delta, movingEnd, affine, !!affine && moved[index]);
      if (hitConnector(path, preview?.decorations ?? effectiveDecorations(connection, path), connection.style.width, x, y)) {
        return canvasGroupAllows(groupScope, node.id) ? node : null;
      }
    } else if (node.bounds && node.worldBounds) {
      if (node.clipChain.length && !insideClips(scene, node.clipChain, [x, y], moved, delta, affine)) continue;
      const [px, py] = !moved[index] ? [x, y] : affine ? mapSelectionPoint(affine.inverse, [x, y]) : [x - delta[0], y - delta[1]];
      const hit = node.shape ? hitAffineShape(node.shape, node.worldBounds, node.matrix, px, py)
        : hitAffineRect(node.bounds, node.worldBounds, node.matrix, px, py);
      if (!hit) continue;
      if (runtime && node.runtimeHit && runtimeAttempts < 4) {
        const program = scene.uiHitPrograms?.find(({ descriptor }) => sameRuntimeHit(node.runtimeHit, descriptor));
        if (program) {
          runtimeAttempts += 1;
          if (!runUiHit(runtime, program, localPoint(node.matrix, px, py), node.bounds)) continue;
        }
      }
      return canvasGroupAllows(groupScope, node.id) ? node : null;
    }
  }
  return null;
}

export function hitSdkVisualRegion(frame: SdkRenderFrame, node: Node, [x, y]: Point): CompositeHitRegion | null {
  'worklet';
  if (!node.visualHits) return null;
  const moved = frame.moved[frame.scene.nodes.indexOf(node)];
  const [px, py] = !moved ? [x, y] : frame.affine ? mapSelectionPoint(frame.affine.inverse, [x, y])
    : [x - frame.delta[0], y - frame.delta[1]];
  return hitCompositeRegion(node.visualHits, node.matrix, px, py);
}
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

export function drawSdkScene(
  canvas: SkCanvas, frame: SdkRenderFrame,
  countRoutes: boolean,
  paints?: ReturnType<typeof createSdkPaints>,
): SdkDrawCounts | null {
  'worklet';
  const { scene, moved, movedIndices, delta, selectedConnection, selectedElements, marquee, transformBox, affine, reconnect, connecting,
    zoom, imageAtlas, animatedImageAtlas, viewport, imageDensityScale, snapGuides, snapGuideSegments, penPreview, contentOnly, pathControls,
    skewHandles, cropControls, connectorControls, textSelection, showPorts = true } = frame;
  const { portPaint, translucentPortPaint, linePaint, handlePaint, marqueePaint, appearancePaint,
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
  return countRoutes ? { rebuiltRoutes, reusedRoutes, candidateNodes: total, paintedNodes, imageDraws, originalDraws, placeholderDraws, rasterDraws,
    imageDensities } : null;
}
