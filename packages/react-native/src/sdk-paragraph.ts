import type { DrawInstruction, Rect, SceneSnapshot, TextSpanStyle } from '@canvexa/core';
import { ClipOp, FontSlant, Skia, TextAlign, TextDecoration, TextDirection,
  type SkCanvas, type SkParagraph, type SkTypefaceFontProvider } from 'react-native-skia';
import type { CanvasFontRegistry } from './font-registry.js';
import type { CanvasTextFragment, CanvasTextSelectionLayout } from './sdk-text-selection.js';

const paragraphAlign = {
  left: TextAlign.Left,
  center: TextAlign.Center,
  right: TextAlign.Right,
  justify: TextAlign.Justify,
  start: TextAlign.Start,
  end: TextAlign.End,
};
const textDecoration = { none: TextDecoration.NoDecoration, underline: TextDecoration.Underline, 'line-through': TextDecoration.LineThrough };

type TextDraw = Extract<DrawInstruction, { kind: 'text' }>;

export interface CanvasParagraphFontOptions {
  readonly fonts?: SkTypefaceFontProvider;
  readonly fontRegistry?: CanvasFontRegistry;
  readonly fallbackChain?: string;
}

function resolveFontProvider(options?: CanvasParagraphFontOptions): SkTypefaceFontProvider | undefined {
  return options?.fonts ?? options?.fontRegistry?.getFontProvider();
}

function resolveRunFamilies(
  requested: readonly string[] | undefined,
  options?: CanvasParagraphFontOptions,
): readonly string[] | undefined {
  if (!options?.fontRegistry) return requested;
  const resolved = options.fontRegistry.resolveFontFamilies(requested, { fallbackChain: options.fallbackChain });
  return resolved.length ? resolved : requested;
}

function layoutParagraph(item: TextDraw, bounds: Rect | null, options?: CanvasParagraphFontOptions): SkParagraph {
  const { at: [x], paragraph: style, text, color, size, spans } = item;
  const fonts = resolveFontProvider(options);
  const paragraphStyle = {
    maxLines: style ? style.maxLines ?? 128 : 1, ellipsis: '…',
    ...(style ? { textAlign: paragraphAlign[style.align ?? (style.direction ? 'start' : 'left')] } : {}),
    ...(style?.direction ? { textDirection: style.direction === 'rtl' ? TextDirection.RTL : TextDirection.LTR } : {}),
  };
  const builder = fonts ? Skia.ParagraphBuilder.Make(paragraphStyle, fonts) : Skia.ParagraphBuilder.Make(paragraphStyle);
  try {
    const append = (value: string, run?: TextSpanStyle) => {
      const fontSize = run?.size ?? size;
      const fontFamilies = resolveRunFamilies(run?.fontFamilies ?? style?.fontFamilies, options);
      const weight = run?.fontWeight ?? style?.fontWeight;
      const slant = run?.fontSlant === undefined ? undefined : run.fontSlant === 'italic' ? FontSlant.Italic : FontSlant.Upright;
      const resolvedColor = Skia.Color(run?.color ?? color);
      const decoration = run?.decoration ? textDecoration[run.decoration] : undefined;
      builder.pushStyle({
        color: resolvedColor, fontSize,
        ...(fontFamilies ? { fontFamilies: [...fontFamilies] } : {}),
        ...(weight !== undefined || slant !== undefined ? { fontStyle: {
          ...(weight === undefined ? {} : { weight }), ...(slant === undefined ? {} : { slant }),
        } } : {}),
        ...(decoration !== undefined ? { decoration, decorationColor: resolvedColor } : {}),
        ...(style?.lineHeight ? { heightMultiplier: style.lineHeight / fontSize, halfLeading: true } : {}),
      }).addText(value).pop();
    };
    let start = 0;
    for (const span of spans ?? []) {
      if (start < span.start) append(text.slice(start, span.start));
      append(text.slice(span.start, span.end), span.style);
      start = span.end;
    }
    if (!spans?.length || start < text.length) append(text.slice(start));
    const paragraph = builder.build();
    try {
      paragraph.layout(style?.width ?? item.maxWidth ?? Math.max(1, (bounds?.[2] ?? 1) - 2 * x));
      return paragraph;
    } catch (error) {
      paragraph.dispose();
      throw error;
    }
  } finally {
    builder.reset();
    if (typeof builder.dispose === 'function') builder.dispose();
  }
}

