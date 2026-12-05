import {
  boundCamera, erasePenStrokeByCircle, erasePenStrokeBySegment, interpolateCamera, isJsonObject,
  localPoint, penCalligraphyShape, penPressureShape, penStroke, penStrokeContours, sampleCameraInertia,
  withHexAlpha,
  type BlendMode, type CameraConstraints, type CameraInertia, type CameraPose, type CanvasEngine,
  type JsonObject, type PenBrushKind, type PenDraft, type Point,
} from '@canvexa/core';
import type { SdkRenderFrame } from './sdk-scene-types.js';

export interface CanvasPenStyle {
  readonly color: string;
  readonly width: number;
  readonly opacity?: number;
  readonly blend?: BlendMode;
  readonly pressure?: boolean;
  readonly brushKind?: PenBrushKind;
  readonly brushOpacity?: number;
  readonly nibAngleDeg?: number;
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
  const brush = style.brushKind ?? 'pen';
  const op = style.brushOpacity ?? style.opacity ?? 1;
  const baseColor = op < 0.999 ? withHexAlpha(style.color, op) : style.color;

  if (brush === 'fountain' || brush === 'reed') {
    const shape = penCalligraphyShape(
      draft.points,
      draft.pressures,
      Math.max(2, style.width * (brush === 'reed' ? 1.35 : 1.15)),
      baseColor,
      style.nibAngleDeg ?? (brush === 'reed' ? 45 : 35),
      brush,
    );
    if (shape) return { origin: draft.origin, shape, tail: draft.points[draft.points.length - 1] };
  }

  if (brush === 'fill') {
    const contours = penStrokeContours(draft.points, true);
    if (contours) {
      return {
        origin: draft.origin,
        shape: { kind: 'shape', contours, fillRule: 'nonzero', fill: withHexAlpha(style.color, op * 0.85) },
        tail: draft.points[draft.points.length - 1],
      };
    }
  }

  if (brush === 'pen' && style.pressure && draft.pressures && draft.pressures.length === draft.points.length) {
    const shape = penPressureShape(draft.points, draft.pressures, style.width, baseColor);
    if (shape) {
      const tail = draft.points[draft.points.length - 1];
      return { origin: draft.origin, shape, tail };
    }
  }

  const previewColor = brush === 'marker'
    ? withHexAlpha(style.color, op * 0.42)
    : brush === 'watercolor'
      ? withHexAlpha(style.color, op * 0.45)
      : brush === 'pencil'
        ? withHexAlpha(style.color, op * 0.65)
        : brush === 'crayon'
          ? withHexAlpha(style.color, op * 0.78)
          : baseColor;
  const previewWidth = brush === 'marker'
    ? Math.max(4, style.width * 2.1)
    : brush === 'watercolor'
      ? Math.max(6, style.width * 2.2)
      : brush === 'crayon'
        ? Math.max(3, style.width * 1.55)
        : style.width;

  const contours = penStrokeContours(draft.points, false);
  if (!contours || contours.length === 0) return undefined;
  if (contours.length === 1) {
    return { origin: draft.origin, path: contours[0], width: previewWidth, color: previewColor };
  }
  return { origin: draft.origin, path: contours[0], contours, width: previewWidth, color: previewColor };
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
  const contours = penStrokeContours(draft.points, style.brushKind === 'fill');
  if (!contours) return null;

  const brush = style.brushKind;
  const hasBrush = brush !== undefined || style.brushOpacity !== undefined || style.nibAngleDeg !== undefined;
  const usePressure = Boolean(
    (style.pressure || brush === 'fountain' || brush === 'reed' || brush === 'pencil')
    && draft.pressures
    && draft.pressures.length === draft.points.length,
  );
  const stroke = usePressure && !hasBrush
    ? { color: style.color, width: style.width }
    : { color: style.color, width: style.width, cap: 'round' as const, join: 'round' as const };
  const effects = style.blend && style.blend !== 'normal' ? { blend: style.blend } : undefined;
  const opacity = style.opacity !== undefined && style.opacity < 1 ? Math.max(0.05, Math.min(1, style.opacity)) : undefined;
  const brushOpacity = style.brushOpacity !== undefined ? Math.max(0.05, Math.min(1, style.brushOpacity)) : undefined;

