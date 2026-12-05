import type { AssetRecord } from '@canvexa/core';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { BoardRepository } from './repository';
import { assertValidBoardId } from './types';

export interface DownloadedRemoteImageAsset {
  readonly assetId: string;
  readonly uri: string;
  readonly asset: AssetRecord;
  readonly mimeType: string;
}

export interface ImportLocalMediaAssetOptions {
  readonly mimeType?: string;
  readonly thumbnailUri?: string;
}

export interface ImportedMediaAsset {
  readonly asset: AssetRecord;
  readonly localUri: string;
}

export interface FetchLinkMetadataOptions {
  readonly timeoutMs?: number;
}

export interface LinkMetadata {
  readonly url: string;
  readonly title: string;
  readonly description?: string;
  readonly domain: string;
  readonly imageUrl?: string;
}

const DEFAULT_ROOT_FOLDER = 'canvexa-boards';
const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
const DEFAULT_IMAGE_TIMEOUT_MS = 4_500;
const MAX_REMOTE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_HTML_CHARS = 256_000;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 400;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'text/plain': '.txt',
  'application/json': '.json',
};

function inferExtension(sourceUri: string, mimeType?: string): string {
  if (mimeType) {
    const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    const mapped = MIME_TO_EXTENSION[normalizedMime];
    if (mapped) return mapped;
  }
  const stripped = sourceUri.split('?')[0]?.split('#')[0] ?? '';
  const lastSlash = stripped.lastIndexOf('/');
  const filename = lastSlash === -1 ? stripped : stripped.slice(lastSlash + 1);
  const dot = filename.lastIndexOf('.');
  if (dot > 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/.test(ext)) {
      return ext;
    }
  }
  return '.bin';
}

function boardAssetsDirectory(boardId: string): Directory {
  const validBoardId = assertValidBoardId(boardId);
  return new Directory(Paths.document, DEFAULT_ROOT_FOLDER, 'boards', validBoardId, 'assets');
}

export async function importLocalMediaAsset(
  boardId: string,
  sourceUri: string,
  options: ImportLocalMediaAssetOptions = {},
): Promise<ImportedMediaAsset> {
  const validBoardId = assertValidBoardId(boardId);
  if (typeof sourceUri !== 'string' || sourceUri.trim().length === 0) {
    throw new Error('Expected a non-empty sourceUri for local media import');
  }

  const trimmedSource = sourceUri.trim();
  const sourceFile = new File(trimmedSource);
  const base64 = await sourceFile.base64();
  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new Error(`Unable to read local media asset: ${trimmedSource}`);
  }

  const digest = (await digestStringAsync(CryptoDigestAlgorithm.SHA256, base64)).toLowerCase();
  const assetsDir = boardAssetsDirectory(validBoardId);
  assetsDir.create({ idempotent: true, intermediates: true });

  const ext = inferExtension(trimmedSource, options.mimeType);
  const targetFile = new File(assetsDir, `${digest.slice(0, 24)}${ext}`);
  if (!targetFile.exists) {
    targetFile.create({ intermediates: true });
    await targetFile.write(base64, { encoding: 'base64' });
  }

  let localThumbnailUri: string | undefined;
  const rawThumb = options.thumbnailUri?.trim();
  if (rawThumb && rawThumb.length > 0) {
    try {
      const thumbSource = new File(rawThumb);
      const thumbBase64 = await thumbSource.base64();
      if (thumbBase64.length > 0) {
        const thumbExt = inferExtension(rawThumb);
        const thumbTarget = new File(assetsDir, `${digest.slice(0, 24)}-thumb${thumbExt}`);
        if (!thumbTarget.exists) {
          thumbTarget.create({ intermediates: true });
          await thumbTarget.write(thumbBase64, { encoding: 'base64' });
        }
        localThumbnailUri = thumbTarget.uri;
      }
    } catch {
      if (rawThumb.length <= 2048) {
        localThumbnailUri = rawThumb;
      }
    }
  }

  const asset: AssetRecord = Object.freeze({
    id: `asset-${digest.slice(0, 16)}`,
    contentId: `sha256:${digest}`,
    uri: targetFile.uri,
    ...(localThumbnailUri ? { thumbnailUri: localThumbnailUri } : {}),
    version: 1,
  });

  return Object.freeze({
    asset,
    localUri: targetFile.uri,
  });
}

export function normalizeWebUrl(rawUrl: string): { readonly url: string; readonly domain: string } {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('URL is required');
  }
  const trimmed = rawUrl.trim();
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/.test(trimmed);
  const candidate = hasExplicitScheme ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  const domain = parsed.hostname.replace(/^www\./i, '');
  if (!domain) {
    throw new Error(`Invalid URL host: ${rawUrl}`);
  }
  return Object.freeze({ url: parsed.toString(), domain });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function cleanText(raw: string | undefined, maxLength: number): string | undefined {
  if (!raw) return undefined;
  const normalized = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (!normalized) return undefined;
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized;
}

