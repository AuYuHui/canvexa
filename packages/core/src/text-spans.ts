import type { TextSpan, TextSpanStyle } from './types.js';
import { check, color, integer, isObject } from './validation.js';

const MAX_SPANS = 128;
const empty: readonly TextSpan[] = Object.freeze([]);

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
