import { isJsonObject, type ElementRecord, type JsonObject } from '@canvexa/core';

import { createShapeProps, type BoardShapeProps } from './board-shape';
import type { BoardShapeKind } from './shape-geometry';
import {
  BOARD_ELEMENT_TYPES,
  isBoardStrokeStyle,
  isBoardTextAlign,
  isBoardTextVerticalAlign,
  isHexColor,
  isValidFontFamily,
  isValidFontWeight,
  isValidOpacity,
  stripUndefined,
  type BoardStrokeStyle,
  type BoardTextAlign,
  type BoardTextVerticalAlign,
} from './shared';
import { STICKY_COLORS } from './sticky-note';

export interface BatchStylePatch {
  readonly fill?: string;
  readonly textColor?: string;
  readonly fontSize?: number;
  readonly fontSizeDelta?: number;
  readonly fontFamily?: string;
  readonly fontWeight?: number;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly align?: BoardTextAlign;
  readonly vAlign?: BoardTextVerticalAlign;
  readonly indentLevel?: number;
  readonly indentDelta?: number;
  readonly autoFitText?: boolean;
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
  readonly strokeStyle?: BoardStrokeStyle;
  readonly shadow?: boolean;
  readonly opacity?: number;
}

export interface SharedSelectionStyle {
  readonly count: number;
  readonly hasFill: boolean;
  readonly hasText: boolean;
  readonly hasStroke: boolean;
  readonly hasShadow: boolean;
  readonly allPen: boolean;
  readonly allShapes: boolean;
  readonly allStickies: boolean;
  readonly commonFill?: string;
  readonly commonTextColor?: string;
  readonly commonStrokeColor?: string;
  readonly commonFontSize?: number;
  readonly commonFontWeight?: number;
  readonly commonItalic?: boolean;
  readonly commonUnderline?: boolean;
  readonly commonStrikethrough?: boolean;
  readonly commonAlign?: BoardTextAlign;
  readonly commonVAlign?: BoardTextVerticalAlign;
  readonly commonIndentLevel?: number;
  readonly commonAutoFitText?: boolean;
  readonly commonShadow?: boolean;
}

function clampFontSize(size: number): number {
  return Math.max(10, Math.min(96, Math.round(size)));
}

function clampStrokeWidth(width: number): number {
  return Math.max(0, Math.min(64, Math.round(width * 10) / 10));
}

function computeNextFontSize(currentSize: unknown, patch: BatchStylePatch): number | undefined {
  if (typeof patch.fontSize === 'number' && Number.isFinite(patch.fontSize)) {
    return clampFontSize(patch.fontSize);
  }
  if (typeof patch.fontSizeDelta === 'number' && Number.isFinite(patch.fontSizeDelta) && patch.fontSizeDelta !== 0) {
    const base = typeof currentSize === 'number' && Number.isFinite(currentSize) ? currentSize : 18;
    return clampFontSize(base + patch.fontSizeDelta);
  }
  return undefined;
}

function applyCommonTypography(props: JsonObject, patch: BatchStylePatch): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  if (patch.textColor !== undefined && isHexColor(patch.textColor)) {
    next.textColor = patch.textColor;
  }
  const nextSize = computeNextFontSize(props.fontSize, patch);
  if (nextSize !== undefined) {
    next.fontSize = nextSize;
  }
  if (patch.fontFamily !== undefined && isValidFontFamily(patch.fontFamily)) {
    next.fontFamily = patch.fontFamily;
  }
  if (patch.fontWeight !== undefined && isValidFontWeight(patch.fontWeight)) {
    next.fontWeight = patch.fontWeight;
  }
  if (typeof patch.italic === 'boolean') {
    next.italic = patch.italic;
  }
  if (typeof patch.underline === 'boolean') {
    next.underline = patch.underline;
    if (patch.underline && patch.strikethrough === undefined) {
      next.strikethrough = false;
    }
  }
  if (typeof patch.strikethrough === 'boolean') {
    next.strikethrough = patch.strikethrough;
    if (patch.strikethrough && patch.underline === undefined) {
      next.underline = false;
    }
  }
  if (patch.align !== undefined && isBoardTextAlign(patch.align)) {
    next.align = patch.align;
  }
  if (patch.vAlign !== undefined && isBoardTextVerticalAlign(patch.vAlign)) {
    next.vAlign = patch.vAlign;
  }
  if (typeof patch.indentLevel === 'number' && Number.isFinite(patch.indentLevel)) {
    next.indentLevel = Math.max(0, Math.min(4, Math.round(patch.indentLevel)));
  } else if (typeof patch.indentDelta === 'number' && Number.isFinite(patch.indentDelta) && patch.indentDelta !== 0) {
    const baseIndent = typeof props.indentLevel === 'number' && Number.isFinite(props.indentLevel) ? props.indentLevel : 0;
    next.indentLevel = Math.max(0, Math.min(4, Math.round(baseIndent + patch.indentDelta)));
  }
  if (patch.opacity !== undefined && isValidOpacity(patch.opacity)) {
    next.opacity = patch.opacity;
  }
  return next;
}

