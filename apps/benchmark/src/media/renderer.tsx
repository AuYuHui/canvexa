import { useEffect, useRef } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  FilterMode,
  MipmapMode,
  Skia,
  SkiaGraphiteView,
  type SkGraphiteContext,
  type SkGraphiteRecording,
  type SkiaGraphiteViewRef,
  type SkImage,
} from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';

import { ANDROID_SURFACE } from '../hosts/host-props';
import {
  COLUMNS,
  COLUMN_STEP,
  PHOTO_HEIGHT,
  PHOTO_TOP,
  PHOTO_WIDTH,
  ROW_STEP,
  VIDEO_HEIGHT,
  VIDEO_STEP_X,
  VIDEO_STEP_Y,
  VIDEO_WIDTH,
  photoBounds,
} from './grid';
import type { VideoFrames } from './video-textures';

const clearColor = Skia.Color('#111a28');
const photoSource = { x: 0, y: 0, width: PHOTO_WIDTH, height: PHOTO_HEIGHT };
const sampleMs = 20_000;
const pendingLimit = 2;

export interface Sample {
  started: number;
  callbacks: number;
  gapsOver25Ms: number;
  gapsOver33Ms: number;
  maxGapMs: number;
  submissions: number;
  queueSkips: number;
  maxPending: number;
  maxPhotos: number;
  maxVideos: number;
  recordMs: number;
  maxRecordMs: number;
}

const emptySample: Sample = {
  started: 0, callbacks: 0, gapsOver25Ms: 0, gapsOver33Ms: 0, maxGapMs: 0,
  submissions: 0, queueSkips: 0, maxPending: 0, maxPhotos: 0, maxVideos: 0,
  recordMs: 0, maxRecordMs: 0,
};

interface FrameKey {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
  photoCount: number;
  videoRevision: number;
}

interface RendererProps {
  photos: SharedValue<SkImage[]>;
  videos: SharedValue<VideoFrames>;
  x: SharedValue<number>;
  y: SharedValue<number>;
  zoom: SharedValue<number>;
  sampleActive: SharedValue<boolean>;
  onSample: (sample: Sample) => void;
  onError: (message: string) => void;
}

