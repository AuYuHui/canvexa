import type { CameraConstraints, CameraPose, Point } from './types.js';
import { CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM } from './view.js';

const worldLimit = 1_000_000;
const maxSpeed = 4000;
const stopSpeed = 40;
const friction = Math.log(2) / 95;
export const CAMERA_TRANSITION_MS = 260;

function resolveZoomRange(constraints?: Partial<CameraConstraints>): readonly [min: number, max: number] {
  'worklet';
  const rawMin = constraints?.minZoom;
  const rawMax = constraints?.maxZoom;
  const min = rawMin !== undefined && Number.isFinite(rawMin)
    ? Math.max(CAMERA_MIN_ZOOM, Math.min(CAMERA_MAX_ZOOM, rawMin))
    : CAMERA_MIN_ZOOM;
  const max = rawMax !== undefined && Number.isFinite(rawMax)
    ? Math.max(min, Math.min(CAMERA_MAX_ZOOM, rawMax))
    : CAMERA_MAX_ZOOM;
  return [min, max];
}

/** Keeps the viewport center in the supported world domain. */
export function boundCamera(pose: CameraPose, [width, height]: Point, constraints?: Partial<CameraConstraints>): CameraPose {
  'worklet';
  if (![pose.x, pose.y, pose.zoom, width, height].every(Number.isFinite) || pose.zoom <= 0 || width <= 0 || height <= 0) {
    throw new Error('Invalid camera pose or viewport');
  }
  const [minZoom, maxZoom] = resolveZoomRange(constraints);
  const zoom = Math.min(maxZoom, Math.max(minZoom, pose.zoom));
  const reach = zoom * worldLimit;
  const x = Math.min(width / 2 + reach, Math.max(width / 2 - reach, pose.x));
  const y = Math.min(height / 2 + reach, Math.max(height / 2 - reach, pose.y));
  return x === pose.x && y === pose.y && zoom === pose.zoom ? pose : { x, y, zoom };
}

/** Moves the world point at the preceding pinch focus to the new screen focus. */
export function cameraPinch(
  pose: CameraPose, previous: Point, current: Point, factor: number, viewport: Point,
  constraints?: Partial<CameraConstraints>,
): CameraPose {
  'worklet';
  if (!Number.isFinite(factor) || factor <= 0) return pose;
  const [minZoom, maxZoom] = resolveZoomRange(constraints);
  const zoom = Math.min(maxZoom, Math.max(minZoom, pose.zoom * factor));
  const ratio = zoom / pose.zoom;
  return boundCamera({
    x: current[0] - (previous[0] - pose.x) * ratio,
    y: current[1] - (previous[1] - pose.y) * ratio,
    zoom,
  }, viewport, constraints);
}

export interface CameraInertia {
  readonly from: CameraPose;
  readonly velocity: Point;
  readonly durationMs: number;
}

export function beginCameraInertia(from: CameraPose, velocity: Point): CameraInertia | null {
  'worklet';
  if (!Number.isFinite(velocity[0]) || !Number.isFinite(velocity[1])) return null;
  const speed = Math.hypot(...velocity);
  if (!Number.isFinite(speed) || speed <= stopSpeed) return null;
  const ratio = Math.min(1, maxSpeed / speed);
  return { from, velocity: [velocity[0] * ratio, velocity[1] * ratio],
    durationMs: Math.min(650, Math.log(speed * ratio / stopSpeed) / friction) };
}

export function sampleCameraInertia(
  motion: CameraInertia, elapsedMs: number, viewport: Point, constraints?: Partial<CameraConstraints>,
): CameraPose {
  'worklet';
  const elapsed = Math.max(0, Math.min(motion.durationMs, elapsedMs));
  const step = -Math.expm1(-friction * elapsed) / (1000 * friction);
  return boundCamera({ x: motion.from.x + motion.velocity[0] * step, y: motion.from.y + motion.velocity[1] * step,
    zoom: motion.from.zoom }, viewport, constraints);
}

/** Interpolate zoom logarithmically and travel linearly between world-space viewport centers. */
export function interpolateCamera(from: CameraPose, to: CameraPose, progress: number, [width, height]: Point): CameraPose {
  'worklet';
  if (!Number.isFinite(progress)) throw new Error('Invalid camera progress');
  if (progress <= 0) return from;
  if (progress >= 1) return to;
  const x = width / 2, y = height / 2;
  const zoom = from.zoom * Math.pow(to.zoom / from.zoom, progress);
  const ax = (x - from.x) / from.zoom, ay = (y - from.y) / from.zoom;
  const bx = (x - to.x) / to.zoom, by = (y - to.y) / to.zoom;
  return { x: x - (ax + (bx - ax) * progress) * zoom, y: y - (ay + (by - ay) * progress) * zoom, zoom };
}
