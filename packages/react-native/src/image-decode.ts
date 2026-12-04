import { ColorType, Skia, type SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets';
import type { ImageRasterAdmission, LoadedImage } from './sdk-image-cache.js';

type Encoded = string | Uint8Array;

interface WorkerEncodedStore {
  __canvexaEncodedImages?: Map<number, SkImage>;
  __canvexaNextEncodedToken?: number;
}

function rasterBytes(image: SkImage): number {
  'worklet';
  const { width, height, colorType } = image.getImageInfo();
  if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 4_194_304
    || colorType < ColorType.Alpha_8 || colorType > ColorType.RGBA_F32) return 0;
  if (colorType === ColorType.RGBA_F32) return width * height * 16;
  const wide = colorType === ColorType.BGRA_10101010_XR || colorType === ColorType.RGBA_10x6 || colorType >= ColorType.RGBA_F16Norm;
  return width * height * (wide ? 8 : 4);
}

function inspectEncodedImage(api: typeof Skia, bytes: Encoded, finish: (token: number, rasterSize: number) => void) {
  'worklet';
  let encoded: SkImage | null = null;
  let rasterSize = 0;
  try {
    const data = typeof bytes === 'string' ? api.Data.fromBase64(bytes) : api.Data.fromBytes(bytes);
    try {
      encoded = api.Image.MakeFromEncoded(data);
      if (encoded) rasterSize = rasterBytes(encoded);
    } finally {
      data.dispose();
    }
  } catch {
    rasterSize = 0;
  }
  if (!encoded || !rasterSize) {
    encoded?.dispose();
    scheduleOnRN(finish, 0, 0);
    return;
  }
  const host = globalThis as unknown as WorkerEncodedStore;
  const store = (host.__canvexaEncodedImages ??= new Map<number, SkImage>());
  const token = (host.__canvexaNextEncodedToken ?? 0) + 1;
  host.__canvexaNextEncodedToken = token;
  store.set(token, encoded);
  scheduleOnRN(finish, token, rasterSize);
}

function releaseEncodedImage(token: number) {
  'worklet';
  const host = globalThis as unknown as WorkerEncodedStore;
  const store = host.__canvexaEncodedImages;
  if (!store) return;
  const encoded = store.get(token);
  if (encoded) {
    store.delete(token);
    try {
      encoded.dispose();
    } catch {
      // Ignore already-disposed encoded handle.
    }
  }
}

async function rasterizeEncodedImage(token: number,
  finish: (image: SkImage | null, bytes: number, elapsedMs: number) => void) {
  'worklet';
  const host = globalThis as unknown as WorkerEncodedStore;
  const store = host.__canvexaEncodedImages;
  const encoded = store?.get(token) ?? null;
  if (encoded) store!.delete(token);
  if (!encoded) {
    scheduleOnRN(finish, null, 0, 0);
    return;
  }
  const started = performance.now();
  let raster: SkImage | null = null;
  let bytes = 0;
  try {
    raster = await encoded.makeRasterImage();
    if (raster) bytes = rasterBytes(raster);
  } catch {
    raster?.dispose();
    raster = null;
  } finally {
    try {
      encoded.dispose();
    } catch {
      // Ignore already-disposed encoded handle.
    }
  }
  scheduleOnRN(finish, raster, bytes, performance.now() - started);
}

/**
 * Inspect an encoded image on the supplied Worklet Runtime, then decode only after raster
 * admission. Keeping the deferred encoded SkImage inside the decode runtime avoids extra
 * cross-runtime JSI Shareable wrappers on every decoded image.
 */
export async function decodeCanvasImage(runtime: WorkletRuntime, source: Encoded,
  admit: ImageRasterAdmission<SkImage>, signal?: AbortSignal): Promise<LoadedImage<SkImage> | null> {
  if (signal?.aborted) return null;
  const { token, budget } = await new Promise<{ token: number; budget: number }>((resolve) => {
    scheduleOnRuntime(runtime, inspectEncodedImage, Skia, source, (token, budget) => resolve({ token, budget }));
  });
  if (!token || !budget) return null;
  let consumed = false;
  try {
    if (signal?.aborted) return null;
    return await admit(budget, async () => {
      if (signal?.aborted) return null;
      consumed = true;
      const { image, bytes, decodeMs } = await new Promise<{ image: SkImage | null; bytes: number; decodeMs: number }>((resolve) => {
        scheduleOnRuntime(runtime, rasterizeEncodedImage, token, (image, bytes, decodeMs) => resolve({ image, bytes, decodeMs }));
      });
      if (signal?.aborted) {
        image?.dispose();
        return null;
      }
      return image && { image, bytes, decodeMs, discard: () => image.dispose() };
    });
  } finally {
    if (!consumed) {
      scheduleOnRuntime(runtime, releaseEncodedImage, token);
    }
  }
}
