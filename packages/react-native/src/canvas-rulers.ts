import { cameraRulerTicks, type CameraPose, type Point } from '@canvexa/core';
import { ClipOp, Skia, type SkCanvas, type SkFont } from 'react-native-skia';

export const CANVAS_RULER_INSETS: Point = [48, 22];

const background = Skia.Paint();
background.setColor(Skia.Color('#1a2639'));
const corner = Skia.Paint();
corner.setColor(Skia.Color('#233149'));
const tick = Skia.Paint();
tick.setColor(Skia.Color('#90a8c7'));
const text = Skia.Paint();
text.setAntiAlias(true);
text.setColor(Skia.Color('#c8dcf6'));

/** Draw in viewport dp after restoring the same canvas that recorded the world. */
export function drawCanvasRulers(canvas: SkCanvas, pose: CameraPose, [width, height]: Point, font: SkFont, pixelRatio: number) {
  'worklet';
  const [left, top] = CANVAS_RULER_INSETS;
  if (width <= left || height <= top) return;
  tick.setStrokeWidth(1 / pixelRatio);
  canvas.drawRect(Skia.XYWHRect(0, 0, left, top), corner);
  const horizontal = Skia.XYWHRect(left, 0, width - left, top);
  const vertical = Skia.XYWHRect(0, top, left, height - top);
  canvas.drawRect(horizontal, background);
  canvas.drawRect(vertical, background);
  canvas.save();
  canvas.clipRect(horizontal, ClipOp.Intersect, false);
  for (const { position, label } of cameraRulerTicks(pose, width, 0)) {
    const aligned = (Math.floor(position * pixelRatio) + 0.5) / pixelRatio;
    canvas.drawLine(aligned, top - 8, aligned, top, tick);
    canvas.drawText(label, aligned + 3, 11, text, font);
  }
  canvas.restore();
  canvas.save();
  canvas.clipRect(vertical, ClipOp.Intersect, false);
  for (const { position, label } of cameraRulerTicks(pose, height, 1)) {
    const aligned = (Math.floor(position * pixelRatio) + 0.5) / pixelRatio;
    canvas.drawLine(left - 8, aligned, left, aligned, tick);
    canvas.drawText(label, 2, aligned + 11, text, font);
  }
  canvas.restore();
}
