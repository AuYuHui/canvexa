import type { AssetRecord } from '@canvexa/core';
import { Skia, type SkAnimatedImage, type SkImage } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime } from 'react-native-worklets';
import { CANVAS_ANIMATED_IMAGE_LIMITS, type AnimatedImageDecoder, type AnimatedImageFrame } from './animated-image-playback.js';

export type CanvasAnimatedImageLoader = (asset: AssetRecord, maximumBytes: number, signal: AbortSignal) => Promise<Uint8Array | null>;

type DecodedFrame = { image: SkImage; durationMs: number; finished?: true };
type Opened = { animation: SkAnimatedImage; frame: DecodedFrame };
let runtime: ReturnType<typeof createWorkletRuntime> | undefined;

function frameAt(animation: SkAnimatedImage, durationMs: number): DecodedFrame | null {
  'worklet';
  if (!Number.isFinite(durationMs) || durationMs < -1) return null;
  const image = animation.getCurrentFrame();
  if (!image) return null;
  // Skia can decode the final frame and signal completion in the same call.
  return durationMs === -1 ? { image, durationMs: 0, finished: true } : { image, durationMs };
}

function openAnimation(api: typeof Skia, encoded: Uint8Array, pixels: number, finish: (result: Opened | null) => void) {
  'worklet';
  let candidate: SkAnimatedImage | null = null;
  let result: Opened | null = null;
  try {
    const data = api.Data.fromBytes(encoded);
    try {
      const probe = api.Image.MakeFromEncoded(data);
      let accepted = false;
      if (probe) {
        try {
          const { width, height } = probe.getImageInfo();
          accepted = width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= pixels;
        } finally {
          probe.dispose();
        }
      }
      if (accepted) {
        candidate = api.AnimatedImage.MakeFromEncoded(data);
        if (candidate && candidate.getFrameCount() > 1) {
          const first = frameAt(candidate, candidate.currentFrameDuration());
          if (first?.finished) first.image.dispose();
          else if (first) result = { animation: candidate, frame: first };
        }
      }
    } finally {
      data.dispose();
    }
  } catch {
    result = null;
  }
  if (!result) candidate?.dispose();
  scheduleOnRN(finish, result);
}

function nextAnimationFrame(animation: SkAnimatedImage, finish: (frame: DecodedFrame | null, failed?: true) => void) {
  'worklet';
  try {
    scheduleOnRN(finish, frameAt(animation, animation.decodeNextFrame()));
  } catch {
    scheduleOnRN(finish, null, true);
  }
}

function disposeAnimation(animation: SkAnimatedImage): void {
  'worklet';
  animation.dispose();
}

function ownsFrame(frame: DecodedFrame): AnimatedImageFrame<SkImage> {
  return { ...frame, discard: () => frame.image.dispose() };
}

function allowedEncodedFormat(bytes: Uint8Array): boolean {
  const tag = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  return tag(0, 6) === 'GIF87a' || tag(0, 6) === 'GIF89a' || (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP');
}

export async function openCanvasAnimatedImage(load: CanvasAnimatedImageLoader, asset: AssetRecord,
  signal: AbortSignal,
): Promise<AnimatedImageDecoder<SkImage> | null> {
  const maximumBytes = CANVAS_ANIMATED_IMAGE_LIMITS.encodedBytes;
  const bytes = await load(asset, maximumBytes, signal);
  if (signal.aborted || !bytes || bytes.byteLength > maximumBytes || !allowedEncodedFormat(bytes)) return null;
  const worker = runtime ??= createWorkletRuntime({ name: 'Canvexa animated image decode', enableEventLoop: true, enableNetworking: false });
  const opened = await new Promise<Opened | null>((resolve) => {
    scheduleOnRuntime(worker, openAnimation, Skia, bytes, CANVAS_ANIMATED_IMAGE_LIMITS.pixels, resolve);
  });
  if (!opened) return null;
  const close = () => scheduleOnRuntime(worker, disposeAnimation, opened.animation);
  const first = ownsFrame(opened.frame);
  if (signal.aborted) {
    first.discard();
    close();
    return null;
  }
  return {
    first, close,
    next: () => new Promise((resolve, reject) => {
      scheduleOnRuntime(worker, nextAnimationFrame, opened.animation, (frame, failed) => {
        if (failed) reject(new Error('Unable to decode animation frame'));
        else resolve(frame ? ownsFrame(frame) : null);
      });
    }),
  };
}
