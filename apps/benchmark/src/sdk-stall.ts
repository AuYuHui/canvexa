import { useCallback, useEffect, useRef, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { runOnUISync, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import type { SdkRenderFrame } from './sdk-scene';

const stallDurationMs = 8_000;
const armDelayMs = 850;

interface StallWindow {
  readonly started: number;
  readonly deadline: number;
}

interface StallSample {
  readonly first: number;
  readonly last: number;
  readonly frames: number;
  readonly maxOffset: number;
}

export function useSdkStall() {
  const stallWindow = useSharedValue<StallWindow | null>(null);
  const samples = useSharedValue<StallSample | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [armed, setArmed] = useState(false);
  const [report, setReport] = useState('');

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const recordResult = useCallback((started: number, ended: number, sample: StallSample | null) => {
    console.info('[Canvexa M1]', JSON.stringify({ event: 'js-stall-preview', started, ended, sample }));
    setReport('UI drag submissions during JS stall · ' + (sample?.frames ?? 0));
    setArmed(false);
  }, []);

  const onSubmit = useCallback(({ dragActive, delta, affine, penPreview, pathControls, cropControls }: SdkRenderFrame) => {
    'worklet';
    const controlPreview = pathControls?.preview ?? cropControls?.preview;
    if (!dragActive && !affine && !penPreview && !controlPreview) return;
    const current = stallWindow.get();
    if (!current) return;
    const now = Date.now();
    const displacement = penPreview ? ('shape' in penPreview ? penPreview.tail
      : penPreview.path.segments[penPreview.path.segments.length - 1].to) : delta;
    const offset = controlPreview?.offset ?? (affine ? Math.hypot(affine.matrix[4], affine.matrix[5]) : Math.hypot(displacement[0], displacement[1]));
    if (now < current.started || now > current.deadline || (!affine && offset === 0)) return;
    const last = samples.get();
    samples.set({
      first: last?.first ?? now, last: now, frames: (last?.frames ?? 0) + 1,
      maxOffset: Math.max(last?.maxOffset ?? 0, offset),
    });
  }, [samples, stallWindow]);

  const stall = () => {
    if (timer.current !== null || armed) return;
    setArmed(true);
    setReport('JS stall queued');
    timer.current = setTimeout(() => {
      timer.current = null;
      const started = Date.now();
      runOnUISync((start: number) => {
        'worklet';
        samples.set(null);
        stallWindow.set({ started: start, deadline: start + stallDurationMs });
      }, started);
      console.info('[Canvexa M1]', JSON.stringify({ event: 'js-stall-start', started, durationMs: stallDurationMs }));
      const deadline = performance.now() + stallDurationMs;
      while (performance.now() < deadline) {
        // Intentionally keep the RN JS event loop busy for the benchmark.
      }
      const ended = Date.now();
      console.info('[Canvexa M1]', JSON.stringify({ event: 'js-stall-end', ended }));
      scheduleOnUI((started: number, ended: number) => {
        'worklet';
        stallWindow.set(null);
        scheduleOnRN(recordResult, started, ended, samples.get());
      }, started, ended);
    }, armDelayMs);
  };

  return { stall, armed, report, onSubmit };
}
