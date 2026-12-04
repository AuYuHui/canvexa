import type { CanvasEngine } from './engine.js';
import type { ExtensionCommandDefinition } from './extensions.js';
import type { Commit, JsonObject, JsonValue, TextSpan, TextSpanStyle } from './types.js';
import { check, color, id, integer, isJsonObject, isObject } from './validation.js';

const MAX_SPANS = 128;
const empty: readonly TextSpan[] = Object.freeze([]);

export interface TextSpanRange {
  readonly start: number;
  readonly end: number;
}

export type TextSpanRangeInput = TextSpanRange | readonly [start: number, end: number];

export interface TextSpanFormatPatch {
  readonly color?: string | null;
  readonly size?: number | null;
  readonly fontSize?: number | null;
  readonly fontFamilies?: readonly string[] | null;
  readonly fontFamily?: string | null;
  readonly fontWeight?: number | null;
  readonly bold?: boolean | null;
  readonly fontSlant?: 'normal' | 'italic' | null;
  readonly fontStyle?: 'normal' | 'italic' | null;
  readonly italic?: boolean | null;
  readonly decoration?: 'none' | 'underline' | 'line-through' | null;
  readonly underline?: boolean | null;
}

export interface RichTextFormatOptions {
  readonly label?: string;
  readonly textProperty?: string;
  readonly textSpansProperty?: string;
}

export type RichTextFormatCommandArgs = JsonObject & {
  readonly elementId: string;
  readonly start: number;
  readonly end: number;
  readonly patch: JsonValue;
  readonly textProperty?: string;
  readonly textSpansProperty?: string;
};

export function normalizeFontFamilies(value: unknown, message: string): readonly string[] | undefined {
  if (value === undefined) return undefined;
  check(Array.isArray(value) && value.length >= 1 && value.length <= 8 && value.every((family: unknown) =>
    typeof family === 'string' && family.trim() === family && family.length >= 1 && family.length <= 128),
  'INVALID_DEFINITION', message);
  return Object.freeze([...value]);
}

export function normalizeFontWeight(value: unknown, message: string): number | undefined {
  if (value === undefined) return undefined;
  check(typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 900, 'INVALID_DEFINITION', message);
  return value;
}

function textBoundary(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1), after = text.charCodeAt(offset);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

function normalizeSpanStyle(value: unknown): TextSpanStyle {
  check(isObject(value), 'INVALID_TEXT_SPANS', 'Expected a text span style');
  const { color: foreground, size, fontFamilies, fontWeight, fontSlant, decoration } = value;
  const families = normalizeFontFamilies(fontFamilies, 'Invalid span font families');
  const weight = normalizeFontWeight(fontWeight, 'Invalid span font weight');
  check(size === undefined || (typeof size === 'number' && size >= 1 && size <= 1024), 'INVALID_TEXT_SPANS', 'Invalid span font size');
  check(fontSlant === undefined || fontSlant === 'normal' || fontSlant === 'italic', 'INVALID_TEXT_SPANS', 'Invalid span font slant');
  check(decoration === undefined || decoration === 'none' || decoration === 'underline' || decoration === 'line-through',
    'INVALID_TEXT_SPANS', 'Invalid span decoration');
  return Object.freeze({
    ...(foreground === undefined ? {} : { color: color(foreground) }),
    ...(size === undefined ? {} : { size }),
    ...(families === undefined ? {} : { fontFamilies: families }),
    ...(weight === undefined ? {} : { fontWeight: weight }),
    ...(fontSlant === undefined ? {} : { fontSlant }),
    ...(decoration === undefined ? {} : { decoration }),
  });
}

export function normalizeTextSpans(value: unknown, text: string): readonly TextSpan[] {
  if (value === undefined) return empty;
  check(Array.isArray(value) && value.length <= MAX_SPANS, 'INVALID_TEXT_SPANS', 'Too many text spans');
  let previousEnd = 0;
  return Object.freeze(value.map((span: unknown): TextSpan => {
    check(isObject(span), 'INVALID_TEXT_SPANS', 'Expected a text span');
    const { start, end, style } = span;
    integer(start, 0, 'span start');
    integer(end, 1, 'span end');
    check(start >= previousEnd && start < end && end <= text.length && textBoundary(text, start) && textBoundary(text, end),
      'INVALID_TEXT_SPANS', 'Text spans must be ordered, disjoint, and aligned to character boundaries');
    previousEnd = end;
    return Object.freeze({ start, end, style: normalizeSpanStyle(style) });
  }));
}

