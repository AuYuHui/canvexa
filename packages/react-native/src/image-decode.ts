import { ColorType, Skia, type SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets';
import type { ImageRasterAdmission, LoadedImage } from './sdk-image-cache.js';

type Encoded = string | Uint8Array;

function rasterBytes(image: SkImage): number {
  'worklet';
  const { width, height, colorType } = image.getImageInfo();
  if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 4_194_304
    || colorType < ColorType.Alpha_8 || colorType > ColorType.RGBA_F32) return 0;
  if (colorType === ColorType.RGBA_F32) return width * height * 16;
  const wide = colorType === ColorType.BGRA_10101010_XR || colorType === ColorType.RGBA_10x6 || colorType >= ColorType.RGBA_F16Norm;
  return width * height * (wide ? 8 : 4);
}

function inspectEncodedImage(api: typeof Skia, bytes: Encoded, finish: (image: SkImage | null, rasterSize: number) => void) {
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
  if (!rasterSize) {
    encoded?.dispose();
    encoded = null;
  }
  scheduleOnRN(finish, encoded, rasterSize);
}

async function rasterizeEncodedImage(encoded: SkImage,
  finish: (image: SkImage | null, bytes: number, elapsedMs: number) => void) {
  'worklet';
  const started = performance.now();
  let raster: SkImage | null = null;
  let bytes = 0;
  try {
    raster = await encoded.makeRasterImage();
    if (raster) bytes = rasterBytes(raster);
  } catch {
    raster?.dispose();
    raster = null;
  }
  scheduleOnRN(finish, raster, bytes, performance.now() - started);
}

/**
 * Inspect an encoded image on the supplied Worklet Runtime, then decode only after raster
 * admission. A string represents base64 data. The caller supplies the fetch and fallback policy.
 */
export async function decodeCanvasImage(runtime: WorkletRuntime, source: Encoded,
  admit: ImageRasterAdmission<SkImage>, signal?: AbortSignal): Promise<LoadedImage<SkImage> | null> {
  if (signal?.aborted) return null;
  const { encoded, budget } = await new Promise<{ encoded: SkImage | null; budget: number }>((resolve) => {
    scheduleOnRuntime(runtime, inspectEncodedImage, Skia, source, (encoded, budget) => resolve({ encoded, budget }));
  });
  if (!encoded) return null;
  try {
    if (signal?.aborted) return null;
    return await admit(budget, async () => {
      if (signal?.aborted) return null;
      const { image, bytes, decodeMs } = await new Promise<{ image: SkImage | null; bytes: number; decodeMs: number }>((resolve) => {
        scheduleOnRuntime(runtime, rasterizeEncodedImage, encoded, (image, bytes, decodeMs) => resolve({ image, bytes, decodeMs }));
      });
      if (signal?.aborted) {
        image?.dispose();
        return null;
      }
      return image && { image, bytes, decodeMs, discard: () => image.dispose() };
    });
  } finally {
    // MakeFromEncoded creates a deferred image. Its raster conversion owns a separate handle.
    encoded.dispose();
  }
}
