import type { SceneStamp } from '@canvexa/core';
import { Skia, type SkCanvas } from 'react-native-skia';

const light = Skia.Paint();
light.setColor(Skia.Color('#ffffff'));
const dark = Skia.Paint();
dark.setColor(Skia.Color('#000000'));

export function drawPresentationMarker(
  canvas: SkCanvas, width: number, height: number, stamp: SceneStamp, requestId: number,
) {
  'worklet';
  // Dimensions are in the 128 × 128 TextureView readback grid.
  const xScale = width / 128;
  const yScale = height / 128;
  const words = [0xb149, stamp.documentGeneration, stamp.sceneRevision, requestId];
  canvas.drawRect(Skia.XYWHRect(2 * xScale, 2 * yScale, 16 * xScale, 16 * yScale), light);
  for (let cell = 0; cell < 64; cell += 1) {
    if ((words[Math.floor(cell / 16)] & (1 << (cell % 16))) === 0) continue;
    const x = 2 + (cell % 8) * 2;
    const y = 2 + Math.floor(cell / 8) * 2;
    canvas.drawRect(Skia.XYWHRect(x * xScale, y * yScale, 2 * xScale, 2 * yScale), dark);
  }
}
