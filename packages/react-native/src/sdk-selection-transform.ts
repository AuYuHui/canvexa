import { aroundPoint, multiplyMatrix2D, snapAxis, solveSmartSnap,
  type CanvasSnap, type Matrix2D, type Point, type Rect, type SnapGuideSegment, type SnapMatch, type SnapOptions } from '@canvexa/core';

export interface SelectionGesture {
  readonly kind: 'move' | 'resize' | 'rotate' | 'skew';
  readonly start: Point;
  readonly pivot: Point;
  readonly corner?: Point;
  readonly axis?: 'x' | 'y';
  readonly constrain?: boolean;
  readonly snapAngle?: boolean;
  readonly skew?: SelectionSkewHandle;
}

export interface SelectionTransformOptions {
  readonly showRotationHandle?: boolean;
  readonly edgeHandles?: boolean;
  readonly outerCornerRotate?: boolean;
  readonly constrainProportions?: boolean;
  readonly horizontalEdgesOnly?: boolean;
  readonly fourCornerOnly?: boolean;
  readonly centerAnchored?: boolean;
  readonly cornerRotate?: boolean;
  readonly handleHitRadiusDp?: number;
}

export interface SelectionSkewHandle {
  readonly axis: 0 | 1;
  readonly handle: Point;
  readonly pivot: Point;
}

export const MAX_SELECTION_SKEW = 4;

export interface SelectionAffine {
  readonly matrix: Matrix2D;
  readonly inverse: Matrix2D;
}

export type SnapGuides = readonly [x: number | null, y: number | null];
interface SelectionGuides {
  readonly guides?: SnapGuides;
  readonly guideSegments?: readonly SnapGuideSegment[];
}

export function selectionRect(first: Point, second: Point): Rect {
  'worklet';
  return [Math.min(first[0], second[0]), Math.min(first[1], second[1]),
    Math.abs(second[0] - first[0]), Math.abs(second[1] - first[1])];
}

export function containsRect([x, y, width, height]: Rect, [left, top, w, h]: Rect): boolean {
  'worklet';
  return left >= x && top >= y && left + w <= x + width && top + h <= y + height;
}

export function rectsIntersect([ax, ay, aw, ah]: Rect, [bx, by, bw, bh]: Rect): boolean {
  'worklet';
  return ax <= bx + bw && ax + aw >= bx && ay <= by + bh && ay + ah >= by;
}

export function selectionControls([x, y, width, height]: Rect, zoom: number) {
  'worklet';
  const corners: readonly Point[] = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  const middleTop: Point = [x + width / 2, y];
  const rotate: Point = [middleTop[0], y - 28 / zoom];
  const center: Point = [middleTop[0], y + height / 2];
  return { corners, middleTop, rotate, center };
}

export function selectionSkewHandles([x, y, width, height]: Rect): readonly SelectionSkewHandle[] {
  'worklet';
  if (!(width > 0 && height > 0)) return [];
  const top: Point = [x + width / 2, y], bottom: Point = [x + width / 2, y + height];
  const left: Point = [x, y + height / 2], right: Point = [x + width, y + height / 2];
  return [{ axis: 0, handle: top, pivot: bottom }, { axis: 0, handle: bottom, pivot: top },
    { axis: 1, handle: left, pivot: right }, { axis: 1, handle: right, pivot: left }];
}

export interface SelectionEdgeHandle {
  readonly axis: 'x' | 'y';
  readonly handle: Point;
  readonly pivot: Point;
}

export function selectionEdgeHandles([x, y, width, height]: Rect): readonly SelectionEdgeHandle[] {
  'worklet';
  if (!(width > 0 && height > 0)) return [];
  const top: Point = [x + width / 2, y], bottom: Point = [x + width / 2, y + height];
  const left: Point = [x, y + height / 2], right: Point = [x + width, y + height / 2];
  return [
    { axis: 'y', handle: top, pivot: bottom },
    { axis: 'x', handle: right, pivot: left },
    { axis: 'y', handle: bottom, pivot: top },
    { axis: 'x', handle: left, pivot: right },
  ];
}