export function MediaRenderer({ photos, videos, x, y, zoom, sampleActive, onSample, onError }: RendererProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
  const active = useSharedValue(AppState.currentState === 'active');
  const last = useSharedValue<FrameKey | null>(null);
  const sample = useSharedValue(emptySample);
  const failed = useSharedValue(false);
  const strandedRecording = useSharedValue<SkGraphiteRecording | null>(null);

  useEffect(() => {
    try {
      context.set(ref.current?.getContext() ?? null);
    } catch (error) {
      onError(String(error));
    }
    const subscription = AppState.addEventListener('change', (state) => {
      active.set(state === 'active');
      if (state === 'active') last.set(null);
    });
    return () => {
      subscription.remove();
      context.set(null);
    };
  }, [active, context, last, onError]);

  useFrameCallback((tick) => {
    'worklet';
    const ctx = context.get();
    if (!active.get() || !ctx || failed.get() || ctx.width <= 0 || ctx.height <= 0) return;

    const measuring = sampleActive.get();
    const stats = measuring ? { ...sample.get() } : null;
    if (stats) {
      if (!stats.callbacks) stats.started = tick.timestamp;
      const gap = tick.timeSincePreviousFrame ?? 0;
      stats.callbacks += 1;
      stats.gapsOver25Ms += Number(gap > 25);
      stats.gapsOver33Ms += Number(gap > 1000 / 30);
      stats.maxGapMs = Math.max(stats.maxGapMs, gap);
    }

    const tx = x.get();
    const ty = y.get();
    const scale = zoom.get();
    const left = -tx / scale;
    const top = -ty / scale;
    const right = (ctx.width - tx) / scale;
    const bottom = (ctx.height - ty) / scale;
    const readyPhotos = photos.get();
    const currentVideos = videos.get();
    const visibleVideos: { image: SkImage; x: number; y: number }[] = [];
    for (let index = 0; index < currentVideos.images.length; index += 1) {
      const image = currentVideos.images[index];
      const vx = (index % 2) * VIDEO_STEP_X;
      const vy = Math.floor(index / 2) * VIDEO_STEP_Y;
      if (image && vx < right && vx + VIDEO_WIDTH > left && vy < bottom && vy + VIDEO_HEIGHT > top) {
        visibleVideos.push({ image, x: vx, y: vy });
      }
    }

    const frame: FrameKey = {
      x: tx, y: ty, zoom: scale, width: ctx.width, height: ctx.height,
      photoCount: readyPhotos.length, videoRevision: visibleVideos.length ? currentVideos.revision : 0,
    };
    const previous = last.get();
    const changed = !previous || frame.x !== previous.x || frame.y !== previous.y ||
      frame.zoom !== previous.zoom || frame.width !== previous.width || frame.height !== previous.height ||
      frame.photoCount !== previous.photoCount || frame.videoRevision !== previous.videoRevision;

    if (changed) {
      const pending = ctx.pendingFrames;
      if (stats) stats.maxPending = Math.max(stats.maxPending, pending);
      if (pending >= pendingLimit) {
        if (stats) stats.queueSkips += 1;
      } else {
        let recording: SkGraphiteRecording | null = null;
        let submitted = false;
        const started = stats ? performance.now() : 0;
        try {
          const canvas = ctx.beginRecording();
          canvas.clear(clearColor);
          canvas.translate(tx, ty);
          canvas.scale(scale, scale);
          const bounds = photoBounds(left, top, right, bottom, readyPhotos.length);
          let drawn = 0;
          for (let row = bounds.rowStart; row < bounds.rowEnd; row += 1) {
            for (let col = bounds.colStart; col < bounds.colEnd; col += 1) {
              const image = readyPhotos[row * COLUMNS + col];
              const px = col * COLUMN_STEP;
              const py = PHOTO_TOP + row * ROW_STEP;
              if (!image || px + PHOTO_WIDTH <= left || py + PHOTO_HEIGHT <= top) continue;
              canvas.drawImageRectOptions(
                image, photoSource, { x: px, y: py, width: PHOTO_WIDTH, height: PHOTO_HEIGHT },
                FilterMode.Linear, MipmapMode.Linear,
              );
              drawn += 1;
            }
          }

          for (const video of visibleVideos) {
            canvas.drawImageRectOptions(
              video.image,
              { x: 0, y: 0, width: video.image.width(), height: video.image.height() },
              { x: video.x, y: video.y, width: VIDEO_WIDTH, height: VIDEO_HEIGHT },
              FilterMode.Linear, MipmapMode.None,
            );
          }

          recording = ctx.finishRecording();
          ctx.submit(recording);
          submitted = true;
          last.set(frame);
          if (stats) {
            const duration = performance.now() - started;
            stats.submissions += 1;
            stats.maxPending = Math.max(stats.maxPending, pending + 1);
            stats.maxPhotos = Math.max(stats.maxPhotos, drawn);
            stats.maxVideos = Math.max(stats.maxVideos, visibleVideos.length);
            stats.recordMs += duration;
            stats.maxRecordMs = Math.max(stats.maxRecordMs, duration);
          }
        } catch (error) {
          failed.set(true);
          strandedRecording.set(recording);
          sampleActive.set(false);
          scheduleOnRN(onError, String(error));
          return;
        } finally {
          if (submitted) recording?.dispose();
        }
      }
    }

    if (stats) {
      if (tick.timestamp - stats.started >= sampleMs) {
        sampleActive.set(false);
        sample.set(emptySample);
        scheduleOnRN(onSample, stats);
      } else {
        sample.set(stats);
      }
    }
  });

  return (
    <SkiaGraphiteView
      ref={ref}
      android={ANDROID_SURFACE}
      colorSpace="srgb"
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}
