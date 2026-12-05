import {
  getElementDrawBounds, importCanvasPackage,
  type CanvasEngine, type CanvasPackageStorage, type JsonObject, type Point, type Rect,
} from '@canvexa/core';
import { layoutMultiDropRects } from '@canvexa/react-native';
import { getImageAsync, getStringAsync, hasImageAsync } from 'expo-clipboard';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { renderPdfPageAsync } from '../../modules/canvas-native-bridge';
import {
  BOARD_ELEMENT_TYPES, classifyClipboardPayload, createFileCardProps, createLinkCardProps,
  createPhotoRectProps, createTextBoxProps,
} from '../elements';
import {
  downloadRemoteImageAsset, fetchLinkMetadata, importLocalMediaAsset,
  type BoardRepository,
} from '../storage';

const EMPTY_CLIPBOARD_STORAGE: CanvasPackageStorage = {
  digest: (base64) => digestStringAsync(CryptoDigestAlgorithm.SHA256, base64),
  async read() {
    throw new Error('Local image assets are not available for clipboard fragments');
  },
  async stage() {
    return { uris: Object.freeze({}), keep: () => {}, discard: async () => {} };
  },
};

function stripDataUriPrefix(raw: string): { readonly base64: string; readonly mimeType: string } {
  const match = /^data:([^;]+);base64,(.*)$/is.exec(raw.trim());
  if (match) {
    return { mimeType: match[1] || 'image/png', base64: match[2].trim() };
  }
  return { mimeType: 'image/png', base64: raw.trim() };
}

function fitDimensions(width?: number | null, height?: number | null, maxSide = 360): readonly [number, number] {
  if (!width || !height || width <= 0 || height <= 0) return [300, 220];
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return [Math.max(120, Math.round(width * scale)), Math.max(96, Math.round(height * scale))];
}

function isImageUri(uri: string): boolean {
  return /\.(png|jpe?g|webp|gif|heic|bmp)(\?.*)?$/i.test(uri);
}

function isPdfUri(uri: string): boolean {
  return /\.pdf(\?.*)?$/i.test(uri);
}

function fileNameFromUri(uri: string): string {
  const cleaned = uri.split('?')[0] ?? uri;
  const last = cleaned.split('/').pop() ?? 'Attachment';
  try {
    return decodeURIComponent(last) || 'Attachment';
  } catch {
    return last || 'Attachment';
  }
}

