import type { CameraPose, SceneStamp } from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PixelRatio, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Skia, SkiaGraphiteView, type SkFont, type SkGraphiteContext, type SkGraphiteRecording, type SkiaGraphiteViewRef } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { acquireActiveGraphiteView, releaseActiveGraphiteView } from './graphite-active-views.js';
import { useCanvasAnimatedImageAtlas, type CanvasAnimatedImageOptions } from './animated-image-atlas.js';
import { GraphiteRecordingTracker, recordGraphiteFrame } from './graphite-recording.js';
import { computeFloatingOrigin, drawSdkScene } from './sdk-scene-draw.js';
import { visibleCanvasAnimatedImages, type SdkRenderFrame } from './sdk-scene.js';
import { advanceCanvasLod, type CanvasLodState } from './sdk-render-lod.js';
import { disposeRasterEntries, disposeRasterReply, useCanvasRasterWorker, type CanvasRasterCacheOptions } from './sdk-raster-cache.js';
import { advanceCanvasRasterCache, CANVAS_RASTER_LIMITS, emptyCanvasRasterState, type CanvasRasterEntries, type CanvasRasterState } from './sdk-raster-plan.js';
import { drawCanvasBackground, gridLevel, type CanvasBackgroundConfig, type GridLOD } from './canvas-background.js';
import { drawCanvasRulers } from './canvas-rulers.js';
import {
  activeGraphiteDevice, buildGpuUnavailableInfo, useCanvasGpuStatus,
  type CanvasGpuFault, type CanvasGpuUnavailableInfo,
} from './graphite-device.js';
import {
  buildScenePresentationUnits, describeCanvasContent, drawCanvasPasses, scheduleCanvasFrame,
  type CanvasFramePlan, type ReadyPresentationUnit, type UnitCommitCoverage,
} from './render-scheduler.js';
import type { CanvasResourceLedger } from './resource-ledger.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { sampleCanvasResources, type CanvasResourceSample } from './canvas-resource-sample.js';
import { useCanvasImageDemand, type CanvasImageDemandOptions } from './canvas-image-demand.js';
import {
  advanceQualityEnvelope, canvasImagePressure, initialQualityEnvelope, qualityEnvelopePolicy,
  type QualityEnvelopeState, type QualityEnvelopeThresholds,
} from './sdk-image-quality.js';

export interface CanvasGraphiteFrame {
  readonly camera: CameraPose;
  readonly content: SdkRenderFrame;
  readonly ready?: false;
  readonly commitCoverage?: readonly UnitCommitCoverage[];
}

export interface CanvasGpuFallbackContext extends CanvasGpuUnavailableInfo {
  readonly retry: () => void;
  readonly onAccessDocument?: () => void;
  readonly onExportDocument?: () => void;
}

export interface GraphiteCanvasProps {
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly onFault: (stage: string, message: string) => void;
  readonly background?: string;
  readonly backgroundGrid?: CanvasBackgroundConfig | null;
  readonly rulerFont?: SkFont | null;
  readonly animatedImages?: CanvasAnimatedImageOptions;
  readonly rasterCache?: CanvasRasterCacheOptions;
  readonly imageDemand?: CanvasImageDemandOptions;
  readonly resourceLedger?: CanvasResourceLedger;
  readonly qualityThresholds?: Partial<QualityEnvelopeThresholds>;
  readonly onQualityChange?: (state: QualityEnvelopeState) => void;
  readonly onFramePlan?: (plan: CanvasFramePlan) => void;
  readonly onResourceSample?: (sample: CanvasResourceSample) => void;
  readonly renderGpuUnavailable?: (info: CanvasGpuFallbackContext) => ReactNode;
  readonly onAccessDocument?: () => void;
  readonly onExportDocument?: () => void;
  readonly style?: StyleProp<ViewStyle>;
}

const androidSurface = { backingView: 'TextureView' } as const;