/**
 * Swaps a `boards.shape` element's contour kind in-place while preserving all text,
 * paint, stroke, typography, shadow, opacity, spans, and bounding dimensions.
 */
export function changeShapeKindProps(currentProps: JsonObject, nextKind: BoardShapeKind): BoardShapeProps {
  const preserved = stripUndefined({ ...currentProps });
  const width = typeof preserved.width === 'number' && Number.isFinite(preserved.width) && preserved.width > 0
    ? preserved.width
    : undefined;
  const height = typeof preserved.height === 'number' && Number.isFinite(preserved.height) && preserved.height > 0
    ? preserved.height
    : undefined;
  return createShapeProps(nextKind, {
    ...(preserved as Partial<BoardShapeProps>),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    kind: nextKind,
  });
}

/**
 * Applies a batch formatting patch to a supported element record (`boards.sticky`,
 * `boards.shape`, `boards.textbox`, `pen`, or `connector`). Returns `null` if the
 * element type does not support any field in `patch` or has invalid props.
 */
export function applyBatchStylePatch(record: ElementRecord, patch: BatchStylePatch): JsonObject | null {
  if (!isJsonObject(record.props)) return null;
  const current = record.props;

  if (record.type === BOARD_ELEMENT_TYPES.sticky) {
    const updates = applyCommonTypography(current, patch);
    if (patch.fill !== undefined && isHexColor(patch.fill)) {
      updates.fill = patch.fill;
      if (patch.textColor === undefined) {
        const preset = STICKY_COLORS.find((item) => item.fill.toLowerCase() === patch.fill?.toLowerCase());
        if (preset) updates.textColor = preset.text;
      }
    }
    if (typeof patch.shadow === 'boolean') {
      updates.shadow = patch.shadow;
    }
    if (typeof patch.autoFitText === 'boolean') {
      updates.autoFitText = patch.autoFitText;
    }
    if (Object.keys(updates).length === 0) return null;
    return { ...current, ...updates } as JsonObject;
  }

  if (record.type === BOARD_ELEMENT_TYPES.shape) {
    const updates = applyCommonTypography(current, patch);
    let removeGradient = false;
    let removeDash = false;
    if (patch.fill !== undefined && (patch.fill === '' || patch.fill === 'transparent' || isHexColor(patch.fill))) {
      updates.fill = patch.fill;
      removeGradient = true;
    }
    if (patch.strokeColor !== undefined && (patch.strokeColor === '' || isHexColor(patch.strokeColor))) {
      updates.strokeColor = patch.strokeColor;
      if (patch.strokeColor !== '' && current.strokeStyle === 'none' && patch.strokeStyle === undefined) {
        updates.strokeStyle = 'solid';
      }
      if (patch.strokeColor !== '' && (typeof current.strokeWidth !== 'number' || current.strokeWidth <= 0) && patch.strokeWidth === undefined) {
        updates.strokeWidth = 2;
      }
    }
    if (patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)) {
      updates.strokeWidth = clampStrokeWidth(patch.strokeWidth);
    }
    if (patch.strokeStyle !== undefined && isBoardStrokeStyle(patch.strokeStyle)) {
      updates.strokeStyle = patch.strokeStyle;
      removeDash = true;
      if (patch.strokeStyle !== 'none' && (typeof current.strokeWidth !== 'number' || current.strokeWidth <= 0) && patch.strokeWidth === undefined) {
        updates.strokeWidth = 2;
      }
    }
    if (typeof patch.shadow === 'boolean') {
      updates.shadow = patch.shadow;
    }
    if (typeof patch.autoFitText === 'boolean') {
      updates.autoFitText = patch.autoFitText;
    }
    if (Object.keys(updates).length === 0) return null;
    const merged: Record<string, unknown> = { ...current, ...updates };
    if (removeGradient) delete merged.gradientFill;
    if (removeDash) delete merged.strokeDash;
    return merged as JsonObject;
  }

  if (record.type === BOARD_ELEMENT_TYPES.textbox) {
    const updates = applyCommonTypography(current, patch);
    if (patch.fill !== undefined) {
      if (patch.fill === '' || patch.fill === 'transparent') {
        updates.backgroundColor = '';
      } else if (isHexColor(patch.fill)) {
        updates.backgroundColor = patch.fill;
      }
    }
    if (Object.keys(updates).length === 0) return null;
    return { ...current, ...updates } as JsonObject;
  }

  if (record.type === 'pen') {
    const strokeColor = patch.strokeColor && isHexColor(patch.strokeColor)
      ? patch.strokeColor
      : patch.fill && isHexColor(patch.fill)
        ? patch.fill
        : undefined;
    const strokeWidth = patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth) && patch.strokeWidth > 0
      ? Math.max(1, Math.min(48, patch.strokeWidth))
      : undefined;
    const opacity = patch.opacity !== undefined && isValidOpacity(patch.opacity) ? patch.opacity : undefined;
    if (strokeColor === undefined && strokeWidth === undefined && opacity === undefined) return null;

    const existingStroke = isJsonObject(current.stroke) ? current.stroke : { color: '#0F172A', width: 3 };
    const nextStroke: JsonObject = {
      ...existingStroke,
      ...(strokeColor !== undefined ? { color: strokeColor } : {}),
      ...(strokeWidth !== undefined ? { width: strokeWidth } : {}),
    };
    return {
      ...current,
      stroke: nextStroke,
      ...(opacity !== undefined ? { opacity } : {}),
    } as JsonObject;
  }

  if (record.type === 'connector') {
    const strokeColor = patch.strokeColor && isHexColor(patch.strokeColor)
      ? patch.strokeColor
      : patch.fill && isHexColor(patch.fill)
        ? patch.fill
        : undefined;
    const strokeWidth = patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth) && patch.strokeWidth > 0
      ? Math.max(1, Math.min(24, patch.strokeWidth))
      : undefined;
    const styleDash = patch.strokeStyle === 'dotted'
      ? [2, 5]
      : patch.strokeStyle === 'dashed'
        ? [10, 6]
        : patch.strokeStyle === 'solid'
          ? null
          : undefined;
    if (strokeColor === undefined && strokeWidth === undefined && styleDash === undefined) return null;

    const existingStyle = isJsonObject(current.style) ? { ...current.style } : {};
    if (strokeColor !== undefined) existingStyle.color = strokeColor;
    if (strokeWidth !== undefined) existingStyle.width = strokeWidth;
    if (styleDash === null) {
      delete existingStyle.dash;
    } else if (styleDash !== undefined) {
      existingStyle.dash = styleDash;
    }
    return {
      ...current,
      style: existingStyle as JsonObject,
    };
  }

  return null;
}

