import { isJsonObject, type ElementRecord, type Matrix2D, type Point } from '@canvexa/core';

import { isBoardShapeKind, type BoardShapeKind } from './shape-catalog';
import { BOARD_ELEMENT_TYPES } from './shared';

export type ParametricHandleAxis = 'x' | 'y' | 'xy' | 'radial';
export type ParametricPropsPatch = Readonly<Record<string, number>>;

/** Structurally compatible with `@canvexa/react-native`'s `CanvasParametricHandleDescriptor`. */
export interface BoardParametricHandleDescriptor {
  readonly id: string;
  readonly elementId: string;
  readonly point: Point;
  readonly axis: ParametricHandleAxis;
  readonly label?: string;
}

export interface ParametricKnobSolveResult {
  readonly propsPatch: ParametricPropsPatch;
  readonly hudLabel: string;
}

const DEFAULT_POLYGON_SIDES: Partial<Record<BoardShapeKind, number>> = {
  pentagon: 5,
  hexagon: 6,
  octagon: 8,
  polygon: 6,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function applyMatrix(matrix: Matrix2D, [x, y]: Point): Point {
  const [a, b, c, d, tx, ty] = matrix;
  return [a * x + c * y + tx, b * x + d * y + ty];
}

function readNum(props: Record<string, unknown>, key: string, fallback: number): number {
  const raw = props[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
}

function readShapeRecord(record: ElementRecord | undefined): {
  readonly kind: BoardShapeKind;
  readonly width: number;
  readonly height: number;
  readonly bodyHeight: number;
  readonly props: Record<string, unknown>;
} | null {
  if (!record || record.type !== BOARD_ELEMENT_TYPES.shape || !isJsonObject(record.props)) return null;
  const props = record.props;
  if (!isBoardShapeKind(props.kind)) return null;
  const width = readNum(props, 'width', 180);
  const height = readNum(props, 'height', 120);
  const shadow = props.shadow === true;
  const shadowDrop = shadow ? Math.min(6, Math.max(0, height * 0.12)) : 0;
  return {
    kind: props.kind,
    width,
    height,
    bodyHeight: Math.max(1, height - shadowDrop),
    props,
  };
}

function defaultPolygonSides(kind: BoardShapeKind): number {
  return DEFAULT_POLYGON_SIDES[kind] ?? 6;
}

function defaultArrowHead(kind: BoardShapeKind): number {
  return kind === 'arrow-double' || kind === 'arrow-double-vertical' ? 0.28 : 0.4;
}

function defaultArrowShaft(kind: BoardShapeKind): number {
  return kind === 'arrow-double' || kind === 'arrow-double-vertical' ? 0.44 : 0.48;
}

/**
 * Returns world-space green parametric knob descriptors for all 7 Freeform 5.1 knob families:
 * `rounded-rect` (1), directional arrows (1 2D), double arrows (1 2D), `star` (2),
 * polygons (1), `speech-bubble`/`speech-round` (3), and `callout` (3).
 */
export function getShapeParametricHandles(
  record: ElementRecord | undefined,
  worldMatrix?: Matrix2D,
): readonly BoardParametricHandleDescriptor[] {
  const shape = readShapeRecord(record);
  if (!shape || !record) return [];

  const matrix = worldMatrix ?? record.transform.matrix;
  const { kind, width, bodyHeight: h, props } = shape;
  const toWorld = (local: Point): Point => applyMatrix(matrix, local);
  const out: BoardParametricHandleDescriptor[] = [];

  if (kind === 'rounded-rect') {
    const maxR = Math.min(width, h) / 2;
    const r = clamp(readNum(props, 'cornerRadius', 14), 0, maxR);
    out.push({
      id: 'cornerRadius',
      elementId: record.id,
      point: toWorld([clamp(r, 8, Math.max(8, maxR)), Math.min(14, h * 0.2)]),
      axis: 'x',
      label: `${Math.round(r)}px`,
    });
    return out;
  }

  if (kind === 'arrow-right') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.85);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.12, 0.92);
    const x = width * (1 - headRatio);
    const y = (h * (1 - shaftRatio)) / 2;
    out.push({
      id: 'arrowGeometry',
      elementId: record.id,
      point: toWorld([x, y]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'arrow-left') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.85);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.12, 0.92);
    const x = width * headRatio;
    const y = (h * (1 - shaftRatio)) / 2;
    out.push({
      id: 'arrowGeometry',
      elementId: record.id,
      point: toWorld([x, y]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'arrow-up') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.85);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.12, 0.92);
    const x = (width * (1 - shaftRatio)) / 2;
    const y = h * headRatio;
    out.push({
      id: 'arrowGeometry',
      elementId: record.id,
      point: toWorld([x, y]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'arrow-down') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.85);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.12, 0.92);
    const x = (width * (1 - shaftRatio)) / 2;
    const y = h * (1 - headRatio);
    out.push({
      id: 'arrowGeometry',
      elementId: record.id,
      point: toWorld([x, y]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'arrow-double') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.44);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.12, 0.9);
    out.push({
      id: 'arrowDoubleGeometry',
      elementId: record.id,
      point: toWorld([width * (1 - headRatio), (h * (1 - shaftRatio)) / 2]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'arrow-double-vertical') {
    const headRatio = clamp(readNum(props, 'arrowHeadRatio', defaultArrowHead(kind)), 0.12, 0.44);
    const shaftRatio = clamp(readNum(props, 'arrowShaftRatio', defaultArrowShaft(kind)), 0.14, 0.9);
    out.push({
      id: 'arrowDoubleVerticalGeometry',
      elementId: record.id,
      point: toWorld([(width * (1 - shaftRatio)) / 2, h * (1 - headRatio)]),
      axis: 'xy',
      label: `${Math.round(shaftRatio * 100)}%`,
    });
    return out;
  }

  if (kind === 'star') {
    const starPoints = clamp(Math.round(readNum(props, 'starPoints', 5)), 3, 16);
    const innerRatio = clamp(readNum(props, 'starInnerRatio', 0.42), 0.15, 0.85);
    const cx = width / 2;
    const cy = h / 2;
    const valleyAngle = -Math.PI / 2 + Math.PI / starPoints;
    out.push({
      id: 'starInnerRatio',
      elementId: record.id,
      point: toWorld([cx + cx * Math.cos(valleyAngle) * innerRatio, cy + cy * Math.sin(valleyAngle) * innerRatio]),
      axis: 'radial',
      label: `${Math.round(innerRatio * 100)}%`,
    });
    const ptRatio = (starPoints - 3) / 13;
    out.push({
      id: 'starPoints',
      elementId: record.id,
      point: toWorld([width * (0.18 + ptRatio * 0.64), Math.max(8, h * 0.08)]),
      axis: 'x',
      label: `${starPoints} pts`,
    });
    return out;
  }

  if (kind === 'polygon' || kind === 'pentagon' || kind === 'hexagon' || kind === 'octagon') {
    const sides = clamp(Math.round(readNum(props, 'polygonSides', defaultPolygonSides(kind))), 3, 12);
    const t = (sides - 3) / 9;
    out.push({
      id: 'polygonSides',
      elementId: record.id,
      point: toWorld([width * (0.2 + t * 0.6), Math.max(8, h * 0.1)]),
      axis: 'x',
      label: `${sides} sides`,
    });
    return out;
  }

  if (kind === 'callout') {
    const bodyH = h * 0.78;
    const maxR = Math.min(width * 0.24, bodyH * 0.45);
    const r = clamp(readNum(props, 'cornerRadius', 14), 0, maxR);
    const tipX = clamp(readNum(props, 'tailTipX', 0.13), 0, 1);
    const tipY = clamp(readNum(props, 'tailTipY', 1), 0.8, 1);
    const tailW = clamp(readNum(props, 'tailWidth', 0.14), 0.06, 0.45);
    const baseSpan = width * tailW;
    const tailRightX = clamp(width * tipX + baseSpan * 0.85, width * 0.15, width - r - 2);

    out.push({
      id: 'cornerRadius',
      elementId: record.id,
      point: toWorld([clamp(r, 8, Math.max(8, maxR)), Math.min(14, bodyH * 0.2)]),
      axis: 'x',
      label: `${Math.round(r)}px`,
    });
    out.push({
      id: 'tailTip',
      elementId: record.id,
      point: toWorld([width * tipX, h * tipY]),
      axis: 'xy',
      label: 'Tail',
    });
    out.push({
      id: 'tailWidth',
      elementId: record.id,
      point: toWorld([tailRightX, bodyH]),
      axis: 'x',
      label: `${Math.round(tailW * 100)}%`,
    });
    return out;
  }

  if (kind === 'speech-bubble' || kind === 'speech-round') {
    const bodyH = h * 0.8;
    const tipX = clamp(readNum(props, 'tailTipX', 0.14), 0, 1);
    const tipY = clamp(readNum(props, 'tailTipY', 1), 0.82, 1);
    const tailW = clamp(readNum(props, 'tailWidth', 0.16), 0.06, 0.42);
    const bubbleR = clamp(readNum(props, 'bubbleRadius', 0.5), 0.15, 0.5);
    const tailRightX = clamp(width * tipX + width * tailW * 1.05, width * 0.22, width * 0.84);

    out.push({
      id: 'tailTip',
      elementId: record.id,
      point: toWorld([width * tipX, h * tipY]),
      axis: 'xy',
      label: 'Tail',
    });
    out.push({
      id: 'tailWidth',
      elementId: record.id,
      point: toWorld([tailRightX, bodyH * 0.96]),
      axis: 'x',
      label: `${Math.round(tailW * 100)}%`,
    });
    out.push({
      id: 'bubbleRadius',
      elementId: record.id,
      point: toWorld([width * (0.12 + ((bubbleR - 0.15) / 0.35) * 0.3), bodyH * 0.16]),
      axis: 'x',
      label: `${Math.round((bubbleR / 0.5) * 100)}%`,
    });
    return out;
  }

  return out;
}

/**
 * Solves a local-space knob drag into an exact `BoardShapeProps` patch and live HUD readout label.
 */
export function solveShapeParametricKnobPatch(
  record: ElementRecord | undefined,
  knobId: string,
  localPoint: Point,
): ParametricKnobSolveResult | null {
  const shape = readShapeRecord(record);
  if (!shape) return null;

  const { kind, width, bodyHeight: h } = shape;
  const [lx, ly] = localPoint;

  if (knobId === 'cornerRadius') {
    const maxR = kind === 'callout' ? Math.min(width * 0.24, h * 0.78 * 0.45) : Math.min(width, h) / 2;
    const nextR = Math.round(clamp(lx, 0, maxR));
    return { propsPatch: { cornerRadius: nextR }, hudLabel: `${nextR}px` };
  }

  if (knobId === 'arrowGeometry') {
    if (kind === 'arrow-right') {
      const headRatio = Math.round(clamp(1 - lx / width, 0.12, 0.85) * 100) / 100;
      const shaftRatio = Math.round(clamp(1 - (2 * ly) / h, 0.12, 0.92) * 100) / 100;
      return {
        propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
        hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
      };
    }
    if (kind === 'arrow-left') {
      const headRatio = Math.round(clamp(lx / width, 0.12, 0.85) * 100) / 100;
      const shaftRatio = Math.round(clamp(1 - (2 * ly) / h, 0.12, 0.92) * 100) / 100;
      return {
        propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
        hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
      };
    }
    if (kind === 'arrow-up') {
      const headRatio = Math.round(clamp(ly / h, 0.12, 0.85) * 100) / 100;
      const shaftRatio = Math.round(clamp(1 - (2 * lx) / width, 0.12, 0.92) * 100) / 100;
      return {
        propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
        hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
      };
    }
    if (kind === 'arrow-down') {
      const headRatio = Math.round(clamp(1 - ly / h, 0.12, 0.85) * 100) / 100;
      const shaftRatio = Math.round(clamp(1 - (2 * lx) / width, 0.12, 0.92) * 100) / 100;
      return {
        propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
        hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
      };
    }
  }

  if (knobId === 'arrowDoubleGeometry') {
    const headRatio = Math.round(clamp(1 - lx / width, 0.12, 0.44) * 100) / 100;
    const shaftRatio = Math.round(clamp(1 - (2 * ly) / h, 0.12, 0.9) * 100) / 100;
    return {
      propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
      hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
    };
  }

  if (knobId === 'arrowDoubleVerticalGeometry') {
    const headRatio = Math.round(clamp(1 - ly / h, 0.12, 0.44) * 100) / 100;
    const shaftRatio = Math.round(clamp(1 - (2 * lx) / width, 0.14, 0.9) * 100) / 100;
    return {
      propsPatch: { arrowHeadRatio: headRatio, arrowShaftRatio: shaftRatio },
      hudLabel: `Shaft ${Math.round(shaftRatio * 100)}%`,
    };
  }

  if (knobId === 'starInnerRatio') {
    const cx = width / 2;
    const cy = h / 2;
    const normDist = Math.hypot((lx - cx) / Math.max(1, cx), (ly - cy) / Math.max(1, cy));
    const innerRatio = Math.round(clamp(normDist, 0.15, 0.85) * 100) / 100;
    return { propsPatch: { starInnerRatio: innerRatio }, hudLabel: `Depth ${Math.round(innerRatio * 100)}%` };
  }

  if (knobId === 'starPoints') {
    const norm = clamp((lx / width - 0.18) / 0.64, 0, 1);
    const starPoints = clamp(Math.round(3 + norm * 13), 3, 16);
    return { propsPatch: { starPoints }, hudLabel: `${starPoints} pts` };
  }

  if (knobId === 'polygonSides') {
    const norm = clamp((lx / width - 0.2) / 0.6, 0, 1);
    const polygonSides = clamp(Math.round(3 + norm * 9), 3, 12);
    return { propsPatch: { polygonSides }, hudLabel: `${polygonSides} sides` };
  }

  if (knobId === 'tailTip') {
    const minY = kind === 'callout' ? 0.8 : 0.82;
    const tailTipX = Math.round(clamp(lx / width, 0, 1) * 100) / 100;
    const tailTipY = Math.round(clamp(ly / h, minY, 1) * 100) / 100;
    return { propsPatch: { tailTipX, tailTipY }, hudLabel: `Tail ${Math.round(tailTipX * 100)}%` };
  }

  if (knobId === 'tailWidth') {
    const tipX = readNum(shape.props, 'tailTipX', kind === 'callout' ? 0.13 : 0.14);
    const rawW = (lx / width) - tipX;
    const tailWidth = Math.round(clamp(rawW, 0.06, 0.42) * 100) / 100;
    return { propsPatch: { tailWidth }, hudLabel: `Tail ${Math.round(tailWidth * 100)}%` };
  }

  if (knobId === 'bubbleRadius') {
    const norm = clamp((lx / width - 0.12) / 0.3, 0, 1);
    const bubbleRadius = Math.round((0.15 + norm * 0.35) * 100) / 100;
    return { propsPatch: { bubbleRadius }, hudLabel: `Curve ${Math.round((bubbleRadius / 0.5) * 100)}%` };
  }

  return null;
}

/** Returns default parametric property overrides to reset a shape's green handles cleanly. */
export function resetShapeParametricProps(shapeKind: BoardShapeKind): ParametricPropsPatch {
  switch (shapeKind) {
    case 'rounded-rect':
      return { cornerRadius: 14 };
    case 'arrow-right':
    case 'arrow-left':
    case 'arrow-up':
    case 'arrow-down':
      return { arrowHeadRatio: 0.4, arrowShaftRatio: 0.48 };
    case 'arrow-double':
    case 'arrow-double-vertical':
      return { arrowHeadRatio: 0.28, arrowShaftRatio: 0.44 };
    case 'star':
      return { starPoints: 5, starInnerRatio: 0.42 };
    case 'pentagon':
      return { polygonSides: 5 };
    case 'hexagon':
    case 'polygon':
      return { polygonSides: 6 };
    case 'octagon':
      return { polygonSides: 8 };
    case 'callout':
      return { cornerRadius: 14, tailTipX: 0.13, tailTipY: 1, tailWidth: 0.14 };
    case 'speech-bubble':
    case 'speech-round':
      return { tailTipX: 0.14, tailTipY: 1, tailWidth: 0.16, bubbleRadius: 0.5 };
    default:
      return {};
  }
}

/** Returns true if a parametric `boards.shape` has non-default customized green-knob parameters. */
export function hasCustomParametricProps(record: ElementRecord | undefined): boolean {
  const shape = readShapeRecord(record);
  if (!shape) return false;
  const defaults = resetShapeParametricProps(shape.kind);
  const entries = Object.entries(defaults);
  if (entries.length === 0) return false;
  return entries.some(([key, expected]) => {
    const actual = shape.props[key];
    return actual !== undefined && actual !== expected;
  });
}
