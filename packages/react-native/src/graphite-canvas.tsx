import type { CameraPose } from '@canvexa/core';
import { useEffect, useMemo, useRef } from 'react';
import { PixelRatio, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Skia, SkiaGraphiteView, type SkFont, type SkGraphiteContext, type SkGraphiteRecording, type SkiaGraphiteViewRef } from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';
import { useCanvasAnimatedImageAtlas, type CanvasAnimatedImageOptions } from './animated-image-atlas.js';
import { recordGraphiteFrame } from './graphite-recording.js';
import { drawSdkScene, visibleCanvasAnimatedImages, type SdkRenderFrame } from './sdk-scene.js';
import { advanceCanvasLod, type CanvasLodState } from './sdk-render-lod.js';
import { useCanvasRasterWorker, type CanvasRasterCacheOptions } from './sdk-raster-cache.js';
import { advanceCanvasRasterCache, CANVAS_RASTER_LIMITS, emptyCanvasRasterState, type CanvasRasterState } from './sdk-raster-plan.js';
import { drawCanvasRulers } from './canvas-rulers.js';
import { activeGraphiteDevice, useCanvasGpuGeneration } from './graphite-device.js';
import { describeCanvasContent, drawCanvasPasses, scheduleCanvasFrame, type CanvasFramePlan } from './render-scheduler.js';
import { sampleCanvasResources, type CanvasResourceSample } from './canvas-resource-sample.js';
import { useCanvasImageDemand, type CanvasImageDemandOptions } from './canvas-image-demand.js';

export interface CanvasGraphiteFrame {
  readonly camera: CameraPose;
  readonly content: SdkRenderFrame;
  readonly ready?: false;
}

export interface GraphiteCanvasProps {
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly onFault: (stage: string, message: string) => void;
  readonly background?: string;
  readonly rulerFont?: SkFont | null;
  readonly animatedImages?: CanvasAnimatedImageOptions;
  readonly rasterCache?: CanvasRasterCacheOptions;
  readonly imageDemand?: CanvasImageDemandOptions;
  readonly onResourceSample?: (sample: CanvasResourceSample) => void;
  readonly style?: StyleProp<ViewStyle>;
}

const androidSurface = { backingView: 'TextureView' } as const;

export function GraphiteCanvas(props: GraphiteCanvasProps) {
  const gpuGeneration = useCanvasGpuGeneration();
  return gpuGeneration === null ? null : <GraphiteProducer key={gpuGeneration} {...props} gpuGeneration={gpuGeneration} />;
}

