import type {
  DrawInstruction, PathSegment, Point, Rect, SceneSnapshot, ShapeContour, ShapeDraw, ShapeStroke,
} from './types.js';
import { getSceneBounds } from './view.js';

export interface CanvasPdfExportOptions {
  readonly title?: string;
  readonly pageWidth?: number;
  readonly pageHeight?: number;
  readonly padding?: number;
  readonly backgroundColor?: string;
  readonly showGrid?: boolean;
  readonly gridGap?: number;
  readonly gridColor?: string;
  readonly bounds?: Rect;
}

export interface CanvasPdfPageInput {
  readonly scene: SceneSnapshot;
  readonly bounds?: Rect;
  readonly title?: string;
  readonly showGrid?: boolean;
  readonly gridGap?: number;
  readonly backgroundColor?: string;
}

const DEFAULT_PAGE_WIDTH = 841.89; // A4 landscape pt
const DEFAULT_PAGE_HEIGHT = 595.28;
const DEFAULT_PADDING = 28;

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const cleaned = hex.trim();
  if (/^#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(1, 3), 16) / 255;
    const g = parseInt(cleaned.slice(3, 5), 16) / 255;
    const b = parseInt(cleaned.slice(5, 7), 16) / 255;
    return [r, g, b];
  }
  if (/^#[a-fA-F0-9]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[1] + cleaned[1], 16) / 255;
    const g = parseInt(cleaned[2] + cleaned[2], 16) / 255;
    const b = parseInt(cleaned[3] + cleaned[3], 16) / 255;
    return [r, g, b];
  }
  return [0.1, 0.14, 0.2];
}

function escapePdfString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x5c) out += '\\\\';
    else if (code === 0x28) out += '\\(';
    else if (code === 0x29) out += '\\)';
    else if (code >= 0x20 && code <= 0x7e) out += raw[i];
    else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else if (code === 0x2026) {
      out += '...';
    } else if (code === 0x2013 || code === 0x2014) {
      out += '-';
    } else if (code === 0x2018 || code === 0x2019) {
      out += "'";
    } else if (code === 0x201c || code === 0x201d) {
      out += '"';
    } else {
      // Standard Type1 Helvetica fallback for non-WinAnsi glyphs.
      out += '?';
    }
  }
  return out;
}

function emitContourOps(ops: string[], from: Point, segments: readonly PathSegment[], closed?: boolean): void {
  ops.push(`${fmt(from[0])} ${fmt(from[1])} m`);
  let cx = from[0];
  let cy = from[1];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.kind === 'line') {
      ops.push(`${fmt(seg.to[0])} ${fmt(seg.to[1])} l`);
      cx = seg.to[0];
      cy = seg.to[1];
    } else if (seg.kind === 'quad') {
      // Exact quadratic -> cubic Bezier degree elevation for native PDF `c` operator.
      const c1x = cx + (2 / 3) * (seg.control[0] - cx);
      const c1y = cy + (2 / 3) * (seg.control[1] - cy);
      const c2x = seg.to[0] + (2 / 3) * (seg.control[0] - seg.to[0]);
      const c2y = seg.to[1] + (2 / 3) * (seg.control[1] - seg.to[1]);
      ops.push(`${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(seg.to[0])} ${fmt(seg.to[1])} c`);
      cx = seg.to[0];
      cy = seg.to[1];
    } else {
      ops.push(
        `${fmt(seg.control1[0])} ${fmt(seg.control1[1])} ${fmt(seg.control2[0])} ${fmt(seg.control2[1])} ${fmt(seg.to[0])} ${fmt(seg.to[1])} c`,
      );
      cx = seg.to[0];
      cy = seg.to[1];
    }
  }
  if (closed) ops.push('h');
}

