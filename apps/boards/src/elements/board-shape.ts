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
  buildCylinderRimPath,
  buildShapeContours,
  getShapeTextBox,
  isBoardShapeKind,
  type BoardShapeKind,
} from './shape-geometry';
import {
  BOARD_ELEMENT_TYPES,
  buildSoftShadowDraws,
  createCardinalPorts,
  isBoardTextAlign,
  isHexColor,
  isOptionalTextSpans,
  isPositiveDimension,
  isValidCornerRadius,
  isValidDashArray,
  isValidFontSize,
  isValidOpacity,
  isValidTextString,
  type BoardTextAlign,
} from './shared';

export type BoardShapeCategory = 'basic' | 'flow' | 'arrow' | 'callout';

export interface BoardShapePreset {
  readonly kind: BoardShapeKind;
  readonly label: string;
  readonly category: BoardShapeCategory;
  readonly defaultWidth: number;
  readonly defaultHeight: number;
}

export const SHAPE_PRESETS: readonly BoardShapePreset[] = Object.freeze([
  { kind: 'rect', label: 'Rectangle', category: 'basic', defaultWidth: 180, defaultHeight: 120 },
  { kind: 'rounded-rect', label: 'Rounded Box', category: 'basic', defaultWidth: 180, defaultHeight: 120 },
  { kind: 'ellipse', label: 'Ellipse', category: 'basic', defaultWidth: 160, defaultHeight: 120 },
  { kind: 'triangle', label: 'Triangle', category: 'basic', defaultWidth: 152, defaultHeight: 136 },
  { kind: 'pentagon', label: 'Pentagon', category: 'basic', defaultWidth: 156, defaultHeight: 148 },
  { kind: 'hexagon', label: 'Hexagon', category: 'basic', defaultWidth: 168, defaultHeight: 140 },
  { kind: 'octagon', label: 'Octagon', category: 'basic', defaultWidth: 152, defaultHeight: 152 },
  { kind: 'star', label: 'Star', category: 'basic', defaultWidth: 148, defaultHeight: 148 },
  { kind: 'cloud', label: 'Cloud', category: 'basic', defaultWidth: 204, defaultHeight: 132 },
  { kind: 'diamond', label: 'Decision', category: 'flow', defaultWidth: 164, defaultHeight: 128 },
  { kind: 'parallelogram', label: 'Data', category: 'flow', defaultWidth: 184, defaultHeight: 112 },
  { kind: 'cylinder', label: 'Database', category: 'flow', defaultWidth: 140, defaultHeight: 156 },
  { kind: 'document-wave', label: 'Document', category: 'flow', defaultWidth: 180, defaultHeight: 132 },
  { kind: 'arrow-right', label: 'Right Arrow', category: 'arrow', defaultWidth: 180, defaultHeight: 88 },
  { kind: 'arrow-left', label: 'Left Arrow', category: 'arrow', defaultWidth: 180, defaultHeight: 88 },
  { kind: 'arrow-double', label: 'Double Arrow', category: 'arrow', defaultWidth: 204, defaultHeight: 88 },
  { kind: 'callout', label: 'Callout', category: 'callout', defaultWidth: 200, defaultHeight: 140 },
  { kind: 'speech-round', label: 'Speech Oval', category: 'callout', defaultWidth: 200, defaultHeight: 144 },
]);

export type BoardShapeProps = JsonObject & {
  readonly kind: BoardShapeKind;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
  readonly strokeDash?: readonly number[];
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly text: string;
  readonly textColor: string;
  readonly fontSize: number;
  readonly align: BoardTextAlign;
  readonly spans?: readonly TextSpan[];
};

const SHAPE_DEFAULTS: BoardShapeProps = {
  kind: 'rounded-rect',
  width: 180,
  height: 120,
  fill: '#DBEAFE',
  strokeColor: '#2563EB',
  strokeWidth: 2,
  cornerRadius: 14,
  shadow: false,
  text: '',
  textColor: '#0F172A',
  fontSize: 16,
  align: 'center',
};

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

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

function isBoardShapeProps(value: JsonValue): value is BoardShapeProps {
  if (!isJsonObject(value)) return false;
  return isBoardShapeKind(value.kind)
    && isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isHexColor(value.fill)
    && (value.strokeColor === undefined || value.strokeColor === '' || isHexColor(value.strokeColor))
    && (value.strokeWidth === undefined
      || (typeof value.strokeWidth === 'number' && Number.isFinite(value.strokeWidth) && value.strokeWidth >= 0 && value.strokeWidth <= 64))
    && (value.strokeDash === undefined || isValidDashArray(value.strokeDash))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.shadow === undefined || typeof value.shadow === 'boolean')
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && isValidTextString(value.text)
    && isHexColor(value.textColor)
    && isValidFontSize(value.fontSize)
    && isBoardTextAlign(value.align)
    && isOptionalTextSpans(value.spans);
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
      strokeColor,
      strokeWidth = 0,
      strokeDash,
      cornerRadius = 14,
      shadow = false,
      opacity,
      text,
      textColor,
      fontSize,
      align,
      spans,
    } = props;

    const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.12)) : 0;
    const bodyHeight = Math.max(1, height - shadowDrop);
    const contours = buildShapeContours(kind, width, bodyHeight, cornerRadius);
    const draw: DrawInstruction[] = [];

    if (shadow && shadowDrop > 0) {
      draw.push(...buildSoftShadowDraws(contours, shadowDrop));
    }

    const hasStroke = Boolean(strokeColor && strokeColor.length > 0 && strokeWidth > 0);
    const stroke: ShapeStroke | undefined = hasStroke && strokeColor
      ? {
        color: strokeColor,
        width: strokeWidth,
        alignment: 'inside',
        join: 'round',
        cap: 'round',
        ...(strokeDash && strokeDash.length > 0 ? { dash: strokeDash } : {}),
      }
      : undefined;

    draw.push({
      kind: 'shape',
      contours,
      fillRule: 'nonzero',
      fill,
      ...(stroke ? { stroke } : {}),
    });

    if (kind === 'cylinder') {
      const rim = buildCylinderRimPath(width, bodyHeight);
      draw.push({
        kind: 'path',
        ...rim,
        color: hasStroke && strokeColor ? strokeColor : '#0F172A33',
        width: hasStroke ? Math.max(1, strokeWidth * 0.85) : 1.5,
      });
    }

    if (text.length > 0) {
      const [boxX, boxY, boxW, boxH] = getShapeTextBox(kind, width, bodyHeight);
      const lineHeight = Math.max(1, Math.round(fontSize * 1.32));
      const estimatedLines = Math.max(1, text.split('\n').length);
      const estimatedHeight = Math.min(boxH, estimatedLines * lineHeight);
      const verticalOffset = Math.max(0, Math.floor((boxH - estimatedHeight) / 2));

      draw.push({
        kind: 'text',
        at: [boxX, boxY + verticalOffset],
        text,
        color: textColor,
        size: fontSize,
        paragraph: {
          width: boxW,
          height: Math.max(1, boxH - verticalOffset),
          align,
          lineHeight,
          fontWeight: 500,
        },
        ...(spans && spans.length > 0 ? { spans } : {}),
      });
    }

    return {
      bounds: [0, 0, width, height],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
