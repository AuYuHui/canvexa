import {
  interpolateCamera, penPressureShape, penStroke, sampleCameraInertia,
  type BlendMode, type CameraInertia, type CameraPose, type CanvasEngine,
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

export type CanvasCameraMotion =
  | ({ readonly kind: 'inertia'; readonly startedAt: number } & CameraInertia)
  | {
    readonly kind: 'transition';
    readonly startedAt: number;
    readonly durationMs: number;
    readonly from: CameraPose;
    readonly to: CameraPose;
  };

function easeInOutCubic(t: number): number {
  'worklet';
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

export function stepCameraMotion(
  motion: CanvasCameraMotion,
  nowMs: number,
  viewport: Point,
): { readonly pose: CameraPose; readonly done: boolean } {
  'worklet';
  const elapsed = Math.max(0, nowMs - motion.startedAt);
  if (motion.kind === 'inertia') {
    const done = elapsed >= motion.durationMs;
    return { pose: sampleCameraInertia(motion, elapsed, viewport), done };
  }
  const done = elapsed >= motion.durationMs;
  const progress = done ? 1 : easeInOutCubic(elapsed / motion.durationMs);
  return { pose: interpolateCamera(motion.from, motion.to, progress, viewport), done };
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
