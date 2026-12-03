import type { CameraPose } from '@canvexa/core';
import { useEffect, useMemo, useRef } from 'react';
import { PixelRatio, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Skia, SkiaGraphiteView, type SkFont, type SkGraphiteContext, type SkGraphiteRecording, type SkiaGraphiteViewRef } from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';
import { useCanvasAnimatedImageAtlas, type CanvasAnimatedImageOptions } from './animated-image-atlas.js';
import { GRAPHITE_PENDING_LIMIT, recordGraphiteFrame } from './graphite-recording.js';
import { drawSdkScene, visibleCanvasAnimatedImages, type SdkRenderFrame } from './sdk-scene.js';
import { advanceCanvasLod, type CanvasLodState } from './sdk-render-lod.js';
import { useCanvasRasterWorker, type CanvasRasterCacheOptions } from './sdk-raster-cache.js';
import { advanceCanvasRasterCache, CANVAS_RASTER_LIMITS, emptyCanvasRasterState, type CanvasRasterState } from './sdk-raster-plan.js';
import { drawCanvasRulers } from './canvas-rulers.js';
import { useCanvasImageDemand, type CanvasImageDemandOptions } from './canvas-image-demand.js';

export interface CanvasGraphiteFrame {
  readonly camera: CameraPose;
  readonly content: SdkRenderFrame;
}

export interface GraphiteCanvasProps {
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly onFault: (stage: string, message: string) => void;
  readonly background?: string;
  readonly rulerFont?: SkFont | null;
  readonly animatedImages?: CanvasAnimatedImageOptions;
  readonly rasterCache?: CanvasRasterCacheOptions;
  readonly imageDemand?: CanvasImageDemandOptions;
  readonly style?: StyleProp<ViewStyle>;
}

const androidSurface = { backingView: 'TextureView' } as const;

export function GraphiteCanvas({ frame, onFault, background = '#101722', rulerFont, animatedImages, rasterCache, imageDemand, style }: GraphiteCanvasProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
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
  const previous = useSharedValue<{ readonly frame: CanvasGraphiteFrame; readonly width: number; readonly height: number;
    readonly background: string; readonly rulerFont: SkFont | null | undefined;
    readonly animationEnabled: boolean; readonly animatedRevision: number; readonly lodRevision: number;
    readonly rasterRevision: number; readonly rasterDraws: number; readonly thumbnailsFirst: boolean } | null>(null);
  const clearColor = useMemo(() => Skia.Color(background), [background]);
  const pixelRatio = PixelRatio.get();

  useEffect(() => {
    try {
      context.set(ref.current?.getContext() ?? null);
    } catch (error) {
      onFault('context', String(error));
    }
    return () => context.set(null);
  }, [context, onFault]);

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const active = context.get();
    if (!active || failed.get() || !Skia.gpu.foreground || active.width <= 0 || active.height <= 0) return;
    const next = frame.get();
    const last = previous.get();
    const { camera, content } = next;
    const viewport = content.viewport ?? [-camera.x / camera.zoom, -camera.y / camera.zoom,
      active.width / camera.zoom, active.height / camera.zoom] as const;
    const pendingFrames = active.pendingFrames;
    const thumbnailsFirst = adaptiveImages && imagePlan.advance(content, viewport, pendingFrames, timestamp);
    const constrainMedia = animationEnabled && thumbnailsFirst;
    if (constrainMedia !== constrainedAnimation.get()) {
      constrainedAnimation.set(constrainMedia);
      scheduleOnRN(setConstrained, constrainMedia);
    }
    if (pendingFrames >= GRAPHITE_PENDING_LIMIT) return;
    const beforeLod = lodState.get();
    const lod = advanceCanvasLod(beforeLod, content, camera.zoom, timestamp);
    if (lod !== beforeLod) lodState.set(lod);
    const lodRevision = lod?.revision ?? 0;
    const live = animationEnabled ? atlas.get() : undefined;
    const sameScene = last && last.width === active.width && last.height === active.height
      && last.frame.camera.x === camera.x && last.frame.camera.y === camera.y && last.frame.camera.zoom === camera.zoom
      && last.frame.content.scene.stamp.documentId === content.scene.stamp.documentId
      && last.frame.content.scene.stamp.documentGeneration === content.scene.stamp.documentGeneration
      && last.frame.content.scene.stamp.sceneRevision === content.scene.stamp.sceneRevision
      && last.frame.content.revision === content.revision;
    if (!sameScene || last.animationEnabled !== animationEnabled) {
      const visible = animationEnabled ? visibleCanvasAnimatedImages(content, viewport) : [];
      const keys = demandedAnimations.get();
      if (visible.length !== keys.length || visible.some(({ key }, index) => key !== keys[index])) {
        demandedAnimations.set(visible.map(({ key }) => key));
        scheduleOnRN(retain, visible);
      }
    }
    let rasters = rasterState.get();
    if ((!thumbnailsFirst && rasterBudget > 0) || rasters.request || (rasters.scope && !rasterBudget)) {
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
    const previousAtlas = last?.frame.content.imageAtlas;
    const currentAtlas = content.imageAtlas;
    if (sameScene && last.thumbnailsFirst === thumbnailsFirst && last.rasterRevision === rasterRevision && last.lodRevision === lodRevision
      && last.background === background && last.rulerFont === rulerFont && last.animationEnabled === animationEnabled
      && (previousAtlas?.visibleRevision ?? previousAtlas?.revision) === (currentAtlas?.visibleRevision ?? currentAtlas?.revision)
      && last.animatedRevision === (live?.revision ?? 0)) return;
    const result = recordGraphiteFrame(active, (canvas) => {
      canvas.clear(clearColor);
      if (rulerFont) canvas.save();
      canvas.translate(camera.x, camera.y);
      canvas.scale(camera.zoom, camera.zoom);
      const resolved = lod || live || raster || adaptiveImages ? { ...content, lod, raster, ...(live ? { animatedImageAtlas: live } : {}),
        ...(adaptiveImages ? { viewport, preferImageThumbnails: thumbnailsFirst, imageDensityScale: camera.zoom * pixelRatio } : {}) } : content;
      const counts = drawSdkScene(canvas, resolved, !!rasterReport || adaptiveImages);
      if (rulerFont) {
        canvas.restore();
        drawCanvasRulers(canvas, camera, [active.width, active.height], rulerFont, pixelRatio);
      }
      return counts;
    });
    if (!result.ok) {
      failed.set(true);
      unsettled.set(result.unsettledRecording);
      if (demandedAnimations.get().length) scheduleOnRN(retain, []);
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }
    const rasterDraws = result.value?.rasterDraws ?? 0;
    if (rasterReport && rasterDraws !== last?.rasterDraws) scheduleOnRN(rasterReport, { kind: 'draw', rasters: rasterDraws });
    if (adaptiveImages) imagePlan.observe(content, result.value);
    previous.set({ frame: next, width: active.width, height: active.height, background, rulerFont,
      animationEnabled, animatedRevision: live?.revision ?? 0, lodRevision, rasterRevision, rasterDraws, thumbnailsFirst });
  });

  return <SkiaGraphiteView ref={ref} android={androidSurface} colorSpace="srgb" deviceIndependentFonts={false}
    pointerEvents="none" style={[StyleSheet.absoluteFill, style]} />;
}
