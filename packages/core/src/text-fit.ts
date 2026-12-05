export interface AutoFitFontOptions {
  readonly baseSize: number;
  readonly minSize?: number;
  readonly lineHeight?: number;
  readonly padding?: number;
}

const DEFAULT_MIN_FONT_SIZE = 8;
const DEFAULT_LINE_HEIGHT_RATIO = 1.35;

/** Estimate character advance width in em units (accounts for wide CJK/emoji vs narrow Latin). */
function charAdvanceEm(code: number): number {
  // CJK Unified Ideographs, Hiragana, Katakana, Hangul, Fullwidth Forms, CJK Punctuation.
  if (
    (code >= 0x3000 && code <= 0x9fff)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xff00 && code <= 0xffef)
  ) {
    return 1.04;
  }
  if (code === 32) return 0.32; // space
  if (code === 9) return 1.28; // tab
  // Narrow Latin punctuation & letters (i, l, I, t, f, r, j, ., , ! | :)
  if (
    code === 105 || code === 108 || code === 73 || code === 106
    || code === 46 || code === 44 || code === 33 || code === 58 || code === 59 || code === 124
  ) {
    return 0.34;
  }
  // Wide uppercase / symbols (W, M, @, %)
  if (code === 87 || code === 77 || code === 119 || code === 109 || code === 64 || code === 37) {
    return 0.86;
  }
  // Uppercase A-Z
  if (code >= 65 && code <= 90) return 0.68;
  return 0.58;
}

function measureTokenWidth(token: string, fontSize: number): number {
  let em = 0;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    // Surrogate pair (emoji / SMP glyphs): count once at wide advance.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < token.length) {
      em += 1.12;
      i += 1;
      continue;
    }
    em += charAdvanceEm(code);
  }
  return em * fontSize * 1.06;
}

function isCjkBreakable(code: number): boolean {
  return (code >= 0x3000 && code <= 0x9fff)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff);
}

/** Count wrapped lines for `text` at `fontSize` inside `maxWidth`. */
function estimateWrappedLines(text: string, fontSize: number, maxWidth: number): number {
  const paragraphs = text.split(/\r?\n/);
  let totalLines = 0;
  const spaceW = 0.34 * fontSize * 1.06;

  for (let p = 0; p < paragraphs.length; p += 1) {
    const para = paragraphs[p];
    if (!para.length) {
      totalLines += 1;
      continue;
    }
    let lineW = 0;
    let lines = 1;
    let i = 0;
    while (i < para.length) {
      const code = para.charCodeAt(i);
      if (code === 32) {
        if (lineW > 0 && lineW + spaceW <= maxWidth) lineW += spaceW;
        i += 1;
        continue;
      }
      // CJK characters can break individually; Latin words stay together unless wider than maxWidth.
      let token: string;
      if (isCjkBreakable(code)) {
        token = para[i];
        i += 1;
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < para.length) {
        token = para.slice(i, i + 2);
        i += 2;
      } else {
        const start = i;
        while (i < para.length) {
          const c = para.charCodeAt(i);
          if (c === 32 || isCjkBreakable(c) || (c >= 0xd800 && c <= 0xdbff)) break;
          i += 1;
        }
        token = para.slice(start, i);
      }

      const tokenW = measureTokenWidth(token, fontSize);
      if (lineW === 0) {
        if (tokenW <= maxWidth) {
          lineW = tokenW;
        } else {
          // Hard-wrap an unbreakable word wider than maxWidth.
          const extraLines = Math.max(1, Math.ceil(tokenW / maxWidth));
          lines += extraLines - 1;
          lineW = tokenW - (extraLines - 1) * maxWidth;
        }
      } else if (lineW + tokenW <= maxWidth) {
        lineW += tokenW;
      } else if (tokenW <= maxWidth) {
        lines += 1;
        lineW = tokenW;
      } else {
        lines += 1;
        const extraLines = Math.max(1, Math.ceil(tokenW / maxWidth));
        lines += extraLines - 1;
        lineW = tokenW - (extraLines - 1) * maxWidth;
      }
    }
    totalLines += lines;
  }
  return Math.max(1, totalLines);
}

/**
 * Pure deterministic auto-fit font size calculation for fixed-size containers (e.g. Sticky Notes).
 * Returns a font size in `[minSize, baseSize]` that keeps all wrapped text inside the padded box.
 */
export function computeAutoFitFontSize(
  text: string,
  boxWidth: number,
  boxHeight: number,
  options: AutoFitFontOptions,
): number {
  const baseSize = Number.isFinite(options.baseSize) && options.baseSize > 0 ? options.baseSize : 16;
  const minSize = Math.min(
    baseSize,
    Math.max(4, Number.isFinite(options.minSize) ? options.minSize! : DEFAULT_MIN_FONT_SIZE),
  );
  if (!text.trim()) return baseSize;
  const padding = Math.max(0, Number.isFinite(options.padding) ? options.padding! : 0);
  const usableW = Math.max(12, boxWidth - padding * 2);
  const usableH = Math.max(12, boxHeight - padding * 2);
  const rawLineHeight = options.lineHeight;
  const lineRatio = rawLineHeight !== undefined && Number.isFinite(rawLineHeight) && rawLineHeight > 0
    ? (rawLineHeight <= 4 ? rawLineHeight : Math.max(1, rawLineHeight / baseSize))
    : DEFAULT_LINE_HEIGHT_RATIO;

  const fits = (size: number): boolean => {
    const lines = estimateWrappedLines(text, size, usableW);
    return lines * size * lineRatio <= usableH;
  };

  if (fits(baseSize)) return baseSize;
  if (!fits(minSize)) return minSize;

  let lo = minSize;
  let hi = baseSize;
  for (let iter = 0; iter < 12; iter += 1) {
    const mid = (lo + hi) * 0.5;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  // Snap down to 0.5px increments for crisp typography while staying guaranteed inside bounds.
  return Math.max(minSize, Math.floor(lo * 2) / 2);
}
