import {
  defineElement,
  isJsonObject,
  type DrawInstruction,
  type JsonObject,
  type JsonValue,
  type TextSpan,
} from '@canvexa/core';

import { buildRoundedRectContour } from './shape-geometry';
import {
  BOARD_ELEMENT_TYPES,
  createCardinalPorts,
  isBoardTextAlign,
  isHexColor,
  isOptionalTextSpans,
  isPositiveDimension,
  isValidCornerRadius,
  isValidFontSize,
  isValidFontWeight,
  isValidOpacity,
  isValidTextString,
  mergeItalicSpans,
  type BoardTextAlign,
} from './shared';

export type TextBoxProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly textColor: string;
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly italic?: boolean;
  readonly align: BoardTextAlign;
  readonly backgroundColor?: string;
  readonly cornerRadius?: number;
  readonly opacity?: number;
  readonly spans?: readonly TextSpan[];
};

const TEXTBOX_DEFAULTS: TextBoxProps = {
  width: 240,
  height: 56,
  text: 'Double-tap to edit',
  textColor: '#0F172A',
  fontSize: 20,
  fontWeight: 500,
  italic: false,
  align: 'left',
  cornerRadius: 10,
};

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function createTextBoxProps(overrides?: Partial<TextBoxProps>): TextBoxProps {
  if (!overrides) return { ...TEXTBOX_DEFAULTS };
  return { ...TEXTBOX_DEFAULTS, ...stripUndefined(overrides) } as TextBoxProps;
}

function isTextBoxProps(value: JsonValue): value is TextBoxProps {
  if (!isJsonObject(value)) return false;
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isValidTextString(value.text)
    && isHexColor(value.textColor)
    && isValidFontSize(value.fontSize)
    && (value.fontWeight === undefined || isValidFontWeight(value.fontWeight))
    && (value.italic === undefined || typeof value.italic === 'boolean')
    && isBoardTextAlign(value.align)
    && (value.backgroundColor === undefined || value.backgroundColor === '' || isHexColor(value.backgroundColor))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && isOptionalTextSpans(value.spans);
}

export const textBoxElement = defineElement<TextBoxProps>({
  type: BOARD_ELEMENT_TYPES.textbox,
  version: 1,
  defaults: TEXTBOX_DEFAULTS,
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
  schema: isTextBoxProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ text }) => ({
    label: text.trim().length > 0 ? text : 'Text box',
    role: 'text',
    actions: ['select', 'edit'],
  }),
  prepare: (props) => {
    const {
      width,
      height,
      text,
      textColor,
      fontSize,
      fontWeight = 500,
      italic = false,
      align,
      backgroundColor,
      cornerRadius = 10,
      opacity,
      spans,
    } = props;

    const draw: DrawInstruction[] = [];
    const hasBg = Boolean(backgroundColor && backgroundColor.length > 0);

    if (hasBg && backgroundColor) {
      draw.push({
        kind: 'shape',
        contours: [buildRoundedRectContour(width, height, cornerRadius)],
        fillRule: 'nonzero',
        fill: backgroundColor,
      });
    }

    const padX = hasBg ? Math.min(14, Math.max(4, Math.floor(width * 0.06))) : 4;
    const padY = hasBg ? Math.min(10, Math.max(2, Math.floor(height * 0.1))) : 2;
    const textWidth = Math.max(1, width - padX * 2);
    const textHeight = Math.max(1, height - padY * 2);
    const lineHeight = Math.max(1, Math.round(fontSize * 1.35));

    const effectiveSpans = italic
      ? mergeItalicSpans(text.length, spans)
      : spans && spans.length > 0
        ? spans
        : undefined;

    draw.push({
      kind: 'text',
      at: [padX, padY],
      text,
      color: textColor,
      size: fontSize,
      paragraph: {
        width: textWidth,
        height: textHeight,
        align,
        fontWeight,
        lineHeight,
      },
      ...(effectiveSpans && effectiveSpans.length > 0 ? { spans: effectiveSpans } : {}),
    });

    return {
      bounds: [0, 0, width, height],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
