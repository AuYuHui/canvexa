import {
  boundCamera, interpolateCamera, penPressureShape, penStroke, sampleCameraInertia,
  type BlendMode, type CameraConstraints, type CameraInertia, type CameraPose, type CanvasEngine,
  type PenDraft, type Point,
} from '@canvexa/core';
import type { SdkRenderFrame } from './sdk-scene-types.js';

export interface CanvasPenStyle {
  readonly color: string;
  readonly width: number;
  readonly opacity?: number;
  readonly blend?: BlendMode;
  readonly pressure?: boolean;
}

export const DEFAULT_PEN_STYLE: CanvasPenStyle = Object.freeze({
  color: '#1E293B',
  width: 3,
  opacity: 1,
  pressure: false,
});

export type CanvasCameraTransitionPreset = 'zoom-step' | 'scene-flight';

export const CAMERA_ZOOM_STEP_MS = 195;
export const CAMERA_SCENE_FLIGHT_MS = 580;
export const CAMERA_SCENE_FLIGHT_STIFFNESS = 178;
export const CAMERA_SCENE_FLIGHT_DAMPING = 27.2;
const CAMERA_SCENE_FLIGHT_OMEGA = Math.sqrt(CAMERA_SCENE_FLIGHT_STIFFNESS);

export type CanvasCameraMotion =
  | ({ readonly kind: 'inertia'; readonly startedAt: number } & CameraInertia)
  | {
    readonly kind: 'transition';
    readonly startedAt: number;
    readonly durationMs: number;
    readonly from: CameraPose;
    readonly to: CameraPose;
    readonly preset?: CanvasCameraTransitionPreset;
  };

function easeInOutCubic(t: number): number {
  'worklet';
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

export function cubicBezierEase(t: number, x1: number, y1: number, x2: number, y2: number): number {
  'worklet';
  const u = Math.max(0, Math.min(1, t));
  if (u === 0 || u === 1) return u;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  let s = u;
  for (let i = 0; i < 5; i += 1) {
    const x = ((ax * s + bx) * s + cx) * s - u;
    const dx = (3 * ax * s + 2 * bx) * s + cx;
    if (Math.abs(x) < 1e-5 || Math.abs(dx) < 1e-6) break;
    s = Math.max(0, Math.min(1, s - x / dx));
  }
  return ((ay * s + by) * s + cy) * s;
}

export function criticallyDampedSpringProgress(elapsedMs: number, durationMs: number): number {
  'worklet';
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= durationMs) return 1;
  const wt = CAMERA_SCENE_FLIGHT_OMEGA * (elapsedMs / 1000);
  const endWt = CAMERA_SCENE_FLIGHT_OMEGA * (durationMs / 1000);
  const raw = 1 - (1 + wt) * Math.exp(-wt);
  const endRaw = 1 - (1 + endWt) * Math.exp(-endWt);
  return endRaw > 1e-6 ? Math.min(1, raw / endRaw) : 1;
}

export function createCameraTransitionMotion(
  from: CameraPose,
  to: CameraPose,
  viewport: Point,
  startedAt = -1,
): Extract<CanvasCameraMotion, { readonly kind: 'transition' }> {
  'worklet';
  const vw = Math.max(1, viewport[0]);
  const vh = Math.max(1, viewport[1]);
  const fromCx = (vw * 0.5 - from.x) / Math.max(1e-6, from.zoom);
  const fromCy = (vh * 0.5 - from.y) / Math.max(1e-6, from.zoom);
  const toCx = (vw * 0.5 - to.x) / Math.max(1e-6, to.zoom);
  const toCy = (vh * 0.5 - to.y) / Math.max(1e-6, to.zoom);
  const centerShiftScreen = Math.hypot(toCx - fromCx, toCy - fromCy) * Math.min(from.zoom, to.zoom);
  const zoomChanged = Math.abs(to.zoom - from.zoom) > 1e-4;
  const isZoomStep = zoomChanged && centerShiftScreen <= 16;
  return {
    kind: 'transition',
    startedAt,
    durationMs: isZoomStep ? CAMERA_ZOOM_STEP_MS : CAMERA_SCENE_FLIGHT_MS,
    from,
    to,
    preset: isZoomStep ? 'zoom-step' : 'scene-flight',
  };
}

