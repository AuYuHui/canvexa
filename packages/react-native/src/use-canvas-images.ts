import type { AssetRecord, CanvasDocument, CanvasEngine } from '@canvexa/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Skia, type SkImage } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { CanvasImageDemand } from './canvas-image-demand.js';
import { hasActiveGraphiteViews } from './graphite-active-views.js';
import { decodeCanvasImage } from './image-decode.js';
import type { CanvasResourceLedger } from './resource-ledger.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import {
  hasDistinctThumbnail, ImageCache, IMAGE_CACHE_LIMITS, imageRequests, isOriginalImageKey,
  type ImageLoadPriority, type ImagePin, type ImageRequest, type ImageSnapshot, type LoadedImage,
} from './sdk-image-cache.js';

export const DEFAULT_MAX_ENCODED_IMAGE_BYTES = 4 * 1024 * 1024;
export const DEFAULT_IMAGE_PUBLISH_COALESCE_MS = 32;
const DEFAULT_REMOTE_IMAGE_TIMEOUT_MS = 10_000;
const DATA_IMAGE_BASE64_PREFIX = /^data:image\/[a-z0-9.+-]+(?:;[^;,]*)*;base64,/i;

export type CanvasImageEncodedPayload = string | Uint8Array;

export interface CanvasImageEncodedSource {
  readonly kind: 'encoded';
  readonly stagedBytes: number;
  read(signal: AbortSignal): Promise<CanvasImageEncodedPayload>;
}

export interface CanvasImagePreloadedSource {
  readonly kind: 'preloaded';
  readonly image: SkImage;
  readonly bytes?: number;
  readonly discard?: () => void;
}

export type CanvasImageLoadSource = CanvasImageEncodedSource | CanvasImagePreloadedSource;

export type CanvasImageSourceLoader = (
  uri: string,
  asset: AssetRecord,
  priority: ImageLoadPriority,
) => CanvasImageLoadSource | undefined;

export type CanvasImagePrefetchStatus = NonNullable<ImageSnapshot<SkImage>['prefetch']>;

export interface CanvasImageStatus {
  readonly ready: number;
  readonly originals: number;
  readonly pending: number;
  readonly failed: number;
  readonly prefetch: CanvasImagePrefetchStatus;
}

export interface DefaultCanvasImageLoaderOptions {
  readonly maxEncodedBytes?: number;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export interface UseCanvasImagesOptions {
  readonly enabled?: boolean;
  readonly adaptive?: boolean;
  readonly bytes?: number;
  readonly encodedBytes?: number;
  readonly encodedWaitMs?: number;
  readonly coalesceMs?: number;
  readonly maxEncodedBytes?: number;
  readonly ledger?: CanvasResourceLedger;
  readonly loader?: CanvasImageSourceLoader;
  readonly shouldSkipRequest?: (request: ImageRequest) => boolean;
  readonly document?: CanvasDocument;
}

export interface UseCanvasImagesResult {
  readonly atlas: SharedValue<ImageSnapshot<SkImage>>;
  readonly status: CanvasImageStatus;
  readonly adaptive: boolean;
  readonly enabled: boolean;
  readonly requestViewportImages: (demand: CanvasImageDemand) => void;
  readonly requestOriginals: (keys: readonly string[]) => void;
  readonly pinImages: (requests: readonly ImageRequest[]) => ImagePin<SkImage> | null;
  readonly sync: () => void;
}

const emptyPrefetch: CanvasImagePrefetchStatus = Object.freeze({
  requested: 0,
  ready: 0,
  bytes: 0,
  hits: 0,
  cancelled: 0,
});

const emptySnapshot: ImageSnapshot<SkImage> = Object.freeze({
  revision: 0,
  images: Object.freeze({}),
  thumbnails: Object.freeze({}),
  pending: 0,
  failed: 0,
  residentBytes: 0,
  peakInFlight: 0,
  elapsedMs: 0,
  maxDecodeMs: 0,
});

const emptyStatus: CanvasImageStatus = Object.freeze({
  ready: 0,
  originals: 0,
  pending: 0,
  failed: 0,
  prefetch: emptyPrefetch,
});

let sharedDecodeRuntime: ReturnType<typeof createWorkletRuntime> | undefined;

function getSharedDecodeRuntime(): ReturnType<typeof createWorkletRuntime> {
  sharedDecodeRuntime ??= createWorkletRuntime({
    name: 'Canvexa image decode',
    enableEventLoop: true,
    enableNetworking: false,
  });
  return sharedDecodeRuntime;
}

function estimateBase64DecodedBytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function parseDataImageUri(uri: string, maxEncodedBytes: number): CanvasImageEncodedSource | undefined {
  const match = DATA_IMAGE_BASE64_PREFIX.exec(uri);
  if (!match) return undefined;
  const base64 = uri.slice(match[0].length).replace(/\s+/g, '');
  if (!base64 || base64.length > Math.ceil(maxEncodedBytes / 3) * 4 || estimateBase64DecodedBytes(base64) > maxEncodedBytes) {
    throw new Error('Encoded image exceeds its byte limit');
  }
  return {
    kind: 'encoded',
    stagedBytes: base64.length * 4 + Math.ceil((base64.length * 3) / 4),
    async read(signal) {
      if (signal.aborted) throw new Error('Image request cancelled');
      return base64;
    },
  };
}

export async function readRemoteCanvasImage(
  uri: string,
  signal: AbortSignal,
  options: DefaultCanvasImageLoaderOptions = {},
): Promise<Uint8Array> {
  if (!uri.startsWith('https://')) throw new Error('Remote image URI must use HTTPS');
  if (signal.aborted) throw new Error('Image request cancelled');
  const maxEncodedBytes = options.maxEncodedBytes ?? DEFAULT_MAX_ENCODED_IMAGE_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_IMAGE_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable');

  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, timeoutMs);
  try {
    const response = await fetchImpl(uri, { signal: request.signal, credentials: 'omit', redirect: 'error' });
    const headerLength = response.headers?.get?.('content-length');
    const contentLength = headerLength !== null && headerLength !== undefined ? Number(headerLength) : NaN;
    if (!response.ok || (Number.isFinite(contentLength) && contentLength > maxEncodedBytes)) {
      throw new Error('Image response is unavailable or exceeds its byte limit');
    }
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          if (signal.aborted) throw new Error('Image request cancelled');
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > maxEncodedBytes) throw new Error('Image response exceeds its byte limit');
          if (chunk.value.byteLength) {
            chunks.push(chunk.value.byteLength === chunk.value.buffer.byteLength ? chunk.value : chunk.value.slice());
          }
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
    }
    if (typeof response.arrayBuffer === 'function') {
      const buffer = await response.arrayBuffer();
      if (signal.aborted) throw new Error('Image request cancelled');
      if (buffer.byteLength > maxEncodedBytes) throw new Error('Image response exceeds its byte limit');
      return new Uint8Array(buffer);
    }
    throw new Error('Image response is unavailable or exceeds its byte limit');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    request.abort();
  }
}

