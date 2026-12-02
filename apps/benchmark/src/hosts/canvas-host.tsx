import { Canvas, Fill, Group, Path, Picture } from 'react-native-skia';
import { StyleSheet } from 'react-native';
import { useDerivedValue } from 'react-native-reanimated';

import { BACKGROUND, INK_COLOR, INK_WIDTH } from '../fixtures/scene';
import { ANDROID_SURFACE, type HostProps } from './host-props';

export function CanvasHost({ scene, frame }: HostProps) {
  const { connectors, content } = scene;
  const transform = useDerivedValue(() => {
    const pose = frame.get();
    return [{ translateX: pose.x }, { translateY: pose.y }, { scale: pose.scale }];
  });
  const ink = useDerivedValue(() => frame.get().ink);
  const connector = useDerivedValue(() => connectors[frame.get().connector] ?? content);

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
        {connectors.length > 0 && <Picture picture={connector} />}
        {scene.inkEnabled && (
          <Path path={ink} color={INK_COLOR} style="stroke" strokeWidth={INK_WIDTH}
            strokeCap="round" strokeJoin="round" />
        )}
      </Group>
    </Canvas>
  );
}