export function stepCameraMotion(
  motion: CanvasCameraMotion,
  nowMs: number,
  viewport: Point,
  constraints?: Partial<CameraConstraints>,
): { readonly pose: CameraPose; readonly done: boolean } {
  'worklet';
  const elapsed = Math.max(0, nowMs - motion.startedAt);
  if (motion.kind === 'inertia') {
    const done = elapsed >= motion.durationMs;
    return { pose: sampleCameraInertia(motion, elapsed, viewport, constraints), done };
  }
  const done = elapsed >= motion.durationMs;
  const progress = done
    ? 1
    : motion.preset === 'zoom-step'
      ? cubicBezierEase(elapsed / motion.durationMs, 0.37, 0.0, 0.63, 1.0)
      : motion.preset === 'scene-flight'
        ? criticallyDampedSpringProgress(elapsed, motion.durationMs)
        : easeInOutCubic(elapsed / motion.durationMs);
  return { pose: boundCamera(interpolateCamera(motion.from, motion.to, progress, viewport), viewport, constraints), done };
}

export function resolvePenPressure(
  isStylus: boolean,
  stylusPressure: number | undefined,
  velocityX: number | undefined,
  velocityY: number | undefined,
  wantPressure: boolean | undefined,
): number | undefined {
  'worklet';
  if (isStylus && stylusPressure !== undefined && Number.isFinite(stylusPressure) && stylusPressure >= 0) {
    return Math.min(1, stylusPressure);
  }
  if (!wantPressure) return undefined;
  if (
    velocityX !== undefined
    && velocityY !== undefined
    && Number.isFinite(velocityX)
    && Number.isFinite(velocityY)
  ) {
    const speed = Math.hypot(velocityX, velocityY);
    return Math.max(0.25, Math.min(0.95, 0.95 - speed / 2200));
  }
  return 0.65;
}

export function buildPenPreview(
  draft: PenDraft | null,
  style: CanvasPenStyle,
): SdkRenderFrame['penPreview'] {
  'worklet';
  if (!draft || draft.points.length < 2) return undefined;
  if (style.pressure && draft.pressures && draft.pressures.length === draft.points.length) {
    const shape = penPressureShape(draft.points, draft.pressures, style.width, style.color);
    if (shape) {
      const tail = draft.points[draft.points.length - 1];
      return { origin: draft.origin, shape, tail };
    }
  }
  const path = penStroke(draft.points);
  if (!path) return undefined;
  return { origin: draft.origin, path, width: style.width, color: style.color };
}

export function collectPenElementIds(engine: CanvasEngine): Readonly<Record<string, true>> {
  const map: Record<string, true> = {};
  for (const record of Object.values(engine.document.elements)) {
    if (record.type === 'pen' && !record.locked) {
      map[record.id] = true;
    }
  }
  return Object.freeze(map);
}

export function commitPenDraft(
  engine: CanvasEngine,
  draft: PenDraft,
  style: CanvasPenStyle = DEFAULT_PEN_STYLE,
): string | null {
  if (draft.points.length < 2) return null;
  const strokePath = penStroke(draft.points);
  if (!strokePath) return null;

  const usePressure = Boolean(style.pressure && draft.pressures && draft.pressures.length === draft.points.length);
  const stroke = usePressure
    ? { color: style.color, width: style.width }
    : { color: style.color, width: style.width, cap: 'round' as const, join: 'round' as const };
  const effects = style.blend && style.blend !== 'normal' ? { blend: style.blend } : undefined;
  const opacity = style.opacity !== undefined && style.opacity < 1 ? Math.max(0.05, Math.min(1, style.opacity)) : undefined;

  let createdId: string | null = null;
  engine.transaction('Draw stroke', (tx) => {
    createdId = tx.create('pen', {
      x: draft.origin[0],
      y: draft.origin[1],
      points: draft.points.map(([px, py]) => [px, py]),
      ...(usePressure && draft.pressures ? { pressures: [...draft.pressures] } : {}),
      stroke,
      ...(opacity !== undefined ? { opacity } : {}),
      ...(effects ? { effects } : {}),
    });
  });
  return createdId;
}

export function commitErasePenIds(engine: CanvasEngine, ids: readonly string[]): boolean {
  const targets = [...new Set(ids)].filter((id) => {
    const rec = engine.document.elements[id];
    return rec && rec.type === 'pen' && !rec.locked;
  });
  if (targets.length === 0) return false;
  const commit = engine.transaction('Erase strokes', (tx) => {
    tx.removeMany(targets);
  });
  return commit !== null;
}
