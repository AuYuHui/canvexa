import {
  defineElement,
  isJsonObject,
  type DrawInstruction,
  type JsonObject,
  type JsonValue,
} from '@canvexa/core';

import { buildRoundedRectContour } from './shape-geometry';
import {
  BOARD_ELEMENT_TYPES,
  buildSoftShadowDraws,
  createCardinalPorts,
  isHexColor,
  isPositiveDimension,
  isValidAssetId,
  isValidCornerRadius,
  isValidTextString,
  stripUndefined,
  translateContour,
} from './shared';

export type FileCardProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fileSizeBytes?: number;
  readonly pageCount?: number;
  readonly uri: string;
  readonly previewAssetId?: string;
  readonly accentColor?: string;
  readonly cornerRadius?: number;
  readonly roundedCorners?: boolean;
  readonly shadow?: boolean;
  readonly description?: string;
};

const FILE_CARD_DEFAULTS: FileCardProps = {
  width: 276,
  height: 112,
  fileName: 'Document.pdf',
  mimeType: 'application/pdf',
  uri: 'file:///document.pdf',
  accentColor: '#DC2626',
  cornerRadius: 14,
  roundedCorners: true,
  shadow: true,
};

function inferFileDescriptor(fileName: string, mimeType?: string): { readonly mime: string; readonly accent: string; readonly badge: string } {
  const ext = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() ?? '' : '';
  const lowerMime = (mimeType ?? '').toLowerCase();

  if (ext === 'pdf' || lowerMime.includes('pdf')) {
    return { mime: mimeType || 'application/pdf', accent: '#DC2626', badge: 'PDF' };
  }
  if (ext === 'csv' || ext === 'xls' || ext === 'xlsx' || lowerMime.includes('spreadsheet') || lowerMime.includes('csv')) {
    return { mime: mimeType || 'text/csv', accent: '#16A34A', badge: ext ? ext.slice(0, 4).toUpperCase() : 'CSV' };
  }
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp' || lowerMime.startsWith('image/')) {
    return { mime: mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext || 'png'}`, accent: '#0284C7', badge: (ext || 'IMG').slice(0, 4).toUpperCase() };
  }
  if (ext === 'doc' || ext === 'docx' || ext === 'md' || ext === 'txt' || lowerMime.startsWith('text/')) {
    return { mime: mimeType || 'text/plain', accent: '#2563EB', badge: (ext || 'DOC').slice(0, 4).toUpperCase() };
  }
  if (ext === 'zip' || ext === 'tar' || ext === 'gz' || lowerMime.includes('zip')) {
    return { mime: mimeType || 'application/zip', accent: '#9333EA', badge: (ext || 'ZIP').slice(0, 4).toUpperCase() };
  }
  return {
    mime: mimeType || 'application/octet-stream',
    accent: '#475569',
    badge: ext && /^[a-z0-9]{1,4}$/.test(ext) ? ext.toUpperCase() : 'FILE',
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatFileMeta(badge: string, fileSizeBytes?: number, pageCount?: number): string {
  const parts: string[] = [badge];
  if (fileSizeBytes !== undefined) parts.push(formatFileSize(fileSizeBytes));
  if (pageCount !== undefined) parts.push(pageCount === 1 ? '1 page' : `${pageCount} pages`);
  return parts.join(' · ');
}

function withAlphaHex(hex: string, alphaHex: string): string {
  return `${hex.slice(0, 7)}${alphaHex}`;
}

export function createFileCardProps(fileName: string, uri: string, overrides?: Partial<FileCardProps>): FileCardProps {
  const cleanName = fileName.trim() || FILE_CARD_DEFAULTS.fileName;
  const cleanUri = uri.trim() || FILE_CARD_DEFAULTS.uri;
  const info = inferFileDescriptor(cleanName, overrides?.mimeType);
  const hasPreview = Boolean(overrides?.previewAssetId);
  const base: FileCardProps = {
    ...FILE_CARD_DEFAULTS,
    height: hasPreview ? 228 : FILE_CARD_DEFAULTS.height,
    fileName: cleanName,
    mimeType: info.mime,
    uri: cleanUri,
    accentColor: info.accent,
  };
  if (!overrides) return base;
  return {
    ...base,
    ...stripUndefined(overrides),
    fileName: overrides.fileName ?? cleanName,
    uri: overrides.uri ?? cleanUri,
  } as FileCardProps;
}

function isFileCardProps(value: JsonValue): value is FileCardProps {
  if (!isJsonObject(value)) return false;
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isValidTextString(value.fileName)
    && value.fileName.length > 0
    && isValidTextString(value.mimeType)
    && value.mimeType.length > 0
    && (value.fileSizeBytes === undefined
      || (typeof value.fileSizeBytes === 'number' && Number.isFinite(value.fileSizeBytes) && value.fileSizeBytes >= 0))
    && (value.pageCount === undefined
      || (typeof value.pageCount === 'number' && Number.isInteger(value.pageCount) && value.pageCount >= 1 && value.pageCount <= 100_000))
    && isValidTextString(value.uri)
    && value.uri.length > 0
    && (value.previewAssetId === undefined || value.previewAssetId === '' || isValidAssetId(value.previewAssetId))
    && (value.accentColor === undefined || isHexColor(value.accentColor))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius))
    && (value.roundedCorners === undefined || typeof value.roundedCorners === 'boolean')
    && (value.shadow === undefined || typeof value.shadow === 'boolean')
    && (value.description === undefined || isValidTextString(value.description));
}

export const fileCardElement = defineElement<FileCardProps>({
  type: BOARD_ELEMENT_TYPES.fileCard,
  version: 1,
  defaults: FILE_CARD_DEFAULTS,
  capabilities: {
    selectable: true,
    draggable: true,
    resizable: true,
    rotatable: true,
    connectable: true,
    editable: false,
    groupable: true,
    exportable: true,
  },
  exportPolicy: 'skia-fallback',
  schema: isFileCardProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ fileName, mimeType, description }) => {
    const customDesc = description?.trim();
    const baseLabel = fileName.trim().length > 0 ? `${fileName.trim()} (${mimeType})` : 'File attachment';
    return {
      label: customDesc ? `${baseLabel} — ${customDesc}` : baseLabel,
      role: 'button',
      actions: ['select'],
    };
  },
  prepare: (props) => {
    const {
      width,
      height,
      fileName,
      mimeType,
      fileSizeBytes,
      pageCount,
      previewAssetId,
      accentColor,
      cornerRadius = 14,
      roundedCorners = true,
      shadow = true,
    } = props;

    const info = inferFileDescriptor(fileName, mimeType);
    const resolvedAccent = accentColor ?? info.accent;

    const effectiveRadius = roundedCorners ? cornerRadius : 0;
    const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.08)) : 0;
    const cardHeight = Math.max(1, height - shadowDrop);
    const cardContour = buildRoundedRectContour(width, cardHeight, effectiveRadius);
    const draw: DrawInstruction[] = [];

    if (shadow && shadowDrop > 0) {
      draw.push(...buildSoftShadowDraws([cardContour], shadowDrop));
    }

    draw.push({
      kind: 'shape',
      contours: [cardContour],
      fillRule: 'nonzero',
      fill: '#FFFFFF',
      stroke: { color: '#CBD5E1', width: 1, alignment: 'inside', join: 'round', cap: 'round' },
    });

    const padX = Math.min(14, Math.max(4, Math.floor(width * 0.05)));
    const padY = Math.min(12, Math.max(4, Math.floor(cardHeight * 0.08)));
    const innerW = Math.max(1, width - padX * 2);
    const maxBottom = Math.max(padY + 1, cardHeight - padY);
    let cursorY = padY;
    let renderedPreview = false;

    if (previewAssetId && previewAssetId.length > 0 && maxBottom - cursorY >= 72) {
      const previewInset = Math.min(6, Math.max(2, Math.floor(width * 0.02)));
      const previewW = Math.max(1, width - previewInset * 2);
      const footerReserve = 66;
      const previewH = Math.min(Math.floor(cardHeight * 0.56), Math.max(24, cardHeight - previewInset - footerReserve));
      if (previewH >= 24 && previewInset + previewH < cardHeight - 24) {
        draw.push({
          kind: 'image',
          rect: [previewInset, previewInset, previewW, previewH],
          assetId: previewAssetId,
          fit: 'cover',
          placeholder: '#F1F5F9',
        });

        // Page-count pill (`1 / N`) overlaid in bottom-right of PDF preview when multi-page.
        if (pageCount !== undefined && pageCount > 1 && previewW >= 72 && previewH >= 32) {
          const pillText = `1 / ${pageCount}`;
          const pillW = Math.min(previewW - 12, Math.max(42, pillText.length * 7 + 16));
          const pillH = 20;
          const pillX = previewInset + previewW - pillW - 8;
          const pillY = previewInset + previewH - pillH - 8;
          draw.push({
            kind: 'shape',
            contours: [translateContour(buildRoundedRectContour(pillW, pillH, 10), pillX, pillY)],
            fillRule: 'nonzero',
            fill: '#0F172ACC',
          });
          draw.push({
            kind: 'text',
            at: [pillX, pillY + 3],
            text: pillText,
            color: '#FFFFFF',
            size: 11,
            paragraph: {
              width: pillW,
              height: 14,
              align: 'center',
              lineHeight: 14,
              fontWeight: 600,
              maxLines: 1,
            },
          });
        }

        const footerTop = previewInset + previewH + 4;
        const footerH = Math.max(1, cardHeight - footerTop - previewInset);
        if (footerH >= 20) {
          draw.push({
            kind: 'shape',
            contours: [
              translateContour(
                buildRoundedRectContour(previewW, footerH, Math.max(0, Math.min(effectiveRadius * 0.65, 8))),
                previewInset,
                footerTop,
              ),
            ],
            fillRule: 'nonzero',
            fill: '#F8FAFC',
          });
        }
        draw.push({
          kind: 'line',
          from: [previewInset, previewInset + previewH + 2],
          to: [width - previewInset, previewInset + previewH + 2],
          color: '#E2E8F0',
          width: 1,
        });
        cursorY = footerTop + 6;
        renderedPreview = true;
      }
    }

    const remainingH = maxBottom - cursorY;
    const badgeW = renderedPreview ? 38 : 46;
    const badgeH = Math.min(renderedPreview ? 38 : 48, Math.max(22, remainingH));
    const showBadge = innerW >= 96 && remainingH >= 22;

    if (showBadge) {
      draw.push({
        kind: 'shape',
        contours: [translateContour(buildRoundedRectContour(badgeW, badgeH, 9), padX, cursorY)],
        fillRule: 'nonzero',
        fill: withAlphaHex(resolvedAccent, '1A'),
        stroke: { color: withAlphaHex(resolvedAccent, '44'), width: 1, alignment: 'inside', join: 'round', cap: 'round' },
      });
      const badgeTextTop = cursorY + Math.max(2, Math.floor((badgeH - 16) / 2));
      draw.push({
        kind: 'text',
        at: [padX, badgeTextTop],
        text: info.badge,
        color: resolvedAccent,
        size: 11,
        paragraph: {
          width: badgeW,
          height: Math.max(1, Math.min(18, cursorY + badgeH - badgeTextTop)),
          align: 'center',
          lineHeight: 16,
          fontWeight: 700,
          maxLines: 1,
        },
      });
    }

    const textX = showBadge ? padX + badgeW + 10 : padX;
    const textW = Math.max(1, innerW - (showBadge ? badgeW + 10 : 0));

    if (remainingH >= 18) {
      const nameMaxLines = renderedPreview ? 1 : 2;
      const nameH = Math.min(renderedPreview ? 22 : 40, remainingH);
      draw.push({
        kind: 'text',
        at: [textX, cursorY],
        text: fileName,
        color: '#0F172A',
        size: 14,
        paragraph: {
          width: textW,
          height: nameH,
          align: 'left',
          lineHeight: 19,
          fontWeight: 700,
          maxLines: nameMaxLines,
        },
      });

      const metaY = cursorY + Math.min(nameH, !renderedPreview && fileName.length > 22 ? 40 : 21) + 2;
      if (maxBottom - metaY >= 15) {
        draw.push({
          kind: 'text',
          at: [textX, metaY],
          text: formatFileMeta(info.badge, fileSizeBytes, pageCount),
          color: '#64748B',
          size: 12,
          paragraph: {
            width: textW,
            height: Math.max(1, maxBottom - metaY),
            align: 'left',
            lineHeight: 16,
            fontWeight: 500,
            maxLines: 1,
          },
        });
      }
    }

    return {
      bounds: [0, 0, width, height],
      draw,
    };
  },
});
