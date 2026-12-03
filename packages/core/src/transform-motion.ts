import { CONDITION_LIMIT, WORLD_LIMIT } from './math.js';
import type { Matrix2D, Point } from './types.js';

/** A relative world-space transform. The caller supplies the pivot and eased progress. */
export interface TransformTransition {
  readonly translation: Point;
  readonly rotation: number;
  readonly scale: Point;
}

export function sampleTransformTransition(target: TransformTransition, progress: number): Matrix2D | null {
  'worklet';
  const { translation: [x, y], rotation, scale: [sx, sy] } = target;
  const smaller = Math.min(sx, sy), larger = Math.max(sx, sy);
  if (![x, y, rotation, sx, sy, progress].every(Number.isFinite) || Math.abs(x) > WORLD_LIMIT || Math.abs(y) > WORLD_LIMIT
    || smaller < 1 / WORLD_LIMIT || larger > WORLD_LIMIT || larger > smaller * CONDITION_LIMIT) return null;
  if (progress <= 0) return [1, 0, 0, 1, 0, 0];
  const t = Math.min(progress, 1);
  const angle = rotation * t;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const width = Math.pow(sx, t), height = Math.pow(sy, t);
  return [cos * width, sin * width, -sin * height, cos * height, x * t, y * t];
}
