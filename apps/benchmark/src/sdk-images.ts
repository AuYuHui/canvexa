import type { AssetRecord, CanvasDocument, CanvasEngine } from '@canvexa/core';
import {
  createDefaultCanvasImageLoader, DEFAULT_MAX_ENCODED_IMAGE_BYTES, isOriginalImageKey, useCanvasImages,
  type CanvasImageEncodedSource, type CanvasImageSourceLoader, type CanvasResourceLedger,
  type ImageCacheLimits, type ImageRequest,
} from '@canvexa/react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { useCallback } from 'react';
import type { SkImage } from 'react-native-skia';
import { packagedImageSource } from './sdk-transfer';

import thumbnails from '../assets/media/thumbnails.json';
import b03Thumbnails from '../assets/media/b03-thumbnails.json';
import b03Originals from '../assets/media/b03-originals.json';

const maxEncodedBytes = DEFAULT_MAX_ENCODED_IMAGE_BYTES;
const remoteLoader = createDefaultCanvasImageLoader({
  maxEncodedBytes,
  fetch: expoFetch as unknown as typeof globalThis.fetch,
});

function waitForFixture(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error('Image request cancelled')); return; }
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new Error('Image request cancelled'));
    };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function bundledImage(base64: string | undefined, delay = 0): CanvasImageEncodedSource {
  if (!base64 || base64.length > Math.ceil(maxEncodedBytes / 3) * 4) throw new Error('Bundled image exceeds its byte limit');
  // Account for both runtime strings and the deferred native encoded data.
  return {
    kind: 'encoded',
    stagedBytes: base64.length * 4 + Math.ceil((base64.length * 3) / 4),
    async read(signal) {
      if (delay) await waitForFixture(delay, signal);
      return base64;
    },
  };
}

function benchmarkEncodedSource(uri: string): CanvasImageEncodedSource | undefined {
  const b03 = /^asset:b03\/(\d{2})$/.exec(uri);
  if (b03) return bundledImage(b03Thumbnails[Number(b03[1])]);
  const b03Original = /^asset:b03-original\/(\d{2})$/.exec(uri);
  if (b03Original) return bundledImage(b03Originals[Number(b03Original[1])]);
  const adaptive = /^asset:adaptive-(thumbnail|original|pressure)\/(\d{2})$/.exec(uri);
  if (adaptive) {
    const index = Number(adaptive[2]);
    return adaptive[1] === 'thumbnail' ? bundledImage(b03Thumbnails[index], 25)
      : bundledImage(b03Originals[index], adaptive[1] === 'pressure' ? 1280 : 20);
  }
  if (uri === 'asset:late-thumbnail') return bundledImage(thumbnails[0], 4_500);
  if (uri === 'asset:export-fixture-photo') return bundledImage(thumbnails[0], 3_600);
  if (uri === 'asset:replacement-photo') return bundledImage(thumbnails[1]);
  if (uri === 'asset:damaged-photo') return bundledImage('aW52YWxpZCBpbWFnZQ==', 650);
  const local = packagedImageSource(uri, maxEncodedBytes);
  if (local) return { kind: 'encoded', stagedBytes: local.size * 3, read: local.read };
  return undefined;
}

export function preloadedTile(asset: AssetRecord): boolean {
  return asset.uri === 'asset:fixture-tile' && asset.thumbnailUri === undefined;
}

function shouldSkipPreloadedTile({ key, asset }: ImageRequest): boolean {
  return !isOriginalImageKey(key) && preloadedTile(asset);
}

export function useSdkImages(
  engine: CanvasEngine,
  document: CanvasDocument,
  tile: SkImage,
  { bytes, encodedBytes }: Partial<Pick<ImageCacheLimits, 'bytes' | 'encodedBytes'>> = {},
  adaptive = false,
  ledger?: CanvasResourceLedger,
) {
  const loader = useCallback<CanvasImageSourceLoader>((uri, asset, priority) => {
    if (uri === 'asset:fixture-tile') {
      return {
        kind: 'preloaded',
        image: tile,
        bytes: tile.width() * tile.height() * 4,
        discard: () => {},
      };
    }
    return benchmarkEncodedSource(uri) ?? remoteLoader(uri, asset, priority);
  }, [tile]);

  const { atlas, status, requestOriginals, requestViewportImages, pinImages } = useCanvasImages(engine, {
    document,
    bytes,
    encodedBytes,
    adaptive,
    ledger,
    loader,
    shouldSkipRequest: shouldSkipPreloadedTile,
  });

  return { atlas, status, requestOriginals, requestViewportImages, pinImages };
}
