import type { Point } from '@canvexa/core';

export type CanvasEraserMode = 'object' | 'pixel';

export interface CanvasRulerState {
  readonly visible: boolean;
  readonly center: Point;
  readonly angleDeg: number;
}

export interface CanvasRulerRenderState extends CanvasRulerState {
  readonly cameraX: number;
  readonly cameraY: number;
}

export interface StraightedgeSnapResult {
  readonly snapped: boolean;
  readonly point: Point;
  readonly edge?: 'top' | 'bottom';
}

export const RULER_HALF_WIDTH_DP = 250;
export const RULER_HALF_HEIGHT_DP = 24;
export const RULER_BODY_HIT_HALF_HEIGHT_DP = 20;
export const RULER_SNAP_DISTANCE_DP = 18;
export const RULER_DETENT_TOLERANCE_DEG = 3.5;

/** Normalize angle to `(-180, 180]` and apply soft magnetic detents at every 45° increment (`0°/45°/90°/135°/180°`). */
export function snapRulerAngleDeg(angleDeg: number, detentToleranceDeg?: number): number {
  'worklet';
  if (!Number.isFinite(angleDeg)) return 0;
  const tol = detentToleranceDeg ?? RULER_DETENT_TOLERANCE_DEG;
  let norm = ((angleDeg + 180) % 360 + 360) % 360 - 180;
  if (norm <= -180) norm += 360;
  const nearest45 = Math.round(norm / 45) * 45;
  if (Math.abs(norm - nearest45) <= tol) {
    const snapped = nearest45 === -180 ? 180 : nearest45;
    return snapped === 0 ? 0 : snapped;
  }
  return Math.round(norm * 10) / 10;
}

/** Hit-test whether a screen-space point lies on the translucent straightedge bar body. */
export function hitStraightedgeRuler(
  ruler: CanvasRulerState | null | undefined,
  screenPoint: Point,
  bodyOnly = false,
): boolean {
  'worklet';
  if (!ruler || !ruler.visible) return false;
  const rad = (ruler.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = screenPoint[0] - ruler.center[0];
  const dy = screenPoint[1] - ruler.center[1];
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const halfH = bodyOnly ? RULER_BODY_HIT_HALF_HEIGHT_DP : RULER_HALF_HEIGHT_DP;
  return Math.abs(lx) <= RULER_HALF_WIDTH_DP && Math.abs(ly) <= halfH;
}

/**
 * Magnetically snap a screen-space pointer sample to either straightedge edge when within `snapDistanceDp`.
 * Pass `lockedEdge` during an active stroke to keep the line laser-straight along the initially grabbed edge.
 */
export function snapPointToStraightedge(
  ruler: CanvasRulerState | null | undefined,
  screenPoint: Point,
  snapDistanceDp?: number,
  lockedEdge?: 'top' | 'bottom',
): StraightedgeSnapResult {
  'worklet';
  if (!ruler || !ruler.visible) return { snapped: false, point: screenPoint };
  const snapDist = snapDistanceDp ?? RULER_SNAP_DISTANCE_DP;
  const rad = (ruler.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = screenPoint[0] - ruler.center[0];
  const dy = screenPoint[1] - ruler.center[1];
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;

  const maxSpan = RULER_HALF_WIDTH_DP + snapDist;
  if (Math.abs(lx) > maxSpan) return { snapped: false, point: screenPoint };

  let edge: 'top' | 'bottom' | undefined;
  let edgeY = 0;
  if (lockedEdge) {
    edgeY = lockedEdge === 'top' ? -RULER_HALF_HEIGHT_DP : RULER_HALF_HEIGHT_DP;
    if (Math.abs(ly - edgeY) <= snapDist * 2.4) {
      edge = lockedEdge;
    }
  } else {
    const dTop = Math.abs(ly + RULER_HALF_HEIGHT_DP);
    const dBot = Math.abs(ly - RULER_HALF_HEIGHT_DP);
    if (Math.min(dTop, dBot) <= snapDist) {
      edge = dTop <= dBot ? 'top' : 'bottom';
      edgeY = edge === 'top' ? -RULER_HALF_HEIGHT_DP : RULER_HALF_HEIGHT_DP;
    }
  }

  if (!edge) return { snapped: false, point: screenPoint };
  const clampedLx = Math.max(-RULER_HALF_WIDTH_DP, Math.min(RULER_HALF_WIDTH_DP, lx));
  const sx = ruler.center[0] + clampedLx * cos - edgeY * sin;
  const sy = ruler.center[1] + clampedLx * sin + edgeY * cos;
  return { snapped: true, point: [sx, sy], edge };
}