function emitStrokeStyle(ops: string[], stroke: ShapeStroke): void {
  const [sr, sg, sb] = parseHexRgb(stroke.color);
  ops.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} RG`);
  ops.push(`${fmt(Math.max(0.25, stroke.width))} w`);
  const cap = stroke.cap === 'square' ? 2 : stroke.cap === 'butt' ? 0 : 1;
  const join = stroke.join === 'bevel' ? 2 : stroke.join === 'miter' ? 0 : 1;
  ops.push(`${cap} J ${join} j`);
  if (stroke.dash && stroke.dash.length > 0) {
    ops.push(`[${stroke.dash.map((d) => fmt(Math.max(0.5, d))).join(' ')}] ${fmt(stroke.dashOffset ?? 0)} d`);
  } else {
    ops.push('[] 0 d');
  }
}

function emitShape(ops: string[], shape: ShapeDraw): void {
  const fillHex = shape.fill
    ?? shape.gradientFill?.stops[0]?.color
    ?? shape.imageFill?.placeholder;
  const hasFill = typeof fillHex === 'string';
  const hasStroke = shape.stroke !== undefined;
  if (!hasFill && !hasStroke) return;

  ops.push('q');
  if (shape.mask && shape.mask.kind !== 'bitmap' && shape.mask.contours.length > 0) {
    for (const mc of shape.mask.contours) emitContourOps(ops, mc.from, mc.segments, mc.closed);
    ops.push(shape.mask.fillRule === 'evenodd' ? 'W* n' : 'W n');
  }

  const drawContours = (contours: readonly ShapeContour[]) => {
    for (const c of contours) emitContourOps(ops, c.from, c.segments, c.closed);
  };

  if (hasFill && hasStroke && !shape.strokeContours) {
    const [fr, fg, fb] = parseHexRgb(fillHex!);
    ops.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg`);
    emitStrokeStyle(ops, shape.stroke!);
    drawContours(shape.contours);
    ops.push(shape.fillRule === 'evenodd' ? 'B*' : 'B');
  } else {
    if (hasFill) {
      const [fr, fg, fb] = parseHexRgb(fillHex!);
      ops.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg`);
      drawContours(shape.contours);
      ops.push(shape.fillRule === 'evenodd' ? 'f*' : 'f');
    }
    if (hasStroke) {
      const strokeForPdf = shape.strokeContours ? { ...shape.stroke!, dash: undefined } : shape.stroke!;
      emitStrokeStyle(ops, strokeForPdf);
      drawContours(shape.strokeContours ?? shape.contours);
      ops.push('S');
    }
  }
  ops.push('Q');
}

function wrapPdfTextLines(text: string, fontSize: number, maxWidth: number | undefined): string[] {
  const paragraphs = text.split(/\r?\n/);
  if (!maxWidth || maxWidth <= 0) return paragraphs;
  const avgCharW = Math.max(1, fontSize * 0.56);
  const maxChars = Math.max(1, Math.floor(maxWidth / avgCharW));
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.length) {
      lines.push('');
      continue;
    }
    const words = para.split(' ');
    let cur = '';
    for (const word of words) {
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= maxChars) cur += ' ' + word;
      else {
        lines.push(cur);
        cur = word;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function emitText(ops: string[], item: Extract<DrawInstruction, { kind: 'text' }>): void {
  if (!item.text) return;
  const [r, g, b] = parseHexRgb(item.color);
  const size = Math.max(4, item.size);
  const bold = (item.paragraph?.fontWeight ?? 400) >= 600;
  const fontRef = bold ? '/F2' : '/F1';
  const maxW = item.paragraph?.width ?? item.maxWidth;
  const lineHeight = item.paragraph?.lineHeight ?? size * 1.3;
  const lines = wrapPdfTextLines(item.text, size, maxW);
  const maxLines = item.paragraph?.maxLines ?? lines.length;
  const visibleLines = lines.slice(0, maxLines);

  ops.push('q');
  if (item.paragraph) {
    ops.push(`${fmt(item.at[0])} ${fmt(item.at[1])} ${fmt(item.paragraph.width)} ${fmt(item.paragraph.height)} re W n`);
  }
  ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);

  for (let i = 0; i < visibleLines.length; i += 1) {
    const line = visibleLines[i];
    if (!line) continue;
    const estW = line.length * size * 0.54;
    let lx = item.at[0];
    if (item.paragraph?.width) {
      const align = item.paragraph.align;
      if (align === 'center') lx += Math.max(0, (item.paragraph.width - estW) * 0.5);
      else if (align === 'right' || align === 'end') lx += Math.max(0, item.paragraph.width - estW);
    }
    // Canvas Y is downward; unflip Y locally for upright PDF text glyphs.
    const ly = item.paragraph ? item.at[1] + size + i * lineHeight : item.at[1] + i * lineHeight;
    ops.push(`BT ${fontRef} ${fmt(size)} Tf 1 0 0 -1 ${fmt(lx)} ${fmt(ly)} Tm (${escapePdfString(line)}) Tj ET`);
  }
  ops.push('Q');
}

function buildPageStream(page: CanvasPdfPageInput, options: CanvasPdfExportOptions): { readonly stream: string; readonly width: number; readonly height: number } {
  const pageW = options.pageWidth && options.pageWidth > 0 ? options.pageWidth : DEFAULT_PAGE_WIDTH;
  const pageH = options.pageHeight && options.pageHeight > 0 ? options.pageHeight : DEFAULT_PAGE_HEIGHT;
  const pad = options.padding !== undefined && options.padding >= 0 ? options.padding : DEFAULT_PADDING;
  const bg = page.backgroundColor ?? options.backgroundColor ?? '#FFFFFF';
  const showGrid = page.showGrid ?? options.showGrid ?? false;
  const gridGap = Math.max(8, page.gridGap ?? options.gridGap ?? 24);
  const gridColor = options.gridColor ?? '#CBD5E1';

  const bounds = page.bounds ?? options.bounds ?? getSceneBounds(page.scene) ?? [0, 0, 800, 600];
  const [bx, by, rawW, rawH] = bounds;
  const bw = Math.max(1, rawW);
  const bh = Math.max(1, rawH);
  const usableW = Math.max(1, pageW - pad * 2);
  const usableH = Math.max(1, pageH - pad * 2);
  const scale = Math.min(usableW / bw, usableH / bh);
  const offsetX = pad + (usableW - bw * scale) * 0.5 - bx * scale;
  const offsetY = pageH - pad - (usableH - bh * scale) * 0.5 + by * scale;

  const ops: string[] = [];

  // 1. Page background fill in PDF device space.
  const [bgr, bgg, bgb] = parseHexRgb(bg);
  ops.push(`${fmt(bgr)} ${fmt(bgg)} ${fmt(bgb)} rg 0 0 ${fmt(pageW)} ${fmt(pageH)} re f`);

  // 2. Optional calibrated dot-grid in page space.
  if (showGrid) {
    const [gr, gg, gb] = parseHexRgb(gridColor);
    const step = Math.max(10, gridGap * Math.min(1.5, Math.max(0.5, scale)));
    ops.push(`q ${fmt(gr)} ${fmt(gg)} ${fmt(gb)} RG 1.2 w 1 J`);
    for (let gx = step; gx < pageW; gx += step) {
      for (let gy = step; gy < pageH; gy += step) {
        ops.push(`${fmt(gx)} ${fmt(gy)} m ${fmt(gx)} ${fmt(gy)} l S`);
      }
    }
    ops.push('Q');
  }

  // 3. Transform from canvas world space (Y-down) into PDF page space (Y-up).
  ops.push('q');
  ops.push(`${fmt(scale)} 0 0 ${fmt(-scale)} ${fmt(offsetX)} ${fmt(offsetY)} cm`);

  for (const id of page.scene.order) {
    const el = page.scene.elements[id];
    if (!el || el.status !== 'ready' || el.hiddenByCollapse || el.effectiveOpacity === 0 || el.draw.length === 0) continue;
    const [a, b, c, d, tx, ty] = el.worldMatrix;
    ops.push('q');
    ops.push(`${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(tx)} ${fmt(ty)} cm`);
    if (el.clip) {
      ops.push(`${fmt(el.clip[0])} ${fmt(el.clip[1])} ${fmt(el.clip[2])} ${fmt(el.clip[3])} re W n`);
    }
    for (const item of el.draw) {
      if (item.kind === 'rect') {
        const [rr, rg, rb] = parseHexRgb(item.fill);
        ops.push(`${fmt(rr)} ${fmt(rg)} ${fmt(rb)} rg ${fmt(item.rect[0])} ${fmt(item.rect[1])} ${fmt(item.rect[2])} ${fmt(item.rect[3])} re f`);
      } else if (item.kind === 'line') {
        const [lr, lg, lb] = parseHexRgb(item.color);
        ops.push(`q ${fmt(lr)} ${fmt(lg)} ${fmt(lb)} RG ${fmt(Math.max(0.25, item.width))} w 1 J 1 j [] 0 d ${fmt(item.from[0])} ${fmt(item.from[1])} m ${fmt(item.to[0])} ${fmt(item.to[1])} l S Q`);
      } else if (item.kind === 'path') {
        const [pr, pg, pb] = parseHexRgb(item.color);
        ops.push(`q ${fmt(pr)} ${fmt(pg)} ${fmt(pb)} RG ${fmt(Math.max(0.25, item.width))} w 1 J 1 j [] 0 d`);
        emitContourOps(ops, item.from, item.segments, false);
        ops.push('S Q');
      } else if (item.kind === 'shape') {
        emitShape(ops, item);
      } else if (item.kind === 'image') {
        const [ir, ig, ib] = parseHexRgb(item.placeholder ?? '#E2E8F0');
        ops.push(`${fmt(ir)} ${fmt(ig)} ${fmt(ib)} rg ${fmt(item.rect[0])} ${fmt(item.rect[1])} ${fmt(item.rect[2])} ${fmt(item.rect[3])} re f`);
      } else if (item.kind === 'text') {
        emitText(ops, item);
      }
    }
    ops.push('Q');
  }
  ops.push('Q');

  return { stream: ops.join('\n') + '\n', width: pageW, height: pageH };
}

function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Pure-TS zero-dependency deterministic Vector PDF 1.4 generator supporting multi-page Scenes export.
 */
export function exportCanvasPagesPdf(
  pages: readonly CanvasPdfPageInput[],
  options: CanvasPdfExportOptions = {},
): Uint8Array {
  const safePages: readonly CanvasPdfPageInput[] = pages.length > 0
    ? pages
    : [{ scene: { stamp: { documentId: 'empty', documentGeneration: 0, documentRevision: 0, sceneRevision: 0, registryRevision: 0, metricsRevision: 0 }, elements: {}, order: [] } }];

  const rendered = safePages.map((p) => buildPageStream(p, options));
  const title = escapePdfString(options.title ?? safePages[0].title ?? 'Canvexa Board');

  // Object numbering:
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold, 5: Info
  // For each page i: pageObj = 6 + i*2, streamObj = 7 + i*2
  const pageRefs = rendered.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
  const objects: string[] = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${rendered.length} >>\nendobj\n`,
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
    `5 0 obj\n<< /Title (${title}) /Producer (Canvexa Core Vector PDF 1.4) >>\nendobj\n`,
  ];

  for (let i = 0; i < rendered.length; i += 1) {
    const pageObjNum = 6 + i * 2;
    const streamObjNum = 7 + i * 2;
    const { stream, width, height } = rendered[i];
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(width)} ${fmt(height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamObjNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${streamObjNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`,
    );
  }

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const chunks: Uint8Array[] = [asciiBytes(header)];
  const offsets: number[] = [];
  let cursor = chunks[0].byteLength;

  for (const obj of objects) {
    offsets.push(cursor);
    const encoded = asciiBytes(obj);
    chunks.push(encoded);
    cursor += encoded.byteLength;
  }

  const xrefStart = cursor;
  const xrefLines: string[] = [
    'xref\n',
    `0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
  ];
  for (const offset of offsets) {
    xrefLines.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(asciiBytes(xrefLines.join('') + trailer));

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

/** Single-page convenience wrapper around `exportCanvasPagesPdf`. */
export function exportCanvasPdf(scene: SceneSnapshot, options: CanvasPdfExportOptions = {}): Uint8Array {
  return exportCanvasPagesPdf([{ scene, bounds: options.bounds, title: options.title, showGrid: options.showGrid, gridGap: options.gridGap, backgroundColor: options.backgroundColor }], options);
}