export interface CanvasParagraphPaintOptions extends CanvasParagraphFontOptions {
  /** The paragraph is borrowed for this synchronous callback. */
  readonly onPainted?: (paragraph: SkParagraph, timing: { readonly layoutMs: number; readonly paintMs: number }) => void;
}

export function paintCanvasParagraph(canvas: SkCanvas, item: TextDraw, bounds: Rect | null, options?: CanvasParagraphPaintOptions) {
  const report = options?.onPainted;
  const started = report ? performance.now() : 0;
  const paragraph = layoutParagraph(item, bounds, options);
  const laidOut = report ? performance.now() : 0;
  const { at: [x, y], paragraph: style } = item;
  try {
    if (style) {
      canvas.save();
      try {
        canvas.clipRect(Skia.XYWHRect(x, y, style.width, style.height), ClipOp.Intersect, true);
        paragraph.paint(canvas, x, y);
      } finally {
        canvas.restore();
      }
    } else {
      paragraph.paint(canvas, x, y - (paragraph.getLineMetrics()[0]?.baseline ?? 0));
    }
    if (report) report(paragraph, { layoutMs: laidOut - started, paintMs: performance.now() - laidOut });
  } finally {
    paragraph.dispose();
  }
}

/** Prepares the visible text geometry for one transient selection. Native Paragraphs stay on the author's runtime. */
export function prepareCanvasTextSelection(
  scene: SceneSnapshot,
  elementId: string,
  drawIndex?: number,
  options?: CanvasParagraphFontOptions,
): CanvasTextSelectionLayout | null {
  const element = scene.elements[elementId];
  if (element?.status !== 'ready' || element.effectiveOpacity === 0) return null;
  const item = drawIndex === undefined ? element.draw.find((draw) => draw.kind === 'text' && !!draw.paragraph) : element.draw[drawIndex];
  if (item?.kind !== 'text' || !item.paragraph) return null;
  const { width, height } = item.paragraph;
  const [originX, originY] = item.at;
  const paragraph = layoutParagraph(item, element.bounds, options);
  try {
    const metrics = paragraph.getLineMetrics();
    const rows: CanvasTextFragment[][] = metrics.map(() => []);
    let start = 0, end = 0;
    for (const character of item.text) {
      end += character.length;
      let complete = character === '\n' || character === '\r';
      // SkParagraph returns boxes only for complete graphemes inside the queried UTF-16 range.
      for (const rect of paragraph.getRectsForRange(start, end)) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        complete = true;
        const left = Math.max(0, rect.x), top = Math.max(0, rect.y);
        const right = Math.min(width, rect.x + rect.width), bottom = Math.min(height, rect.y + rect.height);
        if (right <= left || bottom <= top) continue;
        const y = rect.y + rect.height / 2;
        const row = metrics.findIndex(({ baseline, descent }) => y < baseline + descent);
        const one = paragraph.getGlyphPositionAtCoordinate(rect.x + rect.width * 0.1, y);
        const two = paragraph.getGlyphPositionAtCoordinate(rect.x + rect.width * 0.9, y);
        const rtl = one > two || (one === two && one === end);
        rows[row < 0 ? rows.length - 1 : row]?.push({
          rect: [originX + left, originY + top, right - left, bottom - top],
          left: rtl ? end : start, right: rtl ? start : end,
        });
      }
      if (complete) start = end;
    }
    const lines = rows.filter((row) => row.length).map((fragments) => ({
      top: Math.min(...fragments.map(({ rect }) => rect[1])),
      bottom: Math.max(...fragments.map(({ rect }) => rect[1] + rect[3])),
      fragments: fragments.sort((a, b) => a.rect[0] - b.rect[0]),
    }));
    return lines.length ? {
      stamp: scene.stamp, elementId, elementGeneration: element.elementGeneration, nodeIndex: scene.order.indexOf(elementId),
      text: item.text, bounds: [originX, originY, width, height], lines,
    } : null;
  } finally {
    paragraph.dispose();
  }
}
