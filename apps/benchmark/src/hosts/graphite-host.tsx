import type { SceneStamp } from '@canvexa/core';
import { drawCanvasRulers, GRAPHITE_PENDING_LIMIT, recordGraphiteFrame, type RecordingStage } from '@canvexa/react-native';
import { useEffect, useRef } from 'react';
import { PixelRatio, StyleSheet } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  SkiaGraphiteView,
  type SkColor,
  type SkFont,
  type SkGraphiteContext,
  type SkGraphiteRecording,
  type SkiaGraphiteViewRef,
} from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';

import { BACKGROUND, INK_COLOR, INK_WIDTH } from '../fixtures/scene';
import type { Frame } from '../probes/camera';
import { drawPresentationMarker } from '../probes/presentation-marker';
import type { ProbeTarget } from '../probes/presentation-probe';
import { projectGrid } from '../sdk-grid';
import { advanceCanvasLod, drawSdkScene, type CanvasLodState, type SdkDrawCounts, type SdkRenderFrame } from '../sdk-scene';
import { ANDROID_SURFACE, type HostProps } from './host-props';

export type { RecordingStage } from '@canvexa/react-native';

export interface ProducerStats {
  submissions: number;
  backpressureSkips: number;
  maxPending: number;
  totalRecordMs: number;
  maxRecordMs: number;
}

export type SdkFrameSample = { readonly pending: number } & (
  | { readonly draw: null; readonly producerHeld?: true }
  | { readonly draw: SdkDrawCounts; readonly recordAndSubmitMs: number; readonly submittedAt: number }
);

const EMPTY_STATS: ProducerStats = {
  submissions: 0,
  backpressureSkips: 0,
  maxPending: 0,
  totalRecordMs: 0,
  maxRecordMs: 0,
};

const clearColor = Skia.Color(BACKGROUND);
const inkPaint = Skia.Paint();
inkPaint.setAntiAlias(true);
inkPaint.setColor(Skia.Color(INK_COLOR));
inkPaint.setStyle(PaintStyle.Stroke);
inkPaint.setStrokeWidth(INK_WIDTH);
inkPaint.setStrokeCap(StrokeCap.Round);
inkPaint.setStrokeJoin(StrokeJoin.Round);
const gridPaint = Skia.Paint();
gridPaint.setColor(Skia.Color('#29374a'));
gridPaint.setStyle(PaintStyle.Stroke);

function drawGrid(canvas: ReturnType<SkGraphiteContext['beginRecording']>, width: number, height: number, frame: Frame) {
  'worklet';
  const grid = frame.grid;
  if (!grid) return;
  const { step, left, top } = projectGrid({ x: frame.x, y: frame.y, zoom: frame.scale }, grid.worldSpacing, width, height);
  const ratio = grid.pixelRatio;
  gridPaint.setStrokeWidth(1 / ratio);
  for (let x = left; x < width; x += step) {
    const aligned = (Math.floor(x * ratio) + 0.5) / ratio;
    canvas.drawLine(aligned, 0, aligned, height, gridPaint);
  }
  for (let y = top; y < height; y += step) {
    const aligned = (Math.floor(y * ratio) + 0.5) / ratio;
    canvas.drawLine(0, aligned, width, aligned, gridPaint);
  }
}

interface GraphiteHostProps extends Omit<HostProps, 'scene'> {
  scene?: HostProps['scene'];
  injectFailure: SharedValue<RecordingStage | null>;
  onFault: (stage: string, message: string) => void;
  onStats: (stats: ProducerStats) => void;
  onSdkSubmit?: (frame: SdkRenderFrame) => void;
  onSdkFrameSample?: (frame: SdkRenderFrame, sample: SdkFrameSample) => void;
  producerHoldUntil?: Pick<SharedValue<number>, 'get'>;
  probeTarget?: SharedValue<ProbeTarget | null>;
  onProbeSubmitted?: (id: number, stamp: SceneStamp) => void;
  rulerFont?: SkFont | null;
  surfaceColor?: SkColor;
  showPorts?: boolean;
}