function GraphiteProducer({ frame, onFault, background = '#101722', rulerFont, animatedImages, rasterCache, imageDemand,
  onResourceSample, style, gpuGeneration }: GraphiteCanvasProps & { gpuGeneration: number }) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<{ context: SkGraphiteContext; device: string } | null>(null);
  const unsettled = useSharedValue<SkGraphiteRecording | null>(null);
  const failed = useSharedValue(false);
  const { atlas, retain, setConstrained } = useCanvasAnimatedImageAtlas(animatedImages);
  const animationEnabled = !!animatedImages;
  const demandedAnimations = useSharedValue<readonly string[]>([]);
  const constrainedAnimation = useSharedValue(false);
  const lodState = useSharedValue<CanvasLodState | undefined>(undefined);
  const rasterState = useSharedValue<CanvasRasterState>(emptyCanvasRasterState);
  const { mail, build } = useCanvasRasterWorker();
  const imagePlan = useCanvasImageDemand(imageDemand?.onDemand, imageDemand?.onDrawTier);
  const adaptiveImages = !!imageDemand;
  const rasterReport = rasterCache?.onReport;
  const rasterBudget = rasterCache ? Math.min(CANVAS_RASTER_LIMITS.bytes, Math.max(0, Math.floor(rasterCache.bytes ?? CANVAS_RASTER_LIMITS.bytes))) : 0;
  const previous = useSharedValue<CanvasFramePlan | null>(null);
  const demandPlan = useSharedValue<CanvasFramePlan | null>(null);
  const previousFont = useSharedValue(rulerFont);
  const previousRasterDraws = useSharedValue<number | undefined>(undefined);
  const resourceSample = useSharedValue<CanvasResourceSample | null>(null);
  const clearColor = useMemo(() => Skia.Color(background), [background]);
  const pixelRatio = PixelRatio.get();

  useEffect(() => {
    try {
      const active = ref.current?.getContext();
      if (active) context.set({ context: active, device: String(Skia.getNativeDevice()) });
    } catch (error) {
      onFault('context', String(error));
    }
    return () => context.set(null);
  }, [context, onFault]);

  useEffect(() => () => {
    unsettled.set(null);
    previous.set(null);
    demandPlan.set(null);
    lodState.set(undefined);
    rasterState.set(emptyCanvasRasterState);
    mail.set(null);
  }, [demandPlan, lodState, mail, previous, rasterState, unsettled]);

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const target = context.get();
    if (!target || failed.get() || activeGraphiteDevice() !== target.device) return;
    const active = target.context;
    const width = active.width, height = active.height;
    if (width <= 0 || height <= 0) return;
    const next = frame.get();
    if (next.ready === false) return;
    const last = previous.get();
    const { camera, content } = next;
    const viewport = content.viewport ?? [-camera.x / camera.zoom, -camera.y / camera.zoom,
      width / camera.zoom, height / camera.zoom] as const;
    const pendingFrames = active.pendingFrames;
    const thumbnailsFirst = adaptiveImages && imagePlan.advance(content, viewport, pendingFrames, timestamp);
    const constrainMedia = animationEnabled && thumbnailsFirst;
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
    const base = { width, height, pixelRatio, camera, source, background: [background],
      content: [animationEnabled, thumbnailsFirst, lodRevision, live?.revision], interaction: [!!rulerFont] };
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
    if ((!thumbnailsFirst && !cameraMoved && !content.dragActive && pendingFrames === 0 && rasterBudget > 0)
      || rasters.request || (rasters.scope && !rasterBudget)) {
      const update = advanceCanvasRasterCache(rasters, mail.get(), lod ? { ...content, lod } : content,
        camera, viewport, pixelRatio, rasterBudget, timestamp, pendingFrames === 0);
      if (update.state !== rasters) rasterState.set(update.state);
      rasters = update.state;
      if (update.consume) mail.set(null);
      if (update.build) scheduleOnRN(build, rasters.serial, update.build);
      if (rasterReport && update.report) scheduleOnRN(rasterReport, update.report);
    }
    const raster = rasterBudget > 0 && rasters.bytes > 0 && rasters.bytes <= rasterBudget ? { camera, pixelRatio, entries: rasters.entries } : undefined;
    const rasterRevision = raster ? rasters.revision : 0;
    const plan = { ...base, content: [...base.content, rasterRevision] };
    const admission = scheduleCanvasFrame(last, plan, pendingFrames, false, rulerFont !== previousFont.get());
    if (onResourceSample) {
      const sample = sampleCanvasResources(resourceSample.get(), gpuGeneration, width, height, timestamp,
        pendingFrames, rasters.bytes, content.imageAtlas, live, admission === 'backpressure');
      if (sample !== resourceSample.get()) {
        resourceSample.set(sample);
        if (sample.sampledAt === timestamp) scheduleOnRN(onResourceSample, sample);
      }
    }
    if (admission !== 'record') return;
    const result = recordGraphiteFrame(active, (canvas) => drawCanvasPasses(canvas, (canvas) => {
      canvas.clear(clearColor);
      canvas.save();
      canvas.translate(camera.x, camera.y);
      canvas.scale(camera.zoom, camera.zoom);
    }, (canvas) => {
      const resolved = lod || live || raster || adaptiveImages ? { ...content, lod, raster, ...(live ? { animatedImageAtlas: live } : {}),
        ...(adaptiveImages ? { viewport, preferImageThumbnails: thumbnailsFirst, imageDensityScale: camera.zoom * pixelRatio } : {}) } : content;
      return drawSdkScene(canvas, resolved, !!rasterReport || adaptiveImages);
    }, (canvas) => {
      canvas.restore();
      if (rulerFont) drawCanvasRulers(canvas, camera, [width, height], rulerFont, pixelRatio);
    }));
    if (!result.ok) {
      failed.set(true);
      unsettled.set(result.unsettledRecording);
      if (demandedAnimations.get().length) scheduleOnRN(retain, []);
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }
    const rasterDraws = result.value?.rasterDraws ?? 0;
    if (rasterReport && rasterDraws !== previousRasterDraws.get()) {
      previousRasterDraws.set(rasterDraws);
      scheduleOnRN(rasterReport, { kind: 'draw', rasters: rasterDraws });
    }
    if (adaptiveImages) imagePlan.observe(content, result.value);
    previousFont.set(rulerFont);
    previous.set(plan);
  });

  return <SkiaGraphiteView ref={ref} android={androidSurface} colorSpace="srgb" deviceIndependentFonts={false}
    pointerEvents="none" style={[StyleSheet.absoluteFill, style]} />;
}
