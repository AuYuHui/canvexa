import type { SceneStamp } from '@canvexa/core';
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
import { drawPresentationMarker } from '../probes/presentation-marker';
import type { ProbeTarget } from '../probes/presentation-probe';
import type { TopologyFrameSample } from '../probes/topology';
import { drawSdkScene, type SdkDrawCounts, type SdkRenderFrame } from '../sdk-scene';
import { ANDROID_SURFACE, type HostProps } from './host-props';

export type RecordingStage = 'beginRecording' | 'draw' | 'finishRecording' | 'submit';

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

function failAtCheckpoint(stage: RecordingStage, requested: RecordingStage | null) {
  'worklet';
  if (stage === requested) throw new Error('Injected after ' + stage);
}

interface GraphiteHostProps extends Omit<HostProps, 'scene'> {
  scene?: HostProps['scene'];
  injectFailure: SharedValue<RecordingStage | null>;
  onFault: (stage: string, message: string) => void;
  onStats: (stats: ProducerStats) => void;
  onSdkSubmit?: (frame: SdkRenderFrame) => void;
  onTopologyFrame?: (frame: SdkRenderFrame, sample: TopologyFrameSample) => void;
  probeTarget?: SharedValue<ProbeTarget | null>;
  onProbeSubmitted?: (id: number, stamp: SceneStamp) => void;
}

export function GraphiteHost({
  scene,
  frame,
  injectFailure,
  onFault,
  onStats,
  onSdkSubmit,
  onTopologyFrame,
  probeTarget,
  onProbeSubmitted,
}: GraphiteHostProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
  const failed = useSharedValue(false);
  const unsettledRecording = useSharedValue<SkGraphiteRecording | null>(null);
  const lastSubmitted = useSharedValue<Frame | null>(null);
  const lastMarker = useSharedValue<number | null>(null);
  const lastMarkerResubmission = useSharedValue(0);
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
    const injection = injectFailure.get();
    const target = probeTarget?.get();
    const stamp = pose.sdkContent?.scene.stamp;
    const marker = target && stamp && (!target.stamp || (
      target.stamp.documentGeneration === stamp.documentGeneration && target.stamp.sceneRevision === stamp.sceneRevision
    )) ? target.id : null;
    const resubmission = marker === null ? 0 : target?.resubmission ?? 0;
    const previousMarker = lastMarker.get();
    if (
      !injection && marker === previousMarker && resubmission === lastMarkerResubmission.get() &&
      last?.x === pose.x && last.y === pose.y &&
      last.scale === pose.scale && last.connector === pose.connector &&
      last.inkRevision === pose.inkRevision && last.sdkContent?.revision === pose.sdkContent?.revision
    ) {
      return;
    }

    const pending = ctx.pendingFrames;
    if (pending >= pendingLimit) {
      if (onTopologyFrame && pose.sdkContent) onTopologyFrame(pose.sdkContent, { pending, draw: null });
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

    if (injection) injectFailure.set(null);
    let stage: RecordingStage = 'beginRecording';
    let recording: SkGraphiteRecording | null = null;
    let submitted = false;
    let draw: SdkDrawCounts | null = null;
    const start = pose.measuring || onTopologyFrame ? performance.now() : 0;

    try {
      const canvas = ctx.beginRecording();
      failAtCheckpoint(stage, injection);
      stage = 'draw';
      canvas.clear(clearColor);
      failAtCheckpoint(stage, injection);
      if (marker !== null) canvas.save();
      canvas.translate(pose.x, pose.y);
      canvas.scale(pose.scale, pose.scale);
      if (pose.sdkContent) {
        draw = drawSdkScene(canvas, pose.sdkContent, !!onTopologyFrame);
      } else if (scene) {
        canvas.drawPicture(scene.content);
        const connector = scene.connectors[pose.connector];
        if (connector) canvas.drawPicture(connector);
        if (scene.inkEnabled) canvas.drawPath(pose.ink, inkPaint);
      }

      if (marker !== null && pose.sdkContent) {
        canvas.restore();
        drawPresentationMarker(canvas, ctx.width, ctx.height, pose.sdkContent.scene.stamp, marker);
      }

      stage = 'finishRecording';
      recording = ctx.finishRecording();
      failAtCheckpoint(stage, injection);
      stage = 'submit';
      ctx.submit(recording);
      failAtCheckpoint(stage, injection);
      submitted = true;
      lastSubmitted.set(pose);
      lastMarker.set(marker);
      lastMarkerResubmission.set(resubmission);
    } catch (error) {
      failed.set(true);
      // A submit error leaves queue ownership uncertain. Keep one local reference until remount.
      if (stage === 'submit') unsettledRecording.set(recording);
      else recording?.dispose();
      scheduleOnRN(onFault, stage, String(error));
    } finally {
      if (submitted) recording?.dispose();
    }

    if (submitted && pose.sdkContent) {
      if (onTopologyFrame && draw) {
        const submittedAt = performance.now();
        onTopologyFrame(pose.sdkContent, { pending, draw, submittedAt, recordAndSubmitMs: submittedAt - start });
      }
      if (onSdkSubmit) onSdkSubmit(pose.sdkContent);
      if (onProbeSubmitted && marker !== null && marker !== previousMarker) {
        scheduleOnRN(onProbeSubmitted, marker, pose.sdkContent.scene.stamp);
      }
    }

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