export function createDefaultCanvasImageLoader(options: DefaultCanvasImageLoaderOptions = {}): CanvasImageSourceLoader {
  const maxEncodedBytes = options.maxEncodedBytes ?? DEFAULT_MAX_ENCODED_IMAGE_BYTES;
  return (uri) => {
    const dataSource = parseDataImageUri(uri, maxEncodedBytes);
    if (dataSource) return dataSource;
    if (!uri.startsWith('https://')) return undefined;
    // Reserve source chunks, combined buffer, worklet input and native encoded data.
    return {
      kind: 'encoded',
      stagedBytes: maxEncodedBytes * 4,
      read: (signal) => readRemoteCanvasImage(uri, signal, options),
    };
  };
}

export function useCanvasImages(
  engine: CanvasEngine,
  options: UseCanvasImagesOptions = {},
): UseCanvasImagesResult {
  const {
    enabled = true,
    adaptive = true,
    bytes,
    encodedBytes,
    encodedWaitMs,
    coalesceMs = DEFAULT_IMAGE_PUBLISH_COALESCE_MS,
    maxEncodedBytes = DEFAULT_MAX_ENCODED_IMAGE_BYTES,
    ledger,
    loader,
    shouldSkipRequest,
    document,
  } = options;

  const atlas = useSharedValue<ImageSnapshot<SkImage>>(emptySnapshot);
  const [status, setStatus] = useState<CanvasImageStatus>(emptyStatus);
  const cache = useRef<ImageCache<SkImage> | null>(null);
  const desiredOriginals = useRef<readonly string[]>([]);
  const demand = useRef<CanvasImageDemand | null>(null);
  const loaderRef = useRef(loader);
  const shouldSkipRequestRef = useRef(shouldSkipRequest);

  useEffect(() => {
    loaderRef.current = loader;
  }, [loader]);

  useEffect(() => {
    shouldSkipRequestRef.current = shouldSkipRequest;
  }, [shouldSkipRequest]);

  const sync = useCallback(() => {
    if (!enabled) return;
    const { scene, document: currentDocument } = engine;
    const current = demand.current;
    const matched = current
      && current.stamp.documentGeneration === scene.stamp.documentGeneration
      && current.stamp.documentId === scene.stamp.documentId;
    const required = adaptive ? new Set(matched ? current.required : []) : undefined;
    const originals = adaptive && matched
      ? (desiredOriginals.current.length ? [...current.originals, ...desiredOriginals.current] : current.originals)
      : desiredOriginals.current;
    const skip = shouldSkipRequestRef.current;
    const wanted = imageRequests(scene, currentDocument, originals, required)
      .filter((request) => !skip || !skip(request));
    const prefetch = adaptive && current && sameCanvasSceneStamp(current.stamp, scene.stamp)
      ? imageRequests(scene, currentDocument, [], new Set(current.prefetch))
        .filter((request) => !skip || !skip(request))
      : [];
    cache.current?.sync(wanted, prefetch);
  }, [adaptive, enabled, engine]);

  const requestViewportImages = useCallback((next: CanvasImageDemand) => {
    if (!enabled || !adaptive || !sameCanvasSceneStamp(next.stamp, engine.scene.stamp)) return;
    demand.current = next;
    sync();
  }, [adaptive, enabled, engine, sync]);

  const requestOriginals = useCallback((keys: readonly string[]) => {
    desiredOriginals.current = keys;
    if (!enabled) return;
    sync();
  }, [enabled, sync]);

  const pinImages = useCallback((requests: readonly ImageRequest[]) => {
    if (!enabled) return null;
    return cache.current?.pin(requests) ?? null;
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      atlas.set(emptySnapshot);
      return;
    }

    let mounted = true;
    let pendingSnapshot: ImageSnapshot<SkImage> | null = null;
    let publishTimer: ReturnType<typeof setTimeout> | null = null;
    let retireTimer: ReturnType<typeof setTimeout> | null = null;
    const defaultLoader = createDefaultCanvasImageLoader({ maxEncodedBytes });

    const flushSnapshot = (snapshot: ImageSnapshot<SkImage>) => {
      if (!mounted) return;
      atlas.set(snapshot);
      if (store.retiredCount > 0 && retireTimer === null) {
        retireTimer = setTimeout(() => {
          retireTimer = null;
          if (mounted) store.flushRetired();
        }, 150);
      }
      const keys = Object.keys(snapshot.images);
      const originals = keys.filter(isOriginalImageKey).length;
      setStatus({
        ready: keys.length - originals,
        originals,
        pending: snapshot.pending,
        failed: snapshot.failed,
        prefetch: snapshot.prefetch ?? emptyPrefetch,
      });
    };

    const store = new ImageCache<SkImage>(
      async (asset, signal, admit, admitEncoded, priority): Promise<LoadedImage<SkImage>> => {
        const candidates = priority === 'prefetch'
          ? (asset.thumbnailUri ? [asset.thumbnailUri] : [])
          : [...new Set(asset.thumbnailUri ? [asset.thumbnailUri, asset.uri] : [asset.uri])];
        for (const candidate of candidates) {
          try {
            if (signal.aborted) break;
            const resolved = loaderRef.current?.(candidate, asset, priority)
              ?? defaultLoader(candidate, asset, priority);
            if (!resolved) throw new Error('No image loader for this URI');
            const isThumbnail = hasDistinctThumbnail(asset) && candidate === asset.thumbnailUri;
            if (resolved.kind === 'preloaded') {
              const imageBytes = resolved.bytes ?? resolved.image.width() * resolved.image.height() * 4;
              return {
                image: resolved.image,
                bytes: imageBytes,
                discard: resolved.discard ?? (() => {}),
                thumbnail: isThumbnail,
              };
            }
            const loaded = await admitEncoded(resolved.stagedBytes, async () => {
              const encoded = await resolved.read(signal);
              if (signal.aborted) return null;
              return decodeCanvasImage(getSharedDecodeRuntime(), encoded, admit, signal);
            });
            if (loaded) return { ...loaded, thumbnail: isThumbnail };
          } catch {
            if (signal.aborted) break;
          }
        }
        throw new Error('Image data is unavailable');
      },
      (snapshot) => {
        if (!mounted) return;
        // Coalesce burst decode completions so large multi-image loads do not
        // serialize O(N^2) intermediate Shareable SkImage atlases across runtimes.
        if (snapshot.pending === 0 || coalesceMs <= 0) {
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
          }, coalesceMs);
        }
      },
      {
        ...IMAGE_CACHE_LIMITS,
        bytes: bytes ?? IMAGE_CACHE_LIMITS.bytes,
        encodedBytes,
        encodedWaitMs,
      },
      ledger,
    );

    cache.current = store;

    return () => {
      mounted = false;
      pendingSnapshot = null;
      if (publishTimer !== null) {
        clearTimeout(publishTimer);
        publishTimer = null;
      }
      if (retireTimer !== null) {
        clearTimeout(retireTimer);
        retireTimer = null;
      }
      cache.current = null;
      store.sync([]);
      const clearedAt = store.retiredCount;
      atlas.set(emptySnapshot);
      let disposed = false;
      const disposeStore = () => {
        if (disposed) return;
        disposed = true;
        store.dispose();
        if (!hasActiveGraphiteViews() && typeof scheduleOnUI === 'function') {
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
        const currentRevision = atlas.get().revision;
        void clearedAt;
        scheduleOnUI(() => {
          'worklet';
          if (atlas.get().revision <= currentRevision) atlas.set(emptySnapshot);
          scheduleOnRN(disposeStore);
        });
      } else {
        disposeStore();
      }
    };
  }, [atlas, bytes, coalesceMs, enabled, encodedBytes, encodedWaitMs, ledger, maxEncodedBytes]);

  useEffect(() => {
    if (!enabled) return;
    sync();
    if (document !== undefined) return;
    return engine.subscribeScene(sync);
  }, [bytes, coalesceMs, document, enabled, encodedBytes, encodedWaitMs, engine, ledger, maxEncodedBytes, sync]);

  return {
    atlas,
    status: enabled ? status : emptyStatus,
    adaptive,
    enabled,
    requestViewportImages,
    requestOriginals,
    pinImages,
    sync,
  };
}
