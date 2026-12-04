import { isJsonObject, type ElementRecord, type JsonObject, type Rect } from '@canvexa/core';

import { isHexColor, isPositiveDimension, isValidAssetId, isValidCornerRadius, isValidOpacity } from './shared';

export type PhotoFit = 'stretch' | 'contain' | 'cover';

export interface PhotoStyleInfo {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly fit: PhotoFit;
  readonly crop?: Rect;
  readonly cornerRadius: number;
  readonly shadow: boolean;
  readonly opacity: number;
  readonly placeholder?: string;
}

export interface CreatePhotoRectOptions {
  readonly width?: number;
  readonly height?: number;
  readonly fit?: PhotoFit;
  readonly crop?: Rect;
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly placeholder?: string;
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

/** Extracts normalized photo style state from a built-in `image` or styled `rect` (`imageFill`). */
export function getPhotoStyle(record: ElementRecord | undefined): PhotoStyleInfo | null {
  if (!record || !isJsonObject(record.props)) return null;
  const props = record.props;
  const width = isPositiveDimension(props.width) ? props.width : 320;
  const height = isPositiveDimension(props.height) ? props.height : 220;
  const opacity = isValidOpacity(props.opacity) ? props.opacity : 1;

  if (record.type === 'image' && typeof props.assetId === 'string') {
    return {
      assetId: props.assetId,
      width,
      height,
      fit: isPhotoFit(props.fit) ? props.fit : 'cover',
      ...(isCropRect(props.crop) ? { crop: props.crop } : {}),
      cornerRadius: 0,
      shadow: false,
      opacity,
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
      fit: isPhotoFit(fill.fit) ? fill.fit : 'cover',
      ...(isCropRect(fill.crop) ? { crop: fill.crop } : {}),
      cornerRadius: readCornerRadius(props.cornerRadii),
      shadow: hasShadow,
      opacity,
      ...(isHexColor(fill.placeholder) ? { placeholder: fill.placeholder } : {}),
    };
  }

  return null;
}

/**
 * Builds built-in `rect` props with `imageFill` supporting rounded corners, soft drop shadow,
 * opacity, image replacement, AND native interactive cropping (`getEditableCanvasImageCrop`).
 */
export function createPhotoRectProps(assetId: string, options?: CreatePhotoRectOptions): JsonObject {
  const width = options?.width && isPositiveDimension(options.width) ? options.width : 320;
  const height = options?.height && isPositiveDimension(options.height) ? options.height : 220;
  const fit: PhotoFit = options?.fit && isPhotoFit(options.fit) ? options.fit : 'cover';
  const cornerRadius = options?.cornerRadius !== undefined && isValidCornerRadius(options.cornerRadius)
    ? options.cornerRadius
    : 0;
  const shadow = Boolean(options?.shadow);
  const opacity = options?.opacity !== undefined && isValidOpacity(options.opacity) ? options.opacity : 1;
  const placeholder = options?.placeholder && isHexColor(options.placeholder) ? options.placeholder : '#E2E8F0';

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
    ...(cornerRadius > 0 ? { cornerRadii: cornerRadius } : {}),
    ...(shadow ? { effects: PHOTO_SHADOW_EFFECT } : {}),
    ...(opacity !== 1 ? { opacity } : {}),
  };
}

/**
 * Applies a photo style/replace/crop patch to either a styled `rect` (`imageFill`) or a legacy
 * built-in `image` element. If a legacy `image` receives `cornerRadius > 0` or `shadow: true`,
 * returns `convertedToRect: true` with `type: 'rect'` so the caller can upgrade it cleanly.
 */
export function applyPhotoStylePatch(record: ElementRecord, patch: PhotoStylePatch): PhotoStylePatchResult | null {
  const current = getPhotoStyle(record);
  if (!current) return null;

  const nextAssetId = patch.assetId !== undefined && isValidAssetId(patch.assetId) ? patch.assetId : current.assetId;
  const nextWidth = patch.width !== undefined && isPositiveDimension(patch.width) ? patch.width : current.width;
  const nextHeight = patch.height !== undefined && isPositiveDimension(patch.height) ? patch.height : current.height;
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

  const needsRect = record.type === 'rect' || nextCornerRadius > 0 || nextShadow;

  if (!needsRect) {
    const props: JsonObject = {
      width: nextWidth,
      height: nextHeight,
      assetId: nextAssetId,
      fit: nextFit,
      ...(nextCrop ? { crop: [...nextCrop] } : {}),
      ...(current.placeholder ? { placeholder: current.placeholder } : {}),
      ...(nextOpacity !== 1 ? { opacity: nextOpacity } : {}),
    };
    return { type: 'image', props, convertedToRect: false };
  }

  const props = createPhotoRectProps(nextAssetId, {
    width: nextWidth,
    height: nextHeight,
    fit: nextFit,
    crop: nextCrop,
    cornerRadius: nextCornerRadius,
    shadow: nextShadow,
    opacity: nextOpacity,
    placeholder: current.placeholder,
  });

  return {
    type: 'rect',
    props,
    convertedToRect: record.type === 'image',
  };
}
