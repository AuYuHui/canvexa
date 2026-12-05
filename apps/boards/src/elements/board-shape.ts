import {
  defineElement,
  isJsonObject,
  type DrawInstruction,
  type JsonObject,
  type JsonValue,
  type ShapeStroke,
  type TextSpan,
} from '@canvexa/core';

import {
  SHAPE_PRESETS,
  isBoardShapeKind,
  type BoardShapeCategory,
  type BoardShapeKind,
  type BoardShapePreset,
} from './shape-catalog';
import {
  buildCylinderRimPath,
  buildShapeContours,
  getShapeTextBox,
  type ShapeGeometryParams,
} from './shape-geometry';
import {
  BOARD_ELEMENT_TYPES,
  INDENT_STEP_DP,
  buildSoftShadowDraws,
  computeVerticalTextOffset,
  createCardinalPorts,
  isBoardStrokeStyle,
  isBoardTextAlign,
  isBoardTextVerticalAlign,
  isHexColor,
  isOptionalTextSpans,
  isPositiveDimension,
  isValidCornerRadius,
  isValidDashArray,
  isValidFontFamily,
  isValidFontSize,
  isValidFontWeight,
  isValidIndentLevel,
  isValidOpacity,
  isValidShapeGradient,
  isValidTextString,
  mergeBaseTextSpans,
  stripUndefined,
  type BoardShapeGradient,
  type BoardStrokeStyle,
  type BoardTextAlign,
  type BoardTextVerticalAlign,
} from './shared';

export { SHAPE_PRESETS, type BoardShapeCategory, type BoardShapePreset };

export interface ShapeFillSwatch {
  readonly id: string;
  readonly name: string;
  readonly fill: string;
  readonly text: string;
}

/** 12 crisp circular fill swatches plus 'transparent' (No Fill). */
export const SHAPE_FILL_SWATCHES: readonly ShapeFillSwatch[] = Object.freeze([
  { id: 'white', name: 'White', fill: '#FFFFFF', text: '#0F172A' },
  { id: 'slate', name: 'Light Gray', fill: '#E2E8F0', text: '#0F172A' },
  { id: 'charcoal', name: 'Charcoal', fill: '#1E293B', text: '#FFFFFF' },
  { id: 'blue', name: 'Blue', fill: '#007AFF', text: '#FFFFFF' },
  { id: 'sky', name: 'Sky', fill: '#93C5FD', text: '#0F172A' },
  { id: 'indigo', name: 'Indigo', fill: '#5856D6', text: '#FFFFFF' },
  { id: 'purple', name: 'Purple', fill: '#AF52DE', text: '#FFFFFF' },
  { id: 'pink', name: 'Pink', fill: '#FF2D55', text: '#FFFFFF' },
  { id: 'red', name: 'Red', fill: '#FF3B30', text: '#FFFFFF' },
  { id: 'orange', name: 'Orange', fill: '#FF9500', text: '#FFFFFF' },
  { id: 'yellow', name: 'Yellow', fill: '#FFCC00', text: '#3B2800' },
  { id: 'green', name: 'Green', fill: '#34C759', text: '#FFFFFF' },
  { id: 'none', name: 'No Fill', fill: 'transparent', text: '#0F172A' },
]);

export type BoardShapeProps = JsonObject & {
  readonly kind: BoardShapeKind;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly gradientFill?: BoardShapeGradient;
  readonly strokeStyle?: BoardStrokeStyle;
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
  readonly strokeDash?: readonly number[];
  readonly cornerRadius?: number;
  readonly arrowHeadRatio?: number;
  readonly arrowShaftRatio?: number;
  readonly starPoints?: number;
  readonly starInnerRatio?: number;
  readonly polygonSides?: number;
  readonly tailTipX?: number;
  readonly tailTipY?: number;
  readonly tailWidth?: number;
  readonly bubbleRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly text: string;
  readonly textColor: string;
  readonly fontSize: number;
  readonly fontFamily?: string;
  readonly fontWeight?: number;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly align: BoardTextAlign;
  readonly vAlign?: BoardTextVerticalAlign;
  readonly indentLevel?: number;
  readonly spans?: readonly TextSpan[];
};

const SHAPE_DEFAULTS: BoardShapeProps = {
  kind: 'rounded-rect',
  width: 180,
  height: 120,
  fill: '#DBEAFE',
  strokeStyle: 'solid',
  strokeColor: '#2563EB',
  strokeWidth: 2,
  cornerRadius: 14,
  shadow: false,
  text: '',
  textColor: '#0F172A',
  fontSize: 16,
  fontWeight: 500,
  align: 'center',
  vAlign: 'middle',
};

export function createShapeProps(kind: BoardShapeKind, overrides?: Partial<BoardShapeProps>): BoardShapeProps {
  const preset = SHAPE_PRESETS.find((item) => item.kind === kind);
  const base: BoardShapeProps = {
    ...SHAPE_DEFAULTS,
    kind,
    width: preset?.defaultWidth ?? SHAPE_DEFAULTS.width,
    height: preset?.defaultHeight ?? SHAPE_DEFAULTS.height,
  };
  if (!overrides) return base;
  return { ...base, ...stripUndefined(overrides), kind: overrides.kind ?? kind } as BoardShapeProps;
}

