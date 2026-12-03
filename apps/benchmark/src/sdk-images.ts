import type { AssetRecord, CanvasDocument, CanvasEngine } from '@canvexa/core';
import { fetch } from 'expo/fetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import type { SkImage } from 'react-native-skia';
import { createWorkletRuntime } from 'react-native-worklets';
import { decodeCanvasImage } from '@canvexa/react-native';
import { packagedImageSource } from './sdk-transfer';

import thumbnails from '../assets/media/thumbnails.json';
import b03Thumbnails from '../assets/media/b03-thumbnails.json';
import b03Originals from '../assets/media/b03-originals.json';
import { hasDistinctThumbnail, ImageCache, IMAGE_CACHE_LIMITS, imageRequests, isOriginalImageKey,
  type ImageCacheLimits, type ImageRequest, type ImageSnapshot, type LoadedImage } from '@canvexa/react-native/interaction';

const maxEncodedBytes = 4 * 1024 * 1024;
const empty: ImageSnapshot<SkImage> = { revision: 0, images: {}, thumbnails: {}, pending: 0, failed: 0, residentBytes: 0, peakInFlight: 0,
  elapsedMs: 0, maxDecodeMs: 0 };
type Encoded = string | Uint8Array;
type EncodedSource = { readonly stagedBytes: number; read(signal: AbortSignal): Promise<Encoded> };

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

function bundledImage(base64: string | undefined, delay = 0): EncodedSource {
  if (!base64 || base64.length > Math.ceil(maxEncodedBytes / 3) * 4) throw new Error('Bundled image exceeds its byte limit');
  // Account for both runtime strings and the deferred native encoded data.
  return { stagedBytes: base64.length * 4 + Math.ceil(base64.length * 3 / 4), async read(signal) {
    if (delay) await waitForFixture(delay, signal);
    return base64;
  } };
}

function imageSource(uri: string): EncodedSource {
  const b03 = /^asset:b03\/(\d{2})$/.exec(uri);
  if (b03) return bundledImage(b03Thumbnails[Number(b03[1])]);
  const b03Original = /^asset:b03-original\/(\d{2})$/.exec(uri);
  if (b03Original) return bundledImage(b03Originals[Number(b03Original[1])]);
  if (uri === 'asset:late-thumbnail') return bundledImage(thumbnails[0], 4_500);
  if (uri === 'asset:export-fixture-photo') return bundledImage(thumbnails[0], 3_600);
  if (uri === 'asset:replacement-photo') return bundledImage(thumbnails[1]);
  if (uri === 'asset:damaged-photo') return bundledImage('aW52YWxpZCBpbWFnZQ==', 650);
  const local = packagedImageSource(uri, maxEncodedBytes);
  if (local) return { stagedBytes: local.size * 3, read: local.read };
  if (!uri.startsWith('https://')) throw new Error('No image loader for this URI');
  // Reserve source chunks, the combined buffer, the Worklet input and native encoded data.
  return { stagedBytes: maxEncodedBytes * 4, read: (signal) => readRemoteImage(uri, signal) };
}

async function readRemoteImage(uri: string, signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw new Error('Image request cancelled');
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 10_000);
  try {
    const response = await fetch(uri, { signal: request.signal, credentials: 'omit', redirect: 'error' });
    if (!response.ok || Number(response.headers.get('content-length')) > maxEncodedBytes || !response.body) {
      throw new Error('Image response is unavailable or exceeds its byte limit');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxEncodedBytes) throw new Error('Image response exceeds its byte limit');
        if (chunk.value.byteLength) chunks.push(chunk.value.byteLength === chunk.value.buffer.byteLength ? chunk.value : chunk.value.slice());
      }
    } finally {
      reader.releaseLock();
    }
    const combined = new Uint8Array(bytes);
    let position = 0;
    for (const chunk of chunks) {
      combined.set(chunk, position);
      position += chunk.byteLength;
    }
    return combined;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    request.abort();
  }
}

export function preloadedTile(asset: AssetRecord): boolean {
  return asset.uri === 'asset:fixture-tile' && asset.thumbnailUri === undefined;
}

export function useSdkImages(engine: CanvasEngine, document: CanvasDocument, tile: SkImage,
  { bytes, encodedBytes }: Partial<Pick<ImageCacheLimits, 'bytes' | 'encodedBytes'>> = {}) {
  const atlas = useSharedValue(empty);
  const [status, setStatus] = useState({ ready: 0, originals: 0, pending: 0, failed: 0 });
  const cache = useRef<ImageCache<SkImage> | null>(null);
  const desiredOriginals = useRef<readonly string[]>([]);
  const sync = useCallback(() => {
    cache.current?.sync(imageRequests(engine.scene, engine.document, desiredOriginals.current)
      .filter(({ key, asset }) => isOriginalImageKey(key) || !preloadedTile(asset)));
  }, [engine]);
  const requestOriginals = useCallback((keys: readonly string[]) => {
    desiredOriginals.current = keys;
    sync();
  }, [sync]);
  const pinImages = useCallback((requests: readonly ImageRequest[]) => cache.current?.pin(requests) ?? null, []);
  useEffect(() => {
    let mounted = true;
    let runtime: ReturnType<typeof createWorkletRuntime> | undefined;
    const store = new ImageCache<SkImage>(async (asset, signal, admit, admitEncoded): Promise<LoadedImage<SkImage>> => {
      const candidates = [...new Set(asset.thumbnailUri ? [asset.thumbnailUri, asset.uri] : [asset.uri])];
      for (const candidate of candidates) {
        try {
          if (signal.aborted) break;
          if (candidate === 'asset:fixture-tile') {
            return { image: tile, bytes: tile.width() * tile.height() * 4, discard: () => {},
              thumbnail: hasDistinctThumbnail(asset) && candidate === asset.thumbnailUri };
          }
          const source = imageSource(candidate);
          const loaded = await admitEncoded(source.stagedBytes, async () => {
            const encoded = await source.read(signal);
            if (signal.aborted) return null;
            const worker = runtime ??= createWorkletRuntime({ name: 'Canvexa image decode', enableEventLoop: true, enableNetworking: false });
            return decodeCanvasImage(worker, encoded, admit, signal);
          });
          if (loaded) return { ...loaded, thumbnail: hasDistinctThumbnail(asset) && candidate === asset.thumbnailUri };
        } catch {
          if (signal.aborted) break;
        }
      }
      throw new Error('Image data is unavailable');
    }, (snapshot) => {
      if (!mounted) return;
      atlas.set(snapshot);
      const keys = Object.keys(snapshot.images);
      const originals = keys.filter(isOriginalImageKey).length;
      setStatus({ ready: keys.length - originals, originals, pending: snapshot.pending, failed: snapshot.failed });
    }, { ...IMAGE_CACHE_LIMITS, bytes: bytes ?? IMAGE_CACHE_LIMITS.bytes, encodedBytes });
    cache.current = store;
    return () => {
      mounted = false;
      store.sync([]);
      cache.current = null;
    };
  }, [atlas, tile, bytes, encodedBytes]);
  useEffect(sync, [document, bytes, encodedBytes, sync, tile]);
  return { atlas, status, requestOriginals, pinImages };
}