export function updateTextSpans(before: string, after: string, spans: readonly TextSpan[],
  [selectionStart, selectionEnd]: readonly [number, number]): readonly TextSpan[] {
  if (before === after || !spans.length) return spans;
  const shared = Math.min(before.length, after.length);
  let prefix = 0, suffix = 0;
  while (prefix < shared && before[prefix] === after[prefix]) prefix += 1;
  while (suffix < shared && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix += 1;
  const shift = after.length - before.length;
  const preferred = selectionStart === selectionEnd ? selectionStart + Math.min(shift, 0) : selectionStart;
  let start = Math.min(prefix, Math.max(shared - suffix, preferred));
  while (!textBoundary(before, start) || !textBoundary(after, start)) start -= 1;
  suffix = Math.min(suffix, shared - start);
  while (!textBoundary(before, before.length - suffix) || !textBoundary(after, after.length - suffix)) suffix -= 1;
  const oldEnd = before.length - suffix, newEnd = after.length - suffix;
  const inherited = start === oldEnd
    ? spans.find((span) => (span.start < start && start <= span.end) || (start === 0 && span.start === 0))?.style
    : spans.find((span) => span.start <= start && start < span.end)?.style;
  const result: TextSpan[] = [];
  const append = (start: number, end: number, style: TextSpanStyle) => {
    if (start >= end) return;
    const last = result[result.length - 1];
    if (last?.end === start && (last.style === style || JSON.stringify(last.style) === JSON.stringify(style))) {
      result[result.length - 1] = Object.freeze({ start: last.start, end, style });
    } else {
      result.push(Object.freeze({ start, end, style }));
    }
  };
  for (const span of spans) append(span.start, Math.min(span.end, start), span.style);
  if (inherited) append(start, newEnd, inherited);
  for (const span of spans) append(Math.max(span.start, oldEnd) + shift, span.end + shift, span.style);
  return Object.freeze(result);
}

interface NormalizedFormatPatch {
  readonly color?: string | null;
  readonly size?: number | null;
  readonly fontFamilies?: readonly string[] | null;
  readonly fontWeight?: number | null;
  readonly fontSlant?: 'normal' | 'italic' | null;
  readonly decoration?: 'none' | 'underline' | 'line-through' | null;
}

const PATCH_KEYS = new Set<string>([
  'color', 'size', 'fontSize', 'fontFamilies', 'fontFamily',
  'fontWeight', 'bold', 'fontSlant', 'fontStyle', 'italic', 'decoration', 'underline',
]);

function normalizeRange(range: TextSpanRangeInput, text: string): TextSpanRange {
  let start: unknown;
  let end: unknown;
  if (Array.isArray(range)) {
    check(range.length === 2, 'INVALID_TEXT_RANGE', 'Expected a [start, end] text range');
    [start, end] = range;
  } else {
    check(isObject(range), 'INVALID_TEXT_RANGE', 'Expected a text range object');
    start = range.start;
    end = range.end;
  }
  integer(start, 0, 'range start');
  integer(end, 0, 'range end');
  check(start <= end && end <= text.length && textBoundary(text, start) && textBoundary(text, end),
    'INVALID_TEXT_RANGE', 'Text format range must lie within text bounds on character boundaries');
  return Object.freeze({ start, end });
}

function normalizeFormatPatch(patch: unknown): NormalizedFormatPatch {
  check(isObject(patch), 'INVALID_TEXT_SPANS', 'Expected a text span format patch');
  for (const key of Object.keys(patch)) {
    check(PATCH_KEYS.has(key), 'INVALID_TEXT_SPANS', `Unknown text span format key '${key}'`);
  }
  const typed = patch as TextSpanFormatPatch;
  const out: {
    color?: string | null;
    size?: number | null;
    fontFamilies?: readonly string[] | null;
    fontWeight?: number | null;
    fontSlant?: 'normal' | 'italic' | null;
    decoration?: 'none' | 'underline' | 'line-through' | null;
  } = {};

  if (typed.color !== undefined) {
    out.color = typed.color === null ? null : color(typed.color);
  }

  check(!(typed.size !== undefined && typed.fontSize !== undefined), 'INVALID_TEXT_SPANS',
    'Specify either size or fontSize, not both');
  const rawSize = typed.size !== undefined ? typed.size : typed.fontSize;
  if (rawSize !== undefined) {
    if (rawSize === null) {
      out.size = null;
    } else {
      check(typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize >= 1 && rawSize <= 1024,
        'INVALID_TEXT_SPANS', 'Invalid span font size');
      out.size = rawSize;
    }
  }

  check(!(typed.fontFamilies !== undefined && typed.fontFamily !== undefined), 'INVALID_TEXT_SPANS',
    'Specify either fontFamilies or fontFamily, not both');
  if (typed.fontFamilies !== undefined) {
    out.fontFamilies = typed.fontFamilies === null
      ? null : normalizeFontFamilies(typed.fontFamilies, 'Invalid span font families');
  } else if (typed.fontFamily !== undefined) {
    out.fontFamilies = typed.fontFamily === null
      ? null : normalizeFontFamilies([typed.fontFamily], 'Invalid span font family');
  }

  check(!(typed.fontWeight !== undefined && typed.bold !== undefined), 'INVALID_TEXT_SPANS',
    'Specify either fontWeight or bold, not both');
  if (typed.fontWeight !== undefined) {
    out.fontWeight = typed.fontWeight === null
      ? null : normalizeFontWeight(typed.fontWeight, 'Invalid span font weight');
  } else if (typed.bold !== undefined) {
    check(typed.bold === null || typeof typed.bold === 'boolean', 'INVALID_TEXT_SPANS', 'Invalid bold flag');
    out.fontWeight = typed.bold === null ? null : typed.bold ? 700 : 400;
  }

  const slantCount = Number(typed.fontSlant !== undefined) + Number(typed.fontStyle !== undefined) + Number(typed.italic !== undefined);
  check(slantCount <= 1, 'INVALID_TEXT_SPANS', 'Specify only one of fontSlant, fontStyle, or italic');
  if (typed.fontSlant !== undefined || typed.fontStyle !== undefined) {
    const rawSlant = typed.fontSlant !== undefined ? typed.fontSlant : typed.fontStyle;
    check(rawSlant === null || rawSlant === 'normal' || rawSlant === 'italic', 'INVALID_TEXT_SPANS', 'Invalid span font slant');
    out.fontSlant = rawSlant;
  } else if (typed.italic !== undefined) {
    check(typed.italic === null || typeof typed.italic === 'boolean', 'INVALID_TEXT_SPANS', 'Invalid italic flag');
    out.fontSlant = typed.italic === null ? null : typed.italic ? 'italic' : 'normal';
  }

  check(!(typed.decoration !== undefined && typed.underline !== undefined), 'INVALID_TEXT_SPANS',
    'Specify either decoration or underline, not both');
  if (typed.decoration !== undefined) {
    check(typed.decoration === null || typed.decoration === 'none' || typed.decoration === 'underline'
      || typed.decoration === 'line-through', 'INVALID_TEXT_SPANS', 'Invalid span decoration');
    out.decoration = typed.decoration;
  } else if (typed.underline !== undefined) {
    check(typed.underline === null || typeof typed.underline === 'boolean', 'INVALID_TEXT_SPANS', 'Invalid underline flag');
    out.decoration = typed.underline === null ? null : typed.underline ? 'underline' : 'none';
  }

  return out;
}

function mergeSpanStyle(base: TextSpanStyle | undefined, patch: NormalizedFormatPatch): TextSpanStyle | undefined {
  const next: {
    color?: string;
    size?: number;
    fontFamilies?: readonly string[];
    fontWeight?: number;
    fontSlant?: 'normal' | 'italic';
    decoration?: 'none' | 'underline' | 'line-through';
  } = base ? { ...base } : {};

  const applyField = <K extends keyof NormalizedFormatPatch>(key: K) => {
    const value = patch[key];
    if (value === undefined) return;
    if (value === null) delete next[key];
    else (next as Record<string, unknown>)[key] = value;
  };
  applyField('color');
  applyField('size');
  applyField('fontFamilies');
  applyField('fontWeight');
  applyField('fontSlant');
  applyField('decoration');

  return Object.keys(next).length ? normalizeSpanStyle(next) : undefined;
}

function sameSpanStyle(a: TextSpanStyle, b: TextSpanStyle): boolean {
  if (a === b) return true;
  if (a.color !== b.color || a.size !== b.size || a.fontWeight !== b.fontWeight
    || a.fontSlant !== b.fontSlant || a.decoration !== b.decoration) return false;
  if (a.fontFamilies === b.fontFamilies) return true;
  if (!a.fontFamilies || !b.fontFamilies || a.fontFamilies.length !== b.fontFamilies.length) return false;
  return a.fontFamilies.every((family, index) => family === b.fontFamilies![index]);
}

function canonicalizeSpans(segments: readonly { readonly start: number; readonly end: number; readonly style?: TextSpanStyle }[]): readonly TextSpan[] {
  const out: TextSpan[] = [];
  for (const segment of segments) {
    if (!segment.style || segment.start >= segment.end) continue;
    const prev = out[out.length - 1];
    if (prev && prev.end === segment.start && sameSpanStyle(prev.style, segment.style)) {
      out[out.length - 1] = Object.freeze({ start: prev.start, end: segment.end, style: prev.style });
    } else {
      out.push(Object.freeze({ start: segment.start, end: segment.end, style: segment.style }));
    }
  }
  check(out.length <= MAX_SPANS, 'INVALID_TEXT_SPANS', 'Too many text spans');
  return Object.freeze(out);
}

/**
 * Pure deterministic span-range formatting (§2 P1 Text).
 * Splits overlapping spans at range boundaries, applies patch fields (null clears a field),
 * prunes empty styles, and coalesces adjacent spans with identical styles.
 */
export function applyTextSpanFormat(
  text: string,
  spans: readonly TextSpan[] | undefined,
  range: TextSpanRangeInput,
  patch: TextSpanFormatPatch,
): readonly TextSpan[] {
  check(typeof text === 'string', 'INVALID_TEXT_SPANS', 'Expected a text string');
  const existing = normalizeTextSpans(spans, text);
  const { start, end } = normalizeRange(range, text);
  const normalizedPatch = normalizeFormatPatch(patch);
  if (start === end) return existing;

  const points = new Set<number>([start, end]);
  for (const span of existing) {
    points.add(span.start);
    points.add(span.end);
  }
  const ordered = [...points].sort((a, b) => a - b);
  const segments: { readonly start: number; readonly end: number; readonly style?: TextSpanStyle }[] = [];

  for (let i = 0; i < ordered.length - 1; i += 1) {
    const segStart = ordered[i];
    const segEnd = ordered[i + 1];
    if (segStart >= segEnd) continue;
    const active = existing.find((span) => span.start <= segStart && span.end >= segEnd);
    const inTarget = segStart >= start && segEnd <= end;
    const style = inTarget ? mergeSpanStyle(active?.style, normalizedPatch) : active?.style;
    if (style) segments.push({ start: segStart, end: segEnd, style });
  }
  return canonicalizeSpans(segments);
}

/**
 * Pure deterministic span clearing over an optional range (or entire text when range is omitted).
 */
export function clearTextSpanFormat(
  text: string,
  spans: readonly TextSpan[] | undefined,
  range?: TextSpanRangeInput,
): readonly TextSpan[] {
  check(typeof text === 'string', 'INVALID_TEXT_SPANS', 'Expected a text string');
  const existing = normalizeTextSpans(spans, text);
  if (range === undefined) return empty;
  const { start, end } = normalizeRange(range, text);
  if (start === end || !existing.length) return existing;

  const segments: { readonly start: number; readonly end: number; readonly style?: TextSpanStyle }[] = [];
  for (const span of existing) {
    if (span.end <= start || span.start >= end) {
      segments.push(span);
      continue;
    }
    if (span.start < start) segments.push({ start: span.start, end: start, style: span.style });
    if (span.end > end) segments.push({ start: end, end: span.end, style: span.style });
  }
  return canonicalizeSpans(segments);
}

function sameSpanList(a: readonly TextSpan[], b: readonly TextSpan[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].start !== b[i].start || a[i].end !== b[i].end || !sameSpanStyle(a[i].style, b[i].style)) return false;
  }
  return true;
}

