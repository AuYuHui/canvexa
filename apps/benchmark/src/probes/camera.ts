import { useEffect, useRef } from 'react';
import {
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import type { SkPath } from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';

import { CONNECTOR_STEPS, WORLD_WIDTH } from '../fixtures/scene';
import type { SdkRenderFrame } from '../sdk-scene';
import { EMPTY_INK, makeInkPath, type InkPoint } from './ink';

export interface Frame {
  x: number;
  y: number;
  scale: number;
  connector: number;
  measuring: boolean;
  ink: SkPath;
  inkRevision: number;
  grid?: { readonly worldSpacing: number; readonly pixelRatio: number };
  sdkContent?: SdkRenderFrame;
  sdkBootstrapping?: true;
}

const IDENTITY = { x: 0, y: 0, zoom: 1 };
const WARMUP_MS = 5_000;
const RUN_MS = 25_000;

export function useBenchmarkCamera(
  width: number,
  gesturesEnabled: boolean,
  onEnd: (completed: boolean) => void,
  inkEnabled: boolean,
  inkMode: boolean,
) {
  const camera = useSharedValue(IDENTITY);
  const pinchZoom = useSharedValue(1);
  const elapsed = useSharedValue(0);
  const inkPoints = useSharedValue<InkPoint[]>([]);
  const inkRevision = useSharedValue(0);
  const ink = useDerivedValue(() => inkEnabled ? makeInkPath(inkPoints.get(), elapsed.get()) : EMPTY_INK);

  const frame = useDerivedValue<Frame>(() => {
    const pose = camera.get();
    const time = elapsed.get();
    const fittedScale = width / WORLD_WIDTH;
    return {
      x: pose.x + (inkEnabled ? 55 : 21) * Math.sin(time / 650),
      y: pose.y + (inkEnabled ? 34 : 14) * Math.sin(time / 970),
      scale: fittedScale * pose.zoom * (1 + (inkEnabled ? 0.31 : 0.13) * Math.sin(time / 850)),
      connector: Math.floor(time / 72) % CONNECTOR_STEPS,
      measuring: time >= WARMUP_MS && time < RUN_MS,
      ink: ink.get(),
      inkRevision: inkRevision.get(),
    };
  });

  const pan = usePanGesture({
    enabled: gesturesEnabled && !inkMode,
    maxPointers: 1,
    minDistance: 3,
    onUpdate: (event) => {
      'worklet';
      const pose = camera.get();
      camera.set({ ...pose, x: pose.x + event.changeX, y: pose.y + event.changeY });
    },
  });
  const pinch = usePinchGesture({
    enabled: gesturesEnabled,
    onActivate: () => {
      'worklet';
      pinchZoom.set(camera.get().zoom);
    },
    onUpdate: (event) => {
      'worklet';
      const pose = camera.get();
      const zoom = Math.min(3, Math.max(0.6, pinchZoom.get() * event.scale));
      const ratio = zoom / pose.zoom;
      camera.set({
        x: event.focalX - (event.focalX - pose.x) * ratio,
        y: event.focalY - (event.focalY - pose.y) * ratio,
        zoom,
      });
    },
  });
  const draw = usePanGesture({
    enabled: gesturesEnabled && inkMode,
    minDistance: 1,
    maxPointers: 1,
    onActivate: (event) => {
      'worklet';
      const pose = frame.get();
      inkPoints.set([{ x: (event.x - pose.x) / pose.scale, y: (event.y - pose.y) / pose.scale }]);
      inkRevision.set(inkRevision.get() + 1);
    },
    onUpdate: (event) => {
      'worklet';
      const pose = frame.get();
      const points = inkPoints.get();
      inkPoints.set([
        ...points.slice(-255),
        { x: (event.x - pose.x) / pose.scale, y: (event.y - pose.y) / pose.scale },
      ]);
      inkRevision.set(inkRevision.get() + 1);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, draw);

  const reset = () => {
    cancelAnimation(elapsed);
    camera.set(IDENTITY);
    elapsed.set(0);
    inkPoints.set([]);
    inkRevision.set(0);
  };

  const run = () => {
    reset();
    elapsed.set(withTiming(RUN_MS, {
      duration: RUN_MS,
      easing: Easing.linear,
      reduceMotion: ReduceMotion.Never,
    }, (completed) => {
      'worklet';
      scheduleOnRN(onEnd, completed === true);
    }));
  };

  const lifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = lifetime.current;
    const epoch = ++scope.epoch;
    return () => {
      queueMicrotask(() => {
        if (epoch !== scope.epoch) return;
        cancelAnimation(elapsed);
        inkPoints.set([]);
        if (typeof ink.set === 'function') (ink as SharedValue<SkPath>).set(EMPTY_INK);
        if (typeof frame.set === 'function') {
          (frame as SharedValue<Frame>).set({
            x: 0, y: 0, scale: 1, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
          });
        }
      });
    };
  }, [elapsed, frame, ink, inkPoints]);

  return { frame, gesture, reset, run };
}
