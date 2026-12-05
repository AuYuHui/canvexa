import { isJsonObject, type ElementRecord, type JsonObject, type Rect } from '@canvexa/core';

import type { BoardShapeKind } from './shape-catalog';
import { buildShapeContour } from './shape-geometry';
import {
  isHexColor,
  isPositiveDimension,
  isValidAssetId,
  isValidCornerRadius,
  isValidOpacity,
  isValidTextString,
} from './shared';

export type PhotoFit = 'stretch' | 'contain' | 'cover';

export type PhotoMaskShapeKind =
  | 'none'
  | 'rounded-rect'
  | 'circle'
  | 'diamond'
  | 'triangle'
  | 'hexagon'
  | 'star'
  | 'heart'
  | 'cloud'
  | 'capsule'
  | 'arrow-right'
  | 'shield';

export interface PhotoMaskShapeOption {
  readonly kind: PhotoMaskShapeKind;
  readonly label: string;
}

export const PHOTO_MASK_SHAPES: readonly PhotoMaskShapeOption[] = Object.freeze([
  { kind: 'none', label: 'None' },
  { kind: 'rounded-rect', label: 'Rounded' },
  { kind: 'circle', label: 'Circle' },
  { kind: 'diamond', label: 'Diamond' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'hexagon', label: 'Hexagon' },
  { kind: 'star', label: 'Star' },
  { kind: 'heart', label: 'Heart' },
  { kind: 'cloud', label: 'Cloud' },
  { kind: 'capsule', label: 'Capsule' },
  { kind: 'arrow-right', label: 'Arrow' },
  { kind: 'shield', label: 'Shield' },
]);

const PHOTO_MASK_SET = new Set<string>(PHOTO_MASK_SHAPES.map((item) => item.kind));

export function isPhotoMaskShapeKind(value: unknown): value is PhotoMaskShapeKind {
  return typeof value === 'string' && PHOTO_MASK_SET.has(value);
}

export const DEFAULT_PHOTO_CORNER_RADIUS = 12;
export const DEFAULT_PHOTO_SHADOW = true;

export interface PhotoStyleInfo {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly description?: string;
  readonly fit: PhotoFit;
  readonly crop?: Rect;
  readonly cornerRadius: number;
  readonly shadow: boolean;
  readonly opacity: number;
  readonly placeholder?: string;
  readonly maskShape: PhotoMaskShapeKind;
}

export interface CreatePhotoRectOptions {
  readonly width?: number;
  readonly height?: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly description?: string;
  readonly fit?: PhotoFit;
  readonly crop?: Rect;
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly placeholder?: string;
  readonly maskShape?: PhotoMaskShapeKind;
}

export interface PhotoStylePatch {
  readonly assetId?: string;
  readonly fit?: PhotoFit;
  /** Pass `null` to reset crop to full source image. */
  readonly crop?: Rect | null;
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly width?: number;
  readonly height?: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly description?: string;
  readonly maskShape?: PhotoMaskShapeKind;
}

export interface PhotoStylePatchResult {
  readonly type: 'rect' | 'image';
  readonly props: JsonObject;
  /** True when a legacy `image` element was upgraded to a styled `rect` with `imageFill`. */
  readonly convertedToRect: boolean;
}

const PHOTO_SHADOW_EFFECT: JsonObject = Object.freeze({
  shadow: Object.freeze({
    offset: Object.freeze([0, 6]),
    sigma: 10,
    color: '#0F172A2E',
  }),
});

function isCropRect(value: unknown): value is Rect {
  return Array.isArray(value)
    && value.length === 4
    && value.every((n) => typeof n === 'number' && Number.isFinite(n))
    && value[0] >= 0
    && value[1] >= 0
    && value[2] > 0
    && value[3] > 0
    && value[0] + value[2] <= 1
    && value[1] + value[3] <= 1;
}

function readCornerRadius(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (Array.isArray(value) && typeof value[0] === 'number' && Number.isFinite(value[0]) && value[0] >= 0) {
    return value[0];
  }
  return 0;
}

