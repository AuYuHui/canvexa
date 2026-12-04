import type { AssetRecord } from '@canvexa/core';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import type { SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { openCanvasAnimatedImage, type CanvasAnimatedImageLoader } from './animated-image-decode.js';
import { AnimatedImagePlayback, type AnimatedImageSnapshot, type AnimatedImageSource,
  type CanvasAnimatedImageStatus } from './animated-image-playback.js';
import type { CanvasResourceLedger } from './resource-ledger.js';

export interface CanvasAnimatedImageOptions {
  readonly load: CanvasAnimatedImageLoader;
  readonly playing?: boolean;
  readonly onStatus?: (asset: AssetRecord, status: CanvasAnimatedImageStatus) => void;
  readonly onFrame?: (snapshot: { readonly revision: number; readonly readyAssets: number;
    readonly updatedAssets: readonly string[]; readonly constrained: boolean }) => void;
}

export function useCanvasAnimatedImageAtlas(
  { load, playing = true, onStatus, onFrame }: Partial<CanvasAnimatedImageOptions> = {},
  ledger?: CanvasResourceLedger,
) {
  const atlas = useSharedValue<AnimatedImageSnapshot<SkImage>>({ revision: 0, images: {} });
  const revision = useRef(0);
  const effectEpoch = useRef(0);
  const controller = useRef<AnimatedImagePlayback<SkImage> | null>(null);
  const visible = useRef<readonly AnimatedImageSource[]>([]);
  const constrained = useRef(false);
  const reportFrame = useRef(onFrame);
  const retain = useCallback((sources: readonly AnimatedImageSource[]) => {
    visible.current = sources;
    controller.current?.retain(sources);
  }, []);
  const setConstrained = useCallback((value: boolean) => {
    constrained.current = value;
    controller.current?.setConstrained(value);
  }, []);

  useEffect(() => { reportFrame.current = onFrame; }, [onFrame]);

  useEffect(() => {
    if (!load) return;
    const myEpoch = ++effectEpoch.current;
    let previousImages: AnimatedImageSnapshot<SkImage>['images'] = {};
    let retireTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPublishedRevision = 0;
    const player = new AnimatedImagePlayback<SkImage>((asset, signal) => openCanvasAnimatedImage(load, asset, signal),
      ({ images }) => {
        const nextRevision = ++revision.current;
        lastPublishedRevision = nextRevision;
        atlas.set({ images, revision: nextRevision });
        if (reportFrame.current) {
          const updatedAssets = visible.current.filter(({ key }) => images[key] && images[key] !== previousImages[key])
            .map(({ asset }) => asset.id);
          reportFrame.current({ revision: nextRevision, readyAssets: Object.keys(images).length, updatedAssets, constrained: constrained.current });
        }
        previousImages = images;
        if (player.retiredCount > 0 && retireTimer === null) {
          retireTimer = setTimeout(() => {
            retireTimer = null;
            if (effectEpoch.current === myEpoch) player.flushRetired();
          }, 120);
        }
      }, onStatus, ledger);
    controller.current = player;
    player.setConstrained(constrained.current);
    player.setForeground(AppState.currentState === 'active');
    player.retain(visible.current);
    const lifecycle = AppState.addEventListener('change', (state) => player.setForeground(state === 'active'));
    return () => {
      effectEpoch.current += 1;
      if (retireTimer !== null) {
        clearTimeout(retireTimer);
        retireTimer = null;
      }
      lifecycle.remove();
      player.setForeground(false);
      player.retain([]);
      const cleared: AnimatedImageSnapshot<SkImage> = { revision: 0, images: {} };
      atlas.set(cleared);
      controller.current = null;
      let disposed = false;
      const disposePlayer = () => {
        if (disposed) return;
        disposed = true;
        player.dispose();
      };
      if (typeof scheduleOnUI === 'function' && typeof scheduleOnRN === 'function') {
        const clearedRevision = lastPublishedRevision;
        scheduleOnUI(() => {
          'worklet';
          if (atlas.get().revision <= clearedRevision) atlas.set(cleared);
          scheduleOnRN(disposePlayer);
        });
      } else {
        disposePlayer();
      }
    };
  }, [atlas, ledger, load, onStatus]);

  useEffect(() => {
    controller.current?.setPlaying(playing);
  }, [playing, load, onStatus]);
  return { atlas, retain, setConstrained };
}
