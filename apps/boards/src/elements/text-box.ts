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
  INDENT_STEP_DP,
  computeVerticalTextOffset,
  createCardinalPorts,
  estimateWrappedLineCount,
  isBoardTextAlign,
  isBoardTextVerticalAlign,
  isHexColor,
  isOptionalTextSpans,
  isPositiveDimension,
  isValidCornerRadius,
  isValidFontFamily,
  isValidFontSize,
  isValidFontWeight,
  isValidIndentLevel,
  isValidOpacity,
  isValidTextString,
  mergeBaseTextSpans,
  stripUndefined,
  type BoardTextAlign,
  type BoardTextVerticalAlign,
} from './shared';

export type TextBoxProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly autoHeight?: boolean;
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
  readonly backgroundColor?: string;
  readonly cornerRadius?: number;
  readonly opacity?: number;
  readonly spans?: readonly TextSpan[];
};

const TEXTBOX_DEFAULTS: TextBoxProps = {
  width: 240,
  height: 48,
  autoHeight: true,
  text: '',
  textColor: '#0F172A',
  fontSize: 20,
  fontWeight: 500,
  italic: false,
  underline: false,
  strikethrough: false,
  align: 'left',
  vAlign: 'top',
  cornerRadius: 10,
};

export function createTextBoxProps(overrides?: Partial<TextBoxProps>): TextBoxProps {
  if (!overrides) return { ...TEXTBOX_DEFAULTS };
  return { ...TEXTBOX_DEFAULTS, ...stripUndefined(overrides) } as TextBoxProps;
}

function isTextBoxProps(value: JsonValue): value is TextBoxProps {
  if (!isJsonObject(value)) return false;
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && (value.autoHeight === undefined || typeof value.autoHeight === 'boolean')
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
    && (value.backgroundColor === undefined || value.backgroundColor === '' || isHexColor(value.backgroundColor))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && isOptionalTextSpans(value.spans);
}

/** Computes effective height for a textbox, expanding vertically when autoHeight is active. */
export function resolveTextBoxHeight(props: Pick<TextBoxProps, 'width' | 'height' | 'autoHeight' | 'text' | 'fontSize' | 'backgroundColor' | 'indentLevel'>): number {
  const { width, height, autoHeight = true, text, fontSize, backgroundColor, indentLevel = 0 } = props;
  if (!autoHeight || text.length === 0) return height;
  const hasBg = Boolean(backgroundColor && backgroundColor.length > 0);
  const padX = hasBg ? Math.min(14, Math.max(4, Math.floor(width * 0.06))) : 4;
  const padY = hasBg ? 10 : 4;
  const baseTextWidth = Math.max(1, width - padX * 2);
  const indentPx = Math.min(Math.max(0, indentLevel) * INDENT_STEP_DP, Math.max(0, baseTextWidth - 24));
  const textWidth = Math.max(1, baseTextWidth - indentPx);
  const lineHeight = Math.max(1, Math.round(fontSize * 1.35));
  const lines = estimateWrappedLineCount(text, textWidth, fontSize);
  const required = lines * lineHeight + padY * 2 + 4;
  return Math.max(height, required);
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
  ports: (props) => createCardinalPorts(props.width, resolveTextBoxHeight(props)),
  semantics: ({ text }) => ({
    label: text.trim().length > 0 ? text : 'Text box',
    role: 'text',
    actions: ['select', 'edit'],
  }),
  prepare: (props) => {
    const {
      width,
      text,
      textColor,
      fontSize,
      fontFamily,
      fontWeight = 500,
      italic = false,
      underline = false,
      strikethrough = false,
      align,
      vAlign = 'top',
      indentLevel = 0,
      backgroundColor,
      cornerRadius = 10,
      opacity,
      spans,
    } = props;

    const resolvedHeight = resolveTextBoxHeight(props);
    const draw: DrawInstruction[] = [];
    const hasBg = Boolean(backgroundColor && backgroundColor.length > 0);

    if (hasBg && backgroundColor) {
      draw.push({
        kind: 'shape',
        contours: [buildRoundedRectContour(width, resolvedHeight, cornerRadius)],
        fillRule: 'nonzero',
        fill: backgroundColor,
      });
    }

    const padX = hasBg ? Math.min(14, Math.max(4, Math.floor(width * 0.06))) : 4;
    const padY = hasBg ? Math.min(10, Math.max(2, Math.floor(resolvedHeight * 0.1))) : 4;
    const baseTextWidth = Math.max(1, width - padX * 2);
    const indentPx = Math.min(Math.max(0, indentLevel) * INDENT_STEP_DP, Math.max(0, baseTextWidth - 24));
    const textWidth = Math.max(1, baseTextWidth - indentPx);
    const textBoxHeight = Math.max(1, resolvedHeight - padY * 2);
    const lineHeight = Math.max(1, Math.round(fontSize * 1.35));
    const verticalOffset = computeVerticalTextOffset(textBoxHeight, text, textWidth, fontSize, lineHeight, vAlign);
    const effectiveSpans = mergeBaseTextSpans(text.length, { italic, underline, strikethrough }, spans);

    draw.push({
      kind: 'text',
      at: [padX + indentPx, padY + verticalOffset],
      text,
      color: textColor,
      size: fontSize,
      paragraph: {
        width: textWidth,
        height: Math.max(1, textBoxHeight - verticalOffset),
        align,
        fontWeight,
        lineHeight,
        ...(fontFamily ? { fontFamilies: [fontFamily] } : {}),
      },
      ...(effectiveSpans && effectiveSpans.length > 0 ? { spans: effectiveSpans } : {}),
    });

    return {
      bounds: [0, 0, width, resolvedHeight],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