  let createdId: string | null = null;
  engine.transaction('Draw stroke', (tx) => {
    createdId = tx.create('pen', {
      x: draft.origin[0],
      y: draft.origin[1],
      points: draft.points.map(([px, py]) => [px, py]),
      ...(usePressure && draft.pressures ? { pressures: [...draft.pressures] } : {}),
      stroke,
      ...(brush !== undefined ? { brushKind: brush } : {}),
      ...(brushOpacity !== undefined ? { brushOpacity } : {}),
      ...(style.nibAngleDeg !== undefined ? { nibAngleDeg: style.nibAngleDeg } : {}),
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

/**
 * Pixel / partial stroke eraser commit: carves any unlocked `'pen'` strokes intersected by
 * `worldPath` (radius `radiusWorld`) into surviving sub-stroke `'pen'` elements in 1 atomic Undo.
 */
export function commitPixelErasePath(
  engine: CanvasEngine,
  worldPath: readonly Point[],
  radiusWorld: number,
): boolean {
  if (worldPath.length === 0 || !Number.isFinite(radiusWorld) || radiusWorld <= 0) return false;
  let pathMinX = Infinity, pathMinY = Infinity, pathMaxX = -Infinity, pathMaxY = -Infinity;
  for (const [wx, wy] of worldPath) {
    if (wx < pathMinX) pathMinX = wx;
    if (wx > pathMaxX) pathMaxX = wx;
    if (wy < pathMinY) pathMinY = wy;
    if (wy > pathMaxY) pathMaxY = wy;
  }

  interface ReplacementPlan {
    readonly id: string;
    readonly parentId: string | null;
    readonly transform: { readonly matrix: readonly [number, number, number, number, number, number]; readonly pivot?: Point };
    readonly baseProps: JsonObject;
    readonly fragments: ReadonlyArray<{ readonly points: Point[]; readonly pressures?: number[] }>;
  }

  const plans: ReplacementPlan[] = [];
  const sceneElements = engine.scene.elements;
  for (const record of Object.values(engine.document.elements)) {
    if (record.type !== 'pen' || record.locked || !isJsonObject(record.props)) continue;
    const sceneEl = sceneElements[record.id];
    if (!sceneEl?.worldBounds) continue;
    const [bx, by, bw, bh] = sceneEl.worldBounds;
    const pad = radiusWorld + 4;
    if (bx + bw + pad < pathMinX || bx - pad > pathMaxX || by + bh + pad < pathMinY || by - pad > pathMaxY) continue;

    const rawPoints = record.props.points;
    if (!Array.isArray(rawPoints) || rawPoints.length < 2) continue;
    const pts: Point[] = [];
    for (const entry of rawPoints) {
      if (Array.isArray(entry) && typeof entry[0] === 'number' && typeof entry[1] === 'number') {
        pts.push([entry[0], entry[1]]);
      }
    }
    if (pts.length < 2) continue;
    const rawPressures = record.props.pressures;
    const pressures = Array.isArray(rawPressures) && rawPressures.length === pts.length
      && rawPressures.every((v): v is number => typeof v === 'number')
      ? rawPressures
      : undefined;

    const localPath: Point[] = [];
    for (const wp of worldPath) {
      const lp = localPoint(sceneEl.worldMatrix, wp[0], wp[1]);
      if (Number.isFinite(lp[0]) && Number.isFinite(lp[1])) localPath.push(lp);
    }
    if (localPath.length === 0) continue;

    const scaleX = Math.hypot(sceneEl.worldMatrix[0], sceneEl.worldMatrix[1]);
    const scaleY = Math.hypot(sceneEl.worldMatrix[2], sceneEl.worldMatrix[3]);
    const minScale = Math.max(1e-4, Math.min(scaleX, scaleY));
    const localRadius = radiusWorld / minScale;

    let fragments: Array<{ points: Point[]; pressures?: number[] }> = [{ points: pts, ...(pressures ? { pressures: [...pressures] } : {}) }];
    if (localPath.length === 1) {
      fragments = fragments.flatMap((frag) => erasePenStrokeByCircle(frag.points, frag.pressures, localPath[0], localRadius));
    } else {
      for (let i = 0; i < localPath.length - 1 && fragments.length > 0; i += 1) {
        const a = localPath[i];
        const b = localPath[i + 1];
        fragments = fragments.flatMap((frag) => erasePenStrokeBySegment(frag.points, frag.pressures, a, b, localRadius));
      }
    }

    const unchanged = fragments.length === 1
      && fragments[0].points.length === pts.length
      && fragments[0].points.every((p, idx) => p[0] === pts[idx][0] && p[1] === pts[idx][1]);
    if (unchanged) continue;

    // Validate each fragment produces a valid stroke before committing.
    const validFragments = fragments.filter((frag) => penStroke(frag.points) !== null || penStrokeContours(frag.points) !== null);
    plans.push({
      id: record.id,
      parentId: record.parentId,
      transform: record.transform,
      baseProps: record.props,
      fragments: validFragments,
    });
  }

  if (plans.length === 0) return false;
  const usedIds = new Set<string>(Object.keys(engine.document.elements));
  let suffixCounter = 1;
  const commit = engine.transaction('Erase stroke pixels', (tx) => {
    for (const plan of plans) {
      tx.remove(plan.id);
      const baseId = plan.id.slice(0, 72);
      for (const frag of plan.fragments) {
        let nextId = `${baseId}-s${suffixCounter}`;
        while (usedIds.has(nextId)) {
          suffixCounter += 1;
          nextId = `${baseId}-s${suffixCounter}`;
        }
        usedIds.add(nextId);
        suffixCounter += 1;
        const nextProps: Record<string, unknown> = {
          ...plan.baseProps,
          points: frag.points.map(([px, py]) => [px, py]),
        };
        if (frag.pressures) nextProps.pressures = [...frag.pressures];
        else delete nextProps.pressures;
        tx.create({
          id: nextId,
          type: 'pen',
          parentId: plan.parentId,
          transform: plan.transform,
          props: nextProps as JsonObject,
        });
      }
    }
  });
  return commit !== null;
}
