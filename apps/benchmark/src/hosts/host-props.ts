import type { AndroidCanvasProps } from 'react-native-skia';
import type { DerivedValue } from 'react-native-reanimated';

import type { Scene } from '../fixtures/scene';
import type { Frame } from '../probes/camera';

export const ANDROID_SURFACE: AndroidCanvasProps = { backingView: 'TextureView' };

export interface HostProps {
  scene: Scene;
  frame: DerivedValue<Frame>;
}
