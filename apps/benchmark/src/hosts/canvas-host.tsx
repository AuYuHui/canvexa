import { Canvas, Fill, Group, Picture } from 'react-native-skia';
import { StyleSheet } from 'react-native';
import { useDerivedValue } from 'react-native-reanimated';

import { BACKGROUND } from '../fixtures/scene';
import { ANDROID_SURFACE, type HostProps } from './host-props';

export function CanvasHost({ scene, frame }: HostProps) {
  const { connectors } = scene;
  const transform = useDerivedValue(() => {
    const pose = frame.get();
    return [{ translateX: pose.x }, { translateY: pose.y }, { scale: pose.scale }];
  });
  const connector = useDerivedValue(() => connectors[frame.get().connector]);

  return (
    <Canvas
      android={ANDROID_SURFACE}
      colorSpace="srgb"
      deviceIndependentFonts={false}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      <Fill color={BACKGROUND} />
      <Group transform={transform}>
        <Picture picture={scene.content} />
        <Picture picture={connector} />
      </Group>
    </Canvas>
  );
}
