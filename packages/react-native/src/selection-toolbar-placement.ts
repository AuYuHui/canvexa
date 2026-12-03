import type { CameraPose, Point, Rect } from '@canvexa/core';

/** Screen-space placement for measured native buttons, with room for their complete touch bounds. */
export function placeCanvasSelectionToolbar(bounds: Rect, { x, y, zoom }: CameraPose, [vw, vh]: Point, [width, height]: Point): Point | null {
  'worklet';
  const margin = 8;
  if (!(zoom > 0 && width > 0 && height > 0) || width + margin * 2 > vw || height + margin * 2 > vh) return null;
  const [bx, by, bw, bh] = bounds;
  const left = Math.max(0, x + bx * zoom), top = Math.max(0, y + by * zoom);
  const right = Math.min(vw, x + (bx + bw) * zoom), bottom = Math.min(vh, y + (by + bh) * zoom);
  if (right < left || bottom < top) return null;
  const px = Math.max(margin, Math.min(vw - margin - width, (left + right - width) / 2));
  const above = top - margin - height, below = bottom + margin;
  const py = above >= margin ? above : Math.max(margin, Math.min(vh - margin - height, below));
  return [px, py];
}
