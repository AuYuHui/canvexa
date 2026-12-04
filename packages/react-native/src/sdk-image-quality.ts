import type { Rect } from '@canvexa/core';
import type { ImageSnapshot } from './sdk-image-cache.js';

export const CANVAS_IMAGE_QUALITY_LIMITS = Object.freeze({
  enterMs: 80,
  saturatedMs: 560,
  minimumMs: 250,
  quietMs: 200,
  recoveryMs: 180,
  enterRaster: 0.9,
  exitRaster: 0.78,
  predictionMs: 240,
  motionLingerMs: 180,
  viewportFraction: 0.55,
  decisionMs: 48,
});

export type CanvasImageQuality = 'normal' | 'pressure' | 'saturated' | 'recovering';

/** Explicit 4-state quality envelope per spec §11.8 & §16.5. */
export type QualityState = 'NORMAL' | 'PRESSURE' | 'SATURATED' | 'RECOVERING';

export interface QualityEnvelopeThresholds {
  readonly enterPressureMs: number;
  readonly enterSaturatedMs: number;
  readonly minimumDwellMs: number;
  readonly quietBeforeRecoverMs: number;
  readonly recoveryCompleteMs: number;
  readonly enterRasterRatio: number;
  readonly exitRasterRatio: number;
  readonly enterFrameTimeMs: number;
  readonly exitFrameTimeMs: number;
  readonly enterQueueOccupancy: number;
  readonly exitQueueOccupancy: number;
  readonly maxPendingForNormal: number;
}

export const DEFAULT_QUALITY_ENVELOPE_THRESHOLDS: QualityEnvelopeThresholds = Object.freeze({
  enterPressureMs: CANVAS_IMAGE_QUALITY_LIMITS.enterMs,
  enterSaturatedMs: CANVAS_IMAGE_QUALITY_LIMITS.saturatedMs,
  minimumDwellMs: CANVAS_IMAGE_QUALITY_LIMITS.minimumMs,
  quietBeforeRecoverMs: CANVAS_IMAGE_QUALITY_LIMITS.quietMs,
  recoveryCompleteMs: CANVAS_IMAGE_QUALITY_LIMITS.recoveryMs,
  enterRasterRatio: CANVAS_IMAGE_QUALITY_LIMITS.enterRaster,
  exitRasterRatio: CANVAS_IMAGE_QUALITY_LIMITS.exitRaster,
  enterFrameTimeMs: 20,
  exitFrameTimeMs: 14,
  enterQueueOccupancy: 0.85,
  exitQueueOccupancy: 0.5,
  maxPendingForNormal: 1,
});

export interface QualityEnvelopePolicy {
  readonly allowPrefetch: boolean;
  readonly allowOriginalImages: boolean;
  readonly allowRasterCacheBuild: boolean;
  readonly constrainMedia: boolean;
  readonly rejectNewHeavyWork: boolean;
  readonly busy: boolean;
}

export interface CanvasImagePressure {
  readonly nativePending: number;
  readonly rasterRatio: number;
  readonly stagingWaiting: number;
  readonly visiblePending: number;
}

export interface QualitySignals extends CanvasImagePressure {
  readonly frameTimeMs?: number;
  readonly queueOccupancy?: number;
  readonly budgetExceeded?: boolean;
}

export interface CanvasImageQualityState {
  readonly mode: CanvasImageQuality;
  readonly enteredAt: number;
  readonly busySince?: number;
  readonly quietSince?: number;
}

export interface QualityEnvelopeState {
  readonly state: QualityState;
  readonly enteredAt: number;
  readonly busySince?: number;
  readonly quietSince?: number;
  readonly transitions: number;
  readonly reason?: string;
}

export const initialCanvasImageQuality: CanvasImageQualityState = { mode: 'normal', enteredAt: 0 };
export const initialQualityEnvelope: QualityEnvelopeState = { state: 'NORMAL', enteredAt: 0, transitions: 0 };

export function toQualityState(mode: CanvasImageQuality): QualityState {
  'worklet';
  switch (mode) {
    case 'normal': return 'NORMAL';
    case 'pressure': return 'PRESSURE';
    case 'saturated': return 'SATURATED';
    case 'recovering': return 'RECOVERING';
  }
}

export function fromQualityState(state: QualityState): CanvasImageQuality {
  'worklet';
  switch (state) {
    case 'NORMAL': return 'normal';
    case 'PRESSURE': return 'pressure';
    case 'SATURATED': return 'saturated';
    case 'RECOVERING': return 'recovering';
  }
}

export function qualityEnvelopePolicy(state: QualityState): QualityEnvelopePolicy {
  'worklet';
  switch (state) {
    case 'NORMAL':
      return {
        allowPrefetch: true,
        allowOriginalImages: true,
        allowRasterCacheBuild: true,
        constrainMedia: false,
        rejectNewHeavyWork: false,
        busy: false,
      };
    case 'PRESSURE':
      return {
        allowPrefetch: false,
        allowOriginalImages: false,
        allowRasterCacheBuild: false,
        constrainMedia: true,
        rejectNewHeavyWork: false,
        busy: true,
      };
    case 'SATURATED':
      return {
        allowPrefetch: false,
        allowOriginalImages: false,
        allowRasterCacheBuild: false,
        constrainMedia: true,
        rejectNewHeavyWork: true,
        busy: true,
      };
    case 'RECOVERING':
      return {
        allowPrefetch: false,
        allowOriginalImages: false,
        allowRasterCacheBuild: false,
        constrainMedia: true,
        rejectNewHeavyWork: false,
        busy: false,
      };
  }
}

