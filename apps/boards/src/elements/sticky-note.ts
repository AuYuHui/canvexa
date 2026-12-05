import {
  computeAutoFitFontSize,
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
  buildPaperCurlShadowDraws,
  computeVerticalTextOffset,
  createCardinalPorts,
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

export interface StickyColorPreset {
  readonly id: string;
  readonly name: string;
  readonly fill: string;
  readonly text: string;
}

export const STICKY_COLORS: readonly StickyColorPreset[] = Object.freeze([
  { id: 'yellow', name: 'Yellow', fill: '#FEDC60', text: '#3B2800' },
  { id: 'blue', name: 'Blue', fill: '#93D5FF', text: '#0C2D48' },
  { id: 'green', name: 'Green', fill: '#A3E887', text: '#143818' },
  { id: 'pink', name: 'Pink', fill: '#FFADD2', text: '#4A1530' },
  { id: 'purple', name: 'Purple', fill: '#D4B8FF', text: '#2B184A' },
  { id: 'orange', name: 'Orange', fill: '#FFC078', text: '#472404' },
  { id: 'gray', name: 'Gray', fill: '#E5E7EB', text: '#1F2937' },
]);

export type StickyNoteProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly fill: string;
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
  readonly autoFitText?: boolean;
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly spans?: readonly TextSpan[];
};

const DEFAULT_STICKY_COLOR = STICKY_COLORS[0];

const STICKY_DEFAULTS: StickyNoteProps = {
  width: 200,
  height: 200,
  text: '',
  fill: DEFAULT_STICKY_COLOR.fill,
  textColor: DEFAULT_STICKY_COLOR.text,
  fontSize: 18,
  fontWeight: 500,
  align: 'left',
  vAlign: 'top',
  indentLevel: 0,
  autoFitText: true,
  cornerRadius: 0,
  shadow: true,
};

export function createStickyProps(overrides?: Partial<StickyNoteProps>): StickyNoteProps {
  if (!overrides) return { ...STICKY_DEFAULTS };
  return { ...STICKY_DEFAULTS, ...stripUndefined(overrides) } as StickyNoteProps;
}

function isStickyNoteProps(value: JsonValue): value is StickyNoteProps {
  if (!isJsonObject(value)) return false;
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isValidTextString(value.text)
    && isHexColor(value.fill)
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
    && (value.autoFitText === undefined || typeof value.autoFitText === 'boolean')
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.shadow === undefined || typeof value.shadow === 'boolean')
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && isOptionalTextSpans(value.spans);
}

export const stickyNoteElement = defineElement<StickyNoteProps>({
  type: BOARD_ELEMENT_TYPES.sticky,
  version: 1,
  defaults: STICKY_DEFAULTS,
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
  schema: isStickyNoteProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ text }) => ({
    label: text.trim().length > 0 ? text : 'Sticky note',
    role: 'text',
    actions: ['select', 'edit'],
  }),
  prepare: (props) => {
    const {
      width,
      height,
      text,
      fill,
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
      autoFitText = true,
      cornerRadius = 0,
      shadow = true,
      opacity,
      spans,
    } = props;

    const curlDrop = shadow ? Math.min(14.5, Math.max(0, height * 0.14)) : 0;
    const cardHeight = Math.max(1, height - curlDrop);
    const cardContour = buildRoundedRectContour(width, cardHeight, cornerRadius);
    const draw: DrawInstruction[] = [];

    if (shadow && curlDrop > 0) {
      draw.push(...buildPaperCurlShadowDraws(width, height, curlDrop));
    }

    draw.push({
      kind: 'shape',
      contours: [cardContour],
      fillRule: 'nonzero',
      fill,
    });

    const padX = Math.min(20, Math.max(4, Math.floor(width * 0.09)));
    const padY = Math.min(20, Math.max(4, Math.floor(cardHeight * 0.09)));
    const baseTextWidth = Math.max(1, width - padX * 2);
    const indentPx = Math.min(Math.max(0, indentLevel) * INDENT_STEP_DP, Math.max(0, baseTextWidth - 24));
    const textWidth = Math.max(1, baseTextWidth - indentPx);
    const textBoxHeight = Math.max(1, cardHeight - padY * 2);
    const effectiveFontSize = autoFitText && text.length > 0
      ? computeAutoFitFontSize(text, textWidth, textBoxHeight, {
        baseSize: fontSize,
        minSize: 8,
        lineHeight: 1.38,
        padding: 0,
      })
      : fontSize;
    const lineHeight = Math.max(1, Math.round(effectiveFontSize * 1.38));
    const verticalOffset = computeVerticalTextOffset(textBoxHeight, text, textWidth, effectiveFontSize, lineHeight, vAlign);
    const effectiveSpans = mergeBaseTextSpans(text.length, { italic, underline, strikethrough }, spans);

    draw.push({
      kind: 'text',
      at: [padX + indentPx, padY + verticalOffset],
      text,
      color: textColor,
      size: effectiveFontSize,
      paragraph: {
        width: textWidth,
        height: Math.max(1, textBoxHeight - verticalOffset),
        align,
        lineHeight,
        fontWeight,
        ...(fontFamily ? { fontFamilies: [fontFamily] } : {}),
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