function translateRootsToAnchor(
  engine: CanvasEngine,
  roots: readonly string[],
  anchor: Point,
): void {
  if (roots.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of roots) {
    const b = getElementDrawBounds(engine.scene, id);
    if (!b) continue;
    minX = Math.min(minX, b[0]);
    minY = Math.min(minY, b[1]);
    maxX = Math.max(maxX, b[0] + b[2]);
    maxY = Math.max(maxY, b[1] + b[3]);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;
  const dx = Math.round(anchor[0] - (minX + maxX) * 0.5);
  const dy = Math.round(anchor[1] - (minY + maxY) * 0.5);
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  engine.transaction('Position pasted items', (tx) => {
    for (const id of roots) {
      const rec = engine.document.elements[id];
      if (!rec) continue;
      const m = rec.transform.matrix;
      tx.setTransform(id, { matrix: [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy] });
    }
  });
}

export interface SmartPasteOptions {
  readonly engine: CanvasEngine;
  readonly repository: BoardRepository;
  readonly boardId: string;
  readonly isDark: boolean;
  readonly nextOrder: () => string;
  readonly nextPosition: (width: number, height: number) => readonly [number, number];
  readonly anchorWorldPoint?: Point;
}

export interface SmartPasteResult {
  readonly message: string;
  readonly roots: readonly string[];
}

/**
 * Freeform smart paste:
 * 1. Canvexa fragment JSON -> import elements (re-centered at `anchorWorldPoint` if given)
 * 2. System clipboard bitmap image -> persist asset + insert Photo card
 * 3. `http(s)://` URL -> fetch OpenGraph metadata + cover image -> insert rich Link Card
 * 4. Plain text -> insert Text Box
 */
export async function smartPasteFromClipboard(options: SmartPasteOptions): Promise<SmartPasteResult> {
  const { engine, repository, boardId, isDark, nextOrder, nextPosition, anchorWorldPoint } = options;

  const [text, hasImage] = await Promise.all([
    getStringAsync().catch(() => ''),
    hasImageAsync().catch(() => false),
  ]);
  const classified = classifyClipboardPayload({ text, hasImage });

  if (classified.kind === 'empty') {
    return { message: 'Clipboard is empty', roots: [] };
  }

  if (classified.kind === 'canvexa-fragment' && classified.text) {
    const expected = engine.captureDocument();
    const result = await importCanvasPackage(engine, classified.text, EMPTY_CLIPBOARD_STORAGE, {
      clipboard: true,
      expected,
    });
    const roots = result.kind === 'selection' ? result.roots : [];
    if (anchorWorldPoint && roots.length > 0) {
      translateRootsToAnchor(engine, roots, anchorWorldPoint);
    }
    return {
      message: roots.length > 0 ? `Pasted ${roots.length} item${roots.length === 1 ? '' : 's'}` : 'Pasted board content',
      roots,
    };
  }

  if (classified.kind === 'image') {
    const clipImage = await getImageAsync({ format: 'png' }).catch(() => null);
    if (!clipImage?.data) {
      return { message: 'Clipboard image could not be read', roots: [] };
    }
    const { base64, mimeType } = stripDataUriPrefix(clipImage.data);
    const rawW = clipImage.size?.width;
    const rawH = clipImage.size?.height;
    const saved = await repository.saveBoardAsset(boardId, base64, {
      mimeType,
    });
    const [width, height] = fitDimensions(rawW, rawH, 360);
    const [x, y] = anchorWorldPoint
      ? [Math.round(anchorWorldPoint[0] - width * 0.5), Math.round(anchorWorldPoint[1] - height * 0.5)]
      : nextPosition(width, height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Paste image', (tx) => {
      tx.putAsset(saved.asset);
      createdId = tx.create('rect', {
        x,
        y,
        order,
        props: createPhotoRectProps(saved.assetId, {
          width,
          height,
          fit: 'cover',
          ...(rawW && rawW > 0 ? { naturalWidth: rawW } : {}),
          ...(rawH && rawH > 0 ? { naturalHeight: rawH } : {}),
        }),
      });
    });
    return { message: 'Pasted photo from clipboard', roots: createdId ? [createdId] : [] };
  }

  if (classified.kind === 'url' && classified.url) {
    const meta = await fetchLinkMetadata(classified.url, { timeoutMs: 4500 });
    const downloaded = meta.imageUrl
      ? await downloadRemoteImageAsset(repository, boardId, meta.imageUrl, 4500)
      : null;
    const props = createLinkCardProps(meta.url, {
      title: meta.title,
      domain: meta.domain,
      ...(meta.description ? { description: meta.description } : {}),
      ...(downloaded ? { imageAssetId: downloaded.assetId } : {}),
    });
    const [x, y] = anchorWorldPoint
      ? [Math.round(anchorWorldPoint[0] - props.width * 0.5), Math.round(anchorWorldPoint[1] - props.height * 0.5)]
      : nextPosition(props.width, props.height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Paste link card', (tx) => {
      if (downloaded) tx.putAsset(downloaded.asset);
      createdId = tx.create(BOARD_ELEMENT_TYPES.linkCard, { x, y, order, props });
    });
    return { message: `Pasted link: ${meta.domain}`, roots: createdId ? [createdId] : [] };
  }

  const content = (classified.text ?? '').trim();
  const textProps = createTextBoxProps({
    text: content,
    width: Math.min(420, Math.max(200, content.length * 10)),
    textColor: isDark ? '#F8FAFC' : '#0F172A',
  });
  const [x, y] = anchorWorldPoint
    ? [Math.round(anchorWorldPoint[0] - textProps.width * 0.5), Math.round(anchorWorldPoint[1] - textProps.height * 0.5)]
    : nextPosition(textProps.width, textProps.height);
  const order = nextOrder();
  let createdId = '';
  engine.transaction('Paste text', (tx) => {
    createdId = tx.create(BOARD_ELEMENT_TYPES.textbox, { x, y, order, props: textProps });
  });
  return { message: 'Pasted text box', roots: createdId ? [createdId] : [] };
}

export interface ExternalDropInsertOptions {
  readonly engine: CanvasEngine;
  readonly repository: BoardRepository;
  readonly boardId: string;
  readonly isDark: boolean;
  readonly worldPoint: Point;
  readonly uris: readonly string[];
  readonly text?: string;
  readonly nextOrder: () => string;
}

interface PreparedDropElement {
  readonly type: string;
  readonly width: number;
  readonly height: number;
  readonly props: JsonObject;
  readonly asset?: Parameters<Parameters<CanvasEngine['transaction']>[1]>[0]['putAsset'] extends (a: infer A) => unknown ? A : never;
}

