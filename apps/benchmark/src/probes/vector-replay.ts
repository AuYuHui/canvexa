import { useEffect, useEffectEvent, useRef, type ComponentRef, type RefObject } from 'react';
import { findNodeHandle, type View } from 'react-native';
import type { VectorLoad } from '../fixtures/vector-load';
import { armHostReplay, finishHostReplay, vectorPendingLimit, vectorReplayAtLaunch } from './presentation-probe';

export function useVectorReplayProbe(mode: VectorLoad | null, parent: RefObject<ComponentRef<typeof View> | null>,
  motion: string, play: () => void) {
  const enabled = !!mode && mode === vectorReplayAtLaunch;
  const capture = useRef<{ tag: number; armRoundTripMs: number; started: boolean } | null>(null);
  const start = useEffectEvent(play);

  useEffect(() => {
    if (!enabled || !armHostReplay) return;
    const arm = armHostReplay;
    let canceled = false;
    const deadline = performance.now() + 2500;
    void (async () => {
      while (!canceled && performance.now() < deadline) {
        const tag = findNodeHandle(parent.current);
        if (tag != null) {
          const before = performance.now();
          const status = await arm(tag);
          if (canceled) return;
          if (status === 'armed') {
            capture.current = { tag, armRoundTripMs: performance.now() - before, started: false };
            start();
            return;
          }
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
      if (!canceled) console.warn('Vector replay probe could not arm the drawable capture');
    })().catch((error) => { if (!canceled) console.warn('Vector replay probe failed', String(error)); });
    return () => { canceled = true; };
  }, [enabled, parent]);

  useEffect(() => {
    const current = capture.current;
    if (!enabled || !current) return;
    if (motion === 'Tour') current.started = true;
    else if (motion === 'Idle' && current.started) {
      capture.current = null;
      void finishHostReplay?.(current.tag, true, current.armRoundTripMs);
    }
  }, [enabled, motion]);

  return enabled ? vectorPendingLimit : undefined;
}
