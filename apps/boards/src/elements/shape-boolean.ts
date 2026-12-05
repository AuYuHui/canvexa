import {
  booleanCombineContourSets,
  breakApartPathContours,
  isJsonObject,
  shapeBounds,
  type BooleanPathOperation,
  type ElementRecord,
  type JsonObject,
  type Matrix2D,
  type PathSegment,
  type Point,
  type Rect,
  type ShapeContour,
  type ShapeDraw,
  type TransformData,
} from '@canvexa/core';

import { isBoardShapeKind } from './shape-catalog';
import { buildShapeContour, type ShapeGeometryParams } from './shape-geometry';
import { BOARD_ELEMENT_TYPES, isHexColor, isValidOpacity } from './shared';

export interface EditablePathSpec {
  readonly type: 'path';
  readonly props: JsonObject;
  readonly transform: TransformData;
  readonly bounds: Rect;
}

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function transformPt(matrix: Matrix2D, [x, y]: Point): Point {
  const [a, b, c, d, tx, ty] = matrix;
  return [a * x + c * y + tx, b * x + d * y + ty];
}

function transformContour(contour: ShapeContour, matrix: Matrix2D): ShapeContour {
  return {
    from: transformPt(matrix, contour.from),
    closed: contour.closed,
    segments: contour.segments.map((seg): PathSegment => {
      if (seg.kind === 'line') {
        return { kind: 'line', to: transformPt(matrix, seg.to) };
      }
      if (seg.kind === 'quad') {
        return {
          kind: 'quad',
          control: transformPt(matrix, seg.control),
          to: transformPt(matrix, seg.to),
        };
      }
      return {
        kind: 'cubic',
        control1: transformPt(matrix, seg.control1),
        control2: transformPt(matrix, seg.control2),
        to: transformPt(matrix, seg.to),
      };
    }),
  };
}

function readNum(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function isShapeContourLike(value: unknown): value is ShapeContour {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return Array.isArray(candidate.from)
    && candidate.from.length === 2
    && Array.isArray(candidate.segments)
    && candidate.segments.length > 0;
}

function extractLocalContours(record: ElementRecord): ShapeContour[] {
  if (!isJsonObject(record.props)) return [];
  const props = record.props;

  if (record.type === BOARD_ELEMENT_TYPES.shape && isBoardShapeKind(props.kind)) {
    const width = readNum(props, 'width') ?? 180;
    const height = readNum(props, 'height') ?? 120;
    const shadow = props.shadow === true;
    const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.12)) : 0;
    const bodyHeight = Math.max(1, height - shadowDrop);
    const params: ShapeGeometryParams = {
      cornerRadius: readNum(props, 'cornerRadius'),
      arrowHeadRatio: readNum(props, 'arrowHeadRatio'),
      arrowShaftRatio: readNum(props, 'arrowShaftRatio'),
      starPoints: readNum(props, 'starPoints'),
      starInnerRatio: readNum(props, 'starInnerRatio'),
      polygonSides: readNum(props, 'polygonSides'),
      tailTipX: readNum(props, 'tailTipX'),
      tailTipY: readNum(props, 'tailTipY'),
      tailWidth: readNum(props, 'tailWidth'),
      bubbleRadius: readNum(props, 'bubbleRadius'),
    };
    return [buildShapeContour(props.kind, width, bodyHeight, params)];
  }

  if (record.type === 'path' && Array.isArray(props.contours)) {
    return props.contours.filter(isShapeContourLike);
  }

  return [];
}

function extractPaintProps(record: ElementRecord): JsonObject {
  if (!isJsonObject(record.props)) return { fill: '#DBEAFE' };
  const props = record.props;
  const out: Record<string, unknown> = {};

  if (record.type === BOARD_ELEMENT_TYPES.shape) {
    if (isJsonObject(props.gradientFill)) {
      out.gradientFill = props.gradientFill;
    } else if (typeof props.fill === 'string' && isHexColor(props.fill)) {
      out.fill = props.fill;
    }

    const strokeStyle = typeof props.strokeStyle === 'string' ? props.strokeStyle : 'solid';
    const strokeColor = typeof props.strokeColor === 'string' && isHexColor(props.strokeColor)
      ? props.strokeColor
      : undefined;
    const strokeWidth = readNum(props, 'strokeWidth') ?? 0;
    if (strokeStyle !== 'none' && strokeColor && strokeWidth > 0) {
      const dash = Array.isArray(props.strokeDash) && props.strokeDash.length > 0
        ? props.strokeDash
        : strokeStyle === 'dotted'
          ? [Math.max(1, strokeWidth), Math.max(2, strokeWidth * 2)]
          : strokeStyle === 'dashed'
            ? [Math.max(4, strokeWidth * 3.5), Math.max(3, strokeWidth * 2.2)]
            : undefined;
      out.stroke = {
        color: strokeColor,
        width: strokeWidth,
        alignment: 'center',
        join: 'round',
        cap: 'round',
        ...(dash ? { dash } : {}),
      };
    }

    if (out.fill === undefined && out.gradientFill === undefined && out.stroke === undefined) {
      out.fill = '#00000000';
    }
    const opacity = readNum(props, 'opacity');
    if (opacity !== undefined && isValidOpacity(opacity) && opacity !== 1) {
      out.opacity = opacity;
    }
    return out as JsonObject;
  }

  if (record.type === 'path') {
    if (isJsonObject(props.gradientFill)) out.gradientFill = props.gradientFill;
    else if (typeof props.fill === 'string' && isHexColor(props.fill)) out.fill = props.fill;
    if (isJsonObject(props.stroke)) out.stroke = props.stroke;
    if (isJsonObject(props.effects)) out.effects = props.effects;
    const opacity = readNum(props, 'opacity');
    if (opacity !== undefined && isValidOpacity(opacity) && opacity !== 1) {
      out.opacity = opacity;
    }
    if (out.fill === undefined && out.gradientFill === undefined && out.stroke === undefined) {
      out.fill = '#DBEAFE';
    }
    return out as JsonObject;
  }

  return { fill: '#DBEAFE' };
}

