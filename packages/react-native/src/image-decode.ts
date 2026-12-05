import { ColorType, FilterMode, MipmapMode, Skia, type SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets';
import type { ImageRasterAdmission, LoadedImage } from './sdk-image-cache.js';

type Encoded = string | Uint8Array;

const MAX_RASTER_DIMENSION = 4096;
const MAX_RASTER_PIXELS = 4_194_304;
const MAX_SOURCE_DIMENSION = 16_384;
const MAX_SOURCE_PIXELS = 67_108_864;

interface RasterPlan {
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly downsample: boolean;
}

interface WorkerEncodedStore {
  __canvexaEncodedImages?: Map<number, SkImage>;
  __canvexaNextEncodedToken?: number;
}

function bytesPerPixel(colorType: ColorType): number {
  'worklet';
  if (colorType < ColorType.Alpha_8 || colorType > ColorType.RGBA_F32) return 0;
  if (colorType === ColorType.RGBA_F32) return 16;
  const wide = colorType === ColorType.BGRA_10101010_XR || colorType === ColorType.RGBA_10x6 || colorType >= ColorType.RGBA_F16Norm;
  return wide ? 8 : 4;
}

function resolveRasterPlan(image: SkImage): RasterPlan | null {
  'worklet';
  const { width, height, colorType } = image.getImageInfo();
  const bpp = bytesPerPixel(colorType);
  if (
    !bpp
    || width < 1
    || height < 1
    || width > MAX_SOURCE_DIMENSION
    || height > MAX_SOURCE_DIMENSION
    || width * height > MAX_SOURCE_PIXELS
  ) {
    return null;
  }
  if (width <= MAX_RASTER_DIMENSION && height <= MAX_RASTER_DIMENSION && width * height <= MAX_RASTER_PIXELS) {
    return { width, height, bytes: width * height * bpp, downsample: false };
  }
  const dimScale = Math.min(1, MAX_RASTER_DIMENSION / width, MAX_RASTER_DIMENSION / height);
  const areaScale = Math.min(1, Math.sqrt(MAX_RASTER_PIXELS / (width * height)));
  const scale = Math.min(dimScale, areaScale);
  const targetWidth = Math.max(1, Math.floor(width * scale));
  const targetHeight = Math.max(1, Math.floor(height * scale));
  // MakeRaster produces an SRGB 8888 CPU surface (4 bytes/pixel).
  return { width: targetWidth, height: targetHeight, bytes: targetWidth * targetHeight * 4, downsample: true };
}

function rasterBytes(image: SkImage): number {
  'worklet';
  const { width, height, colorType } = image.getImageInfo();
  const bpp = bytesPerPixel(colorType);
  if (!bpp || width < 1 || height < 1 || width > MAX_RASTER_DIMENSION || height > MAX_RASTER_DIMENSION
    || width * height > MAX_RASTER_PIXELS) return 0;
  return width * height * bpp;
}

function downsampleRasterImage(
  api: typeof Skia,
  source: SkImage,
  targetWidth: number,
  targetHeight: number,
): SkImage | null {
  'worklet';
  const surface = api.Surface?.MakeRaster?.(targetWidth, targetHeight);
  if (!surface) return null;
  try {
    const canvas = surface.getCanvas();
    const info = source.getImageInfo();
    const srcW = source.width() || info.width;
    const srcH = source.height() || info.height;
    const src = api.XYWHRect(0, 0, srcW, srcH);
    const dst = api.XYWHRect(0, 0, targetWidth, targetHeight);
    if (typeof canvas.drawImageRectCubic === 'function') {
      canvas.drawImageRectCubic(source, src, dst, 1 / 3, 1 / 3, null);
    } else if (typeof canvas.drawImageRectOptions === 'function') {
      canvas.drawImageRectOptions(source, src, dst, FilterMode.Linear, MipmapMode.None, null);
    } else {
      const paint = api.Paint();
      try {
        canvas.drawImageRect(source, src, dst, paint);
      } finally {
        paint.dispose();
      }
    }
    return surface.makeImageSnapshot();
  } finally {
    try {
      surface.dispose();
    } catch {
      // Ignore already-disposed surface handle.
    }
  }
}

function inspectEncodedImage(api: typeof Skia, bytes: Encoded, finish: (token: number, rasterSize: number) => void) {
  'worklet';
  let encoded: SkImage | null = null;
  let rasterSize = 0;
  try {
    const data = typeof bytes === 'string' ? api.Data.fromBase64(bytes) : api.Data.fromBytes(bytes);
    try {
      encoded = api.Image.MakeFromEncoded(data);
      if (encoded) rasterSize = resolveRasterPlan(encoded)?.bytes ?? 0;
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

async function rasterizeEncodedImage(
  api: typeof Skia,
  token: number,
  finish: (image: SkImage | null, bytes: number, elapsedMs: number) => void,
) {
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
  let decoded: SkImage | null = null;
  let raster: SkImage | null = null;
  let bytes = 0;
  try {
    decoded = await encoded.makeRasterImage();
    if (decoded) {
      const plan = resolveRasterPlan(decoded);
      if (plan?.downsample) {
        raster = downsampleRasterImage(api, decoded, plan.width, plan.height);
        if (raster) bytes = rasterBytes(raster);
      } else if (plan) {
        raster = decoded;
        bytes = rasterBytes(raster);
      }
      if (!bytes && raster) {
        raster.dispose();
        raster = null;
      }
    }
  } catch {
    raster?.dispose();
    raster = null;
    bytes = 0;
  } finally {
    if (decoded && decoded !== raster) {
      try {
        decoded.dispose();
      } catch {
        // Ignore already-disposed full-resolution raster handle.
      }
    }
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
        scheduleOnRuntime(runtime, rasterizeEncodedImage, Skia, token, (image, bytes, decodeMs) => resolve({ image, bytes, decodeMs }));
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
