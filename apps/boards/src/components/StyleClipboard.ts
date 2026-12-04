import {
  isJsonObject,
  type BuiltinConnectorRoute, type ElementRecord, type JsonObject,
} from '@canvexa/core';
import { BOARD_ELEMENT_TYPES } from '../elements';

export type StyleSourceKind = 'sticky' | 'shape' | 'textbox' | 'connector';

export interface CopiedElementStyle {
  readonly sourceType: StyleSourceKind;
  readonly fill?: string;
  readonly gradientFill?: JsonObject | null;
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
  readonly strokeStyle?: string;
  readonly strokeDash?: readonly number[];
  readonly cornerRadius?: number;
  readonly shadow?: boolean;
  readonly opacity?: number;
  readonly textColor?: string;
  readonly fontSize?: number;
  readonly fontFamily?: string;
  readonly fontWeight?: number;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly vAlign?: 'top' | 'middle' | 'bottom';
  readonly backgroundColor?: string;
  readonly connectorRoute?: BuiltinConnectorRoute;
  readonly connectorStyle?: JsonObject;
}

function readProps(record: ElementRecord): JsonObject {
  return isJsonObject(record.props) ? record.props : {};
}

function readAlign(value: unknown): 'left' | 'center' | 'right' | undefined {
  return value === 'left' || value === 'center' || value === 'right' ? value : undefined;
}

function readVAlign(value: unknown): 'top' | 'middle' | 'bottom' | undefined {
  return value === 'top' || value === 'middle' || value === 'bottom' ? value : undefined;
}

function readNumberArray(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const nums = value.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  return nums.length === value.length ? nums : undefined;
}

/** Extracts visual style properties from a single selected element for Copy Style / Save as Insert Style. */
export function extractElementStyle(record: ElementRecord | undefined): CopiedElementStyle | null {
  if (!record) return null;
  const props = readProps(record);

  if (record.type === BOARD_ELEMENT_TYPES.sticky) {
    return {
      sourceType: 'sticky',
      fill: typeof props.fill === 'string' ? props.fill : undefined,
      shadow: typeof props.shadow === 'boolean' ? props.shadow : undefined,
      textColor: typeof props.textColor === 'string' ? props.textColor : undefined,
      fontSize: typeof props.fontSize === 'number' ? props.fontSize : undefined,
      fontFamily: typeof props.fontFamily === 'string' ? props.fontFamily : undefined,
      fontWeight: typeof props.fontWeight === 'number' ? props.fontWeight : undefined,
      italic: typeof props.italic === 'boolean' ? props.italic : undefined,
      underline: typeof props.underline === 'boolean' ? props.underline : undefined,
      strikethrough: typeof props.strikethrough === 'boolean' ? props.strikethrough : undefined,
      align: readAlign(props.align),
      vAlign: readVAlign(props.vAlign),
    };
  }

  if (record.type === BOARD_ELEMENT_TYPES.shape) {
    return {
      sourceType: 'shape',
      fill: typeof props.fill === 'string' ? props.fill : undefined,
      gradientFill: isJsonObject(props.gradientFill) ? props.gradientFill : null,
      strokeColor: typeof props.strokeColor === 'string' ? props.strokeColor : undefined,
      strokeWidth: typeof props.strokeWidth === 'number' ? props.strokeWidth : undefined,
      strokeStyle: typeof props.strokeStyle === 'string' ? props.strokeStyle : undefined,
      strokeDash: readNumberArray(props.strokeDash),
      cornerRadius: typeof props.cornerRadius === 'number' ? props.cornerRadius : undefined,
      shadow: typeof props.shadow === 'boolean' ? props.shadow : undefined,
      opacity: typeof props.opacity === 'number' ? props.opacity : undefined,
      textColor: typeof props.textColor === 'string' ? props.textColor : undefined,
      fontSize: typeof props.fontSize === 'number' ? props.fontSize : undefined,
      fontFamily: typeof props.fontFamily === 'string' ? props.fontFamily : undefined,
      fontWeight: typeof props.fontWeight === 'number' ? props.fontWeight : undefined,
      italic: typeof props.italic === 'boolean' ? props.italic : undefined,
      underline: typeof props.underline === 'boolean' ? props.underline : undefined,
      strikethrough: typeof props.strikethrough === 'boolean' ? props.strikethrough : undefined,
      align: readAlign(props.align),
      vAlign: readVAlign(props.vAlign),
    };
  }

  if (record.type === BOARD_ELEMENT_TYPES.textbox) {
    return {
      sourceType: 'textbox',
      textColor: typeof props.textColor === 'string' ? props.textColor : undefined,
      fontSize: typeof props.fontSize === 'number' ? props.fontSize : undefined,
      fontFamily: typeof props.fontFamily === 'string' ? props.fontFamily : undefined,
      fontWeight: typeof props.fontWeight === 'number' ? props.fontWeight : undefined,
      italic: typeof props.italic === 'boolean' ? props.italic : undefined,
      underline: typeof props.underline === 'boolean' ? props.underline : undefined,
      strikethrough: typeof props.strikethrough === 'boolean' ? props.strikethrough : undefined,
      align: readAlign(props.align),
      vAlign: readVAlign(props.vAlign),
      backgroundColor: typeof props.backgroundColor === 'string' ? props.backgroundColor : undefined,
    };
  }

  if (record.type === 'connector') {
    const route = props.route === 'straight' || props.route === 'bezier' || props.route === 'smoothstep'
      ? props.route
      : undefined;
    const styleObj = isJsonObject(props.style) ? props.style : {};
    return {
      sourceType: 'connector',
      strokeColor: typeof styleObj.color === 'string' ? styleObj.color : undefined,
      strokeWidth: typeof styleObj.width === 'number' ? styleObj.width : undefined,
      strokeDash: readNumberArray(styleObj.dash),
      connectorRoute: route,
      connectorStyle: styleObj,
    };
  }

  return null;
}

