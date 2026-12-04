import type { AssetRecord, CanvasDocument, CanvasEngine } from '@canvexa/core';
import { fetch } from 'expo/fetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, type SkImage } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { decodeCanvasImage, type CanvasImageDemand } from '@canvexa/react-native';
import { packagedImageSource } from './sdk-transfer';

import thumbnails from '../assets/media/thumbnails.json';
import b03Thumbnails from '../assets/media/b03-thumbnails.json';
import b03Originals from '../assets/media/b03-originals.json';
import { hasDistinctThumbnail, ImageCache, IMAGE_CACHE_LIMITS, imageRequests, isOriginalImageKey, sameCanvasSceneStamp,
  type CanvasResourceLedger, type ImageCacheLimits, type ImageRequest, type ImageSnapshot, type LoadedImage } from '@canvexa/react-native/interaction';

let decodeRuntime: ReturnType<typeof createWorkletRuntime> | undefined;

const maxEncodedBytes = 4 * 1024 * 1024;
const empty: ImageSnapshot<SkImage> = { revision: 0, images: {}, thumbnails: {}, pending: 0, failed: 0, residentBytes: 0, peakInFlight: 0,
  elapsedMs: 0, maxDecodeMs: 0 };
const emptyPrefetch = { requested: 0, ready: 0, bytes: 0, hits: 0, cancelled: 0 };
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
  { bytes, encodedBytes }: Partial<Pick<ImageCacheLimits, 'bytes' | 'encodedBytes'>> = {}, adaptive = false, ledger?: CanvasResourceLedger) {
  const atlas = useSharedValue(empty);
  const [status, setStatus] = useState({ ready: 0, originals: 0, pending: 0, failed: 0, prefetch: emptyPrefetch });
  const cache = useRef<ImageCache<SkImage> | null>(null);
  const desiredOriginals = useRef<readonly string[]>([]);
  const demand = useRef<CanvasImageDemand | null>(null);
  const sync = useCallback(() => {
    const { scene, document } = engine;
    const current = demand.current;
    const matched = current && current.stamp.documentGeneration === scene.stamp.documentGeneration && current.stamp.documentId === scene.stamp.documentId;
    const required = adaptive ? new Set(matched ? current.required : []) : undefined;
    const wanted = imageRequests(scene, document, adaptive && matched ? current.originals : desiredOriginals.current, required)
      .filter(({ key, asset }) => isOriginalImageKey(key) || !preloadedTile(asset));
    const prefetch = adaptive && current && sameCanvasSceneStamp(current.stamp, scene.stamp)
      ? imageRequests(scene, document, [], new Set(current.prefetch)) : [];
    cache.current?.sync(wanted, prefetch);
  }, [adaptive, engine]);
  const requestViewportImages = useCallback((next: CanvasImageDemand) => {
    if (!adaptive || !sameCanvasSceneStamp(next.stamp, engine.scene.stamp)) return;
    demand.current = next;
    sync();
  }, [adaptive, engine, sync]);
  const requestOriginals = useCallback((keys: readonly string[]) => {
    desiredOriginals.current = keys;
    sync();
  }, [sync]);
  const pinImages = useCallback((requests: readonly ImageRequest[]) => cache.current?.pin(requests) ?? null, []);
  useEffect(() => {
    let mounted = true;
    let pendingSnapshot: ImageSnapshot<SkImage> | null = null;
    let publishTimer: ReturnType<typeof setTimeout> | null = null;
    const flushSnapshot = (snapshot: ImageSnapshot<SkImage>) => {
      if (!mounted) return;
      atlas.set(snapshot);
      const keys = Object.keys(snapshot.images);
      const originals = keys.filter(isOriginalImageKey).length;
      setStatus({ ready: keys.length - originals, originals, pending: snapshot.pending, failed: snapshot.failed, prefetch: snapshot.prefetch ?? emptyPrefetch });
    };
    const store = new ImageCache<SkImage>(async (asset, signal, admit, admitEncoded, priority): Promise<LoadedImage<SkImage>> => {
      const candidates = priority === 'prefetch' ? (asset.thumbnailUri ? [asset.thumbnailUri] : [])
        : [...new Set(asset.thumbnailUri ? [asset.thumbnailUri, asset.uri] : [asset.uri])];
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
            const worker = decodeRuntime ??= createWorkletRuntime({ name: 'Canvexa image decode', enableEventLoop: true, enableNetworking: false });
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
      // Coalesce burst decode completions so large image loads (e.g. B03 100 images) do not
      // serialize O(N^2) intermediate Shareable SkImage atlases across runtimes.
      if (snapshot.pending === 0) {
        if (publishTimer !== null) {
          clearTimeout(publishTimer);
          publishTimer = null;
        }
        pendingSnapshot = null;
        flushSnapshot(snapshot);
        return;
      }
      pendingSnapshot = snapshot;
      if (publishTimer === null) {
        publishTimer = setTimeout(() => {
          publishTimer = null;
          const next = pendingSnapshot;
          pendingSnapshot = null;
          if (next) flushSnapshot(next);
        }, 32);
      }
    }, { ...IMAGE_CACHE_LIMITS, bytes: bytes ?? IMAGE_CACHE_LIMITS.bytes, encodedBytes }, ledger);
    cache.current = store;
    return () => {
      mounted = false;
      pendingSnapshot = null;
      if (publishTimer !== null) {
        clearTimeout(publishTimer);
        publishTimer = null;
      }
      cache.current = null;
      store.sync([]);
      atlas.set(empty);
      let disposed = false;
      const disposeStore = () => {
        if (disposed) return;
        disposed = true;
        store.dispose();
        if (typeof scheduleOnUI === 'function') {
          scheduleOnUI(() => {
            'worklet';
            try {
              if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
            } catch {
              // Ignore when GPU is unavailable.
            }
          });
        }
      };
      if (typeof scheduleOnUI === 'function' && typeof scheduleOnRN === 'function') {
        scheduleOnUI(() => {
          'worklet';
          atlas.set(empty);
          scheduleOnRN(disposeStore);
        });
      } else {
        disposeStore();
      }
    };
  }, [atlas, tile, bytes, encodedBytes, ledger]);
  useEffect(sync, [document, bytes, encodedBytes, sync, tile]);
  return { atlas, status, requestOriginals, requestViewportImages, pinImages };
}
