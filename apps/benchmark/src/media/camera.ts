import {
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import { cancelAnimation, useSharedValue, withDecay } from 'react-native-reanimated';

import { COLUMNS, COLUMN_STEP, PHOTO_TOP, ROW_STEP } from './grid';

const INITIAL_ZOOM = 0.82;

export function useMediaCamera(width: number, height: number, count: number) {
  const x = useSharedValue(12);
  const y = useSharedValue(12);
  const zoom = useSharedValue(INITIAL_ZOOM);
  const pinchStart = useSharedValue(INITIAL_ZOOM);

  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: 3,
    onActivate: () => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
    },
    onUpdate: (event) => {
      'worklet';
      x.set(x.get() + event.changeX);
      y.set(y.get() + event.changeY);
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) return;
      const scale = zoom.get();
      x.set(withDecay({
        velocity: event.velocityX,
        clamp: [Math.min(0, width * 0.5 - COLUMNS * COLUMN_STEP * scale), width * 0.5],
      }));
      y.set(withDecay({
        velocity: event.velocityY,
        clamp: [Math.min(0, height * 0.5 - (PHOTO_TOP + Math.ceil(count / COLUMNS) * ROW_STEP) * scale), height * 0.5],
      }));
    },
  });

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
      pinchStart.set(zoom.get());
    },
    onUpdate: (event) => {
      'worklet';
      const next = Math.max(0.1, Math.min(3, pinchStart.get() * event.scale));
      const ratio = next / zoom.get();
      x.set(event.focalX - (event.focalX - x.get()) * ratio);
      y.set(event.focalY - (event.focalY - y.get()) * ratio);
      zoom.set(next);
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch);

  const reset = () => {
    cancelAnimation(x);
    cancelAnimation(y);
    x.set(12);
    y.set(12);
    zoom.set(INITIAL_ZOOM);
  };
  return { gesture, reset, x, y, zoom };
}
