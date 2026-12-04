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

export type LinkCardProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly url: string;
  readonly title: string;
  readonly description?: string;
  readonly domain: string;
  readonly accentColor?: string;
  readonly imageAssetId?: string;
  readonly cornerRadius?: number;
};

const DEFAULT_LINK_ACCENT = '#2563EB';

const LINK_CARD_DEFAULTS: LinkCardProps = {
  width: 300,
  height: 148,
  url: 'https://canvexa.dev',
  title: 'Canvexa Boards',
  domain: 'canvexa.dev',
  accentColor: DEFAULT_LINK_ACCENT,
  cornerRadius: 14,
};

export function extractDomainFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'link';
  const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const host = new URL(normalized).hostname.replace(/^www\./i, '');
    return host || 'link';
  } catch {
    const stripped = trimmed.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '').replace(/^www\./i, '');
    return stripped.split(/[/?#]/)[0] || 'link';
  }
}

export function createLinkCardProps(url: string, overrides?: Partial<LinkCardProps>): LinkCardProps {
  const cleanUrl = url.trim() || LINK_CARD_DEFAULTS.url;
  const inferredDomain = extractDomainFromUrl(cleanUrl);
  const hasImage = Boolean(overrides?.imageAssetId);
  const base: LinkCardProps = {
    ...LINK_CARD_DEFAULTS,
    height: hasImage ? 228 : LINK_CARD_DEFAULTS.height,
    url: cleanUrl,
    domain: inferredDomain,
    title: inferredDomain,
  };
  if (!overrides) return base;
  return { ...base, ...stripUndefined(overrides), url: overrides.url ?? cleanUrl } as LinkCardProps;
}

function isLinkCardProps(value: JsonValue): value is LinkCardProps {
  if (!isJsonObject(value)) return false;
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isValidTextString(value.url)
    && value.url.length > 0
    && isValidTextString(value.title)
    && (value.description === undefined || isValidTextString(value.description))
    && isValidTextString(value.domain)
    && (value.accentColor === undefined || isHexColor(value.accentColor))
    && (value.imageAssetId === undefined || value.imageAssetId === '' || isValidAssetId(value.imageAssetId))
    && (value.cornerRadius === undefined || isValidCornerRadius(value.cornerRadius));
}

export const linkCardElement = defineElement<LinkCardProps>({
  type: BOARD_ELEMENT_TYPES.linkCard,
  version: 1,
  defaults: LINK_CARD_DEFAULTS,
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
  schema: isLinkCardProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ title, domain }) => ({
    label: title.trim().length > 0 ? `${title.trim()} (${domain || 'web link'})` : (domain || 'Web link'),
    role: 'button',
    actions: ['select'],
  }),
  prepare: (props) => {
    const {
      width,
      height,
      title,
      description,
      domain,
      accentColor = DEFAULT_LINK_ACCENT,
      imageAssetId,
      cornerRadius = 14,
    } = props;

    const shadowDrop = Math.min(6, Math.max(0, height * 0.08));
    const cardHeight = Math.max(1, height - shadowDrop);
    const cardContour = buildRoundedRectContour(width, cardHeight, cornerRadius);
    const draw: DrawInstruction[] = [];

    if (shadowDrop > 0) {
      draw.push(...buildSoftShadowDraws([cardContour], shadowDrop));
    }

    draw.push({
      kind: 'shape',
      contours: [cardContour],
      fillRule: 'nonzero',
      fill: '#FFFFFF',
      stroke: { color: '#CBD5E1', width: 1, alignment: 'inside', join: 'round', cap: 'round' },
    });

    const padX = Math.min(16, Math.max(4, Math.floor(width * 0.06)));
    const padY = Math.min(14, Math.max(4, Math.floor(cardHeight * 0.08)));
    const innerW = Math.max(1, width - padX * 2);
    const maxBottom = Math.max(padY + 1, cardHeight - padY);
    let cursorY = padY;

    if (imageAssetId && imageAssetId.length > 0 && maxBottom - cursorY >= 64) {
      const bannerH = Math.min(Math.floor(cardHeight * 0.46), maxBottom - cursorY - 48);
      if (bannerH >= 24) {
        draw.push({
          kind: 'image',
          rect: [padX, cursorY, innerW, bannerH],
          assetId: imageAssetId,
          fit: 'cover',
          placeholder: '#E2E8F0',
        });
        cursorY += bannerH + 10;
      }
    }

    if (maxBottom - cursorY >= 16) {
      const dotSize = 8;
      const showDot = innerW >= 24 && cursorY + 4 + dotSize <= maxBottom;
      if (showDot) {
        draw.push({
          kind: 'shape',
          contours: [translateContour(buildRoundedRectContour(dotSize, dotSize, 4), padX, cursorY + 4)],
          fillRule: 'nonzero',
          fill: accentColor,
        });
      }
      const domainX = showDot ? padX + dotSize + 6 : padX;
      const domainW = Math.max(1, innerW - (showDot ? dotSize + 6 : 0));
      const domainH = Math.min(18, maxBottom - cursorY);
      draw.push({
        kind: 'text',
        at: [domainX, cursorY],
        text: domain || 'link',
        color: accentColor,
        size: 12,
        paragraph: {
          width: domainW,
          height: domainH,
          align: 'left',
          lineHeight: 16,
          fontWeight: 600,
          maxLines: 1,
        },
      });
      cursorY += 22;
    }

    if (maxBottom - cursorY >= 18) {
      const titleH = Math.min(42, maxBottom - cursorY);
      draw.push({
        kind: 'text',
        at: [padX, cursorY],
        text: title || domain || 'Web Link',
        color: '#0F172A',
        size: 15,
        paragraph: {
          width: innerW,
          height: titleH,
          align: 'left',
          lineHeight: 20,
          fontWeight: 700,
          maxLines: 2,
        },
      });
      const estimatedTitleLines = title.length > 28 ? 2 : 1;
      cursorY += Math.min(titleH, estimatedTitleLines * 20) + 6;
    }

    if (description && description.trim().length > 0 && maxBottom - cursorY >= 16) {
      const descH = Math.max(1, maxBottom - cursorY);
      draw.push({
        kind: 'text',
        at: [padX, cursorY],
        text: description.trim(),
        color: '#475569',
        size: 12,
        paragraph: {
          width: innerW,
          height: descH,
          align: 'left',
          lineHeight: 17,
          fontWeight: 400,
          maxLines: 2,
        },
      });
    }

    return {
      bounds: [0, 0, width, height],
      draw,
    };
  },
});