export function canvasImagePressure(nativePending: number, atlas: ImageSnapshot<unknown> | undefined): CanvasImagePressure {
  'worklet';
  return {
    nativePending,
    stagingWaiting: atlas?.encoded?.waiting ?? 0,
    visiblePending: atlas?.pending ?? 0,
    rasterRatio: atlas?.rasterBudgetBytes ? (atlas.residentBytes + (atlas.reservedRasterBytes ?? 0)) / atlas.rasterBudgetBytes : 0,
  };
}

function classifyBusyReason(signals: QualitySignals, t: QualityEnvelopeThresholds): string | undefined {
  'worklet';
  if (signals.budgetExceeded) return 'budget-exceeded';
  if (signals.queueOccupancy !== undefined && signals.queueOccupancy >= t.enterQueueOccupancy) return 'queue-occupancy';
  if (signals.nativePending > t.maxPendingForNormal) return 'native-pending';
  if (signals.stagingWaiting > 0) return 'staging-waiting';
  if (signals.visiblePending > 0 && signals.rasterRatio >= t.enterRasterRatio) return 'raster-pressure';
  if (signals.frameTimeMs !== undefined && signals.frameTimeMs >= t.enterFrameTimeMs) return 'frame-time';
  return undefined;
}

/**
 * Advances the 4-state QualityState envelope with dwell hysteresis and recovery thresholds.
 * Transitions:
 * - NORMAL -> PRESSURE after sustained busy >= enterPressureMs
 * - PRESSURE -> SATURATED after sustained busy >= enterSaturatedMs (or immediate hard saturation >= enterPressureMs)
 * - PRESSURE / SATURATED -> RECOVERING after dwell >= minimumDwellMs and quiet >= quietBeforeRecoverMs
 * - RECOVERING -> NORMAL after dwell >= recoveryCompleteMs while quiet and visiblePending === 0
 * - RECOVERING -> PRESSURE / SATURATED if busy resumes past dwell thresholds
 */
export function advanceQualityEnvelope(
  previous: QualityEnvelopeState,
  signals: QualitySignals,
  now: number,
  overrides?: Partial<QualityEnvelopeThresholds>,
): QualityEnvelopeState {
  'worklet';
  const t = overrides ? { ...DEFAULT_QUALITY_ENVELOPE_THRESHOLDS, ...overrides } : DEFAULT_QUALITY_ENVELOPE_THRESHOLDS;
  const busyReason = classifyBusyReason(signals, t);
  const busy = busyReason !== undefined;
  const hardSaturated = !!signals.budgetExceeded || (signals.queueOccupancy !== undefined && signals.queueOccupancy >= 1);
  const quiet = !busy
    && signals.nativePending <= t.maxPendingForNormal
    && signals.stagingWaiting === 0
    && (!signals.visiblePending || signals.rasterRatio <= t.exitRasterRatio)
    && (signals.frameTimeMs === undefined || signals.frameTimeMs <= t.exitFrameTimeMs)
    && (signals.queueOccupancy === undefined || signals.queueOccupancy <= t.exitQueueOccupancy);

  const busySince = busy ? previous.busySince ?? now : undefined;
  const quietSince = quiet && previous.state !== 'NORMAL' ? previous.quietSince ?? now : undefined;
  let state = previous.state;
  let reason = previous.reason;

  if (busySince !== undefined && (now - busySince >= t.enterSaturatedMs || (hardSaturated && now - busySince >= t.enterPressureMs))) {
    state = 'SATURATED';
    reason = busyReason;
  } else if (busySince !== undefined && now - busySince >= t.enterPressureMs && (state === 'NORMAL' || state === 'RECOVERING')) {
    state = 'PRESSURE';
    reason = busyReason;
  } else if (quietSince !== undefined && now - quietSince >= t.quietBeforeRecoverMs && now - previous.enteredAt >= t.minimumDwellMs
    && (state === 'PRESSURE' || state === 'SATURATED')) {
    state = 'RECOVERING';
    reason = 'recovering';
  } else if (state === 'RECOVERING' && quiet && signals.visiblePending === 0 && now - previous.enteredAt >= t.recoveryCompleteMs) {
    state = 'NORMAL';
    reason = undefined;
  }

  if (state === previous.state && busySince === previous.busySince && quietSince === previous.quietSince) {
    return previous;
  }
  const transitioned = state !== previous.state;
  return {
    state,
    enteredAt: transitioned ? now : previous.enteredAt,
    busySince,
    quietSince: state === 'NORMAL' ? undefined : quietSince,
    transitions: transitioned ? previous.transitions + 1 : previous.transitions,
    ...(reason ? { reason } : {}),
  };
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
