import { useFrameCallback, useSharedValue, type DerivedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Frame } from './camera';

export interface ReplayCadence {
  callbacks: number;
  gapsOver25Ms: number;
  maxGapMs: number;
}

const empty: ReplayCadence = { callbacks: 0, gapsOver25Ms: 0, maxGapMs: 0 };

export function useReplayCadence(frame: DerivedValue<Frame>, onResult: (result: ReplayCadence) => void) {
  const observation = useSharedValue(empty);

  useFrameCallback((tick) => {
    'worklet';
    const sample = observation.get();
    if (!frame.get().measuring) {
      if (sample.callbacks > 0) {
        observation.set(empty);
        scheduleOnRN(onResult, sample);
      }
      return;
    }

    const gap = sample.callbacks ? tick.timeSincePreviousFrame ?? 0 : 0;
    observation.set({
      callbacks: sample.callbacks + 1,
      gapsOver25Ms: sample.gapsOver25Ms + Number(gap > 25),
      maxGapMs: Math.max(sample.maxGapMs, gap),
    });
  });
}