function isShapeFill(value: unknown): value is string {
  return value === '' || value === 'transparent' || isHexColor(value);
}

function isUnitRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isIntRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isBoardShapeProps(value: JsonValue): value is BoardShapeProps {
  if (!isJsonObject(value)) return false;
  return isBoardShapeKind(value.kind)
    && isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isShapeFill(value.fill)
    && (value.gradientFill === undefined || isValidShapeGradient(value.gradientFill))
    && (value.strokeStyle === undefined || isBoardStrokeStyle(value.strokeStyle))
    && (value.strokeColor === undefined || value.strokeColor === '' || isHexColor(value.strokeColor))
    && (value.strokeWidth === undefined || isUnitRange(value.strokeWidth, 0, 64))
    && (value.strokeDash === undefined || isValidDashArray(value.strokeDash))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.arrowHeadRatio === undefined || isUnitRange(value.arrowHeadRatio, 0.05, 0.95))
    && (value.arrowShaftRatio === undefined || isUnitRange(value.arrowShaftRatio, 0.05, 0.98))
    && (value.starPoints === undefined || isIntRange(value.starPoints, 3, 16))
    && (value.starInnerRatio === undefined || isUnitRange(value.starInnerRatio, 0.1, 0.9))
    && (value.polygonSides === undefined || isIntRange(value.polygonSides, 3, 12))
    && (value.tailTipX === undefined || isUnitRange(value.tailTipX, 0, 1))
    && (value.tailTipY === undefined || isUnitRange(value.tailTipY, 0.5, 1))
    && (value.tailWidth === undefined || isUnitRange(value.tailWidth, 0.04, 0.6))
    && (value.bubbleRadius === undefined || isUnitRange(value.bubbleRadius, 0.05, 0.6))
    && (value.shadow === undefined || typeof value.shadow === 'boolean')
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && isValidTextString(value.text)
    && isHexColor(value.textColor)
    && isValidFontSize(value.fontSize)
    && (value.fontFamily === undefined || isValidFontFamily(value.fontFamily))
    && (value.fontWeight === undefined || isValidFontWeight(value.fontWeight))
    && (value.italic === undefined || typeof value.italic === 'boolean')
    && (value.underline === undefined || typeof value.underline === 'boolean')
    && (value.strikethrough === undefined || typeof value.strikethrough === 'boolean')
    && isBoardTextAlign(value.align)
    && (value.vAlign === undefined || isBoardTextVerticalAlign(value.vAlign))
    && (value.indentLevel === undefined || isValidIndentLevel(value.indentLevel))
    && isOptionalTextSpans(value.spans);
}

function resolveStrokeDash(
  strokeStyle: BoardStrokeStyle | undefined,
  strokeWidth: number,
  strokeDash: readonly number[] | undefined,
): readonly number[] | undefined {
  if (strokeStyle === 'dotted') {
    return strokeDash && strokeDash.length > 0 ? strokeDash : [Math.max(1, strokeWidth), Math.max(2, strokeWidth * 2)];
  }
  if (strokeStyle === 'dashed') {
    return strokeDash && strokeDash.length > 0
      ? strokeDash
      : [Math.max(4, strokeWidth * 3.5), Math.max(3, strokeWidth * 2.2)];
  }
  if (strokeStyle === 'solid') {
    return strokeDash && strokeDash.length > 0 ? strokeDash : undefined;
  }
  return strokeDash && strokeDash.length > 0 ? strokeDash : undefined;
}

function appendShapeDetailLines(
  draw: DrawInstruction[],
  kind: BoardShapeKind,
  width: number,
  bodyHeight: number,
  color: string,
  lineWidth: number,
): void {
  if (kind === 'cylinder') {
    draw.push({ kind: 'path', ...buildCylinderRimPath(width, bodyHeight), color, width: lineWidth });
    return;
  }
  if (kind === 'predefined-process' && width > 36) {
    const inset = Math.min(20, width * 0.12);
    draw.push(
      { kind: 'line', from: [inset, 0], to: [inset, bodyHeight], color, width: lineWidth },
      { kind: 'line', from: [width - inset, 0], to: [width - inset, bodyHeight], color, width: lineWidth },
    );
    return;
  }
  if (kind === 'internal-storage' && width > 32 && bodyHeight > 32) {
    const xInset = Math.min(22, width * 0.14);
    const yInset = Math.min(22, bodyHeight * 0.18);
    draw.push(
      { kind: 'line', from: [xInset, 0], to: [xInset, bodyHeight], color, width: lineWidth },
      { kind: 'line', from: [0, yInset], to: [width, yInset], color, width: lineWidth },
    );
    return;
  }
  if (kind === 'browser-window' && bodyHeight > 36) {
    const barY = Math.min(28, bodyHeight * 0.2);
    draw.push({ kind: 'line', from: [0, barY], to: [width, barY], color, width: lineWidth });
  }
}

