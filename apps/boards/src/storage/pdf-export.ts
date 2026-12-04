import { printToFileAsync } from 'expo-print';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

export interface PdfScenePage {
  readonly title: string;
  readonly pngBase64: string;
  readonly width: number;
  readonly height: number;
}

export interface ExportBoardPdfResult {
  readonly uri: string;
  readonly pageCount: number;
}

export interface ShareExportedFileOptions {
  readonly mimeType?: string;
  readonly dialogTitle?: string;
  readonly UTI?: string;
}

export interface ShareExportedFileResult {
  readonly shared: boolean;
  readonly reason?: string;
}

const PDF_LANDSCAPE_WIDTH_PT = 792;
const PDF_LANDSCAPE_HEIGHT_PT = 612;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizePngBase64(raw: string): string {
  const trimmed = raw.trim();
  const prefix = 'data:image/png;base64,';
  const stripped = trimmed.toLowerCase().startsWith(prefix)
    ? trimmed.slice(prefix.length)
    : trimmed;
  return stripped.replace(/\s+/g, '');
}

export function buildScenesPdfHtml(boardTitle: string, pages: readonly PdfScenePage[]): string {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('Cannot build PDF HTML without at least one page');
  }

  const safeBoardTitle = escapeHtml(boardTitle.trim() || 'Canvexa Board');
  const totalPages = pages.length;

  const renderedPages = pages.map((page, index) => {
    const safeSceneTitle = escapeHtml(page.title.trim() || `Scene ${index + 1}`);
    const base64 = normalizePngBase64(page.pngBase64);
    const width = Number.isFinite(page.width) && page.width > 0 ? Math.round(page.width) : 1200;
    const height = Number.isFinite(page.height) && page.height > 0 ? Math.round(page.height) : 800;
    const isLast = index === totalPages - 1;
    const pageClass = isLast ? 'scene-page scene-page-last' : 'scene-page';

    return [
      `  <section class="${pageClass}" data-page="${index + 1}">`,
      '    <header class="scene-header">',
      `      <div class="scene-meta"><span class="board-name">${safeBoardTitle}</span><span class="scene-sep">&middot;</span><span class="scene-name">${safeSceneTitle}</span></div>`,
      `      <div class="page-counter">${index + 1} / ${totalPages}</div>`,
      '    </header>',
      '    <div class="scene-frame">',
      `      <img class="scene-image" src="data:image/png;base64,${base64}" width="${width}" height="${height}" alt="${safeSceneTitle}" />`,
      '    </div>',
      '  </section>',
    ].join('\n');
  }).join('\n');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    `  <title>${safeBoardTitle}</title>`,
    '  <style>',
    '    @page { size: landscape; margin: 24pt; }',
    '    * { box-sizing: border-box; }',
    '    html, body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    '    .scene-page { width: 100%; height: 100vh; display: flex; flex-direction: column; padding: 4pt 0; page-break-after: always; break-after: page; }',
    '    .scene-page-last { page-break-after: auto; break-after: auto; }',
    '    .scene-header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 10pt; margin-bottom: 10pt; border-bottom: 1pt solid #e2e8f0; font-size: 11pt; }',
    '    .scene-meta { display: flex; align-items: center; gap: 6pt; min-width: 0; }',
    '    .board-name { font-weight: 600; color: #0f172a; }',
    '    .scene-sep { color: #94a3b8; }',
    '    .scene-name { color: #334155; }',
    '    .page-counter { font-weight: 500; color: #64748b; font-variant-numeric: tabular-nums; }',
    '    .scene-frame { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: #f8fafc; border: 1pt solid #e2e8f0; border-radius: 8pt; padding: 8pt; overflow: hidden; }',
    '    .scene-image { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; display: block; }',
    '  </style>',
    '</head>',
    '<body>',
    renderedPages,
    '</body>',
    '</html>',
  ].join('\n');
}

export async function exportBoardPdf(
  boardTitle: string,
  pages: readonly PdfScenePage[],
): Promise<ExportBoardPdfResult> {
  const html = buildScenesPdfHtml(boardTitle, pages);
  const result = await printToFileAsync({
    html,
    width: PDF_LANDSCAPE_WIDTH_PT,
    height: PDF_LANDSCAPE_HEIGHT_PT,
  });
  return Object.freeze({
    uri: result.uri,
    pageCount: pages.length,
  });
}

export async function shareExportedFile(
  uri: string,
  options: ShareExportedFileOptions = {},
): Promise<ShareExportedFileResult> {
  if (typeof uri !== 'string' || uri.trim().length === 0) {
    return Object.freeze({ shared: false, reason: 'Missing file URI to share' });
  }
  const available = await isAvailableAsync();
  if (!available) {
    return Object.freeze({ shared: false, reason: 'System sharing is unavailable on this device' });
  }
  await shareAsync(uri, {
    ...(options.mimeType ? { mimeType: options.mimeType } : {}),
    ...(options.dialogTitle ? { dialogTitle: options.dialogTitle } : {}),
    ...(options.UTI ? { UTI: options.UTI } : {}),
  });
  return Object.freeze({ shared: true });
}
