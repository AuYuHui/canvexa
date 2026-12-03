import { sampleCanvasAppearance, type CanvasAppearanceSample, type CanvasAppearanceTime, type Matrix2D, type PreparedCanvasAppearance } from '@canvexa/core';
import { BlendMode, Skia, type SkCanvas, type SkPaint, type SkPicture } from 'react-native-skia';

export interface CanvasAppearanceProgram extends Omit<PreparedCanvasAppearance, 'frames' | 'opacity'> {
  readonly frames: readonly (CanvasAppearanceTime & { readonly picture: SkPicture })[];
  readonly pixelRatio: number;
}

export interface CanvasAppearancePreview {
  readonly program: CanvasAppearanceProgram;
  readonly sample: CanvasAppearanceSample;
}

export function previewCanvasAppearance(program: CanvasAppearanceProgram, elapsedMs: number): CanvasAppearancePreview | null {
  'worklet';
  const sample = sampleCanvasAppearance(program.frames, elapsedMs);
  return sample && { program, sample };
}

const maximumLayerPixels = 262_144;

export function drawCanvasAppearance(canvas: SkCanvas, { program, sample }: CanvasAppearancePreview, paint: SkPaint,
  [a, b, c, d]: Matrix2D, zoom: number): void {
  'worklet';
  const { frames, pixelRatio, bounds: [x, y, w, h] } = program;
  const { from, to, mix } = sample;
  const scale = zoom * pixelRatio;
  const width = Math.ceil((Math.abs(a) * (w + 4) + Math.abs(c) * (h + 4)) * scale);
  const height = Math.ceil((Math.abs(b) * (w + 4) + Math.abs(d) * (h + 4)) * scale);
  if (from === to || width * height > maximumLayerPixels) {
    canvas.drawPicture(frames[mix < 0.5 ? from : to].picture);
    return;
  }
  const layer = Skia.XYWHRect(x - 2, y - 2, w + 4, h + 4);
  canvas.saveLayer(undefined, layer);
  paint.setBlendMode(BlendMode.SrcOver);
  paint.setAlphaf(1 - mix);
  canvas.saveLayer(paint, layer);
  canvas.drawPicture(frames[from].picture);
  canvas.restore();
  paint.setBlendMode(BlendMode.Plus);
  paint.setAlphaf(mix);
  canvas.saveLayer(paint, layer);
  canvas.drawPicture(frames[to].picture);
  canvas.restore();
  canvas.restore();
  paint.setBlendMode(BlendMode.SrcOver);
  paint.setAlphaf(1);
}
