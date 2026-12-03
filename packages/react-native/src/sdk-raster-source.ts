import { pathBounds, shapeBounds, type DrawInstruction, type Rect } from '@canvexa/core';
import type { SkPicture } from 'react-native-skia';
import type { CanvasRasterSource } from './sdk-raster-plan.js';

const recordings = new WeakMap<SkPicture, number>();
let nextRecording = 0;

/** Raster requests only reuse complete local recordings with identical paint and preparation. */
export function prepareCanvasRasterSource(draw: readonly DrawInstruction[], pictures: readonly SkPicture[], opacity: number): CanvasRasterSource | undefined {
  if (!pictures.length || !draw.length) return undefined;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let segments = 0;
  for (const item of draw) {
    let extent: Rect;
    if (item.kind === 'rect') extent = item.rect;
    else if (item.kind === 'shape') {
      if (item.imageFill || item.shaderFill || item.effects?.blend || (item.effects?.blur ?? 0) > 12
        || (item.effects?.shadow?.sigma ?? 0) > 12) return undefined;
      const contours = [...item.contours, ...(item.strokeContours ?? []), ...(item.mask?.contours ?? [])];
      for (const contour of contours) segments += contour.segments.length;
      extent = shapeBounds(item);
    } else if (item.kind === 'line' || item.kind === 'path') {
      const path = item.kind === 'path' ? item : { from: item.from, segments: [{ kind: 'line' as const, to: item.to }] };
      const [x, y, w, h] = pathBounds(path);
      const margin = 2 * item.width;
      extent = [x - margin, y - margin, w + 2 * margin, h + 2 * margin];
      segments += path.segments.length;
    } else return undefined;
    if (segments > 1024) return undefined;
    const [x, y, w, h] = extent;
    if (w <= 0 || h <= 0) continue;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  if (left >= right || top >= bottom) return undefined;
  const bounds: Rect = [left, top, right - left, bottom - top];
  const keys = pictures.map((picture) => {
    let key = recordings.get(picture);
    if (key === undefined) {
      key = ++nextRecording;
      recordings.set(picture, key);
    }
    return key;
  });
  return { key: JSON.stringify([keys, bounds, opacity]), bounds };
}