export function mapSelectionPoint([a, b, c, d, x, y]: Matrix2D, [u, v]: Point): Point {
  'worklet';
  return [a * u + c * v + x, b * u + d * v + y];
}

export function beginSelectionTransform(bounds: Rect, pointer: Point, zoom: number, base?: SelectionAffine,
  mode: 'transform' | 'skew' = 'transform', options?: SelectionTransformOptions): SelectionGesture | null {
  'worklet';
  const { corners, rotate, center } = selectionControls(bounds, zoom);
  const radius = (options?.handleHitRadiusDp ?? 12) / zoom;
  const start = base ? mapSelectionPoint(base.inverse, pointer) : pointer;
  if (mode === 'skew') {
    let closest: SelectionSkewHandle | undefined;
    let distance = radius;
    for (const grip of selectionSkewHandles(bounds)) {
      const world = base ? mapSelectionPoint(base.matrix, grip.handle) : grip.handle;
      const offset = Math.hypot(pointer[0] - world[0], pointer[1] - world[1]);
      if (offset <= distance) { closest = grip; distance = offset; }
    }
    return closest ? { kind: 'skew', start, pivot: closest.pivot, skew: closest } : null;
  }
  if (options?.showRotationHandle !== false) {
    const rotationHandle = base ? mapSelectionPoint(base.matrix, rotate) : rotate;
    if (Math.hypot(pointer[0] - rotationHandle[0], pointer[1] - rotationHandle[1]) <= radius) {
      return { kind: 'rotate', start, pivot: center, ...(options?.outerCornerRotate ? { snapAngle: true } : {}) };
    }
  }
  if (bounds[2] > 0 && bounds[3] > 0) {
    let bestGesture: SelectionGesture | null = null;
    let bestDistance = radius;
    if (options?.horizontalEdgesOnly) {
      for (const grip of selectionEdgeHandles(bounds)) {
        if (grip.axis !== 'x') continue;
        const handle = base ? mapSelectionPoint(base.matrix, grip.handle) : grip.handle;
        const dist = Math.hypot(pointer[0] - handle[0], pointer[1] - handle[1]);
        if (dist <= bestDistance) {
          bestDistance = dist;
          bestGesture = { kind: 'resize', start, corner: grip.handle, pivot: grip.pivot, axis: 'x' };
        }
      }
    } else {
      for (let index = 0; index < corners.length; index += 1) {
        const corner = corners[index];
        const handle = base ? mapSelectionPoint(base.matrix, corner) : corner;
        const dist = Math.hypot(pointer[0] - handle[0], pointer[1] - handle[1]);
        if (dist <= bestDistance) {
          bestDistance = dist;
          bestGesture = options?.cornerRotate
            ? { kind: 'rotate', start, pivot: center, snapAngle: true }
            : {
              kind: 'resize',
              start,
              corner,
              pivot: options?.centerAnchored ? center : corners[(index + 2) % corners.length],
              ...(options?.constrainProportions || options?.fourCornerOnly ? { constrain: true } : {}),
            };
        }
      }
      if (options?.edgeHandles && !options?.fourCornerOnly) {
        for (const grip of selectionEdgeHandles(bounds)) {
          const handle = base ? mapSelectionPoint(base.matrix, grip.handle) : grip.handle;
          const dist = Math.hypot(pointer[0] - handle[0], pointer[1] - handle[1]);
          if (dist < bestDistance) {
            bestDistance = dist;
            bestGesture = {
              kind: 'resize',
              start,
              corner: grip.handle,
              pivot: options?.centerAnchored ? center : grip.pivot,
              axis: grip.axis,
            };
          }
        }
      }
    }
    if (bestGesture) return bestGesture;
    if (options?.outerCornerRotate && !containsRect(bounds, [start[0], start[1], 0, 0])) {
      const innerHalo = Math.max(radius, (options?.handleHitRadiusDp !== undefined ? options.handleHitRadiusDp + 2 : 12) / zoom);
      const outerHalo = innerHalo + 18 / zoom;
      for (let index = 0; index < corners.length; index += 1) {
        const handle = base ? mapSelectionPoint(base.matrix, corners[index]) : corners[index];
        const dist = Math.hypot(pointer[0] - handle[0], pointer[1] - handle[1]);
        if (dist >= innerHalo && dist <= outerHalo) {
          return { kind: 'rotate', start, pivot: center, snapAngle: true };
        }
      }
    }
  }
  return containsRect(bounds, [start[0], start[1], 0, 0]) ? { kind: 'move', start, pivot: center } : null;
}