function isPhotoFit(value: unknown): value is PhotoFit {
  return value === 'stretch' || value === 'contain' || value === 'cover';
}

function buildPhotoVectorMask(maskShape: PhotoMaskShapeKind, width: number, height: number, cornerRadius: number): JsonObject | undefined {
  if (maskShape === 'none') return undefined;
  const shapeKind: BoardShapeKind = maskShape;
  const radius = maskShape === 'rounded-rect' ? Math.max(cornerRadius, Math.min(width, height) * 0.14) : cornerRadius;
  const contour = buildShapeContour(shapeKind, width, height, { cornerRadius: radius });
  return {
    kind: 'vector',
    fillRule: 'nonzero',
    contours: [contour as unknown as JsonObject],
  };
}

/**
 * Returns true for both built-in `image` elements and styled photo `rect` elements
 * (`type === 'rect'` with `props.imageFill`). Both are natively supported by
 * `@canvexa/core`'s `getEditableCanvasImageCrop` & `commitCanvasImageCrop`.
 */
export function isPhotoElement(record: ElementRecord | undefined): boolean {
  if (!record || !isJsonObject(record.props)) return false;
  if (record.type === 'image') return typeof record.props.assetId === 'string';
  if (record.type === 'rect') {
    return isJsonObject(record.props.imageFill) && typeof record.props.imageFill.assetId === 'string';
  }
  return false;
}

/** Returns the active `PhotoMaskShapeKind` on a photo element (or `'none'`). */
export function getPhotoMaskShape(record: ElementRecord | undefined): PhotoMaskShapeKind {
  if (!record || !isJsonObject(record.props)) return 'none';
  return isPhotoMaskShapeKind(record.props.maskShape) ? record.props.maskShape : 'none';
}

/** Extracts normalized photo style & metadata state from a built-in `image` or styled `rect` (`imageFill`). */
export function getPhotoStyle(record: ElementRecord | undefined): PhotoStyleInfo | null {
  if (!record || !isJsonObject(record.props)) return null;
  const props = record.props;
  const width = isPositiveDimension(props.width) ? props.width : 320;
  const height = isPositiveDimension(props.height) ? props.height : 220;
  const opacity = isValidOpacity(props.opacity) ? props.opacity : 1;
  const naturalWidth = isPositiveDimension(props.naturalWidth) ? props.naturalWidth : undefined;
  const naturalHeight = isPositiveDimension(props.naturalHeight) ? props.naturalHeight : undefined;
  const description = typeof props.description === 'string' && props.description.length > 0 ? props.description : undefined;
  const maskShape = getPhotoMaskShape(record);

  if (record.type === 'image' && typeof props.assetId === 'string') {
    return {
      assetId: props.assetId,
      width,
      height,
      ...(naturalWidth !== undefined ? { naturalWidth } : {}),
      ...(naturalHeight !== undefined ? { naturalHeight } : {}),
      ...(description !== undefined ? { description } : {}),
      fit: isPhotoFit(props.fit) ? props.fit : 'cover',
      ...(isCropRect(props.crop) ? { crop: props.crop } : {}),
      cornerRadius: 0,
      shadow: false,
      opacity,
      maskShape: 'none',
      ...(isHexColor(props.placeholder) ? { placeholder: props.placeholder } : {}),
    };
  }

  if (record.type === 'rect' && isJsonObject(props.imageFill)) {
    const fill = props.imageFill;
    if (typeof fill.assetId !== 'string') return null;
    const hasShadow = isJsonObject(props.effects) && isJsonObject(props.effects.shadow);
    return {
      assetId: fill.assetId,
      width,
      height,
      ...(naturalWidth !== undefined ? { naturalWidth } : {}),
      ...(naturalHeight !== undefined ? { naturalHeight } : {}),
      ...(description !== undefined ? { description } : {}),
      fit: isPhotoFit(fill.fit) ? fill.fit : 'cover',
      ...(isCropRect(fill.crop) ? { crop: fill.crop } : {}),
      cornerRadius: readCornerRadius(props.cornerRadii),
      shadow: hasShadow,
      opacity,
      maskShape,
      ...(isHexColor(fill.placeholder) ? { placeholder: fill.placeholder } : {}),
    };
  }

  return null;
}