/**
 * Applies or clears rich-text span formatting through the Engine Command Dispatcher as one atomic undoable transaction.
 */
export function applyRichTextFormat(
  engine: CanvasEngine,
  elementId: string,
  range: TextSpanRangeInput,
  patch: TextSpanFormatPatch | null,
  options?: RichTextFormatOptions,
): Commit | null {
  id(elementId, 'element ID');
  const record = engine.document.elements[elementId];
  const sceneElement = engine.scene.elements[elementId];
  check(record && sceneElement, 'UNKNOWN_ELEMENT', 'Unknown element ' + elementId);
  check(!sceneElement.locked && !sceneElement.hasLockedDescendant, 'ELEMENT_LOCKED', 'Element cannot be formatted while locked');
  check(sceneElement.status === 'ready' && !sceneElement.hiddenByCollapse, 'UNAVAILABLE_TARGET', 'Element is unavailable for text formatting');
  const textProperty = options?.textProperty ?? 'label';
  const textSpansProperty = options?.textSpansProperty ?? 'spans';
  id(textProperty, 'text property');
  id(textSpansProperty, 'text spans property');
  check(isJsonObject(record.props) && typeof record.props[textProperty] === 'string',
    'UNAVAILABLE_TARGET', 'Element has no editable text property');

  const currentProps = record.props;
  const text = currentProps[textProperty] as string;
  const rawExisting = currentProps[textSpansProperty];
  const currentSpans = normalizeTextSpans(rawExisting, text);
  const nextSpans = patch === null
    ? clearTextSpanFormat(text, currentSpans, range)
    : applyTextSpanFormat(text, currentSpans, range, patch);

  if (sameSpanList(currentSpans, nextSpans) && (nextSpans.length > 0 || rawExisting === undefined)) {
    return null;
  }

  const label = options?.label ?? (patch === null ? 'Clear text formatting' : 'Format text');
  return engine.transaction(label, (tx) => {
    const nextProps: Record<string, JsonValue> = { ...currentProps };
    if (nextSpans.length > 0) {
      nextProps[textSpansProperty] = nextSpans as unknown as JsonValue;
    } else {
      delete nextProps[textSpansProperty];
    }
    tx.setProps(elementId, nextProps);
  });
}

