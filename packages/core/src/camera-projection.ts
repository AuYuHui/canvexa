import { boundCamera } from './camera-motion.js';
import type { CameraPose, Point, Rect, SceneSnapshot } from './types.js';
import { getElementDrawBounds } from './view.js';

export type CameraCenter = readonly [x: number | null, y: number | null];

export function centerCameraAt(pose: CameraPose, viewport: Point, [x, y]: CameraCenter): CameraPose {
  'worklet';
  return boundCamera({ x: x === null ? pose.x : viewport[0] / 2 - x * pose.zoom,
    y: y === null ? pose.y : viewport[1] / 2 - y * pose.zoom, zoom: pose.zoom }, viewport);
}

export interface CameraOverview {
  readonly bounds: Rect;
  readonly items: readonly Rect[];
}

/** Prepare a bounded set of silhouettes and the range of all visible content. */
export function prepareCameraOverview(scene: SceneSnapshot): CameraOverview | null {
  const candidates: Rect[] = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const id of scene.order) {
    const bounds = getElementDrawBounds(scene, id);
    if (!bounds) continue;
    const [x, y, width, height] = bounds;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
    if (!scene.elements[id].connection) candidates.push(bounds);
  }
  if (left === Infinity) return null;
  const count = Math.min(96, candidates.length);
  const items = Array.from({ length: count }, (_, index) => candidates[Math.floor(index * candidates.length / count)]);
  const bounds: Rect = [left, top, Math.max(1, right - left), Math.max(1, bottom - top)];
  return Object.freeze({ bounds: Object.freeze(bounds), items: Object.freeze(items.map((item) => Object.freeze(item))) });
}

export function clampCameraProjection(value: number, min: number, max: number): number {
  'worklet';
  return Math.max(min, Math.min(max, value));
}

/** A fitted map in dp with world size represented by a single uniform scale. */
export function cameraOverviewMap([, , worldWidth, worldHeight]: Rect, [width, height]: Point) {
  'worklet';
  const scale = Math.min(width / worldWidth, height / worldHeight);
  const w = worldWidth * scale, h = worldHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h, scale };
}

export function cameraOverviewCenter(bounds: Rect, mapSize: Point, [px, py]: Point): Point {
  'worklet';
  const map = cameraOverviewMap(bounds, mapSize);
  return [bounds[0] + clampCameraProjection(px - map.x, 0, map.width) / map.scale,
    bounds[1] + clampCameraProjection(py - map.y, 0, map.height) / map.scale];
}

export function cameraOverviewViewport(pose: CameraPose, viewport: Point, bounds: Rect, mapSize: Point): Rect {
  'worklet';
  const map = cameraOverviewMap(bounds, mapSize);
  const x = (-pose.x / pose.zoom - bounds[0]) * map.scale;
  const y = (-pose.y / pose.zoom - bounds[1]) * map.scale;
  const width = map.scale * viewport[0] / pose.zoom;
  const height = map.scale * viewport[1] / pose.zoom;
  const markWidth = Math.min(3, map.width), markHeight = Math.min(3, map.height);
  const left = clampCameraProjection(x, 0, map.width - markWidth);
  const top = clampCameraProjection(y, 0, map.height - markHeight);
  return [map.x + left, map.y + top, clampCameraProjection(x + width - left, markWidth, map.width - left),
    clampCameraProjection(y + height - top, markHeight, map.height - top)];
}

export interface CameraScrollRange {
  readonly start: number;
  readonly end: number;
  readonly offset: number;
  readonly size: number;
  readonly track: number;
}

export function cameraScrollRange(pose: CameraPose, viewport: Point, bounds: Rect, axis: 0 | 1, track: number): CameraScrollRange {
  'worklet';
  const extent = viewport[axis] / pose.zoom;
  const origin = -(axis === 0 ? pose.x : pose.y) / pose.zoom;
  const start = Math.min(bounds[axis], origin);
  const end = Math.max(bounds[axis] + bounds[axis + 2], origin + extent) - extent;
  const span = end - start;
  const size = clampCameraProjection(track * extent / (extent + span), Math.min(18, track), track);
  return { start: start + extent / 2, end: end + extent / 2,
    offset: span > 0 ? (origin - start) / span * (track - size) : 0, size, track };
}

export function cameraScrollCenter(range: CameraScrollRange, offset: number): number {
  'worklet';
  const travel = range.track - range.size;
  return travel > 0 ? range.start + (range.end - range.start) * clampCameraProjection(offset / travel, 0, 1) : range.start;
}

export const CAMERA_RULER_MAX_TICKS = 15;

export function cameraRulerTicks(pose: CameraPose, extent: number, axis: 0 | 1) {
  'worklet';
  const origin = axis === 0 ? pose.x : pose.y;
  const target = Math.max(60, extent / (CAMERA_RULER_MAX_TICKS - 1)) / pose.zoom;
  const power = Math.floor(Math.log10(target));
  const unit = 10 ** power;
  const ratio = target / unit;
  const step = unit * (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10);
  const spacing = step * pose.zoom;
  // Use the same quotient for the first world label and its screen offset.
  const tickOrigin = -origin / spacing;
  const first = Math.ceil(tickOrigin);
  const position = (first - tickOrigin) * spacing;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const count = Math.min(CAMERA_RULER_MAX_TICKS, Math.floor((extent - position) / spacing) + 1);
  return Array.from({ length: Math.max(0, count) }, (_, index) => ({
    position: position + index * spacing, label: ((first + index) * step).toFixed(decimals),
  }));
}
