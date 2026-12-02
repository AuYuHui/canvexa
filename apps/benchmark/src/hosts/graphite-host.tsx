import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  SkiaGraphiteView,
  type SkGraphiteContext,
  type SkGraphiteRecording,
  type SkiaGraphiteViewRef,
} from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';

import { BACKGROUND, INK_COLOR, INK_WIDTH } from '../fixtures/scene';
import type { Frame } from '../probes/camera';
import { drawSdkScene, type SdkRenderFrame } from '../sdk-scene';
import { ANDROID_SURFACE, type HostProps } from './host-props';

export interface ProducerStats {
  submissions: number;
  backpressureSkips: number;
  maxPending: number;
  totalRecordMs: number;
  maxRecordMs: number;
}

const EMPTY_STATS: ProducerStats = {
  submissions: 0,
  backpressureSkips: 0,
  maxPending: 0,
  totalRecordMs: 0,
  maxRecordMs: 0,
};

const clearColor = Skia.Color(BACKGROUND);
const pendingLimit = 2;
const inkPaint = Skia.Paint();
inkPaint.setAntiAlias(true);
inkPaint.setColor(Skia.Color(INK_COLOR));
inkPaint.setStyle(PaintStyle.Stroke);
inkPaint.setStrokeWidth(INK_WIDTH);
inkPaint.setStrokeCap(StrokeCap.Round);
inkPaint.setStrokeJoin(StrokeJoin.Round);

interface GraphiteHostProps extends Omit<HostProps, 'scene'> {
  scene?: HostProps['scene'];
  injectFailure: SharedValue<boolean>;
  onFault: (stage: string, message: string) => void;
  onStats: (stats: ProducerStats) => void;
  onSdkSubmit?: (frame: SdkRenderFrame) => void;
}

export function GraphiteHost({
  scene,
  frame,
  injectFailure,
  onFault,
  onStats,
  onSdkSubmit,
}: GraphiteHostProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
  const failed = useSharedValue(false);
  const unsettledRecording = useSharedValue<SkGraphiteRecording | null>(null);
  const lastSubmitted = useSharedValue<Frame | null>(null);
  const measuring = useSharedValue(false);
  const stats = useSharedValue(EMPTY_STATS);

  useEffect(() => {
    try {
      context.set(ref.current?.getContext() ?? null);
    } catch (error) {
      onFault('getContext', String(error));
    }
    return () => {
      context.set(null);
    };
  }, [context, onFault]);

  useFrameCallback(() => {
    'worklet';
    const ctx = context.get();
    if (!ctx || ctx.width <= 0 || ctx.height <= 0 || failed.get()) return;

    const pose = frame.get();
    if (pose.measuring !== measuring.get()) {
      if (pose.measuring) stats.set(EMPTY_STATS);
      else scheduleOnRN(onStats, stats.get());
      measuring.set(pose.measuring);
    }

    const last = lastSubmitted.get();
    const shouldInject = injectFailure.get();
    if (
      !shouldInject && last?.x === pose.x && last.y === pose.y &&
      last.scale === pose.scale && last.connector === pose.connector &&
      last.inkRevision === pose.inkRevision && last.sdkContent?.revision === pose.sdkContent?.revision
    ) return;

    const pending = ctx.pendingFrames;
    if (pending >= pendingLimit) {
      if (pose.measuring) {
        const sample = stats.get();
        stats.set({
          ...sample,
          maxPending: Math.max(sample.maxPending, pending),
          backpressureSkips: sample.backpressureSkips + 1,
        });
      }
      return;
    }

    let stage = 'beginRecording';
    let recording: SkGraphiteRecording | null = null;
    let submitted = false;
    const start = pose.measuring ? performance.now() : 0;

    try {
      const canvas = ctx.beginRecording();
      stage = 'draw';
      if (shouldInject) {
        injectFailure.set(false);
        throw new Error('Injected failure after beginRecording');
      }
      canvas.clear(clearColor);
      canvas.translate(pose.x, pose.y);
      canvas.scale(pose.scale, pose.scale);
      if (pose.sdkContent) {
        drawSdkScene(canvas, pose.sdkContent);
      } else if (scene) {
        canvas.drawPicture(scene.content);
        const connector = scene.connectors[pose.connector];
        if (connector) canvas.drawPicture(connector);
        if (scene.inkEnabled) canvas.drawPath(pose.ink, inkPaint);
      }

      stage = 'finishRecording';
      recording = ctx.finishRecording();
      stage = 'submit';
      ctx.submit(recording);
      submitted = true;
      lastSubmitted.set(pose);
    } catch (error) {
      failed.set(true);
      unsettledRecording.set(recording);
      scheduleOnRN(onFault, stage, String(error));
    } finally {
      if (submitted) recording?.dispose();
    }

    if (submitted && pose.sdkContent && onSdkSubmit) onSdkSubmit(pose.sdkContent);

    if (submitted && pose.measuring) {
      const sample = stats.get();
      const recordMs = performance.now() - start;
      stats.set({
        ...sample,
        submissions: sample.submissions + 1,
        maxPending: Math.max(sample.maxPending, pending + 1),
        totalRecordMs: sample.totalRecordMs + recordMs,
        maxRecordMs: Math.max(sample.maxRecordMs, recordMs),
      });
    }
  });

  return (
    <SkiaGraphiteView
      ref={ref}
      android={ANDROID_SURFACE}
      colorSpace="srgb"
      deviceIndependentFonts={false}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}
