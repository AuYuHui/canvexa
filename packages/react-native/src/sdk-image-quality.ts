import type { Rect } from '@canvexa/core';
import type { ImageSnapshot } from './sdk-image-cache.js';

export const CANVAS_IMAGE_QUALITY_LIMITS = Object.freeze({ enterMs: 80, saturatedMs: 560, minimumMs: 250, quietMs: 200,
  recoveryMs: 180, enterRaster: 0.9, exitRaster: 0.78, predictionMs: 240, motionLingerMs: 180, viewportFraction: 0.55,
  decisionMs: 48 });

export type CanvasImageQuality = 'normal' | 'pressure' | 'saturated' | 'recovering';

export interface CanvasImagePressure {
  readonly nativePending: number;
  readonly rasterRatio: number;
  readonly stagingWaiting: number;
  readonly visiblePending: number;
}

export interface CanvasImageQualityState {
  readonly mode: CanvasImageQuality;
  readonly enteredAt: number;
  readonly busySince?: number;
  readonly quietSince?: number;
}

export const initialCanvasImageQuality: CanvasImageQualityState = { mode: 'normal', enteredAt: 0 };

export function canvasImagePressure(nativePending: number, atlas: ImageSnapshot<unknown> | undefined): CanvasImagePressure {
  'worklet';
  return { nativePending, stagingWaiting: atlas?.encoded?.waiting ?? 0, visiblePending: atlas?.pending ?? 0,
    rasterRatio: atlas?.rasterBudgetBytes ? (atlas.residentBytes + (atlas.reservedRasterBytes ?? 0)) / atlas.rasterBudgetBytes : 0 };
}

/** Advances even when the producer skips a frame or the viewport is stationary. */
export function advanceCanvasImageQuality(previous: CanvasImageQualityState, pressure: CanvasImagePressure, now: number): CanvasImageQualityState {
  'worklet';
  const { enterMs, saturatedMs, minimumMs, quietMs, recoveryMs, enterRaster, exitRaster } = CANVAS_IMAGE_QUALITY_LIMITS;
  const busy = pressure.nativePending >= 2 || pressure.stagingWaiting > 0 || (pressure.visiblePending > 0 && pressure.rasterRatio >= enterRaster);
  const quiet = pressure.nativePending < 2 && pressure.stagingWaiting === 0 && (!pressure.visiblePending || pressure.rasterRatio <= exitRaster);
  const busySince = busy ? previous.busySince ?? now : undefined;
  const quietSince = quiet && previous.mode !== 'normal' ? previous.quietSince ?? now : undefined;
  let mode = previous.mode;
  if (busySince !== undefined && now - busySince >= saturatedMs) mode = 'saturated';
  else if (busySince !== undefined && now - busySince >= enterMs && (mode === 'normal' || mode === 'recovering')) mode = 'pressure';
  else if (quietSince !== undefined && now - quietSince >= quietMs && now - previous.enteredAt >= minimumMs
    && (mode === 'pressure' || mode === 'saturated')) mode = 'recovering';
  else if (mode === 'recovering' && quiet && pressure.visiblePending === 0 && now - previous.enteredAt >= recoveryMs) mode = 'normal';
  if (mode === previous.mode && busySince === previous.busySince && quietSince === previous.quietSince) return previous;
  return { mode, enteredAt: mode === previous.mode ? previous.enteredAt : now, busySince, quietSince: mode === 'normal' ? undefined : quietSince };
}

export interface CanvasViewportMotion {
  readonly view: Rect;
  readonly at: number;
  readonly predicted?: Rect;
}

/** Predicts only translational motion with consistent viewport scale. */
export function predictCanvasViewport(previous: CanvasViewportMotion | null, view: Rect, now: number): CanvasViewportMotion {
  'worklet';
  if (!previous) return { view, at: now };
  const [x, y, w, h] = view;
  const [px, py, pw, ph] = previous.view;
  const { predictionMs, motionLingerMs, viewportFraction } = CANVAS_IMAGE_QUALITY_LIMITS;
  const elapsed = now - previous.at;
  if (x === px && y === py && w === pw && h === ph) {
    return previous.predicted && elapsed >= motionLingerMs ? { view, at: now } : previous;
  }
  if (w <= 0 || h <= 0 || elapsed <= 0 || elapsed >= motionLingerMs || Math.abs(w - pw) > w * 0.03 || Math.abs(h - ph) > h * 0.03) {
    return { view, at: now };
  }
  const dx = Math.max(-w * viewportFraction, Math.min(w * viewportFraction, (x - px) * predictionMs / elapsed));
  const dy = Math.max(-h * viewportFraction, Math.min(h * viewportFraction, (y - py) * predictionMs / elapsed));
  if (Math.abs(dx) < w * 0.035 && Math.abs(dy) < h * 0.035) return { view, at: now };
  return { view, at: now, predicted: [x + dx, y + dy, w, h] };
}