function commonValue<T>(values: readonly T[]): T | undefined {
  if (values.length === 0) return undefined;
  const first = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] !== first) return undefined;
  }
  return first;
}

/**
 * Inspects a selection of records and summarizes shared formatting capabilities & values
 * so contextual toolbars can expose batch Fill, Stroke, Typography, and Shadow controls.
 */
export function getSharedSelectionStyle(records: readonly ElementRecord[]): SharedSelectionStyle {
  const fills: string[] = [];
  const textColors: string[] = [];
  const strokeColors: string[] = [];
  const fontSizes: number[] = [];
  const fontWeights: number[] = [];
  const italics: boolean[] = [];
  const underlines: boolean[] = [];
  const strikethroughs: boolean[] = [];
  const aligns: BoardTextAlign[] = [];
  const vAligns: BoardTextVerticalAlign[] = [];
  const indentLevels: number[] = [];
  const autoFitTexts: boolean[] = [];
  const shadows: boolean[] = [];

  let hasFill = false;
  let hasText = false;
  let hasStroke = false;
  let hasShadow = false;
  let penCount = 0;
  let shapeCount = 0;
  let stickyCount = 0;

  for (const record of records) {
    if (!isJsonObject(record.props)) continue;
    const props = record.props;

    if (record.type === BOARD_ELEMENT_TYPES.sticky) {
      stickyCount += 1;
      hasFill = true;
      hasText = true;
      hasShadow = true;
      if (typeof props.fill === 'string') fills.push(props.fill);
      if (typeof props.textColor === 'string') textColors.push(props.textColor);
      if (typeof props.fontSize === 'number') fontSizes.push(props.fontSize);
      fontWeights.push(typeof props.fontWeight === 'number' ? props.fontWeight : 500);
      italics.push(Boolean(props.italic));
      underlines.push(Boolean(props.underline));
      strikethroughs.push(Boolean(props.strikethrough));
      if (isBoardTextAlign(props.align)) aligns.push(props.align);
      vAligns.push(isBoardTextVerticalAlign(props.vAlign) ? props.vAlign : 'top');
      indentLevels.push(typeof props.indentLevel === 'number' && Number.isFinite(props.indentLevel) ? props.indentLevel : 0);
      autoFitTexts.push(props.autoFitText !== false);
      shadows.push(props.shadow !== false);
    } else if (record.type === BOARD_ELEMENT_TYPES.shape) {
      shapeCount += 1;
      hasFill = true;
      hasText = true;
      hasStroke = true;
      hasShadow = true;
      if (typeof props.fill === 'string') fills.push(props.fill);
      if (typeof props.textColor === 'string') textColors.push(props.textColor);
      if (typeof props.strokeColor === 'string') strokeColors.push(props.strokeColor);
      if (typeof props.fontSize === 'number') fontSizes.push(props.fontSize);
      fontWeights.push(typeof props.fontWeight === 'number' ? props.fontWeight : 500);
      italics.push(Boolean(props.italic));
      underlines.push(Boolean(props.underline));
      strikethroughs.push(Boolean(props.strikethrough));
      if (isBoardTextAlign(props.align)) aligns.push(props.align);
      vAligns.push(isBoardTextVerticalAlign(props.vAlign) ? props.vAlign : 'middle');
      indentLevels.push(typeof props.indentLevel === 'number' && Number.isFinite(props.indentLevel) ? props.indentLevel : 0);
      shadows.push(Boolean(props.shadow));
    } else if (record.type === BOARD_ELEMENT_TYPES.textbox) {
      hasFill = true;
      hasText = true;
      fills.push(typeof props.backgroundColor === 'string' && props.backgroundColor ? props.backgroundColor : 'transparent');
      if (typeof props.textColor === 'string') textColors.push(props.textColor);
      if (typeof props.fontSize === 'number') fontSizes.push(props.fontSize);
      fontWeights.push(typeof props.fontWeight === 'number' ? props.fontWeight : 500);
      italics.push(Boolean(props.italic));
      underlines.push(Boolean(props.underline));
      strikethroughs.push(Boolean(props.strikethrough));
      if (isBoardTextAlign(props.align)) aligns.push(props.align);
      vAligns.push(isBoardTextVerticalAlign(props.vAlign) ? props.vAlign : 'top');
      indentLevels.push(typeof props.indentLevel === 'number' && Number.isFinite(props.indentLevel) ? props.indentLevel : 0);
    } else if (record.type === 'pen') {
      penCount += 1;
      hasStroke = true;
      if (isJsonObject(props.stroke) && typeof props.stroke.color === 'string') {
        strokeColors.push(props.stroke.color);
      }
    } else if (record.type === 'connector') {
      hasStroke = true;
      if (isJsonObject(props.style) && typeof props.style.color === 'string') {
        strokeColors.push(props.style.color);
      }
    }
  }

  return {
    count: records.length,
    hasFill,
    hasText,
    hasStroke,
    hasShadow,
    allPen: records.length > 0 && penCount === records.length,
    allShapes: records.length > 0 && shapeCount === records.length,
    allStickies: records.length > 0 && stickyCount === records.length,
    ...(commonValue(fills) !== undefined ? { commonFill: commonValue(fills) } : {}),
    ...(commonValue(textColors) !== undefined ? { commonTextColor: commonValue(textColors) } : {}),
    ...(commonValue(strokeColors) !== undefined ? { commonStrokeColor: commonValue(strokeColors) } : {}),
    ...(commonValue(fontSizes) !== undefined ? { commonFontSize: commonValue(fontSizes) } : {}),
    ...(commonValue(fontWeights) !== undefined ? { commonFontWeight: commonValue(fontWeights) } : {}),
    ...(commonValue(italics) !== undefined ? { commonItalic: commonValue(italics) } : {}),
    ...(commonValue(underlines) !== undefined ? { commonUnderline: commonValue(underlines) } : {}),
    ...(commonValue(strikethroughs) !== undefined ? { commonStrikethrough: commonValue(strikethroughs) } : {}),
    ...(commonValue(aligns) !== undefined ? { commonAlign: commonValue(aligns) } : {}),
    ...(commonValue(vAligns) !== undefined ? { commonVAlign: commonValue(vAligns) } : {}),
    ...(commonValue(indentLevels) !== undefined ? { commonIndentLevel: commonValue(indentLevels) } : {}),
    ...(commonValue(autoFitTexts) !== undefined ? { commonAutoFitText: commonValue(autoFitTexts) } : {}),
    ...(commonValue(shadows) !== undefined ? { commonShadow: commonValue(shadows) } : {}),
  };
}
