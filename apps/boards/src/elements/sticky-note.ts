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
  buildSoftShadowDraws,
  createCardinalPorts,
  isBoardTextAlign,
  isHexColor,
  isOptionalTextSpans,
  isPositiveDimension,
  isValidCornerRadius,
  isValidFontSize,
  isValidOpacity,
  isValidTextString,
  type BoardTextAlign,
} from './shared';

export interface StickyColorPreset {
  readonly id: string;
  readonly name: string;
  readonly fill: string;
  readonly text: string;
}

export const STICKY_COLORS: readonly StickyColorPreset[] = Object.freeze([
  { id: 'butter', name: 'Butter', fill: '#FEF3C7', text: '#451A03' },
  { id: 'mint', name: 'Mint', fill: '#D1FAE5', text: '#064E3B' },
  { id: 'sky', name: 'Sky', fill: '#DBEAFE', text: '#1E3A8A' },
  { id: 'blush', name: 'Blush', fill: '#FCE7F3', text: '#831843' },
  { id: 'lavender', name: 'Lavender', fill: '#EDE9FE', text: '#4C1D95' },
  { id: 'apricot', name: 'Apricot', fill: '#FFEDD5', text: '#7C2D12' },
  { id: 'sage', name: 'Sage', fill: '#ECFCCB', text: '#365314' },
  { id: 'cloud', name: 'Cloud', fill: '#F1F5F9', text: '#0F172A' },
]);

export type StickyNoteProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly fill: string;
  readonly textColor: string;
  readonly fontSize: number;
  readonly align: BoardTextAlign;
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly spans?: readonly TextSpan[];
};

const DEFAULT_STICKY_COLOR = STICKY_COLORS[0];

const STICKY_DEFAULTS: StickyNoteProps = {
  width: 220,
  height: 220,
  text: '',
  fill: DEFAULT_STICKY_COLOR.fill,
  textColor: DEFAULT_STICKY_COLOR.text,
  fontSize: 18,
  align: 'left',
  cornerRadius: 12,
  shadow: true,
};

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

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
    && isBoardTextAlign(value.align)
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
    const { width, height, text, fill, textColor, fontSize, align, cornerRadius = 12, shadow = true, opacity, spans } = props;
    const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.12)) : 0;
    const cardHeight = Math.max(1, height - shadowDrop);
    const cardContour = buildRoundedRectContour(width, cardHeight, cornerRadius);
    const draw: DrawInstruction[] = [];

    if (shadow && shadowDrop > 0) {
      draw.push(...buildSoftShadowDraws([cardContour], shadowDrop));
    }

    draw.push({
      kind: 'shape',
      contours: [cardContour],
      fillRule: 'nonzero',
      fill,
      stroke: { color: '#0F172A18', width: 1, alignment: 'inside', join: 'round', cap: 'round' },
    });

    const padX = Math.min(20, Math.max(4, Math.floor(width * 0.09)));
    const padY = Math.min(20, Math.max(4, Math.floor(cardHeight * 0.09)));
    const textWidth = Math.max(1, width - padX * 2);
    const textHeight = Math.max(1, cardHeight - padY * 2);
    const lineHeight = Math.max(1, Math.round(fontSize * 1.38));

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
        lineHeight,
        fontWeight: 500,
      },
      ...(spans && spans.length > 0 ? { spans } : {}),
    });

    return {
      bounds: [0, 0, width, height],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
