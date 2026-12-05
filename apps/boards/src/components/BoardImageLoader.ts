import {
  createDefaultCanvasImageLoader,
  DEFAULT_MAX_ENCODED_IMAGE_BYTES,
  type CanvasImageSourceLoader,
} from '@canvexa/react-native';
import { File } from 'expo-file-system';

const MAX_LOCAL_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LOCAL_STAGED_BYTES = 24 * 1024 * 1024;
const DATA_URI_PREFIX = /^data:image\/[a-z0-9.+-]+(?:;[^;,]*)*;base64,/i;

function readSafeFileSize(file: File, fallbackBytes: number): number {
  try {
    const size = file.size;
    if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
      return size;
    }
  } catch {
    // Ignore synchronous stat errors; existence is validated inside async read().
  }
  return fallbackBytes;
}

/**
 * Canvas image source loader for Canvexa Boards:
 * - Reads local `file://` board assets (Photos, Link Card covers, PDF page-1 previews)
 *   via `expo-file-system`'s `File.base64()` while respecting byte limits and abort signals.
 * - Delegates `data:` and `https://` URIs to `@canvexa/react-native`'s default loader.
 */
export function createBoardCanvasImageLoader(
  maxEncodedBytes = DEFAULT_MAX_ENCODED_IMAGE_BYTES,
): CanvasImageSourceLoader {
  const fallback = createDefaultCanvasImageLoader({ maxEncodedBytes });
  const localLimit = Math.max(maxEncodedBytes, MAX_LOCAL_IMAGE_BYTES);

  return (uri, asset, priority) => {
    if (!uri.startsWith('file://')) {
      return fallback(uri, asset, priority);
    }

    const file = new File(uri);
    const estimatedBytes = Math.min(readSafeFileSize(file, Math.min(maxEncodedBytes, 1024 * 1024)), localLimit);
    const stagedBytes = Math.max(1024, Math.min(MAX_LOCAL_STAGED_BYTES, Math.ceil(estimatedBytes * 3)));

    return {
      kind: 'encoded',
      stagedBytes,
      async read(signal) {
        if (signal.aborted) throw new Error('Image request cancelled');
        if (!file.exists) throw new Error(`Local image file not found: ${uri}`);
        const actualSize = readSafeFileSize(file, 0);
        if (actualSize > localLimit) {
          throw new Error('Local image exceeds byte limit');
        }
        const raw = await file.base64();
        if (signal.aborted) throw new Error('Image request cancelled');
        const cleaned = raw.replace(DATA_URI_PREFIX, '').replace(/\s+/g, '');
        if (!cleaned) throw new Error('Local image file is empty');
        return cleaned;
      },
    };
  };
}
