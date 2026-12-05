import type {
  DrawInstruction,
  JsonValue,
  PortDefinition,
  ShapeContour,
  TextSpan,
  TextSpanStyle,
} from '@canvexa/core';

export type BoardTextAlign = 'left' | 'center' | 'right' | 'justify';
export type BoardTextVerticalAlign = 'top' | 'middle' | 'bottom';
export type BoardStrokeStyle = 'none' | 'solid' | 'dotted' | 'dashed';
export const INDENT_STEP_DP = 16;

export type BoardShapeGradientStop = {
  readonly offset: number;
  readonly color: string;
};

export type BoardShapeGradient =
  | {
    readonly kind: 'linear';
    readonly from: readonly [number, number];
    readonly to: readonly [number, number];
    readonly stops: readonly BoardShapeGradientStop[];
    readonly matrix?: readonly [number, number, number, number, number, number];
  }
  | {
    readonly kind: 'radial';
    readonly center: readonly [number, number];
    readonly radius: number;
    readonly stops: readonly BoardShapeGradientStop[];
    readonly matrix?: readonly [number, number, number, number, number, number];
  };

export const BOARD_ELEMENT_TYPES = {
  sticky: 'boards.sticky',
  shape: 'boards.shape',
  textbox: 'boards.textbox',
  linkCard: 'boards.link-card',
  fileCard: 'boards.file-card',
  table: 'boards.table',
} as const;

const ASSET_ID_RE = /^[a-zA-Z0-9_.-]{1,96}$/;

export function isValidAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_RE.test(value);
}

export function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

const HEX_COLOR_RE = /^#(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

export function isPositiveDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100_000;
}

export function isValidFontSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 6 && value <= 512;
}

export function isValidOpacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isValidCornerRadius(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000;
}

export function isBoardTextAlign(value: unknown): value is BoardTextAlign {
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify';
}

export function isBoardTextVerticalAlign(value: unknown): value is BoardTextVerticalAlign {
  return value === 'top' || value === 'middle' || value === 'bottom';
}

export function isBoardStrokeStyle(value: unknown): value is BoardStrokeStyle {
  return value === 'none' || value === 'solid' || value === 'dotted' || value === 'dashed';
}

export function isValidFontFamily(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length >= 1 && value.length <= 128;
}

export function isValidTextString(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096;
}

export function isValidDashArray(value: unknown): value is readonly number[] {
  return Array.isArray(value)
    && value.length <= 32
    && value.every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0.01 && item <= 100_000);
}

export function isValidFontWeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 900;
}

export function isValidIndentLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4;
}

export function isOptionalTextSpans(value: JsonValue | undefined): value is readonly TextSpan[] | undefined {
  return value === undefined || Array.isArray(value);
}

function isPointTuple(value: unknown): value is readonly [number, number] {
  return Array.isArray(value)
    && value.length === 2
    && typeof value[0] === 'number'
    && Number.isFinite(value[0])
    && typeof value[1] === 'number'
    && Number.isFinite(value[1]);
}

export function isValidShapeGradient(value: unknown): value is BoardShapeGradient {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.stops) || candidate.stops.length < 2 || candidate.stops.length > 16) return false;
  let prev = -1;
  for (const stop of candidate.stops) {
    if (typeof stop !== 'object' || stop === null || Array.isArray(stop)) return false;
    const entry = stop as Record<string, unknown>;
    if (
      typeof entry.offset !== 'number'
      || !Number.isFinite(entry.offset)
      || entry.offset < 0
      || entry.offset > 1
      || entry.offset <= prev
      || !isHexColor(entry.color)
    ) {
      return false;
    }
    prev = entry.offset;
  }
  if (candidate.kind === 'linear') {
    if (!isPointTuple(candidate.from) || !isPointTuple(candidate.to)) return false;
    return candidate.from[0] !== candidate.to[0] || candidate.from[1] !== candidate.to[1];
  }
  if (candidate.kind === 'radial') {
    return isPointTuple(candidate.center) && isPositiveDimension(candidate.radius);
  }
  return false;
}

