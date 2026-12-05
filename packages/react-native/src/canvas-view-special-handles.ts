import type { Point, Rect } from '@canvexa/core';
import type { CanvasGroupScope } from './sdk-group-editing.js';
import type { CanvasElementHandleMode, Node, SdkScene } from './sdk-scene-types.js';
import {
  previewAffine, rectsIntersect, type SelectionAffine, type SelectionGesture,
} from './sdk-selection-transform.js';

export type CanvasMarqueeMode = 'contain' | 'intersect';

export interface CanvasCornerRadiusInfo {
  readonly elementId: string;
  readonly radius: number;
  readonly maxRadius: number;
}

export type CanvasTransformPreview =
  | { readonly kind: 'rotate'; readonly degrees: number }
  | { readonly kind: 'drag'; readonly x: number; readonly y: number }
  | { readonly kind: 'resize'; readonly width: number; readonly height: number }
  | { readonly kind: 'parametric'; readonly label: string };

export interface CanvasParametricHandleDescriptor {
  readonly id: string;
  readonly elementId: string;
  readonly point: Point;
  readonly axis: 'x' | 'y' | 'xy' | 'radial';
  readonly label?: string;
}

export interface CanvasPenStrokeMeta {
  readonly held: boolean;
  readonly origin: Point;
}

export interface CanvasConnectBlankSource {
  readonly elementId: string;
  readonly portId: string;
}

export interface CornerRadiusDragState {
  readonly elementId: string;
  readonly bounds: Rect;
  readonly startRadius: number;
  readonly maxRadius: number;
  readonly currentRadius: number;
}

export interface TextBoxScaleDragState {
  readonly elementId: string;
  readonly bounds: Rect;
  readonly pivot: Point;
  readonly startDist: number;
  readonly currentScale: number;
}

export const ROTATION_SNAP_STEP_DEG = 15;
export const ROTATION_SNAP_THRESHOLD_DEG = 4;
export const LONG_PRESS_MARQUEE_MS = 260;
export const PEN_HOLD_SNAP_MS = 420;
export const PEN_HOLD_MAX_DRIFT_DP = 4;
export const EDGE_AUTOPAN_MARGIN_DP = 36;
export const EDGE_AUTOPAN_MAX_SPEED_DP_S = 360;

export function computeEdgeAutoPanDelta(
  screenPoint: Point,
  viewport: Point,
  dtMs: number,
): Point {
  'worklet';
  const [x, y] = screenPoint;
  const [vw, vh] = viewport;
  if (!(vw > 0 && vh > 0) || !(dtMs > 0)) return [0, 0];
  const dt = Math.min(dtMs, 50) / 1000;
  const margin = EDGE_AUTOPAN_MARGIN_DP;
  const maxStep = EDGE_AUTOPAN_MAX_SPEED_DP_S * dt;
  let vx = 0;
  let vy = 0;
  if (x < margin) vx = Math.min(1, Math.max(0, (margin - x) / margin));
  else if (x > vw - margin) vx = -Math.min(1, Math.max(0, (x - (vw - margin)) / margin));
  if (y < margin) vy = Math.min(1, Math.max(0, (margin - y) / margin));
  else if (y > vh - margin) vy = -Math.min(1, Math.max(0, (y - (vh - margin)) / margin));
  return [vx * maxStep, vy * maxStep];
}

export function resolveGroupSelectionTarget(
  scene: SdkScene,
  hit: Node | null,
  scope: CanvasGroupScope | null,
): Node | null {
  'worklet';
  if (!hit) return null;
  const activeGroupId = scope && scope.groups.length > 0
    ? scope.groups[scope.groups.length - 1].id
    : null;
  let current: Node = hit;
  while (current.parentIndex >= 0) {
    const parent = scene.nodes[current.parentIndex];
    if (!parent || !parent.group) break;
    if (activeGroupId !== null && parent.id === activeGroupId) break;
    current = parent;
  }
  return current;
}