function backgroundGridLodSignature(config: CanvasBackgroundConfig): string {
  'worklet';
  return `${config.gap ?? ''}|${config.minScreenSpacing ?? ''}|${config.maxScreenSpacing ?? ''}|${config.dwellMs}`;
}

/** Stable frame-plan key for invalidating the L1 Background pass whenever grid config or LOD spacing changes. */
export function buildBackgroundGridKey(
  config: CanvasBackgroundConfig | null | undefined,
  worldSpacing?: number,
): string {
  'worklet';
  if (!config || config.variant === 'none') return 'none';
  return `${config.variant}|${config.gap ?? ''}|${config.majorGap ?? ''}|${config.color}|${config.majorColor ?? ''}|${config.lineWidth ?? ''}|${config.dotRadius}|${config.dwellMs}|${config.minScreenSpacing ?? ''}|${config.maxScreenSpacing ?? ''}|${worldSpacing ?? ''}`;
}

function fallbackTitle(status: CanvasGpuUnavailableInfo['status']): string {
  switch (status) {
    case 'device-lost':
      return 'Graphics Device Lost';
    case 'context-failed':
      return 'Canvas Renderer Interrupted';
    case 'unavailable':
      return 'Canvas GPU Unavailable';
  }
}

export function DefaultGpuUnavailableView({
  status, reason, backend, faultStage, canRetry, retry, onAccessDocument, onExportDocument, style,
}: CanvasGpuFallbackContext & { readonly style?: StyleProp<ViewStyle> }) {
  return (
    <View
      accessibilityRole="alert"
      style={[StyleSheet.absoluteFill, fallbackStyles.container, style]}
      testID="canvexa-gpu-fallback"
    >
      <View style={fallbackStyles.card}>
        <Text style={fallbackStyles.badge} testID="canvexa-gpu-fallback-status">
          {status.toUpperCase()}
          {backend ? ` · ${backend}` : ''}
          {faultStage ? ` · ${faultStage}` : ''}
        </Text>
        <Text style={fallbackStyles.title}>{fallbackTitle(status)}</Text>
        <Text style={fallbackStyles.reason} testID="canvexa-gpu-fallback-reason">{reason}</Text>
        <Text style={fallbackStyles.hint}>
          Your document data remains intact on CPU and can still be inspected or exported safely.
        </Text>
        <View style={fallbackStyles.actions}>
          {canRetry ? (
            <Pressable
              accessibilityRole="button"
              onPress={retry}
              style={[fallbackStyles.button, fallbackStyles.primaryButton]}
              testID="canvexa-gpu-fallback-retry"
            >
              <Text style={fallbackStyles.primaryButtonText}>Retry Renderer</Text>
            </Pressable>
          ) : null}
          {onAccessDocument ? (
            <Pressable
              accessibilityRole="button"
              onPress={onAccessDocument}
              style={fallbackStyles.button}
              testID="canvexa-gpu-fallback-access-document"
            >
              <Text style={fallbackStyles.buttonText}>Open Document Data</Text>
            </Pressable>
          ) : null}
          {onExportDocument ? (
            <Pressable
              accessibilityRole="button"
              onPress={onExportDocument}
              style={fallbackStyles.button}
              testID="canvexa-gpu-fallback-export-document"
            >
              <Text style={fallbackStyles.buttonText}>Export Recovery Copy</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function GraphiteCanvas(props: GraphiteCanvasProps) {
  const gpu = useCanvasGpuStatus();
  const [retryEpoch, setRetryEpoch] = useState(0);
  const [fault, setFault] = useState<CanvasGpuFault | null>(null);
  const onFaultRef = useRef(props.onFault);
  useEffect(() => { onFaultRef.current = props.onFault; }, [props.onFault]);

  const activeFault = fault && (fault.generation === null || fault.generation === gpu.generation) ? fault : null;

  const handleFault = useCallback((stage: string, message: string) => {
    setFault({ stage, message, generation: gpu.generation });
    onFaultRef.current(stage, message);
  }, [gpu.generation]);

  const retry = useCallback(() => {
    setFault(null);
    setRetryEpoch((epoch) => epoch + 1);
  }, []);

  const unavailable = buildGpuUnavailableInfo(gpu, activeFault);
  if (unavailable || gpu.generation === null) {
    const fallbackContext: CanvasGpuFallbackContext = {
      ...(unavailable ?? {
        status: 'unavailable',
        reason: gpu.reason ?? 'Graphics device is unavailable.',
        backend: gpu.backend,
        gpuGeneration: null,
        canRetry: true,
      }),
      retry,
      onAccessDocument: props.onAccessDocument,
      onExportDocument: props.onExportDocument,
    };
    return props.renderGpuUnavailable
      ? <>{props.renderGpuUnavailable(fallbackContext)}</>
      : <DefaultGpuUnavailableView {...fallbackContext} style={props.style} />;
  }

  return (
    <GraphiteProducer
      key={`${gpu.generation}:${retryEpoch}`}
      {...props}
      gpuGeneration={gpu.generation}
      onFault={handleFault}
    />
  );
}

type CachedUnits = {
  readonly stamp: SceneStamp;
  readonly gpuGeneration: number;
  readonly surfaceGeneration: number;
  readonly units: readonly ReadyPresentationUnit[];
};

function GraphiteProducer({
  frame, onFault, background = '#101722', backgroundGrid = null, rulerFont, animatedImages, rasterCache, imageDemand,
  resourceLedger, qualityThresholds, onQualityChange, onFramePlan, onResourceSample, style, gpuGeneration,
}: GraphiteCanvasProps & { readonly gpuGeneration: number }) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const ledger = resourceLedger ?? rasterCache?.ledger;
  const context = useSharedValue<{ context: SkGraphiteContext; device: string } | null>(null);
  const unsettled = useSharedValue<SkGraphiteRecording | null>(null);
  const failed = useSharedValue(false);
  const { atlas, retain, setConstrained } = useCanvasAnimatedImageAtlas(animatedImages, ledger);
  const animationEnabled = !!animatedImages;
  const demandedAnimations = useSharedValue<readonly string[]>([]);
  const constrainedAnimation = useSharedValue(false);
  const lodState = useSharedValue<CanvasLodState | undefined>(undefined);
  const rasterState = useSharedValue<CanvasRasterState>(emptyCanvasRasterState);
  const { mail, build, syncLedger: syncRasterLedger, retireAll: retireRasterLedger } = useCanvasRasterWorker(ledger);
  const imagePlan = useCanvasImageDemand(imageDemand?.onDemand, imageDemand?.onDrawTier);
  const adaptiveImages = !!imageDemand;
  const rasterReport = rasterCache?.onReport;
  const rasterBudget = rasterCache ? Math.min(CANVAS_RASTER_LIMITS.bytes, Math.max(0, Math.floor(rasterCache.bytes ?? CANVAS_RASTER_LIMITS.bytes))) : 0;
  const previous = useSharedValue<CanvasFramePlan | null>(null);
  const demandPlan = useSharedValue<CanvasFramePlan | null>(null);
  const backgroundGridRef = useSharedValue<CanvasBackgroundConfig | null>(backgroundGrid);
  const gridLod = useSharedValue<GridLOD | null>(null);
  const gridLodConfigKey = useSharedValue<string | null>(null);
  const previousFont = useSharedValue(rulerFont);
  const previousRasterDraws = useSharedValue<number | undefined>(undefined);
  const lastTrackedPending = useSharedValue(0);
  const resourceSample = useSharedValue<CanvasResourceSample | null>(null);
  const qualityEnvelope = useSharedValue<QualityEnvelopeState>(initialQualityEnvelope);
  const surfaceGeneration = useSharedValue(0);
  const surfaceDims = useSharedValue<readonly [number, number] | null>(null);
  const cachedUnits = useSharedValue<CachedUnits | null>(null);
  const clearColor = useMemo(() => Skia.Color(background), [background]);
  const pixelRatio = PixelRatio.get();
  const recordingTrackerRef = useRef<GraphiteRecordingTracker | null>(null);

  useEffect(() => {
    backgroundGridRef.set(backgroundGrid);
  }, [backgroundGrid, backgroundGridRef]);

  useEffect(() => {
    recordingTrackerRef.current?.retireAll('recording tracker replaced', false);
    recordingTrackerRef.current = ledger ? new GraphiteRecordingTracker(ledger) : null;
    return () => {
      recordingTrackerRef.current?.retireAll('graphite producer unmounted', !Skia.gpu.isAvailable);
      recordingTrackerRef.current = null;
    };
  }, [ledger]);

  const trackRecordingPending = useCallback((pending: number, documentGeneration: number, surfGen: number) => {
    recordingTrackerRef.current?.syncPending(pending, { documentGeneration, surfaceGeneration: surfGen, gpuGeneration });
  }, [gpuGeneration]);

  const trackUnsettledRecording = useCallback((recording: SkGraphiteRecording | null, documentGeneration: number, surfGen: number) => {
    if (recording) {
      recordingTrackerRef.current?.trackUnsettled(recording, { documentGeneration, surfaceGeneration: surfGen, gpuGeneration });
    }
  }, [gpuGeneration]);

  const syncRasters = useCallback((entries: CanvasRasterEntries, documentGeneration: number, surfGen: number) => {
    syncRasterLedger(entries, { documentGeneration, surfaceGeneration: surfGen, gpuGeneration });
  }, [gpuGeneration, syncRasterLedger]);

  useEffect(() => {
    acquireActiveGraphiteView();
    let active: SkGraphiteContext | null = null;
    failed.set(false);
    try {
      active = ref.current?.getContext() ?? null;
      if (active) context.set({ context: active, device: String(Skia.getNativeDevice()) });
    } catch (error) {
      onFault('context', String(error));
    }
    return () => {
      const remainingViews = releaseActiveGraphiteView();
      const shouldPurgeGlobal = remainingViews === 0;
      failed.set(true);
      context.set(null);
      const disposeContext = active;
      const finishRnCleanup = (detachedRasters: CanvasRasterState | null, detachedMail: ReturnType<typeof mail.get>) => {
        if (detachedRasters && (detachedRasters.bytes > 0 || Object.keys(detachedRasters.entries).length > 0)) {
          disposeRasterEntries(detachedRasters.entries);
        }
        if (detachedMail) disposeRasterReply(detachedMail);
        retireRasterLedger('graphite producer unmounted', false);
        recordingTrackerRef.current?.retireAll('graphite producer unmounted', !Skia.gpu.isAvailable);
        if (demandedAnimations.get().length) {
          demandedAnimations.set([]);
          retain([]);
        }
      };
      if (typeof scheduleOnUI === 'function' && typeof scheduleOnRN === 'function') {
        scheduleOnUI(() => {
          'worklet';
          const current = context.get();
          if (!current || current.context === disposeContext) {
            failed.set(true);
            context.set(null);
          }
          const detachedRasters = rasterState.get();
          rasterState.set(emptyCanvasRasterState);
          const detachedMail = mail.get();
          mail.set(null);
          unsettled.set(null);
          previous.set(null);
          demandPlan.set(null);
          gridLod.set(null);
          gridLodConfigKey.set(null);
          lodState.set(undefined);
          cachedUnits.set(null);
          resourceSample.set(null);
          if (disposeContext) {
            try {
              disposeContext.dispose();
            } catch {
              // Context may already be disposed on device loss.
            }
          }
          if (shouldPurgeGlobal) {
            try {
              if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
            } catch {
              // Ignore when GPU is unavailable.
            }
          }
          scheduleOnRN(finishRnCleanup, detachedRasters, detachedMail);
        });
      } else {
        const detachedRasters = rasterState.get();
        rasterState.set(emptyCanvasRasterState);
        const detachedMail = mail.get();
        mail.set(null);
        unsettled.set(null);
        previous.set(null);
        demandPlan.set(null);
        gridLod.set(null);
        gridLodConfigKey.set(null);
        lodState.set(undefined);
        cachedUnits.set(null);
        resourceSample.set(null);
        try {
          disposeContext?.dispose();
        } catch {
          // Context may already be disposed.
        }
        if (shouldPurgeGlobal) {
          try {
            if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
          } catch {
            // Ignore when GPU is unavailable.
          }
        }
        finishRnCleanup(detachedRasters, detachedMail);
      }
    };
  }, [
    cachedUnits, context, demandPlan, demandedAnimations, failed, gridLod, gridLodConfigKey, lodState, mail,
    onFault, previous, rasterState, resourceSample, retain, retireRasterLedger, unsettled,
  ]);

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const target = context.get();
    if (!target || failed.get() || activeGraphiteDevice() !== target.device) return;
    const active = target.context;
    const width = active.width, height = active.height;
    if (width <= 0 || height <= 0) return;
    const next = frame.get();
    if (next.ready === false) return;

    const dims = surfaceDims.get();
    let surfGen = surfaceGeneration.get();
    if (!dims || dims[0] !== width || dims[1] !== height) {
      surfGen += 1;
      surfaceGeneration.set(surfGen);
      surfaceDims.set([width, height]);
    }

    const last = previous.get();
    const { camera, content } = next;
    const viewport = content.viewport ?? [-camera.x / camera.zoom, -camera.y / camera.zoom,
      width / camera.zoom, height / camera.zoom] as const;
    const pendingFrames = active.pendingFrames;

    const pressure = canvasImagePressure(pendingFrames, content.imageAtlas);
    const beforeEnvelope = qualityEnvelope.get();
    const envelope = advanceQualityEnvelope(beforeEnvelope, pressure, timestamp, qualityThresholds);
    if (envelope !== beforeEnvelope) {
      qualityEnvelope.set(envelope);
      if (onQualityChange && envelope.state !== beforeEnvelope.state) {
        scheduleOnRN(onQualityChange, envelope);
      }
    }
    const policy = qualityEnvelopePolicy(envelope.state);

    const demandThumbnails = adaptiveImages && imagePlan.advance(content, viewport, pendingFrames, timestamp);
    const thumbnailsFirst = demandThumbnails || !policy.allowOriginalImages;
    const constrainMedia = animationEnabled && (thumbnailsFirst || policy.constrainMedia);
    if (constrainMedia !== constrainedAnimation.get()) {
      constrainedAnimation.set(constrainMedia);
      scheduleOnRN(setConstrained, constrainMedia);
    }

    const beforeLod = lodState.get();
    const lod = advanceCanvasLod(beforeLod, content, camera.zoom, timestamp);
    if (lod !== beforeLod) lodState.set(lod);
    const lodRevision = lod?.revision ?? 0;
    const live = animationEnabled ? atlas.get() : undefined;
    const source = describeCanvasContent(content, true);

    const prevUnitsCache = cachedUnits.get();
    let units: readonly ReadyPresentationUnit[];
    if (prevUnitsCache && prevUnitsCache.gpuGeneration === gpuGeneration && prevUnitsCache.surfaceGeneration === surfGen
      && sameCanvasSceneStamp(prevUnitsCache.stamp, content.scene.stamp)) {
      units = prevUnitsCache.units;
    } else {
      units = buildScenePresentationUnits(content, {
        commitCoverage: next.commitCoverage,
        gpuGeneration,
        surfaceGeneration: surfGen,
        previousUnits: prevUnitsCache?.units,
      });
      cachedUnits.set({ stamp: content.scene.stamp, gpuGeneration, surfaceGeneration: surfGen, units });
    }

    const gridConfig = backgroundGridRef.get();
    let gridWorldSpacing: number | undefined;
    if (gridConfig && gridConfig.variant !== 'none') {
      const lodSig = backgroundGridLodSignature(gridConfig);
      const prevLod = gridLodConfigKey.get() === lodSig ? gridLod.get() : null;
      const nextLod = gridLevel(prevLod, camera.zoom, timestamp, gridConfig);
      if (nextLod !== prevLod) gridLod.set(nextLod);
      if (gridLodConfigKey.get() !== lodSig) gridLodConfigKey.set(lodSig);
      gridWorldSpacing = nextLod.worldSpacing;
    } else if (gridLod.get() !== null || gridLodConfigKey.get() !== null) {
      gridLod.set(null);
      gridLodConfigKey.set(null);
    }
    const gridKey = buildBackgroundGridKey(gridConfig, gridWorldSpacing);

    const base: CanvasFramePlan = {
      width,
      height,
      pixelRatio,
      camera,
      source,
      quality: envelope.state,
      gpuGeneration,
      surfaceGeneration: surfGen,
      units,
      background: [background, gridKey],
      content: [animationEnabled, thumbnailsFirst, lodRevision, live?.revision, envelope.state],
      interaction: [!!rulerFont],
    };
    const priorDemand = demandPlan.get();
    if (scheduleCanvasFrame(priorDemand, base, 0) === 'record') {
      demandPlan.set(base);
      const visible = animationEnabled ? visibleCanvasAnimatedImages(content, viewport) : [];
      const keys = demandedAnimations.get();
      if (visible.length !== keys.length || visible.some(({ key }, index) => key !== keys[index])) {
        demandedAnimations.set(visible.map(({ key }) => key));
        scheduleOnRN(retain, visible);
      }
    }

    let rasters = rasterState.get();
    const cameraMoved = !!last && (last.camera.x !== camera.x || last.camera.y !== camera.y || last.camera.zoom !== camera.zoom);
    if ((policy.allowRasterCacheBuild && !thumbnailsFirst && !cameraMoved && !content.dragActive && pendingFrames === 0 && rasterBudget > 0)
      || rasters.request || (rasters.scope && !rasterBudget)) {
      const update = advanceCanvasRasterCache(rasters, mail.get(), lod ? { ...content, lod } : content,
        camera, viewport, pixelRatio, rasterBudget, timestamp, pendingFrames === 0);
      if (update.state !== rasters) {
        rasterState.set(update.state);
        if (ledger && update.state.entries !== rasters.entries) {
          scheduleOnRN(syncRasters, update.state.entries, content.scene.stamp.documentGeneration, surfGen);
        }
      }
      rasters = update.state;
      if (update.consume) mail.set(null);
      if (update.build) scheduleOnRN(build, rasters.serial, update.build);
      if (rasterReport && update.report) scheduleOnRN(rasterReport, update.report);
    }

    const raster = rasterBudget > 0 && rasters.bytes > 0 && rasters.bytes <= rasterBudget ? { camera, pixelRatio, entries: rasters.entries } : undefined;
    const rasterRevision = raster ? rasters.revision : 0;
    const plan: CanvasFramePlan = { ...base, content: [...base.content, rasterRevision] };
    const admission = scheduleCanvasFrame(last, plan, pendingFrames, false, rulerFont !== previousFont.get());

    if (onResourceSample) {
      const sample = sampleCanvasResources(resourceSample.get(), gpuGeneration, width, height, timestamp,
        pendingFrames, rasters.bytes, content.imageAtlas, live, admission === 'backpressure');
      if (sample !== resourceSample.get()) {
        resourceSample.set(sample);
        if (sample.sampledAt === timestamp) scheduleOnRN(onResourceSample, sample);
      }
    }
    if (admission !== 'record') {
      if (ledger && pendingFrames !== lastTrackedPending.get()) {
        lastTrackedPending.set(pendingFrames);
        scheduleOnRN(trackRecordingPending, pendingFrames, content.scene.stamp.documentGeneration, surfGen);
      }
      return;
    }

    const floating = computeFloatingOrigin(camera, [width, height]);
    const result = recordGraphiteFrame(active, (canvas) => drawCanvasPasses(canvas, (canvas) => {
      canvas.clear(clearColor);
      if (gridConfig && gridConfig.variant !== 'none' && gridWorldSpacing !== undefined) {
        drawCanvasBackground(canvas, camera, width, height, {
          variant: gridConfig.variant,
          worldSpacing: gridWorldSpacing,
          pixelRatio,
          majorGap: gridConfig.majorGap,
          color: gridConfig.color,
          majorColor: gridConfig.majorColor,
          lineWidth: gridConfig.lineWidth,
          dotRadius: gridConfig.dotRadius,
        });
      }
      canvas.save();
      canvas.translate(floating.camera.x, floating.camera.y);
      canvas.scale(floating.camera.zoom, floating.camera.zoom);
    }, (canvas) => {
      const resolved = lod || live || raster || adaptiveImages || thumbnailsFirst
        ? {
          ...content,
          lod,
          raster,
          ...(live ? { animatedImageAtlas: live } : {}),
          ...(adaptiveImages || thumbnailsFirst
            ? { viewport, preferImageThumbnails: thumbnailsFirst, imageDensityScale: camera.zoom * pixelRatio }
            : {}),
        }
        : content;
      return drawSdkScene(canvas, resolved, !!rasterReport || adaptiveImages, undefined, floating.origin);
    }, (canvas) => {
      canvas.restore();
      if (rulerFont) drawCanvasRulers(canvas, camera, [width, height], rulerFont, pixelRatio);
    }));

    if (!result.ok) {
      failed.set(true);
      unsettled.set(result.unsettledRecording);
      if (ledger && result.unsettledRecording) {
        scheduleOnRN(trackUnsettledRecording, result.unsettledRecording, content.scene.stamp.documentGeneration, surfGen);
      }
      if (demandedAnimations.get().length) {
        demandedAnimations.set([]);
        scheduleOnRN(retain, []);
      }
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }

    if (ledger) {
      const nextPending = active.pendingFrames;
      lastTrackedPending.set(nextPending);
      scheduleOnRN(trackRecordingPending, nextPending, content.scene.stamp.documentGeneration, surfGen);
    }
    const rasterDraws = result.value?.rasterDraws ?? 0;
    if (rasterReport && rasterDraws !== previousRasterDraws.get()) {
      previousRasterDraws.set(rasterDraws);
      scheduleOnRN(rasterReport, { kind: 'draw', rasters: rasterDraws });
    }
    if (adaptiveImages) imagePlan.observe(content, result.value);
    previousFont.set(rulerFont);
    previous.set(plan);
    if (onFramePlan) scheduleOnRN(onFramePlan, plan);
  });

  return <SkiaGraphiteView ref={ref} android={androidSurface} colorSpace="srgb" deviceIndependentFonts={false}
    pointerEvents="none" style={[StyleSheet.absoluteFill, style]} />;
}

const fallbackStyles = StyleSheet.create({
  container: {
    backgroundColor: '#101722',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    maxWidth: 420,
    width: '100%',
    backgroundColor: '#182334',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2d3e57',
    padding: 20,
    gap: 10,
  },
  badge: {
    color: '#ffb4a2',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  title: {
    color: '#f3f7fc',
    fontSize: 18,
    fontWeight: '700',
  },
  reason: {
    color: '#c7d5e8',
    fontSize: 14,
    lineHeight: 20,
  },
  hint: {
    color: '#8da2be',
    fontSize: 12,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3b5170',
    backgroundColor: '#213047',
  },
  primaryButton: {
    backgroundColor: '#3189f5',
    borderColor: '#58a3ff',
  },
  buttonText: {
    color: '#e5eef9',
    fontSize: 13,
    fontWeight: '600',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
});