function normalizeWorldContoursToSpec(
  worldContours: readonly ShapeContour[],
  paint: JsonObject,
): EditablePathSpec | null {
  if (worldContours.length === 0) return null;
  const dummyShape: ShapeDraw = {
    kind: 'shape',
    contours: worldContours,
    fillRule: worldContours.length > 1 ? 'evenodd' : 'nonzero',
    fill: '#000000',
  };
  const [minX, minY, width, height] = shapeBounds(dummyShape);
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || width <= 0 || height <= 0) return null;

  const shift: Matrix2D = [1, 0, 0, 1, -minX, -minY];
  const localContours = worldContours.map((contour) => transformContour(contour, shift));

  const props: JsonObject = {
    ...paint,
    contours: localContours as unknown as JsonObject[],
    ...(localContours.length > 1 ? { fillRule: 'evenodd' } : {}),
  };

  return {
    type: 'path',
    props,
    transform: { matrix: [1, 0, 0, 1, minX, minY] },
    bounds: [0, 0, width, height],
  };
}

/** Returns true if an element can be converted to an editable path or used in boolean shape ops. */
export function isBooleanEligibleElement(record: ElementRecord | undefined): boolean {
  if (!record || !isJsonObject(record.props)) return false;
  if (record.type === BOARD_ELEMENT_TYPES.shape) return isBoardShapeKind(record.props.kind);
  if (record.type === 'path') return Array.isArray(record.props.contours) && record.props.contours.length > 0;
  return false;
}

/** Returns true when a `path` element contains 2+ contours that can be split via `Break Apart`. */
export function canBreakApartElement(record: ElementRecord | undefined): boolean {
  if (!record || record.type !== 'path' || !isJsonObject(record.props)) return false;
  return Array.isArray(record.props.contours) && record.props.contours.length > 1;
}

/**
 * Converts a `boards.shape` (or `path`) element into an editable core `path` element spec,
 * preserving exact contour geometry (with parametric knobs baked in), paint, stroke, opacity,
 * and transform (rotation/scale/translation).
 */
export function convertShapeToEditablePathProps(record: ElementRecord | undefined): EditablePathSpec | null {
  if (!record) return null;
  const localContours = extractLocalContours(record);
  if (localContours.length === 0) return null;
  const paint = extractPaintProps(record);

  const dummyShape: ShapeDraw = {
    kind: 'shape',
    contours: localContours,
    fillRule: localContours.length > 1 ? 'evenodd' : 'nonzero',
    fill: '#000000',
  };
  const bounds = shapeBounds(dummyShape);

  const props: JsonObject = {
    ...paint,
    contours: localContours as unknown as JsonObject[],
    ...(localContours.length > 1 ? { fillRule: 'evenodd' } : {}),
  };

  return {
    type: 'path',
    props,
    transform: record.transform,
    bounds,
  };
}

/**
 * Combines 2+ `boards.shape` / `path` elements using a deterministic 2D boolean CSG operation
 * (`unite` | `intersect` | `subtract` | `exclude`) and returns a normalized tight-bounds `path` spec.
 */
export function combineElementsWithBoolean(
  op: BooleanPathOperation,
  records: readonly ElementRecord[],
  worldMatrices?: Readonly<Record<string, Matrix2D>>,
): EditablePathSpec | null {
  if (records.length < 2) return null;
  const sets: ShapeContour[][] = [];
  for (const record of records) {
    const local = extractLocalContours(record);
    if (local.length === 0) return null;
    const matrix = worldMatrices?.[record.id] ?? record.transform.matrix ?? IDENTITY_MATRIX;
    sets.push(local.map((contour) => transformContour(contour, matrix)));
  }

  const combined = booleanCombineContourSets(op, sets);
  if (combined.length === 0) return null;

  const paint = extractPaintProps(records[0]);
  return normalizeWorldContoursToSpec(combined, paint);
}

/**
 * Splits a multi-contour `path` element into independent tight-bounds `path` element specs
 * using `@canvexa/core`'s `breakApartPathContours`.
 */
export function breakApartElementPaths(
  record: ElementRecord | undefined,
  worldMatrix?: Matrix2D,
): EditablePathSpec[] {
  if (!record) return [];
  const local = extractLocalContours(record);
  if (local.length <= 1) return [];
  const matrix = worldMatrix ?? record.transform.matrix ?? IDENTITY_MATRIX;
  const worldContours = local.map((contour) => transformContour(contour, matrix));
  const groups = breakApartPathContours(worldContours);
  const paint = extractPaintProps(record);

  const results: EditablePathSpec[] = [];
  for (const group of groups) {
    const spec = normalizeWorldContoursToSpec(group, paint);
    if (spec) results.push(spec);
  }
  return results;
}