export function snapRotationRadians(radians: number): { readonly radians: number; readonly degrees: number } {
  'worklet';
  let deg = (radians * 180) / Math.PI;
  while (deg > 180) deg -= 360;
  while (deg <= -180) deg += 360;
  const snapped = Math.round(deg / ROTATION_SNAP_STEP_DEG) * ROTATION_SNAP_STEP_DEG;
  const finalDeg = Math.abs(deg - snapped) <= ROTATION_SNAP_THRESHOLD_DEG ? snapped : deg;
  const rounded = Math.round(finalDeg);
  return { radians: (finalDeg * Math.PI) / 180, degrees: rounded === -180 ? 180 : rounded === 0 ? 0 : rounded };
}

export function rotationDegreesFromGesture(gesture: SelectionGesture, pointer: Point): number {
  'worklet';
  const raw = Math.atan2(pointer[1] - gesture.pivot[1], pointer[0] - gesture.pivot[0])
    - Math.atan2(gesture.start[1] - gesture.pivot[1], gesture.start[0] - gesture.pivot[0]);
  if (gesture.snapAngle) return snapRotationRadians(raw).degrees;
  let deg = Math.round((raw * 180) / Math.PI);
  while (deg > 180) deg -= 360;
  while (deg <= -180) deg += 360;
  return deg === -180 ? 180 : deg === 0 ? 0 : deg;
}

export function cornerRadiusKnobPosition([x, y, w, h]: Rect, radius: number, zoom: number): Point {
  'worklet';
  const safeZoom = Math.max(1e-6, zoom);
  const clampedX = Math.max(12 / safeZoom, Math.min(w * 0.5, radius));
  const clampedY = Math.min(h * 0.5, 10 / safeZoom);
  return [x + clampedX, y + clampedY];
}

export function tryBeginCornerRadiusDrag(
  bounds: Rect,
  info: CanvasCornerRadiusInfo | null | undefined,
  selectedId: string | null,
  handleMode: CanvasElementHandleMode | undefined,
  world: Point,
  zoom: number,
): CornerRadiusDragState | null {
  'worklet';
  if (handleMode !== 'rounded-rect' || !info || !selectedId || info.elementId !== selectedId || !(info.maxRadius > 0)) {
    return null;
  }
  const knob = cornerRadiusKnobPosition(bounds, info.radius, zoom);
  if (Math.hypot(world[0] - knob[0], world[1] - knob[1]) > 14 / zoom) return null;
  return {
    elementId: selectedId,
    bounds,
    startRadius: info.radius,
    maxRadius: info.maxRadius,
    currentRadius: info.radius,
  };
}

export function stepCornerRadiusDrag(state: CornerRadiusDragState, world: Point): CornerRadiusDragState {
  'worklet';
  const nextRadius = Math.max(0, Math.min(state.maxRadius, Math.round(world[0] - state.bounds[0])));
  return nextRadius === state.currentRadius ? state : { ...state, currentRadius: nextRadius };
}

export function textBoxScaleKnobPosition([x, y, w, h]: Rect): Point {
  'worklet';
  return [x + w, y + h];
}

/** Hit-tests generalized Freeform green parametric handles at `20dp` priority radius. */
export function hitParametricHandle(
  handles: readonly CanvasParametricHandleDescriptor[] | undefined,
  world: Point,
  zoom: number,
): CanvasParametricHandleDescriptor | null {
  'worklet';
  if (!handles || handles.length === 0) return null;
  const radius = 20 / Math.max(1e-6, zoom);
  let best: CanvasParametricHandleDescriptor | null = null;
  let bestDist = radius;
  for (let i = 0; i < handles.length; i += 1) {
    const h = handles[i];
    const dist = Math.hypot(world[0] - h.point[0], world[1] - h.point[1]);
    if (dist <= bestDist) {
      bestDist = dist;
      best = h;
    }
  }
  return best;
}

