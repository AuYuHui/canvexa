import type { Matrix2D, Point, Rect, TransformData } from './types.js';
import { check, isObject } from './validation.js';

const WORLD_LIMIT = 1_000_000;
const CONDITION_LIMIT = 1_000_000;

export const identity: Matrix2D = Object.freeze([1, 0, 0, 1, 0, 0]);

function tuple(value: unknown, length: number, field: string): readonly number[] {
  check(Array.isArray(value) && value.length === length, 'INVALID_GEOMETRY', `Invalid ${field}`);
  return Object.freeze(Array.from({ length }, (_, index) => {
    const number: unknown = value[index];
    check(typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= WORLD_LIMIT,
      'INVALID_GEOMETRY', `Invalid ${field} coordinate`);
    return number === 0 ? 0 : number;
  }));
}

export function point(value: unknown, field = 'point'): Point {
  return tuple(value, 2, field) as Point;
}

export function rectangle(value: unknown): Rect {
  const bounds = tuple(value, 4, 'bounds') as Rect;
  check(bounds[2] >= 0 && bounds[3] >= 0, 'INVALID_GEOMETRY', 'Bounds dimensions must be nonnegative');
  point([bounds[0] + bounds[2], bounds[1] + bounds[3]]);
  return bounds;
}

function normalizedInverse([a, b, c, d]: Matrix2D) {
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  check(scale > 0, 'INVALID_TRANSFORM', 'Singular matrix');
  const [na, nb, nc, nd] = [a / scale, b / scale, c / scale, d / scale];
  const det = na * nd - nb * nc;
  const squares = na * na + nb * nb + nc * nc + nd * nd;
  const sigmaSquared = (squares + Math.sqrt(Math.max(0, squares * squares - 4 * det * det))) / 2;
  check(sigmaSquared <= CONDITION_LIMIT * Math.abs(det), 'INVALID_TRANSFORM', 'Matrix is singular or ill-conditioned');
  const magnitude = scale * det;
  const inverse = [nd / magnitude, -nb / magnitude, -nc / magnitude, na / magnitude] as const;
  check(inverse.every(Number.isFinite), 'INVALID_TRANSFORM', 'Matrix inverse exceeds numeric range');
  return inverse;
}

export function transform(value: unknown): TransformData {
  check(isObject(value), 'INVALID_TRANSFORM', 'Expected an affine transform');
  const matrix = tuple(value.matrix, 6, 'matrix') as Matrix2D;
  normalizedInverse(matrix);
  return Object.freeze(value.pivot === undefined ? { matrix } : { matrix, pivot: point(value.pivot, 'pivot') });
}

export function multiply(parent: Matrix2D, local: Matrix2D): Matrix2D {
  const [a, b, c, d, x, y] = parent;
  const [e, f, g, h, u, v] = local;
  return [a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h, a * u + c * v + x, b * u + d * v + y];
}

export function invert(matrix: Matrix2D): Matrix2D {
  const [a, b, c, d] = normalizedInverse(matrix);
  const [, , , , x, y] = matrix;
  return [a, b, c, d, -(a * x + c * y), -(b * x + d * y)];
}

export function transformPoint([a, b, c, d, tx, ty]: Matrix2D, [x, y]: Point): Point {
  return point([a * x + c * y + tx, b * x + d * y + ty], 'transformed point');
}

export function boundsOfPoints(points: readonly Point[]): Rect {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return rectangle([minX, minY, Math.max(...xs) - minX, Math.max(...ys) - minY]);
}

export function transformBounds(matrix: Matrix2D, [x, y, width, height]: Rect): Rect {
  return boundsOfPoints(([[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as const)
    .map((corner) => transformPoint(matrix, corner)));
}

export function equalTransform(a: TransformData, b: TransformData): boolean {
  return a.matrix.every((value, index) => value === b.matrix[index])
    && a.pivot?.[0] === b.pivot?.[0] && a.pivot?.[1] === b.pivot?.[1];
}
