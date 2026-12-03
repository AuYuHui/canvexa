import { useCallback } from 'react';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { SdkFrameSample } from '../hosts/graphite-host';
import { advanceImageLod, chooseOriginals, type ImageLodState } from '../sdk-image-lod';
import type { SdkRenderFrame } from '../sdk-scene';

export function useB03Lod(enabled: boolean, requestOriginals: (keys: readonly string[]) => void, profile: 'B03' | 'B07 raster') {
  const densities = useSharedValue<Readonly<Record<string, number>> | null>(null);
  const previous = useSharedValue<ImageLodState>({});
  const requested = useSharedValue<readonly string[]>([]);
  const lastDecision = useSharedValue(0);
  const showedOriginal = useSharedValue(false);

  const apply = useCallback((keys: readonly string[], at: number) => {
    requestOriginals(keys);
    console.info(`[Canvexa ${profile} LOD]`, JSON.stringify({ event: 'demand', originals: keys.length, at }));
  }, [profile, requestOriginals]);
  const describe = useCallback((stats: object) => {
    console.info(`[Canvexa ${profile} LOD]`, JSON.stringify({ event: 'submitted-tier', ...stats }));
  }, [profile]);

  const observe = useCallback((frame: SdkRenderFrame, sample: SdkFrameSample) => {
    'worklet';
    if (!sample.draw?.imageDensities) return;
    densities.set(sample.draw.imageDensities);
    const hasOriginal = sample.draw.originalDraws > 0;
    if (hasOriginal === showedOriginal.get()) return;
    showedOriginal.set(hasOriginal);
    scheduleOnRN(describe, { at: sample.submittedAt, originalDraws: sample.draw.originalDraws,
      bitmapDraws: sample.draw.imageDraws, placeholders: sample.draw.placeholderDraws,
      residentBytes: frame.imageAtlas?.residentBytes, peakRasterBytes: frame.imageAtlas?.peakRasterBytes,
      rasterBudgetBytes: frame.imageAtlas?.rasterBudgetBytes, encoded: frame.imageAtlas?.encoded, sceneRevision: frame.scene.stamp.sceneRevision });
  }, [densities, describe, showedOriginal]);

  useFrameCallback(() => {
    'worklet';
    if (!enabled) return;
    const now = performance.now();
    const current = densities.get();
    if (!current || now - lastDecision.get() < 40) return;
    lastDecision.set(now);
    const state = advanceImageLod(previous.get(), current, now);
    previous.set(state);
    const last = requested.get();
    const next = chooseOriginals(state, last);
    if (next.length === last.length && next.every((key, index) => key === last[index])) return;
    requested.set(next);
    scheduleOnRN(apply, next, now);
  }, enabled);

  return observe;
}