/**
 * Builds built-in `rect` props with `imageFill` defaulting to Freeform's photo look
 * (`cornerRadius: 12`, `shadow: true`) while supporting `maskShape` (`VectorShapeMask`),
 * `naturalWidth`/`naturalHeight`, alt-text `description`, opacity, image replacement,
 * AND native interactive cropping (`getEditableCanvasImageCrop`).
 */
export function createPhotoRectProps(assetId: string, options?: CreatePhotoRectOptions): JsonObject {
  const width = options?.width && isPositiveDimension(options.width) ? options.width : 320;
  const height = options?.height && isPositiveDimension(options.height) ? options.height : 220;
  const fit: PhotoFit = options?.fit && isPhotoFit(options.fit) ? options.fit : 'cover';
  const cornerRadius = options?.cornerRadius !== undefined && isValidCornerRadius(options.cornerRadius)
    ? options.cornerRadius
    : DEFAULT_PHOTO_CORNER_RADIUS;
  const shadow = options?.shadow !== undefined ? Boolean(options.shadow) : DEFAULT_PHOTO_SHADOW;
  const opacity = options?.opacity !== undefined && isValidOpacity(options.opacity) ? options.opacity : 1;
  const placeholder = options?.placeholder && isHexColor(options.placeholder) ? options.placeholder : '#E2E8F0';
  const naturalWidth = options?.naturalWidth && isPositiveDimension(options.naturalWidth)
    ? options.naturalWidth
    : undefined;
  const naturalHeight = options?.naturalHeight && isPositiveDimension(options.naturalHeight)
    ? options.naturalHeight
    : undefined;
  const description = options?.description !== undefined && isValidTextString(options.description) && options.description.length > 0
    ? options.description
    : undefined;
  const maskShape: PhotoMaskShapeKind = options?.maskShape && isPhotoMaskShapeKind(options.maskShape)
    ? options.maskShape
    : 'none';
  const vectorMask = buildPhotoVectorMask(maskShape, width, height, cornerRadius);

  const imageFill: JsonObject = {
    assetId,
    fit,
    placeholder,
    ...(options?.crop && isCropRect(options.crop) ? { crop: [...options.crop] } : {}),
  };

  return {
    width,
    height,
    imageFill,
    ...(naturalWidth !== undefined ? { naturalWidth } : {}),
    ...(naturalHeight !== undefined ? { naturalHeight } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(maskShape !== 'none' ? { maskShape } : {}),
    ...(vectorMask ? { mask: vectorMask } : {}),
    ...(cornerRadius > 0 ? { cornerRadii: cornerRadius } : {}),
    ...(shadow ? { effects: PHOTO_SHADOW_EFFECT } : {}),
    ...(opacity !== 1 ? { opacity } : {}),
  };
}

/**
 * Applies a photo style/replace/crop/mask/description patch to either a styled `rect` (`imageFill`)
 * or a legacy built-in `image` element. If a legacy `image` receives `cornerRadius > 0`, `shadow: true`,
 * or a `maskShape`, returns `convertedToRect: true` with `type: 'rect'` so the caller can upgrade cleanly.
 */
export function applyPhotoStylePatch(record: ElementRecord, patch: PhotoStylePatch): PhotoStylePatchResult | null {
  const current = getPhotoStyle(record);
  if (!current) return null;

  const nextAssetId = patch.assetId !== undefined && isValidAssetId(patch.assetId) ? patch.assetId : current.assetId;
  const nextWidth = patch.width !== undefined && isPositiveDimension(patch.width) ? patch.width : current.width;
  const nextHeight = patch.height !== undefined && isPositiveDimension(patch.height) ? patch.height : current.height;
  const nextNaturalWidth = patch.naturalWidth !== undefined && isPositiveDimension(patch.naturalWidth)
    ? patch.naturalWidth
    : current.naturalWidth;
  const nextNaturalHeight = patch.naturalHeight !== undefined && isPositiveDimension(patch.naturalHeight)
    ? patch.naturalHeight
    : current.naturalHeight;
  const nextDescription = patch.description !== undefined
    ? (isValidTextString(patch.description) && patch.description.length > 0 ? patch.description : undefined)
    : current.description;
  const nextFit = patch.fit !== undefined && isPhotoFit(patch.fit) ? patch.fit : current.fit;
  const nextCrop = patch.crop === null
    ? undefined
    : patch.crop !== undefined && isCropRect(patch.crop)
      ? patch.crop
      : current.crop;
  const nextCornerRadius = patch.cornerRadius !== undefined && isValidCornerRadius(patch.cornerRadius)
    ? patch.cornerRadius
    : current.cornerRadius;
  const nextShadow = patch.shadow !== undefined ? patch.shadow : current.shadow;
  const nextOpacity = patch.opacity !== undefined && isValidOpacity(patch.opacity) ? patch.opacity : current.opacity;
  const nextMaskShape = patch.maskShape !== undefined && isPhotoMaskShapeKind(patch.maskShape)
    ? patch.maskShape
    : current.maskShape;

  const needsRect = record.type === 'rect' || nextCornerRadius > 0 || nextShadow || nextMaskShape !== 'none';

  if (!needsRect) {
    const props: JsonObject = {
      width: nextWidth,
      height: nextHeight,
      assetId: nextAssetId,
      fit: nextFit,
      ...(nextNaturalWidth !== undefined ? { naturalWidth: nextNaturalWidth } : {}),
      ...(nextNaturalHeight !== undefined ? { naturalHeight: nextNaturalHeight } : {}),
      ...(nextDescription !== undefined ? { description: nextDescription } : {}),
      ...(nextCrop ? { crop: [...nextCrop] } : {}),
      ...(current.placeholder ? { placeholder: current.placeholder } : {}),
      ...(nextOpacity !== 1 ? { opacity: nextOpacity } : {}),
    };
    return { type: 'image', props, convertedToRect: false };
  }

  const props = createPhotoRectProps(nextAssetId, {
    width: nextWidth,
    height: nextHeight,
    naturalWidth: nextNaturalWidth,
    naturalHeight: nextNaturalHeight,
    description: nextDescription,
    fit: nextFit,
    crop: nextCrop,
    cornerRadius: nextCornerRadius,
    shadow: nextShadow,
    opacity: nextOpacity,
    placeholder: current.placeholder,
    maskShape: nextMaskShape,
  });

  return {
    type: 'rect',
    props,
    convertedToRect: record.type === 'image',
  };
}

/** Applies one of the 12 photo shape masks while preserving crop, shadow, opacity, position, and size. */
export function applyPhotoShapeMaskProps(
  record: ElementRecord,
  maskKind: PhotoMaskShapeKind,
): PhotoStylePatchResult | null {
  return applyPhotoStylePatch(record, { maskShape: maskKind });
}

/** Clears any vector shape mask from a photo element while preserving crop, shadow, opacity, and size. */
export function clearPhotoShapeMaskProps(record: ElementRecord): PhotoStylePatchResult | null {
  return applyPhotoStylePatch(record, { maskShape: 'none' });
}

/**
 * Restores a photo element's width and height to its natural aspect ratio / original dimensions,
 * clamped proportionally so `max(width, height) <= maxSide` (default `960`), preserving all styles & mask.
 */
export function resetPhotoOriginalSizeProps(
  record: ElementRecord,
  maxSide = 960,
): PhotoStylePatchResult | null {
  const current = getPhotoStyle(record);
  if (!current) return null;
  const safeMax = Number.isFinite(maxSide) && maxSide > 0 ? maxSide : 960;
  const natW = current.naturalWidth ?? current.width;
  const natH = current.naturalHeight ?? current.height;
  const longest = Math.max(natW, natH);
  const scale = longest > safeMax ? safeMax / longest : 1;
  const nextWidth = Math.max(1, Math.round(natW * scale));
  const nextHeight = Math.max(1, Math.round(natH * scale));
  return applyPhotoStylePatch(record, { width: nextWidth, height: nextHeight });
}
