import {
  CanvasError, applyRichTextFormat,
  type CanvasEngine, type Commit, type Point, type Rect, type RichTextFormatOptions,
  type SceneStamp, type TextSpanFormatPatch,
} from '@canvexa/core';

export interface CanvasTextFragment {
  readonly rect: Rect;
  /** Logical offsets at the two visual edges, in left-to-right order. */
  readonly left: number;
  readonly right: number;
}

export interface CanvasTextLine {
  readonly top: number;
  readonly bottom: number;
  readonly fragments: readonly CanvasTextFragment[];
}

export interface CanvasTextSelectionLayout {
  readonly stamp: SceneStamp;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly nodeIndex: number;
  readonly text: string;
  readonly bounds: Rect;
  readonly lines: readonly CanvasTextLine[];
}

export interface CanvasTextCaret {
  readonly offset: number;
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

export interface CanvasTextRange {
  readonly anchor: CanvasTextCaret;
  readonly focus: CanvasTextCaret;
  readonly start: number;
  readonly end: number;
  readonly rects: readonly Rect[];
}

export function nearestCanvasTextCaret({ lines }: CanvasTextSelectionLayout, [x, y]: Point): CanvasTextCaret | null {
  'worklet';
  let line: CanvasTextLine | undefined;
  let bestY = Infinity;
  let centerY = Infinity;
  for (const candidate of lines) {
    const distance = Math.max(candidate.top - y, y - candidate.bottom, 0);
    const center = Math.abs(y - (candidate.top + candidate.bottom) / 2);
    if (distance < bestY || (distance === bestY && center < centerY)) {
      line = candidate;
      bestY = distance;
      centerY = center;
    }
  }
  if (!line) return null;
  let best: CanvasTextCaret | null = null;
  let bestX = Infinity;
  let bestContains = false;
  for (const { rect: [left, top, width, height], left: first, right: last } of line.fragments) {
    const right = left + width;
    const useLeft = x < (left + right) / 2;
    const edge = useLeft ? left : right;
    const distance = Math.abs(x - edge);
    const contains = x >= left && x < right;
    if (distance < bestX || (distance === bestX && contains && !bestContains)) {
      bestX = distance;
      bestContains = contains;
      best = { offset: useLeft ? first : last, x: edge, top, bottom: top + height };
    }
  }
  return best;
}

export function selectCanvasTextRange({ lines }: CanvasTextSelectionLayout, anchor: CanvasTextCaret, focus: CanvasTextCaret): CanvasTextRange {
  'worklet';
  const start = Math.min(anchor.offset, focus.offset), end = Math.max(anchor.offset, focus.offset);
  const rects: Rect[] = [];
  if (start < end) {
    for (const { fragments } of lines) {
      let previous: Rect | undefined;
      for (const { rect, left, right } of fragments) {
        if (Math.min(left, right) < start || Math.max(left, right) > end) {
          previous = undefined;
          continue;
        }
        if (previous && Math.abs(rect[1] - previous[1]) < 0.1 && Math.abs(rect[3] - previous[3]) < 0.1
          && rect[0] <= previous[0] + previous[2] + 0.1) {
          previous = [previous[0], previous[1], Math.max(previous[0] + previous[2], rect[0] + rect[2]) - previous[0], previous[3]];
          rects[rects.length - 1] = previous;
        } else {
          previous = rect;
          rects.push(rect);
        }
      }
    }
  }
  return { anchor, focus, start, end, rects };
}

/**
 * Validates that a transient CanvasTextSelectionLayout still matches the live Scene stamp
 * and element generation, then commits rich-text formatting through the Engine Command Dispatcher.
 */
export function formatCanvasTextSelection(
  engine: CanvasEngine,
  layout: CanvasTextSelectionLayout,
  range: Pick<CanvasTextRange, 'start' | 'end'>,
  patch: TextSpanFormatPatch | null,
  options?: RichTextFormatOptions,
): Commit | null {
  const { stamp, elements } = engine.scene;
  const live = elements[layout.elementId];
  if (
    stamp.documentId !== layout.stamp.documentId
    || stamp.documentGeneration !== layout.stamp.documentGeneration
    || stamp.documentRevision !== layout.stamp.documentRevision
    || stamp.registryRevision !== layout.stamp.registryRevision
    || !live
    || live.elementGeneration !== layout.elementGeneration
  ) {
    throw new CanvasError('STALE_TEXT_SELECTION', 'Text selection layout targets an earlier Scene revision');
  }
  return applyRichTextFormat(engine, layout.elementId, { start: range.start, end: range.end }, patch, options);
}

/** Clears rich-text span formatting over the active canvas text selection range. */
export function clearCanvasTextSelectionFormat(
  engine: CanvasEngine,
  layout: CanvasTextSelectionLayout,
  range: Pick<CanvasTextRange, 'start' | 'end'>,
  options?: RichTextFormatOptions,
): Commit | null {
  return formatCanvasTextSelection(engine, layout, range, null, options);
}