/** Four cardinal connection ports placed at the midpoints of the element's bounding box. */
export function createCardinalPorts(width: number, height: number): readonly PortDefinition[] {
  const cx = width / 2;
  const cy = height / 2;
  return [
    { id: 'top', position: [cx, 0], normal: [0, -1], direction: 'both' },
    { id: 'right', position: [width, cy], normal: [1, 0], direction: 'both' },
    { id: 'bottom', position: [cx, height], normal: [0, 1], direction: 'both' },
    { id: 'left', position: [0, cy], normal: [-1, 0], direction: 'both' },
  ];
}

/** Translates a vector contour by (dx, dy) in local coordinates. */
export function translateContour(contour: ShapeContour, dx: number, dy: number): ShapeContour {
  return {
    from: [contour.from[0] + dx, contour.from[1] + dy],
    closed: contour.closed,
    segments: contour.segments.map((segment) => {
      if (segment.kind === 'line') {
        return { kind: 'line', to: [segment.to[0] + dx, segment.to[1] + dy] };
      }
      if (segment.kind === 'quad') {
        return {
          kind: 'quad',
          control: [segment.control[0] + dx, segment.control[1] + dy],
          to: [segment.to[0] + dx, segment.to[1] + dy],
        };
      }
      return {
        kind: 'cubic',
        control1: [segment.control1[0] + dx, segment.control1[1] + dy],
        control2: [segment.control2[0] + dx, segment.control2[1] + dy],
        to: [segment.to[0] + dx, segment.to[1] + dy],
      };
    }),
  };
}

/**
 * Pure-vector layered soft shadow instructions (ambient + key) constrained inside [0, 0, width, height].
 * Avoids offscreen blur effects so elements stay fast on mobile GPUs and export cleanly to SVG.
 */
export function buildSoftShadowDraws(contours: readonly ShapeContour[], dropY: number): DrawInstruction[] {
  const halfDrop = dropY * 0.5;
  return [
    {
      kind: 'shape',
      contours: contours.map((contour) => translateContour(contour, 0, dropY)),
      fillRule: 'nonzero',
      fill: '#0F172A0E',
    },
    {
      kind: 'shape',
      contours: contours.map((contour) => translateContour(contour, 0, halfDrop)),
      fillRule: 'nonzero',
      fill: '#0F172A18',
    },
  ];
}

/**
 * Arched bottom paper-curl shadow for sticky notes.
 * Soft corner lift (14.5dp at corners -> 7.0dp at quarter-width -> 1.5dp center contact),
 * staying strictly inside [0, 0, width, height] with zero offscreen blur passes.
 */
export function buildPaperCurlShadowDraws(width: number, height: number, curlDrop?: number): DrawInstruction[] {
  const drop = curlDrop ?? Math.min(14.5, Math.max(0, height * 0.14));
  if (drop <= 0 || width <= 2 || height <= 2) return [];
  const cardHeight = Math.max(1, height - drop);
  const topY = Math.max(0, cardHeight - Math.min(8, cardHeight * 0.1));
  const scale = drop / 14.5;
  const centerDrop = Math.min(drop, 1.5 * scale);
  const quarterDrop = Math.min(drop, 7.0 * scale);
  const outerCtrlDrop = Math.max(centerDrop, 2 * quarterDrop - 0.5 * (drop + centerDrop));
  const outerInset = Math.min(2, width * 0.01);

  const outerArch: ShapeContour = {
    from: [outerInset, topY],
    closed: true,
    segments: [
      { kind: 'line', to: [outerInset, cardHeight + drop] },
      { kind: 'quad', control: [width * 0.25, cardHeight + outerCtrlDrop], to: [width * 0.5, cardHeight + centerDrop] },
      { kind: 'quad', control: [width * 0.75, cardHeight + outerCtrlDrop], to: [width - outerInset, cardHeight + drop] },
      { kind: 'line', to: [width - outerInset, topY] },
    ],
  };

  const midDrop = drop * 0.72;
  const midQuarterDrop = quarterDrop * 0.72;
  const midCtrlDrop = Math.max(centerDrop, 2 * midQuarterDrop - 0.5 * (midDrop + centerDrop));
  const innerInset = Math.min(4, width * 0.02);
  const innerArch: ShapeContour = {
    from: [innerInset, topY],
    closed: true,
    segments: [
      { kind: 'line', to: [innerInset, cardHeight + midDrop] },
      { kind: 'quad', control: [width * 0.25, cardHeight + midCtrlDrop], to: [width * 0.5, cardHeight + centerDrop] },
      { kind: 'quad', control: [width * 0.75, cardHeight + midCtrlDrop], to: [width - innerInset, cardHeight + midDrop] },
      { kind: 'line', to: [width - innerInset, topY] },
    ],
  };

  const contactTop = Math.max(0, cardHeight - Math.min(2, cardHeight * 0.04));
  const contactBottom = Math.min(height, cardHeight + centerDrop);
  const contactContour: ShapeContour = {
    from: [outerInset, contactTop],
    closed: true,
    segments: [
      { kind: 'line', to: [width - outerInset, contactTop] },
      { kind: 'line', to: [width - outerInset, contactBottom] },
      { kind: 'line', to: [outerInset, contactBottom] },
    ],
  };

  return [
    { kind: 'shape', contours: [outerArch], fillRule: 'nonzero', fill: '#0F172A12' },
    { kind: 'shape', contours: [innerArch], fillRule: 'nonzero', fill: '#0F172A17' },
    { kind: 'shape', contours: [contactContour], fillRule: 'nonzero', fill: '#0F172A24' },
  ];
}