export const boardShapeElement = defineElement<BoardShapeProps>({
  type: BOARD_ELEMENT_TYPES.shape,
  version: 1,
  defaults: SHAPE_DEFAULTS,
  textProperty: 'text',
  textSpansProperty: 'spans',
  capabilities: {
    selectable: true,
    draggable: true,
    resizable: true,
    rotatable: true,
    connectable: true,
    editable: true,
    groupable: true,
    exportable: true,
  },
  exportPolicy: 'skia-fallback',
  schema: isBoardShapeProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ kind, text }) => {
    const preset = SHAPE_PRESETS.find((item) => item.kind === kind);
    return {
      label: text.trim().length > 0 ? text : `${preset?.label ?? kind} shape`,
      role: 'text',
      actions: ['select', 'edit'],
    };
  },
  prepare: (props) => {
    const {
      kind,
      width,
      height,
      fill,
      gradientFill,
      strokeStyle,
      strokeColor,
      strokeWidth = 0,
      strokeDash,
      cornerRadius = 14,
      arrowHeadRatio,
      arrowShaftRatio,
      starPoints,
      starInnerRatio,
      polygonSides,
      tailTipX,
      tailTipY,
      tailWidth,
      bubbleRadius,
      shadow = false,
      opacity,
      text,
      textColor,
      fontSize,
      fontFamily,
      fontWeight = 500,
      italic = false,
      underline = false,
      strikethrough = false,
      align,
      vAlign = 'middle',
      indentLevel = 0,
      spans,
    } = props;

    const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.12)) : 0;
    const bodyHeight = Math.max(1, height - shadowDrop);
    const geomParams: ShapeGeometryParams = {
      cornerRadius,
      arrowHeadRatio,
      arrowShaftRatio,
      starPoints,
      starInnerRatio,
      polygonSides,
      tailTipX,
      tailTipY,
      tailWidth,
      bubbleRadius,
    };
    const contours = buildShapeContours(kind, width, bodyHeight, geomParams);
    const draw: DrawInstruction[] = [];

    const hasSolidFill = !gradientFill && fill !== '' && fill !== 'transparent';
    const hasGradientFill = Boolean(gradientFill);
    const hasStroke = strokeStyle !== 'none' && Boolean(strokeColor && strokeColor.length > 0 && strokeWidth > 0);
    const resolvedDash = hasStroke ? resolveStrokeDash(strokeStyle, strokeWidth, strokeDash) : undefined;

    if (shadow && shadowDrop > 0 && (hasSolidFill || hasGradientFill)) {
      draw.push(...buildSoftShadowDraws(contours, shadowDrop));
    }

    const stroke: ShapeStroke | undefined = hasStroke && strokeColor
      ? {
        color: strokeColor,
        width: strokeWidth,
        alignment: 'inside',
        join: 'round',
        cap: 'round',
        ...(resolvedDash && resolvedDash.length > 0 ? { dash: resolvedDash } : {}),
      }
      : undefined;

    const paintSlot = hasGradientFill && gradientFill
      ? { gradientFill }
      : hasSolidFill
        ? { fill }
        : stroke
          ? {}
          : { fill: '#00000000' };

    draw.push({
      kind: 'shape',
      contours,
      fillRule: 'nonzero',
      ...paintSlot,
      ...(stroke ? { stroke } : {}),
    });

    const detailColor = hasStroke && strokeColor ? strokeColor : '#0F172A33';
    const detailWidth = hasStroke ? Math.max(1, strokeWidth * 0.85) : 1.5;
    appendShapeDetailLines(draw, kind, width, bodyHeight, detailColor, detailWidth);

    if (text.length > 0) {
      const [boxX, boxY, boxW, boxH] = getShapeTextBox(kind, width, bodyHeight);
      const indentPx = Math.min(Math.max(0, indentLevel) * INDENT_STEP_DP, Math.max(0, boxW - 24));
      const textW = Math.max(1, boxW - indentPx);
      const lineHeight = Math.max(1, Math.round(fontSize * 1.32));
      const verticalOffset = computeVerticalTextOffset(boxH, text, textW, fontSize, lineHeight, vAlign);
      const effectiveSpans = mergeBaseTextSpans(text.length, { italic, underline, strikethrough }, spans);

      draw.push({
        kind: 'text',
        at: [boxX + indentPx, boxY + verticalOffset],
        text,
        color: textColor,
        size: fontSize,
        paragraph: {
          width: textW,
          height: Math.max(1, boxH - verticalOffset),
          align,
          lineHeight,
          fontWeight,
          ...(fontFamily ? { fontFamilies: [fontFamily] } : {}),
        },
        ...(effectiveSpans && effectiveSpans.length > 0 ? { spans: effectiveSpans } : {}),
      });
    }

    return {
      bounds: [0, 0, width, height],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