function resizeFactor(value: number): number {
  'worklet';
  return (value < 0 ? -1 : 1) * Math.max(0.05, Math.min(20, Math.abs(value)));
}

function clampSkew(value: number): number {
  'worklet';
  return Math.max(-MAX_SELECTION_SKEW, Math.min(MAX_SELECTION_SKEW, value));
}

export function selectionMatrix(gesture: SelectionGesture, pointer: Point): Matrix2D {
  'worklet';
  const { start, pivot, corner } = gesture;
  const dx = pointer[0] - start[0], dy = pointer[1] - start[1];
  if (gesture.kind === 'skew' && gesture.skew) {
    const { axis, handle } = gesture.skew;
    const across = axis === 0 ? 1 : 0;
    const factor = clampSkew((axis === 0 ? dx : dy) / (handle[across] - pivot[across]));
    return axis === 0 ? [1, 0, factor, 1, 0, 0] : [1, factor, 0, 1, 0, 0];
  }
  if (gesture.kind === 'resize' && corner) {
    let sx = gesture.axis === 'y' ? 1 : resizeFactor(1 + dx / (corner[0] - pivot[0]));
    let sy = gesture.axis === 'x' ? 1 : resizeFactor(1 + dy / (corner[1] - pivot[1]));
    if (gesture.constrain && !gesture.axis) {
      const uniform = Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy;
      sx = uniform;
      sy = uniform;
    }
    return [sx, 0, 0, sy, 0, 0];
  }
  if (gesture.kind === 'rotate') {
    let angle = Math.atan2(pointer[1] - pivot[1], pointer[0] - pivot[0])
      - Math.atan2(start[1] - pivot[1], start[0] - pivot[0]);
    if (gesture.snapAngle) {
      const deg = (angle * 180) / Math.PI;
      const snapped = Math.round(deg / 15) * 15;
      if (Math.abs(deg - snapped) <= 4) angle = (snapped * Math.PI) / 180;
    }
    const sin = Math.sin(angle), cos = Math.cos(angle);
    return [cos, sin, -sin, cos, 0, 0];
  }
  return [1, 0, 0, 1, dx, dy];
}

function snapSkew(gesture: SelectionGesture, pointer: Point, zoom: number, snap?: CanvasSnap, base?: SelectionAffine):
  { pointer: Point } & SelectionGuides {
  'worklet';
  const local = base ? mapSelectionPoint(base.inverse, pointer) : pointer;
  const grip = gesture.skew;
  if (!snap || !grip) return { pointer: local };
  const { axis, handle, pivot } = grip;
  const displacement = local[axis] - gesture.start[axis];
  if (displacement === 0) return { pointer: local };
  const across = axis === 0 ? 1 : 0;
  const span = handle[across] - pivot[across];
  const move = clampSkew(displacement / span) * span;
  const shifted: Point = axis === 0 ? [handle[0] + move, handle[1]] : [handle[0], handle[1] + move];
  const world = base ? mapSelectionPoint(base.matrix, shifted) : shifted;
  const direction: Point = base ? [base.matrix[axis * 2], base.matrix[axis * 2 + 1]] : axis === 0 ? [1, 0] : [0, 1];
  const worldAxis = Math.abs(direction[0]) >= Math.abs(direction[1]) ? 0 : 1;
  const match = snapAxis([world[worldAxis]], worldAxis === 0 ? snap.edges.x : snap.edges.y, zoom, snap.gridSpacing);
  if (!match || direction[worldAxis] === 0) return { pointer: local };
  const snapped = move + match.correction / direction[worldAxis];
  if (Math.abs(snapped / span) > MAX_SELECTION_SKEW) return { pointer: local };
  const corrected: Point = axis === 0 ? [gesture.start[0] + snapped, local[1]] : [local[0], gesture.start[1] + snapped];
  const guides: SnapGuides = worldAxis === 0 ? [match.position, null] : [null, match.position];
  return { pointer: corrected, guides };
}