/** Deterministic wrapped line estimator supporting explicit newlines and CJK/Latin widths. */
export function estimateWrappedLineCount(text: string, maxWidth: number, fontSize: number): number {
  if (text.length === 0) return 1;
  const safeWidth = Math.max(fontSize, maxWidth);
  const paragraphs = text.split('\n');
  let totalLines = 0;

  for (const para of paragraphs) {
    if (para.length === 0) {
      totalLines += 1;
      continue;
    }
    let lineWidth = 0;
    let linesInPara = 1;
    for (let i = 0; i < para.length; i += 1) {
      const code = para.charCodeAt(i);
      const charWidth = code >= 0x2E80 ? fontSize * 1.02 : fontSize * 0.56;
      if (lineWidth + charWidth > safeWidth && lineWidth > 0) {
        linesInPara += 1;
        lineWidth = charWidth;
      } else {
        lineWidth += charWidth;
      }
    }
    totalLines += linesInPara;
  }

  return Math.max(1, totalLines);
}

/** Computes vertical top offset inside a text box for top / middle / bottom alignment. */
export function computeVerticalTextOffset(
  boxHeight: number,
  text: string,
  maxWidth: number,
  fontSize: number,
  lineHeight: number,
  vAlign: BoardTextVerticalAlign,
): number {
  if (vAlign === 'top' || boxHeight <= 1) return 0;
  const lines = estimateWrappedLineCount(text, maxWidth, fontSize);
  const contentHeight = Math.min(boxHeight, lines * lineHeight);
  if (vAlign === 'middle') {
    return Math.max(0, Math.floor((boxHeight - contentHeight) / 2));
  }
  return Math.max(0, Math.floor(boxHeight - contentHeight));
}

/** Merges base italic/underline/strikethrough styles across text while preserving explicit span overrides. */
export function mergeBaseTextSpans(
  textLength: number,
  base: { readonly italic?: boolean; readonly underline?: boolean; readonly strikethrough?: boolean },
  spans?: readonly TextSpan[],
): readonly TextSpan[] | undefined {
  const baseStyle: TextSpanStyle = {
    ...(base.italic ? { fontSlant: 'italic' as const } : {}),
    ...(base.underline
      ? { decoration: 'underline' as const }
      : base.strikethrough
        ? { decoration: 'line-through' as const }
        : {}),
  };
  const hasBase = Object.keys(baseStyle).length > 0;
  if (!hasBase) {
    return spans && spans.length > 0 ? spans : undefined;
  }
  if (textLength <= 0) return undefined;
  if (!spans || spans.length === 0) {
    return [{ start: 0, end: textLength, style: baseStyle }];
  }
  const merged: TextSpan[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      merged.push({ start: cursor, end: span.start, style: baseStyle });
    }
    merged.push({
      start: span.start,
      end: span.end,
      style: { ...baseStyle, ...span.style },
    });
    cursor = span.end;
  }
  if (cursor < textLength) {
    merged.push({ start: cursor, end: textLength, style: baseStyle });
  }
  return merged;
}

/** @deprecated Prefer mergeBaseTextSpans. Preserved for backwards compatibility. */
export function mergeItalicSpans(textLength: number, spans?: readonly TextSpan[]): readonly TextSpan[] {
  return mergeBaseTextSpans(textLength, { italic: true }, spans) ?? [];
}
