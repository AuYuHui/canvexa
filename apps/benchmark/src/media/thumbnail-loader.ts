import { useEffect } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { Skia, type SkImage } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime } from 'react-native-worklets';

import thumbnails from '../../assets/media/thumbnails.json';

const BATCH_SIZE = 8;

async function prepareThumbnail(api: typeof Skia, source: string) {
  'worklet';
  const data = api.Data.fromBase64(source);
  const encoded = api.Image.MakeFromEncoded(data);
  data.dispose();
  if (!encoded) throw new Error('Could not decode the fixture JPEG');

  let raster: SkImage | undefined;
  let texture: SkImage | undefined;
  try {
    raster = await encoded.makeRasterImage();
    texture = raster.makeTextureImage({ mipmapped: true });
    return texture;
  } finally {
    if (encoded !== raster && encoded !== texture) encoded.dispose();
    if (raster && raster !== texture) raster.dispose();
  }
}

async function prepareBatch(
  api: typeof Skia,
  sources: readonly string[],
  ready: (images: SkImage[]) => void,
  fail: (reason: string) => void,
) {
  'worklet';
  try {
    const batch = await Promise.all(sources.map((source) => prepareThumbnail(api, source)));
    scheduleOnRN(ready, batch);
  } catch (error) {
    scheduleOnRN(fail, String(error));
  }
}

export function useThumbnailLoader(
  count: number,
  photos: SharedValue<SkImage[]>,
  onProgress: (ready: number, elapsedMs: number) => void,
  onError: (message: string) => void,
) {
  useEffect(() => {
    const runtime = createWorkletRuntime({
      name: 'Canvexa media loader',
      enableEventLoop: true,
      enableNetworking: false,
    });
    const started = performance.now();
    let loaded: SkImage[] = [];
    let cancelled = false;

    const next = () => {
      const size = Math.min(BATCH_SIZE, count - loaded.length);
      const sources = Array.from(
        { length: size },
        (_, index) => thumbnails[(loaded.length + index) % thumbnails.length],
      );
      scheduleOnRuntime(runtime, prepareBatch, Skia, sources, accept, fail);
    };

    const accept = (batch: SkImage[]) => {
      if (cancelled) {
        batch.forEach((texture) => texture.dispose());
        return;
      }
      loaded = [...loaded, ...batch];
      photos.set(loaded);
      onProgress(loaded.length, performance.now() - started);
      if (loaded.length < count) next();
    };

    const fail = (message: string) => {
      if (!cancelled) onError(message);
    };

    next();
    return () => {
      cancelled = true;
      photos.set([]);
      loaded = [];
    };
  }, [count, onError, onProgress, photos]);
}
