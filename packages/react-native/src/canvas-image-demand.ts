import type { Rect, SceneStamp } from '@canvexa/core';
import { useCallback } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { IMAGE_PREFETCH_LIMITS } from './sdk-image-cache.js';
import { advanceImageLod, chooseOriginals, type ImageLodState } from './sdk-image-lod.js';
import { advanceCanvasImageQuality, CANVAS_IMAGE_QUALITY_LIMITS, canvasImagePressure, initialCanvasImageQuality, predictCanvasViewport,
  type CanvasImagePressure, type CanvasImageQuality, type CanvasImageQualityState, type CanvasViewportMotion } from './sdk-image-quality.js';
import { visibleCanvasImageKeys, type SdkDrawCounts, type SdkRenderFrame } from './sdk-scene.js';

export interface CanvasImageDemand {
  readonly stamp: SceneStamp;
  readonly required: readonly string[];
  readonly prefetch: readonly string[];
  readonly originals: readonly string[];
  readonly quality: CanvasImageQuality;
  readonly pressure: CanvasImagePressure;
  readonly sampledAt: number;
}

export interface CanvasImageDemandOptions {
  readonly onDemand: (demand: CanvasImageDemand) => void;
  readonly onDrawTier?: (tier: CanvasImageDrawTier) => void;
}

export type CanvasImageDrawTier = Pick<SdkDrawCounts, 'imageDraws' | 'originalDraws' | 'placeholderDraws'>;

interface Mail {
  readonly serial: number;
  readonly value: CanvasImageDemand;
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  'worklet';
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

export function useCanvasImageDemand(onDemand?: CanvasImageDemandOptions['onDemand'], onDrawTier?: CanvasImageDemandOptions['onDrawTier']) {
  const quality = useSharedValue<CanvasImageQualityState>(initialCanvasImageQuality);
  const motion = useSharedValue<CanvasViewportMotion | null>(null);
  const previousPlan = useSharedValue<{ readonly stamp: SceneStamp; readonly frameRevision: number; readonly viewport: Rect;
    readonly predicted?: Rect; readonly required: readonly string[]; readonly prefetch: readonly string[] } | null>(null);
  const decisions = useSharedValue<{ readonly stamp: SceneStamp; readonly state: ImageLodState; readonly desired: readonly string[] } | null>(null);
  const density = useSharedValue<{ readonly stamp: SceneStamp; readonly values: Readonly<Record<string, number>> } | null>(null);
  const plannedAt = useSharedValue(-Infinity);
  const mail = useSharedValue<Mail | null>(null);
  const delivered = useSharedValue(0);
  const scheduled = useSharedValue(false);
  const lastDraw = useSharedValue<CanvasImageDrawTier | null>(null);

  const deliver = useCallback(() => {
    const current = mail.get();
    try {
      if (current) onDemand?.(current.value);
    } finally {
      if (current) delivered.set(current.serial);
      scheduled.set(false);
    }
  }, [delivered, mail, onDemand, scheduled]);

  const observe = (frame: SdkRenderFrame, counts: SdkDrawCounts | null) => {
    'worklet';
    if (!counts) return;
    if (onDemand && counts.imageDensities) density.set({ stamp: frame.scene.stamp, values: counts.imageDensities });
    if (!onDrawTier) return;
    const { imageDraws, originalDraws, placeholderDraws } = counts;
    const prior = lastDraw.get();
    if (prior && prior.imageDraws === imageDraws && prior.originalDraws === originalDraws && prior.placeholderDraws === placeholderDraws) return;
    const tier = { imageDraws, originalDraws, placeholderDraws };
    lastDraw.set(tier);
    scheduleOnRN(onDrawTier, tier);
  };

  const advance = (frame: SdkRenderFrame, viewport: Rect, pending: number, timestamp: number): boolean => {
    'worklet';
    if (!onDemand) return false;
    const pressure = canvasImagePressure(pending, frame.imageAtlas);
    const before = quality.get();
    const next = advanceCanvasImageQuality(before, pressure, timestamp);
    if (before !== next) quality.set(next);
    const previous = mail.get();
    const { stamp } = frame.scene;
    const changedStamp = !previous || !sameCanvasSceneStamp(previous.value.stamp, stamp);
    if (changedStamp || before.mode !== next.mode || timestamp - plannedAt.get() >= CANVAS_IMAGE_QUALITY_LIMITS.decisionMs) {
      plannedAt.set(timestamp);
      const lastMotion = changedStamp ? null : motion.get();
      const nowMotion = predictCanvasViewport(lastMotion, viewport, timestamp);
      if (lastMotion !== nowMotion) motion.set(nowMotion);
      const predicted = next.mode === 'normal' ? nowMotion.predicted : undefined;
      let plan = previousPlan.get();
      const sameView = !!plan && !changedStamp && plan.frameRevision === frame.revision
        && plan.viewport.every((value, index) => value === viewport[index]);
      const samePrediction = plan?.predicted === predicted || (!!plan?.predicted && !!predicted
        && plan.predicted.every((value, index) => value === predicted[index]));
      if (!plan || !sameView || !samePrediction) {
        const required = sameView ? plan!.required : visibleCanvasImageKeys(frame, viewport, 128);
        const prefetch = predicted ? visibleCanvasImageKeys(frame, predicted, IMAGE_PREFETCH_LIMITS.assets, true, required) : [];
        plan = { stamp, frameRevision: frame.revision, viewport, predicted, required, prefetch };
        previousPlan.set(plan);
      }
      const previousLod = changedStamp ? null : decisions.get();
      const currentDensity = density.get();
      const state = advanceImageLod(previousLod?.state ?? {}, currentDensity && sameCanvasSceneStamp(stamp, currentDensity.stamp)
        ? currentDensity.values : {}, timestamp);
      const desired = chooseOriginals(state, previousLod?.desired ?? []);
      decisions.set({ stamp, state, desired });
      const visible = new Set(plan.required);
      const originals = next.mode === 'normal' ? desired.filter((key) => visible.has(key))
        : (previous?.value.originals ?? []).filter((key) => visible.has(key) && frame.imageAtlas?.thumbnails[key] !== true);
      if (changedStamp || before.mode !== next.mode || !previous || !sameKeys(previous.value.required, plan.required)
        || !sameKeys(previous.value.prefetch, plan.prefetch) || !sameKeys(previous.value.originals, originals)) {
        mail.set({ serial: (previous?.serial ?? 0) + 1,
          value: { stamp, required: plan.required, prefetch: plan.prefetch, originals, quality: next.mode, pressure, sampledAt: timestamp } });
      }
    }
    const current = mail.get();
    if (current && current.serial !== delivered.get() && !scheduled.get()) {
      scheduled.set(true);
      scheduleOnRN(deliver);
    }
    return next.mode !== 'normal';
  };

  return { advance, observe };
}
