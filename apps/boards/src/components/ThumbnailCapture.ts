import { CanvasExporter, getSceneBounds, type CanvasEngine, type Rect } from '@canvexa/core';
import { createSkiaExportRenderer } from '@canvexa/react-native';
import type { BoardMeta, BoardRepository } from '../storage';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUint8Base64(bytes: Uint8Array): string {
  const len = bytes.length;
  let out = '';
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i] ?? 0;
    const b = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
    const c = i + 2 < len ? (bytes[i + 2] ?? 0) : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += i + 1 < len ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < len ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return out;
}

export interface ThumbnailCaptureOptions {
  readonly region?: Rect;
  readonly maxWidth?: number;
  readonly maxHeight?: number;
}

/**
 * Renders a compact PNG thumbnail of the board (or a specific scene viewport rect)
 * via CanvasExporter + createSkiaExportRenderer and returns raw base64 PNG bytes.
 */
export async function renderBoardThumbnailBase64(
  engine: CanvasEngine,
  options: ThumbnailCaptureOptions = {},
): Promise<string | null> {
  const maxWidth = options.maxWidth ?? 400;
  const maxHeight = options.maxHeight ?? 250;
  try {
    let region: Rect;
    if (options.region && options.region[2] > 0 && options.region[3] > 0) {
      region = options.region;
    } else {
      const content = getSceneBounds(engine.scene);
      if (!content || content[2] <= 0 || content[3] <= 0) {
        return null;
      }
      const pad = 48;
      region = [content[0] - pad, content[1] - pad, content[2] + pad * 2, content[3] + pad * 2];
    }

    const scale = Math.max(0.1, Math.min(2, maxWidth / region[2], maxHeight / region[3]));
    const exporter = new CanvasExporter(createSkiaExportRenderer({ pinImages: () => null }));
    const snapshot = exporter.capture(engine, {
      format: 'png',
      target: { region },
      scale,
      assetPolicy: 'placeholder',
    });
    const { bytes } = await exporter.start(snapshot).result;
    if (!bytes || bytes.length === 0) return null;
    return encodeUint8Base64(bytes);
  } catch {
    return null;
  }
}

/** Captures and persists a board's live PNG thumbnail (capped by timeoutMs so navigation stays snappy). */
export async function captureAndPersistBoardThumbnail(
  engine: CanvasEngine,
  repository: BoardRepository,
  boardId: string,
  onBoardUpdated: (meta: BoardMeta) => void,
  timeoutMs = 450,
): Promise<void> {
  await Promise.race([
    renderBoardThumbnailBase64(engine)
      .then(async (b64) => {
        if (!b64) return;
        await repository.saveBoardThumbnail(boardId, b64);
        const refreshed = await repository.getBoardMeta(boardId);
        if (refreshed) onBoardUpdated(refreshed);
      })
      .catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

/** Captures and persists a scene's live viewport PNG thumbnail and notifies the caller. */
export async function captureAndPersistSceneThumbnail(
  engine: CanvasEngine,
  repository: BoardRepository,
  boardId: string,
  sceneId: string,
  region: Rect,
  onBoardUpdated: (meta: BoardMeta) => void,
): Promise<void> {
  try {
    const b64 = await renderBoardThumbnailBase64(engine, { region, maxWidth: 320, maxHeight: 200 });
    if (!b64) return;
    await repository.saveSceneThumbnail(boardId, sceneId, b64);
    const refreshed = await repository.getBoardMeta(boardId);
    if (refreshed) onBoardUpdated(refreshed);
  } catch {
    // Non-fatal: scene stays saved with numeric badge fallback.
  }
}
