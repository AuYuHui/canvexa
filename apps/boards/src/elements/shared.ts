import type { DrawInstruction, JsonValue, PortDefinition, ShapeContour, TextSpan } from '@canvexa/core';

export type BoardTextAlign = 'left' | 'center' | 'right';

export const BOARD_ELEMENT_TYPES = {
  sticky: 'boards.sticky',
  shape: 'boards.shape',
  textbox: 'boards.textbox',
  linkCard: 'boards.link-card',
  fileCard: 'boards.file-card',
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
  return value === 'left' || value === 'center' || value === 'right';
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

export function isOptionalTextSpans(value: JsonValue | undefined): value is readonly TextSpan[] | undefined {
  return value === undefined || Array.isArray(value);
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

/** Merges base italic slant across the entire text while preserving explicit span styling. */
export function mergeItalicSpans(textLength: number, spans?: readonly TextSpan[]): readonly TextSpan[] {
  if (textLength <= 0) return [];
  if (!spans || spans.length === 0) {
    return [{ start: 0, end: textLength, style: { fontSlant: 'italic' } }];
  }
  const merged: TextSpan[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      merged.push({ start: cursor, end: span.start, style: { fontSlant: 'italic' } });
    }
    merged.push({
      start: span.start,
      end: span.end,
      style: { fontSlant: 'italic', ...span.style },
    });
    cursor = span.end;
  }
  if (cursor < textLength) {
    merged.push({ start: cursor, end: textLength, style: { fontSlant: 'italic' } });
  }
  return merged;
}
