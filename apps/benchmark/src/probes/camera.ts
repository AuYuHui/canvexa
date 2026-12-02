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
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { CONNECTOR_STEPS, WORLD_WIDTH } from '../fixtures/scene';

export interface Frame {
  x: number;
  y: number;
  scale: number;
  connector: number;
  measuring: boolean;
}

const IDENTITY = { x: 0, y: 0, zoom: 1 };
const WARMUP_MS = 5_000;
const RUN_MS = 25_000;

export function useBenchmarkCamera(
  width: number,
  gesturesEnabled: boolean,
  onEnd: (completed: boolean) => void,
) {
  const camera = useSharedValue(IDENTITY);
  const pinchZoom = useSharedValue(1);
  const elapsed = useSharedValue(0);

  const frame = useDerivedValue<Frame>(() => {
    const pose = camera.get();
    const time = elapsed.get();
    const fittedScale = width / WORLD_WIDTH;
    return {
      x: pose.x + 21 * Math.sin(time / 650),
      y: pose.y + 14 * Math.sin(time / 970),
      scale: fittedScale * pose.zoom * (1 + 0.13 * Math.sin(time / 850)),
      connector: Math.floor(time / 72) % CONNECTOR_STEPS,
      measuring: time >= WARMUP_MS && time < RUN_MS,
    };
  });

  const pan = usePanGesture({
    enabled: gesturesEnabled,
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
  const gesture = useSimultaneousGestures(pan, pinch);

  const reset = () => {
    cancelAnimation(elapsed);
    camera.set(IDENTITY);
    elapsed.set(0);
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

  return { frame, gesture, reset, run };
}