function snapResizeAxis(corner: number, pivot: number, offset: number, match: SnapMatch | null): SnapMatch | null {
  'worklet';
  if (!match) return null;
  const factor = 1 + (offset + match.correction) / (corner - pivot);
  return resizeFactor(factor) === factor ? match : null;
}

export function solveSelectionTransform(
  gesture: SelectionGesture, pointer: Point, bounds: Rect, zoom: number, snap?: CanvasSnap, snapOptions?: SnapOptions,
): { matrix: Matrix2D } & SelectionGuides {
  'worklet';
  const { start, pivot, corner } = gesture;
  if (gesture.kind === 'skew') {
    const { pointer: adjusted, ...guides } = snapSkew(gesture, pointer, zoom, snap);
    return { matrix: selectionMatrix(gesture, adjusted), ...guides };
  }
  if (!snap || gesture.kind === 'rotate' || (gesture.kind === 'resize' && gesture.constrain && !gesture.axis)
    || (start[0] === pointer[0] && start[1] === pointer[1])) {
    return { matrix: selectionMatrix(gesture, pointer) };
  }
  const dx = pointer[0] - start[0];
  const dy = pointer[1] - start[1];
  const [left, top, width, height] = bounds;
  if (gesture.kind === 'move' && snap.smart) {
    const { correction: [x, y], ...guides } = solveSmartSnap([left + dx, top + dy, width, height], zoom, snap, snapOptions);
    return { matrix: selectionMatrix(gesture, [pointer[0] + x, pointer[1] + y]), ...guides };
  }
  const allowEdges = snapOptions?.edges !== false;
  const allowGrid = snapOptions?.grid !== false;
  if (!allowEdges && !allowGrid) return { matrix: selectionMatrix(gesture, pointer) };
  const allowX = gesture.axis !== 'y';
  const allowY = gesture.axis !== 'x';
  const xPositions = corner ? [corner[0] + dx] : [left + dx, left + width + dx];
  const yPositions = corner ? [corner[1] + dy] : [top + dy, top + height + dy];
  const gridSpacing = allowGrid ? snap.gridSpacing : undefined;
  let x = allowX ? snapAxis(xPositions, allowEdges ? snap.edges.x : [], zoom, gridSpacing) : null;
  let y = allowY ? snapAxis(yPositions, allowEdges ? snap.edges.y : [], zoom, gridSpacing) : null;
  if (corner) {
    x = allowX ? snapResizeAxis(corner[0], pivot[0], dx, x) : null;
    y = allowY ? snapResizeAxis(corner[1], pivot[1], dy, y) : null;
  }
  return {
    matrix: selectionMatrix(gesture, [pointer[0] + (x?.correction ?? 0), pointer[1] + (y?.correction ?? 0)]),
    guides: x || y ? [x?.position ?? null, y?.position ?? null] : undefined,
  };
}