/** Inserts one or more externally dropped URIs / URLs / text items in a single atomic Undo transaction. */
export async function insertExternalDropItems(options: ExternalDropInsertOptions): Promise<SmartPasteResult> {
  const { engine, repository, boardId, isDark, worldPoint, uris, text, nextOrder } = options;
  const prepared: PreparedDropElement[] = [];

  for (const rawUri of uris) {
    const uri = rawUri.trim();
    if (!uri) continue;
    if (/^https?:\/\//i.test(uri)) {
      const meta = await fetchLinkMetadata(uri, { timeoutMs: 4500 });
      const downloaded = meta.imageUrl
        ? await downloadRemoteImageAsset(repository, boardId, meta.imageUrl, 4500)
        : null;
      const props = createLinkCardProps(meta.url, {
        title: meta.title,
        domain: meta.domain,
        ...(meta.description ? { description: meta.description } : {}),
        ...(downloaded ? { imageAssetId: downloaded.assetId } : {}),
      });
      prepared.push({
        type: BOARD_ELEMENT_TYPES.linkCard,
        width: props.width,
        height: props.height,
        props,
        ...(downloaded ? { asset: downloaded.asset } : {}),
      });
      continue;
    }

    if (isImageUri(uri)) {
      const { asset } = await importLocalMediaAsset(boardId, uri);
      const props = createPhotoRectProps(asset.id, { width: 300, height: 220, fit: 'cover' });
      prepared.push({ type: 'rect', width: 300, height: 220, props, asset });
      continue;
    }

    const name = fileNameFromUri(uri);
    const { localUri } = await importLocalMediaAsset(boardId, uri);
    const isPdf = isPdfUri(localUri) || isPdfUri(name);
    const rendered = isPdf ? await renderPdfPageAsync(localUri, 0, 560) : null;
    const savedPreview = rendered
      ? await repository.saveBoardAsset(boardId, rendered.base64Png, {
        mimeType: 'image/png',
      })
      : null;
    const props = createFileCardProps(name, localUri, {
      ...(isPdf ? { mimeType: 'application/pdf' } : {}),
      ...(rendered ? { pageCount: rendered.pageCount } : {}),
      ...(savedPreview ? { previewAssetId: savedPreview.assetId } : {}),
    });
    prepared.push({
      type: BOARD_ELEMENT_TYPES.fileCard,
      width: props.width,
      height: props.height,
      props,
      ...(savedPreview ? { asset: savedPreview.asset } : {}),
    });
  }

  if (prepared.length === 0 && typeof text === 'string' && text.trim().length > 0) {
    const classified = classifyClipboardPayload({ text });
    if (classified.kind === 'url' && classified.url) {
      const meta = await fetchLinkMetadata(classified.url, { timeoutMs: 4500 });
      const downloaded = meta.imageUrl
        ? await downloadRemoteImageAsset(repository, boardId, meta.imageUrl, 4500)
        : null;
      const props = createLinkCardProps(meta.url, {
        title: meta.title,
        domain: meta.domain,
        ...(meta.description ? { description: meta.description } : {}),
        ...(downloaded ? { imageAssetId: downloaded.assetId } : {}),
      });
      prepared.push({
        type: BOARD_ELEMENT_TYPES.linkCard,
        width: props.width,
        height: props.height,
        props,
        ...(downloaded ? { asset: downloaded.asset } : {}),
      });
    } else if (classified.kind === 'plain-text' && classified.text) {
      const clean = classified.text.trim();
      const props = createTextBoxProps({
        text: clean,
        width: Math.min(420, Math.max(200, clean.length * 10)),
        textColor: isDark ? '#F8FAFC' : '#0F172A',
      });
      prepared.push({ type: BOARD_ELEMENT_TYPES.textbox, width: props.width, height: props.height, props });
    }
  }

  if (prepared.length === 0) {
    return { message: 'Nothing dropped onto board', roots: [] };
  }

  const rects: readonly Rect[] = layoutMultiDropRects(
    worldPoint,
    prepared.map((item): Point => [item.width, item.height]),
    { gap: 24, maxColumns: 3 },
  );
  const baseOrder = nextOrder();
  const createdIds: string[] = [];

  engine.transaction(prepared.length === 1 ? 'Drop item' : `Drop ${prepared.length} items`, (tx) => {
    for (let i = 0; i < prepared.length; i += 1) {
      const item = prepared[i];
      const rect = rects[i];
      if (item.asset) tx.putAsset(item.asset);
      const id = tx.create(item.type, {
        x: Math.round(rect[0]),
        y: Math.round(rect[1]),
        order: i === 0 ? baseOrder : `${baseOrder}${i}`,
        props: item.props,
      });
      if (id) createdIds.push(id);
    }
  });

  return {
    message: createdIds.length === 1 ? 'Dropped item onto board' : `Dropped ${createdIds.length} items`,
    roots: createdIds,
  };
}
