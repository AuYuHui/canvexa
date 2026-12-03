import type { AnimatedImageSnapshot } from './animated-image-playback.js';
import type { ImageSnapshot } from './sdk-image-cache.js';

/** Measured application-owned allocations and native queue occupancy for one producer. */
export interface CanvasResourceSample {
  readonly gpuGeneration: number;
  readonly surfaceGeneration: number;
  readonly width: number;
  readonly height: number;
  readonly sampledAt: number;
  readonly nativePending: number;
  readonly peakNativePending: number;
  readonly backpressureFrames: number;
  readonly rasterBytes: number;
  readonly decodedImageBytes: number;
  readonly reservedDecodeBytes: number;
  readonly encodedBytes: number;
  readonly peakAccountedBytes: number;
  readonly animatedImages: number;
}

export function sampleCanvasResources(previous: CanvasResourceSample | null, gpuGeneration: number, width: number, height: number,
  now: number, nativePending: number, rasterBytes: number, atlas: ImageSnapshot<unknown> | undefined,
  animated: AnimatedImageSnapshot<unknown> | undefined, backpressure: boolean): CanvasResourceSample {
  'worklet';
  const resized = !previous || previous.width !== width || previous.height !== height || previous.gpuGeneration !== gpuGeneration;
  const sampledAt = resized || now - previous.sampledAt >= 1000 ? now : previous.sampledAt;
  const decodedImageBytes = atlas?.residentBytes ?? 0;
  const reservedDecodeBytes = atlas?.reservedRasterBytes ?? 0;
  const encodedBytes = atlas?.encoded?.reservedBytes ?? 0;
  const peakNativePending = Math.max(nativePending, resized ? 0 : previous.peakNativePending);
  const peakAccountedBytes = Math.max(rasterBytes + decodedImageBytes + reservedDecodeBytes + encodedBytes, previous?.peakAccountedBytes ?? 0);
  const backpressureFrames = (previous?.backpressureFrames ?? 0) + Number(backpressure);
  if (!resized && sampledAt === previous.sampledAt && peakNativePending === previous.peakNativePending
    && peakAccountedBytes === previous.peakAccountedBytes && backpressureFrames === previous.backpressureFrames) return previous;
  return { gpuGeneration, surfaceGeneration: (previous?.surfaceGeneration ?? 0) + Number(resized),
    width, height, sampledAt, nativePending, peakNativePending, backpressureFrames, rasterBytes, decodedImageBytes,
    reservedDecodeBytes, encodedBytes, peakAccountedBytes, animatedImages: animated ? Object.keys(animated.images).length : 0 };
}