function extractMetaMap(html: string): Map<string, string> {
  const metas = new Map<string, string>();
  const metaTagPattern = /<meta\b[^>]*>/gi;
  const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

  for (const tagMatch of html.matchAll(metaTagPattern)) {
    const tag = tagMatch[0];
    let key: string | undefined;
    let content: string | undefined;
    for (const attr of tag.matchAll(attrPattern)) {
      const name = attr[1].toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      if (name === 'property' || name === 'name') {
        key = value.trim().toLowerCase();
      } else if (name === 'content') {
        content = value;
      }
    }
    if (key && content !== undefined && !metas.has(key)) {
      metas.set(key, content);
    }
  }
  return metas;
}

function resolveOptionalImageUrl(rawImage: string | undefined, baseUrl: string): string | undefined {
  if (!rawImage) return undefined;
  const decoded = decodeHtmlEntities(rawImage).trim();
  if (!decoded) return undefined;
  try {
    const resolved = new URL(decoded, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseLinkMetadataHtml(html: string, url: string, domain: string): LinkMetadata {
  const sample = html.length > MAX_HTML_CHARS ? html.slice(0, MAX_HTML_CHARS) : html;
  const metas = extractMetaMap(sample);
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sample);

  const title = cleanText(metas.get('og:title'), MAX_TITLE_LENGTH)
    ?? cleanText(metas.get('twitter:title'), MAX_TITLE_LENGTH)
    ?? cleanText(titleMatch?.[1], MAX_TITLE_LENGTH)
    ?? domain;

  const description = cleanText(metas.get('og:description'), MAX_DESCRIPTION_LENGTH)
    ?? cleanText(metas.get('twitter:description'), MAX_DESCRIPTION_LENGTH)
    ?? cleanText(metas.get('description'), MAX_DESCRIPTION_LENGTH);

  const imageUrl = resolveOptionalImageUrl(metas.get('og:image') ?? metas.get('twitter:image'), url);

  return Object.freeze({
    url,
    title,
    ...(description ? { description } : {}),
    domain,
    ...(imageUrl ? { imageUrl } : {}),
  });
}

export async function fetchLinkMetadata(
  rawUrl: string,
  options: FetchLinkMetadataOptions = {},
): Promise<LinkMetadata> {
  const { url, domain } = normalizeWebUrl(rawUrl);
  const fallback: LinkMetadata = Object.freeze({ url, title: domain, domain });
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(100, Math.min(30_000, Number(options.timeoutMs)))
    : DEFAULT_FETCH_TIMEOUT_MS;

  if (typeof fetch !== 'function') {
    return fallback;
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
  const timer = controller
    ? setTimeout(() => {
      controller.abort();
    }, timeoutMs)
    : undefined;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      return fallback;
    }
    const html = await response.text();
    if (!html) {
      return fallback;
    }
    return parseLinkMetadataHtml(html, url, domain);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const length = bytes.length;
  for (let i = 0; i < length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < length;
    const hasB2 = i + 2 < length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      BASE64_ALPHABET[(triplet >> 18) & 0x3f]
        + BASE64_ALPHABET[(triplet >> 12) & 0x3f]
        + (hasB1 ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=')
        + (hasB2 ? BASE64_ALPHABET[triplet & 0x3f] : '='),
    );
  }
  return chunks.join('');
}

function sniffRasterImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return 'image/gif';
  }
  if (bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  return null;
}

function resolveRasterImageMimeType(contentTypeHeader: string | null, bytes: Uint8Array): string | null {
  const raw = contentTypeHeader?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (raw === 'image/svg+xml') return null;
  if (raw.startsWith('image/')) return raw;
  if (!raw || raw === 'application/octet-stream') {
    return sniffRasterImageMime(bytes);
  }
  return null;
}

export async function downloadRemoteImageAsset(
  repository: Pick<BoardRepository, 'saveBoardAsset'>,
  boardId: string,
  imageUrl: string,
  timeoutMs = DEFAULT_IMAGE_TIMEOUT_MS,
): Promise<DownloadedRemoteImageAsset | null> {
  let normalizedUrl: string;
  try {
    assertValidBoardId(boardId);
    normalizedUrl = normalizeWebUrl(imageUrl).url;
  } catch {
    return null;
  }

  if (typeof fetch !== 'function') {
    return null;
  }

  const clampedTimeout = Number.isFinite(timeoutMs)
    ? Math.max(100, Math.min(30_000, Number(timeoutMs)))
    : DEFAULT_IMAGE_TIMEOUT_MS;
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
  const timer = controller
    ? setTimeout(() => {
      controller.abort();
    }, clampedTimeout)
    : undefined;

  try {
    const response = await fetch(normalizedUrl, {
      method: 'GET',
      headers: { Accept: 'image/*,*/*;q=0.1' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return null;

    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader) {
      const declaredBytes = Number.parseInt(lengthHeader, 10);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_REMOTE_IMAGE_BYTES) {
        return null;
      }
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_REMOTE_IMAGE_BYTES) {
      return null;
    }

    const mimeType = resolveRasterImageMimeType(response.headers.get('content-type'), bytes);
    if (!mimeType) return null;

    const base64 = bytesToBase64(bytes);
    const saved = await repository.saveBoardAsset(boardId, base64, { mimeType });
    return Object.freeze({
      assetId: saved.assetId,
      uri: saved.uri,
      asset: saved.asset,
      mimeType,
    });
  } catch {
    return null;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