/** Maps a parametric handle's drag axis to its matched hover cursor. */
export function cursorForParametricAxis(
  axis: CanvasParametricHandleDescriptor['axis'],
): 'ew-resize' | 'ns-resize' | 'nwse-resize' | 'move' {
  'worklet';
  if (axis === 'x') return 'ew-resize';
  if (axis === 'y') return 'ns-resize';
  if (axis === 'radial') return 'nwse-resize';
  return 'move';
}

export function tryBeginTextBoxScale(
  bounds: Rect,
  selectedId: string | null,
  handleMode: CanvasElementHandleMode | undefined,
  world: Point,
  zoom: number,
): TextBoxScaleDragState | null {
  'worklet';
  if (handleMode !== 'textbox' || !selectedId || !(bounds[2] > 0 && bounds[3] > 0)) return null;
  const knob = textBoxScaleKnobPosition(bounds);
  if (Math.hypot(world[0] - knob[0], world[1] - knob[1]) > 14 / zoom) return null;
  return {
    elementId: selectedId,
    bounds,
    pivot: [bounds[0], bounds[1]],
    startDist: Math.max(1, Math.hypot(bounds[2], bounds[3])),
    currentScale: 1,
  };
}

export function stepTextBoxScale(
  state: TextBoxScaleDragState,
  world: Point,
): { readonly state: TextBoxScaleDragState; readonly affine: SelectionAffine } {
  'worklet';
  const ux = state.bounds[2] / state.startDist;
  const uy = state.bounds[3] / state.startDist;
  const proj = (world[0] - state.pivot[0]) * ux + (world[1] - state.pivot[1]) * uy;
  const scale = Math.max(0.25, Math.min(6, proj / state.startDist));
  const nextState = { ...state, currentScale: scale };
  return {
    state: nextState,
    affine: previewAffine([scale, 0, 0, scale, 0, 0], state.pivot),
  };
}

export function appendLassoPoint(points: readonly Point[], next: Point, zoom: number): readonly Point[] {
  'worklet';
  if (points.length >= 256) return points;
  if (points.length > 0) {
    const prev = points[points.length - 1];
    if (Math.hypot(next[0] - prev[0], next[1] - prev[1]) < 4 / Math.max(1e-6, zoom)) return points;
  }
  return [...points, next];
}

export function pointInPolygon([px, py]: Point, polygon: readonly Point[]): boolean {
  'worklet';
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = polygon[i][0], yi = polygon[i][1];
    const xj = polygon[j][0], yj = polygon[j][1];
    const intersects = (yi > py) !== (yj > py)
      && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function collectLassoHits(
  scene: SdkScene,
  polygon: readonly Point[],
  penIds: Readonly<Record<string, true>>,
): readonly string[] {
  'worklet';
  if (polygon.length < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const [x, y] = polygon[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const polyBounds: Rect = [minX, minY, maxX - minX, maxY - minY];
  const penHits: string[] = [];
  const allHits: string[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.locked || !node.worldBounds || !(node.opacity > 0)) continue;
    const wb = node.worldBounds;
    if (!rectsIntersect(polyBounds, wb)) continue;
    const [bx, by, bw, bh] = wb;
    let hit = pointInPolygon([bx + bw * 0.5, by + bh * 0.5], polygon)
      || pointInPolygon([bx, by], polygon)
      || pointInPolygon([bx + bw, by], polygon)
      || pointInPolygon([bx + bw, by + bh], polygon)
      || pointInPolygon([bx, by + bh], polygon);
    if (!hit) {
      for (let p = 0; p < polygon.length; p += 1) {
        const [px, py] = polygon[p];
        if (px >= bx && px <= bx + bw && py >= by && py <= by + bh) {
          hit = true;
          break;
        }
      }
    }
    if (!hit) continue;
    allHits.push(node.id);
    if (penIds[node.id]) penHits.push(node.id);
  }
  return penHits.length > 0 ? penHits : allHits;
}
