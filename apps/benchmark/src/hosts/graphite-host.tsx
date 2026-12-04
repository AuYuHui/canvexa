import type { SceneStamp } from '@canvexa/core';
import { activeGraphiteDevice, computeFloatingOrigin, describeCanvasContent, drawCanvasPasses, drawCanvasRulers, recordGraphiteFrame, scheduleCanvasFrame,
  useCanvasGpuGeneration, type CanvasFramePlan, type RecordingStage, type RecordingTimings } from '@canvexa/react-native';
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
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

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
  | { readonly draw: SdkDrawCounts; readonly recordAndSubmitMs: number; readonly submittedAt: number; readonly timings?: RecordingTimings }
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
  pendingLimit?: 1 | 2;
}

export function GraphiteHost(props: GraphiteHostProps) {
  const gpuGeneration = useCanvasGpuGeneration();
  return gpuGeneration === null ? null : <GraphiteBenchmarkProducer key={gpuGeneration} {...props} />;
}

function GraphiteBenchmarkProducer({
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
  pendingLimit,
}: GraphiteHostProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<{ context: SkGraphiteContext; device: string } | null>(null);
  const failed = useSharedValue(false);
  const unsettledRecording = useSharedValue<SkGraphiteRecording | null>(null);
  const lastSubmitted = useSharedValue<CanvasFramePlan | null>(null);
  const lodState = useSharedValue<CanvasLodState | undefined>(undefined);
  const lastFont = useSharedValue(rulerFont);
  const colorKey = surfaceColor.join(',');
  const pixelRatio = PixelRatio.get();
  const lastMarker = useSharedValue<number | null>(null);
  const measuring = useSharedValue(false);
  const stats = useSharedValue(EMPTY_STATS);

  useEffect(() => {
    let active: SkGraphiteContext | null = null;
    failed.set(false);
    try {
      active = ref.current?.getContext() ?? null;
      if (active) context.set({ context: active, device: String(Skia.getNativeDevice()) });
    } catch (error) {
      onFault('getContext', String(error));
    }
    return () => {
      failed.set(true);
      context.set(null);
      unsettledRecording.set(null);
      lastSubmitted.set(null);
      lodState.set(undefined);
      const disposeContext = active;
      if (typeof scheduleOnUI === 'function') {
        scheduleOnUI(() => {
          'worklet';
          const current = context.get();
          if (!current || current.context === disposeContext) {
            failed.set(true);
            context.set(null);
            unsettledRecording.set(null);
            lastSubmitted.set(null);
            lodState.set(undefined);
          }
          if (disposeContext) {
            try {
              disposeContext.dispose();
            } catch {
              // Context may already be disposed on device loss.
            }
          }
          try {
            if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
          } catch {
            // Ignore when GPU is unavailable.
          }
        });
      } else {
        try {
          disposeContext?.dispose();
        } catch {
          // Context may already be disposed.
        }
        try {
          if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
        } catch {
          // Ignore when GPU is unavailable.
        }
      }
    };
  }, [context, failed, lastSubmitted, lodState, onFault, unsettledRecording]);

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const active = context.get();
    if (!active || failed.get() || activeGraphiteDevice() !== active.device) return;
    const ctx = active.context;
    const width = ctx.width, height = ctx.height;
    if (width <= 0 || height <= 0) return;

    const pose = frame.get();
    if (pose.sdkBootstrapping) return;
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
      && pose.x + (bounds[0] + bounds[2]) * pose.scale <= width && pose.y + (bounds[1] + bounds[3]) * pose.scale <= height);
    const marker = target && stamp && (!target.stamp || (
      target.stamp.documentGeneration === stamp.documentGeneration && target.stamp.sceneRevision === stamp.sceneRevision
    )) && fullyVisible && (!target.selectedElement || pose.sdkContent?.selectedElements?.[target.selectedElement] === true) ? target.id : null;
    const resubmission = marker === null ? 0 : target?.resubmission ?? 0;
    const previousMarker = lastMarker.get();
    const camera = { x: pose.x, y: pose.y, zoom: pose.scale };
    const plan: CanvasFramePlan = { camera, width, height, pixelRatio,
      background: [colorKey, pose.grid?.worldSpacing, pose.grid?.pixelRatio],
      content: [pose.connector, lodRevision],
      interaction: [pose.inkRevision, marker, resubmission, !!rulerFont, showPorts],
      source: describeCanvasContent(pose.sdkContent, false) };
    const pending = ctx.pendingFrames;
    const admission = scheduleCanvasFrame(last, plan, pending, !!producerHoldUntil && performance.now() < producerHoldUntil.get(),
      !!injection || lastFont.get() !== rulerFont, pendingLimit);
    if (admission === 'idle') return;
    if (admission === 'held') {
      if (onSdkFrameSample && pose.sdkContent) onSdkFrameSample(pose.sdkContent, { pending, draw: null, producerHeld: true });
      return;
    }
    if (admission === 'backpressure') {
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
    const floating = pose.sdkContent ? computeFloatingOrigin(camera, [width, height]) : null;
    const drawCamera = floating ? floating.camera : camera;
    const result = recordGraphiteFrame(ctx, (canvas) => drawCanvasPasses(canvas, (canvas) => {
      canvas.clear(surfaceColor);
      drawGrid(canvas, width, height, pose);
      canvas.save();
      canvas.translate(drawCamera.x, drawCamera.y);
      canvas.scale(drawCamera.zoom, drawCamera.zoom);
    }, (canvas) => {
      if (pose.sdkContent) {
        const sdkFrame = lod ? { ...pose.sdkContent, lod } : pose.sdkContent;
        return drawSdkScene(canvas, showPorts ? sdkFrame : { ...sdkFrame, showPorts: false }, !!onSdkFrameSample,
          undefined, floating?.origin);
      }
      if (scene) {
        canvas.drawPicture(scene.content);
        const connector = scene.connectors[pose.connector];
        if (connector) canvas.drawPicture(connector);
        if (scene.inkEnabled) canvas.drawPath(pose.ink, inkPaint);
      }
      return null;
    }, (canvas) => {
      canvas.restore();
      if (rulerFont) drawCanvasRulers(canvas, camera, [width, height], rulerFont, pixelRatio);
      if (marker !== null && pose.sdkContent) {
        drawPresentationMarker(canvas, width, height, pose.sdkContent.scene.stamp, marker);
      }
    }), injection, !!producerHoldUntil);
    if (!result.ok) {
      failed.set(true);
      unsettledRecording.set(result.unsettledRecording);
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }
    lastSubmitted.set(plan);
    lastFont.set(rulerFont);
    lastMarker.set(marker);

    if (pose.sdkContent) {
      const draw = result.value;
      if (onSdkFrameSample && draw) {
        const submittedAt = performance.now();
        onSdkFrameSample(pose.sdkContent, { pending, draw, submittedAt, recordAndSubmitMs: submittedAt - start, timings: result.timings });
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