/** Builds a clean props patch applying a copied style onto any compatible target element. */
export function buildStylePatchForRecord(
  record: ElementRecord,
  style: CopiedElementStyle,
): Record<string, unknown> | null {
  const current = readProps(record);

  if (record.type === BOARD_ELEMENT_TYPES.sticky) {
    const patch: Record<string, unknown> = {};
    if (style.fill && style.fill.startsWith('#')) patch.fill = style.fill;
    if (style.shadow !== undefined) patch.shadow = style.shadow;
    if (style.textColor) patch.textColor = style.textColor;
    if (style.fontSize !== undefined) patch.fontSize = style.fontSize;
    if (style.fontFamily !== undefined) patch.fontFamily = style.fontFamily;
    if (style.fontWeight !== undefined) patch.fontWeight = style.fontWeight;
    if (style.italic !== undefined) patch.italic = style.italic;
    if (style.underline !== undefined) patch.underline = style.underline;
    if (style.strikethrough !== undefined) patch.strikethrough = style.strikethrough;
    if (style.align !== undefined) patch.align = style.align;
    if (style.vAlign !== undefined) patch.vAlign = style.vAlign;
    return Object.keys(patch).length > 0 ? { ...current, ...patch } : null;
  }

  if (record.type === BOARD_ELEMENT_TYPES.shape) {
    const next: Record<string, unknown> = { ...current };
    let changed = false;
    if (style.fill !== undefined) { next.fill = style.fill; changed = true; }
    if (style.gradientFill === null) {
      delete next.gradientFill;
      changed = true;
    } else if (style.gradientFill !== undefined) {
      next.gradientFill = style.gradientFill;
      changed = true;
    }
    if (style.strokeColor !== undefined) { next.strokeColor = style.strokeColor; changed = true; }
    if (style.strokeWidth !== undefined) { next.strokeWidth = style.strokeWidth; changed = true; }
    if (style.strokeStyle !== undefined) { next.strokeStyle = style.strokeStyle; changed = true; }
    if (style.strokeDash !== undefined) { next.strokeDash = style.strokeDash; changed = true; }
    if (style.cornerRadius !== undefined) { next.cornerRadius = style.cornerRadius; changed = true; }
    if (style.shadow !== undefined) { next.shadow = style.shadow; changed = true; }
    if (style.opacity !== undefined) { next.opacity = style.opacity; changed = true; }
    if (style.textColor !== undefined) { next.textColor = style.textColor; changed = true; }
    if (style.fontSize !== undefined) { next.fontSize = style.fontSize; changed = true; }
    if (style.fontFamily !== undefined) { next.fontFamily = style.fontFamily; changed = true; }
    if (style.fontWeight !== undefined) { next.fontWeight = style.fontWeight; changed = true; }
    if (style.italic !== undefined) { next.italic = style.italic; changed = true; }
    if (style.underline !== undefined) { next.underline = style.underline; changed = true; }
    if (style.strikethrough !== undefined) { next.strikethrough = style.strikethrough; changed = true; }
    if (style.align !== undefined) { next.align = style.align; changed = true; }
    if (style.vAlign !== undefined) { next.vAlign = style.vAlign; changed = true; }
    return changed ? next : null;
  }

  if (record.type === BOARD_ELEMENT_TYPES.textbox) {
    const patch: Record<string, unknown> = {};
    if (style.textColor !== undefined) patch.textColor = style.textColor;
    if (style.fontSize !== undefined) patch.fontSize = style.fontSize;
    if (style.fontFamily !== undefined) patch.fontFamily = style.fontFamily;
    if (style.fontWeight !== undefined) patch.fontWeight = style.fontWeight;
    if (style.italic !== undefined) patch.italic = style.italic;
    if (style.underline !== undefined) patch.underline = style.underline;
    if (style.strikethrough !== undefined) patch.strikethrough = style.strikethrough;
    if (style.align !== undefined) patch.align = style.align;
    if (style.vAlign !== undefined) patch.vAlign = style.vAlign;
    if (style.backgroundColor !== undefined) patch.backgroundColor = style.backgroundColor;
    return Object.keys(patch).length > 0 ? { ...current, ...patch } : null;
  }

  if (record.type === 'connector') {
    const curStyle = isJsonObject(current.style) ? { ...current.style } : {};
    const nextStyle: Record<string, unknown> = { ...curStyle };
    let changed = false;
    if (style.connectorStyle) {
      Object.assign(nextStyle, style.connectorStyle);
      changed = true;
    } else {
      if (style.strokeColor) { nextStyle.color = style.strokeColor; changed = true; }
      if (style.strokeWidth !== undefined) { nextStyle.width = style.strokeWidth; changed = true; }
      if (style.strokeDash !== undefined) { nextStyle.dash = style.strokeDash; changed = true; }
    }
    const next: Record<string, unknown> = { ...current, style: nextStyle };
    if (style.connectorRoute) {
      next.route = style.connectorRoute;
      changed = true;
    }
    return changed ? next : null;
  }

  return null;
}

/** Toggles bulleted (`• `) or numbered (`1. `) prefixes on every non-empty line of text. */
export function toggleListPrefix(text: string, mode: 'bullet' | 'number'): string {
  const lines = text.split('\n');
  const isBullet = (line: string) => /^•\s+/.test(line);
  const isNumber = (line: string) => /^\d+\.\s+/.test(line);
  const stripPrefix = (line: string) => line.replace(/^(?:•|\d+\.)\s+/, '');

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) {
    return mode === 'bullet' ? '• ' : '1. ';
  }

  const allAlreadyTarget = nonEmpty.every((l) => (mode === 'bullet' ? isBullet(l) : isNumber(l)));
  if (allAlreadyTarget) {
    return lines.map(stripPrefix).join('\n');
  }

  let index = 1;
  return lines
    .map((line) => {
      if (line.trim().length === 0) return line;
      const clean = stripPrefix(line);
      if (mode === 'bullet') return `• ${clean}`;
      const numbered = `${index}. ${clean}`;
      index += 1;
      return numbered;
    })
    .join('\n');
}