export function previewAffine(delta: Matrix2D, pivot: Point): SelectionAffine {
  'worklet';
  const matrix = aroundPoint(delta, pivot);
  const [a, b, c, d, x, y] = matrix;
  const det = a * d - b * c;
  return { matrix, inverse: [d / det, -b / det, -c / det, a / det, (c * y - d * x) / det, (b * x - a * y) / det] };
}

function snapFromVisiblePose(
  gesture: SelectionGesture, pointer: Point, bounds: Rect, zoom: number, base: SelectionAffine, snap: CanvasSnap,
  snapOptions?: SnapOptions,
): { pointer: Point } & SelectionGuides {
  'worklet';
  const start = mapSelectionPoint(base.matrix, gesture.start);
  const localPointer = mapSelectionPoint(base.inverse, pointer);
  if (gesture.kind === 'rotate' || (localPointer[0] === gesture.start[0] && localPointer[1] === gesture.start[1])) {
    return { pointer: localPointer };
  }
  const points = (gesture.corner ? [gesture.corner] : selectionControls(bounds, zoom).corners)
    .map((point) => mapSelectionPoint(base.matrix, point));
  const xs = points.map(([x]) => x + pointer[0] - start[0]);
  const ys = points.map(([, y]) => y + pointer[1] - start[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (gesture.kind === 'move' && snap.smart) {
    const { correction: [x, y], ...guides } = solveSmartSnap([minX, minY, maxX - minX, maxY - minY], zoom, snap, snapOptions);
    return { pointer: mapSelectionPoint(base.inverse, [pointer[0] + x, pointer[1] + y]), ...guides };
  }
  const allowEdges = snapOptions?.edges !== false;
  const allowGrid = snapOptions?.grid !== false;
  if (!allowEdges && !allowGrid) return { pointer: localPointer };
  const allowX = gesture.axis !== 'y';
  const allowY = gesture.axis !== 'x';
  const gridSpacing = allowGrid ? snap.gridSpacing : undefined;
  const x = allowX ? snapAxis([minX, maxX], allowEdges ? snap.edges.x : [], zoom, gridSpacing) : null;
  const y = allowY ? snapAxis([minY, maxY], allowEdges ? snap.edges.y : [], zoom, gridSpacing) : null;
  if (!x && !y) return { pointer: localPointer };
  const corrected = mapSelectionPoint(base.inverse, [pointer[0] + (x?.correction ?? 0), pointer[1] + (y?.correction ?? 0)]);
  if (gesture.corner) {
    const [cx, cy] = gesture.corner;
    const [px, py] = gesture.pivot;
    if (allowX) {
      const sx = 1 + (corrected[0] - gesture.start[0]) / (cx - px);
      if (resizeFactor(sx) !== sx) return { pointer: localPointer };
    }
    if (allowY) {
      const sy = 1 + (corrected[1] - gesture.start[1]) / (cy - py);
      if (resizeFactor(sy) !== sy) return { pointer: localPointer };
    }
  }
  return { pointer: corrected, guides: [x?.position ?? null, y?.position ?? null] };
}

export function resolveSelectionTransform(
  gesture: SelectionGesture, pointer: Point, bounds: Rect, zoom: number, snap?: CanvasSnap, base?: SelectionAffine,
  snapOptions?: SnapOptions,
): { matrix: Matrix2D; pivot: Point } & SelectionGuides {
  'worklet';
  if (!base) return { ...solveSelectionTransform(gesture, pointer, bounds, zoom, snap, snapOptions), pivot: gesture.pivot };
  const { pointer: local, ...guides } = gesture.kind === 'skew' ? snapSkew(gesture, pointer, zoom, snap, base)
    : snap ? snapFromVisiblePose(gesture, pointer, bounds, zoom, base, snap, snapOptions)
    : { pointer: mapSelectionPoint(base.inverse, pointer) };
  const increment = aroundPoint(selectionMatrix(gesture, local), gesture.pivot);
  return { matrix: multiplyMatrix2D(base.matrix, increment), pivot: [0, 0], ...guides };
}
