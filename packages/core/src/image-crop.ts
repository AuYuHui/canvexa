import type { CanvasEngine } from './engine.js';
import { WORLD_LIMIT } from './math.js';
import { shapeBounds } from './shape.js';
import type { Matrix2D, Point, Rect, SceneStamp } from './types.js';
import { check, isJsonObject } from './validation.js';
import { isScenePointVisible, localPoint } from './view.js';

type CropSide = -1 | 0 | 1;
export type ImageCropGrip = readonly [CropSide, CropSide];

export interface CanvasImageCrop {
  readonly kind: 'image' | 'fill';
  readonly rect: Rect;
  readonly crop: Rect;
}

export interface ImageCropGesture {
  readonly grip: ImageCropGrip;
  readonly start: Point;
}

export interface ImageCropPreview {
  readonly crop: Rect;
  readonly offset: number;
}

export interface ImageCropCommand {
  readonly id: string;
  readonly elementGeneration: number;
  readonly base: SceneStamp;
  readonly gesture: ImageCropGesture;
  readonly world: Point;
}

const fullSource: Rect = [0, 0, 1, 1];
const imageFillTypes = new Set(['rect', 'ellipse', 'arc', 'path', 'polygon', 'star', 'arrow']);
const grips: readonly ImageCropGrip[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

/** A built-in image or a single built-in shape fill, with one author property to update. */
export function getEditableCanvasImageCrop({ scene, document }: Pick<CanvasEngine, 'scene' | 'document'>, id: string): CanvasImageCrop | null {
  const element = scene.elements[id];
  const author = document.elements[id];
  if (!element || author?.version !== 1 || element.status !== 'ready' || element.locked || element.hiddenByCollapse
    || element.effectiveOpacity === 0 || element.draw.length !== 1 || !isJsonObject(author.props)) return null;
  const draw = element.draw[0];
  if (author.type === 'image' && draw.kind === 'image' && draw.rect[2] > 0 && draw.rect[3] > 0) {
    return { kind: 'image', rect: draw.rect, crop: draw.crop ?? fullSource };
  }
  if (imageFillTypes.has(author.type) && draw.kind === 'shape' && draw.imageFill && isJsonObject(author.props.imageFill)) {
    const rect = shapeBounds({ ...draw, stroke: undefined });
    if (rect[2] > 0 && rect[3] > 0) return { kind: 'fill', rect, crop: draw.imageFill.crop ?? fullSource };
  }
  return null;
}

export function imageCropRect([x, y, width, height]: Rect, [left, top, w, h]: Rect): Rect {
  'worklet';
  return [x + left * width, y + top * height, w * width, h * height];
}

export function imageCropGripWorld([x, y, width, height]: Rect, [a, b, c, d, tx, ty]: Matrix2D, [sideX, sideY]: ImageCropGrip): Point {
  'worklet';
  const px = x + (sideX + 1) * width / 2, py = y + (sideY + 1) * height / 2;
  return [a * px + c * py + tx, b * px + d * py + ty];
}

export function imageCropHandles(rect: Rect, matrix: Matrix2D) {
  'worklet';
  return grips.map((grip) => ({ grip, world: imageCropGripWorld(rect, matrix, grip) }));
}

function cropAxis(origin: number, extent: number, side: CropSide, change: number, moving: boolean): readonly [number, number] {
  'worklet';
  if (Math.abs(change) <= 1e-10) return [origin, extent];
  if (moving) return [Math.max(0, Math.min(1 - extent, origin + change)), extent];
  if (!side) return [origin, extent];
  const minimum = Math.min(extent, 0.02);
  if (side > 0) return [origin, Math.max(minimum, Math.min(1 - origin, extent + change))];
  const max = origin + extent;
  const start = Math.max(0, Math.min(max - minimum, origin + change));
  return start === origin ? [origin, extent] : [start, max - start];
}

function validSide(side: number): side is CropSide {
  'worklet';
  return side === -1 || side === 0 || side === 1;
}

/** Resolve a source-window move or resize without resizing the author's image frame. */
export function solveImageCrop(target: CanvasImageCrop, matrix: Matrix2D, { grip, start }: ImageCropGesture, world: Point): ImageCropPreview | null {
  'worklet';
  const [sideX, sideY] = grip;
  if (!validSide(sideX) || !validSide(sideY) || ![...start, ...world].every((value) => Math.abs(value) <= WORLD_LIMIT)) return null;
  const [x, y] = localPoint(matrix, ...start);
  const [px, py] = localPoint(matrix, ...world);
  const [, , width, height] = target.rect;
  const dx = (px - x) / width, dy = (py - y) / height;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const [left, top, w, h] = target.crop;
  const moving = sideX === 0 && sideY === 0;
  const [nextLeft, nextWidth] = cropAxis(left, w, sideX, dx, moving);
  const [nextTop, nextHeight] = cropAxis(top, h, sideY, dy, moving);
  const offset = Math.max(Math.abs(nextLeft - left) * width, Math.abs(nextTop - top) * height,
    Math.abs(nextWidth - w) * width, Math.abs(nextHeight - h) * height);
  return offset ? { crop: [nextLeft, nextTop, nextWidth, nextHeight], offset } : { crop: target.crop, offset: 0 };
}

export function commitCanvasImageCrop(engine: CanvasEngine, { id, elementGeneration, base, gesture, world }: ImageCropCommand) {
  const { stamp, elements } = engine.scene;
  const node = elements[id];
  check(stamp.documentId === base.documentId && stamp.documentGeneration === base.documentGeneration
    && stamp.documentRevision === base.documentRevision && stamp.sceneRevision === base.sceneRevision
    && stamp.registryRevision === base.registryRevision && stamp.metricsRevision === base.metricsRevision
    && node?.elementGeneration === elementGeneration, 'IMAGE_CROP_CONFLICT', 'Image changed during cropping');
  const target = getEditableCanvasImageCrop(engine, id);
  const props = engine.document.elements[id].props;
  check(target && isJsonObject(props), 'IMAGE_CROP_UNAVAILABLE', 'Image is unavailable for cropping');
  const [sideX, sideY] = gesture.grip;
  const start = sideX || sideY ? imageCropGripWorld(imageCropRect(target.rect, target.crop), node.worldMatrix, gesture.grip) : gesture.start;
  check(isScenePointVisible(engine.scene, id, start) && isScenePointVisible(engine.scene, id, gesture.start),
    'IMAGE_CROP_UNAVAILABLE', 'Crop handle is clipped');
  const preview = solveImageCrop(target, node.worldMatrix, gesture, world);
  check(preview, 'INVALID_IMAGE_CROP', 'Invalid crop gesture');
  if (!preview.offset) return null;
  const crop = [...preview.crop];
  const fill = props.imageFill;
  check(target.kind === 'image' || isJsonObject(fill), 'IMAGE_CROP_UNAVAILABLE', 'Image fill is unavailable');
  const next = target.kind === 'image' ? { ...props, crop } : { ...props, imageFill: { ...(isJsonObject(fill) ? fill : {}), crop } };
  return engine.transaction('Crop image', (tx) => tx.setProps(id, next));
}