/** Convenience alias for dispatching rich-text selection formatting via Command Dispatcher. */
export const formatTextSelectionCommand = applyRichTextFormat;

/** Creates an ExtensionCommandDefinition that applies/clears rich-text spans via `engine.dispatchCommand`. */
export function createRichTextFormatCommandDefinition(
  key = 'text.format-selection',
): ExtensionCommandDefinition<RichTextFormatCommandArgs> {
  return Object.freeze<ExtensionCommandDefinition<RichTextFormatCommandArgs>>({
    key,
    label: 'Format text',
    schema: (value: JsonValue): value is RichTextFormatCommandArgs =>
      isJsonObject(value)
      && typeof value.elementId === 'string'
      && typeof value.start === 'number'
      && typeof value.end === 'number'
      && (value.patch === null || isJsonObject(value.patch))
      && (value.textProperty === undefined || typeof value.textProperty === 'string')
      && (value.textSpansProperty === undefined || typeof value.textSpansProperty === 'string'),
    execute: (tx, args, ctx) => {
      const record = ctx.document.elements[args.elementId];
      const sceneEl = ctx.scene.elements[args.elementId];
      check(record && sceneEl && sceneEl.status === 'ready' && !sceneEl.hiddenByCollapse,
        'UNAVAILABLE_TARGET', 'Element is unavailable for text formatting');
      const textProperty = typeof args.textProperty === 'string' ? args.textProperty : 'label';
      const textSpansProperty = typeof args.textSpansProperty === 'string' ? args.textSpansProperty : 'spans';
      check(isJsonObject(record.props) && typeof record.props[textProperty] === 'string',
        'UNAVAILABLE_TARGET', 'Element has no editable text property');
      const currentProps = record.props;
      const text = currentProps[textProperty] as string;
      const currentSpans = normalizeTextSpans(currentProps[textSpansProperty], text);
      const nextSpans = args.patch === null
        ? clearTextSpanFormat(text, currentSpans, { start: args.start, end: args.end })
        : applyTextSpanFormat(text, currentSpans, { start: args.start, end: args.end }, args.patch as TextSpanFormatPatch);
      const nextProps: Record<string, JsonValue> = { ...currentProps };
      if (nextSpans.length > 0) nextProps[textSpansProperty] = nextSpans as unknown as JsonValue;
      else delete nextProps[textSpansProperty];
      tx.setProps(args.elementId, nextProps);
    },
  });
}