export function GraphiteHost({
  scene,
  frame,
  injectFailure,
  onFault,
  onStats,
  onSdkSubmit,
  onSdkFrameSample,
  producerHoldUntil,
  probeTarget,
  onProbeSubmitted,
  rulerFont,
  surfaceColor = clearColor,
  showPorts = true,
}: GraphiteHostProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
  const failed = useSharedValue(false);
  const unsettledRecording = useSharedValue<SkGraphiteRecording | null>(null);
  const lastSubmitted = useSharedValue<Frame | null>(null);
  const lodState = useSharedValue<CanvasLodState | undefined>(undefined);
  const lastLodRevision = useSharedValue(0);
  const lastDrewRulers = useSharedValue(false);
  const pixelRatio = PixelRatio.get();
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

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const ctx = context.get();
    if (!ctx || ctx.width <= 0 || ctx.height <= 0 || failed.get()) return;

    const pose = frame.get();
    const beforeLod = lodState.get();
    const lod = advanceCanvasLod(beforeLod, pose.sdkContent, pose.scale, timestamp);
    if (lod !== beforeLod) lodState.set(lod);
    const lodRevision = lod?.revision ?? 0;
    if (pose.measuring !== measuring.get()) {
      if (pose.measuring) stats.set(EMPTY_STATS);
      else scheduleOnRN(onStats, stats.get());
      measuring.set(pose.measuring);
    }

    const last = lastSubmitted.get();
    const injection = injectFailure.get();
    const target = probeTarget?.get();
    const stamp = pose.sdkContent?.scene.stamp;
    const bounds = target?.visibleBounds;
    const fullyVisible = !bounds || (pose.x + bounds[0] * pose.scale >= 0 && pose.y + bounds[1] * pose.scale >= 0
      && pose.x + (bounds[0] + bounds[2]) * pose.scale <= ctx.width && pose.y + (bounds[1] + bounds[3]) * pose.scale <= ctx.height);
    const marker = target && stamp && (!target.stamp || (
      target.stamp.documentGeneration === stamp.documentGeneration && target.stamp.sceneRevision === stamp.sceneRevision
    )) && fullyVisible && (!target.selectedElement || pose.sdkContent?.selectedElements?.[target.selectedElement] === true) ? target.id : null;
    const resubmission = marker === null ? 0 : target?.resubmission ?? 0;
    const previousMarker = lastMarker.get();
    if (
      !injection && lodRevision === lastLodRevision.get() && marker === previousMarker && resubmission === lastMarkerResubmission.get() && lastDrewRulers.get() === !!rulerFont &&
      last?.x === pose.x && last.y === pose.y &&
      last.scale === pose.scale && last.connector === pose.connector &&
      last.grid?.worldSpacing === pose.grid?.worldSpacing && last.grid?.pixelRatio === pose.grid?.pixelRatio &&
      last.inkRevision === pose.inkRevision && last.sdkContent?.revision === pose.sdkContent?.revision &&
      last.sdkContent?.imageAtlas?.revision === pose.sdkContent?.imageAtlas?.revision
    ) {
      return;
    }

    const pending = ctx.pendingFrames;
    if (producerHoldUntil && performance.now() < producerHoldUntil.get()) {
      if (onSdkFrameSample && pose.sdkContent) onSdkFrameSample(pose.sdkContent, { pending, draw: null, producerHeld: true });
      return;
    }
    if (pending >= GRAPHITE_PENDING_LIMIT) {
      if (onSdkFrameSample && pose.sdkContent) onSdkFrameSample(pose.sdkContent, { pending, draw: null });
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
    const start = pose.measuring || onSdkFrameSample ? performance.now() : 0;
    const result = recordGraphiteFrame(ctx, (canvas) => {
      let draw: SdkDrawCounts | null = null;
      canvas.clear(surfaceColor);
      drawGrid(canvas, ctx.width, ctx.height, pose);
      if (marker !== null || rulerFont) canvas.save();
      canvas.translate(pose.x, pose.y);
      canvas.scale(pose.scale, pose.scale);
      if (pose.sdkContent) {
        const frame = lod ? { ...pose.sdkContent, lod } : pose.sdkContent;
        draw = drawSdkScene(canvas, showPorts ? frame : { ...frame, showPorts: false }, !!onSdkFrameSample);
      } else if (scene) {
        canvas.drawPicture(scene.content);
        const connector = scene.connectors[pose.connector];
        if (connector) canvas.drawPicture(connector);
        if (scene.inkEnabled) canvas.drawPath(pose.ink, inkPaint);
      }

      if (marker !== null || rulerFont) canvas.restore();
      if (rulerFont) drawCanvasRulers(canvas, { x: pose.x, y: pose.y, zoom: pose.scale }, [ctx.width, ctx.height], rulerFont, pixelRatio);
      if (marker !== null && pose.sdkContent) {
        drawPresentationMarker(canvas, ctx.width, ctx.height, pose.sdkContent.scene.stamp, marker);
      }

      return draw;
    }, injection);
    if (!result.ok) {
      failed.set(true);
      unsettledRecording.set(result.unsettledRecording);
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }
    lastSubmitted.set(pose);
    lastLodRevision.set(lodRevision);
    lastDrewRulers.set(!!rulerFont);
    lastMarker.set(marker);
    lastMarkerResubmission.set(resubmission);

    if (pose.sdkContent) {
      const draw = result.value;
      if (onSdkFrameSample && draw) {
        const submittedAt = performance.now();
        onSdkFrameSample(pose.sdkContent, { pending, draw, submittedAt, recordAndSubmitMs: submittedAt - start });
      }
      if (onSdkSubmit) onSdkSubmit(pose.sdkContent);
      if (onProbeSubmitted && marker !== null && marker !== previousMarker) {
        scheduleOnRN(onProbeSubmitted, marker, pose.sdkContent.scene.stamp);
      }
    }

    if (pose.measuring) {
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
