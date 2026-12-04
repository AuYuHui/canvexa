import type { CameraPose } from '@canvexa/core';
import {
  drawCanvasBackground,
  GRID_DWELL_MS,
  gridLevel,
  projectGrid as sdkProjectGrid,
  type GridLOD,
} from '@canvexa/react-native';

export { drawCanvasBackground, GRID_DWELL_MS, gridLevel, type GridLOD };

export function projectGrid(pose: CameraPose, worldSpacing: number, width: number, height: number) {
  'worklet';
  const { step, left, top } = sdkProjectGrid(pose, worldSpacing, width, height);
  return { step, left, top };
}
