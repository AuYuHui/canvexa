import type { PathSegment, Point, ShapeContour, StrokePath } from '@canvexa/core';

import {
  BOARD_SHAPE_CATEGORIES,
  BOARD_SHAPE_KINDS,
  SHAPE_PRESETS,
  isBoardShapeKind,
  searchShapePresets,
  type BoardShapeCategory,
  type BoardShapeKind,
  type BoardShapePreset,
} from './shape-catalog';
import {
  buildArchContour,
  buildArrowBentRightContour,
  buildArrowDoubleVerticalContour,
  buildArrowDownContour,
  buildArrowUpContour,
  buildBadgeSealContour,
  buildBannerRibbonContour,
  buildBookmarkContour,
  buildBurstExplosionContour,
  buildCapsuleContour,
  buildChamferRectContour,
  buildChevronRightContour,
  buildCrescentContour,
  buildCrossPlusContour,
  buildDelayContour,
  buildDisplayContour,
  buildDropTearContour,
  buildFolderTabContour,
  buildHeartContour,
  buildLightningContour,
  buildManualInputContour,
  buildMergeTriangleContour,
  buildParametricStarContour,
  buildPreparationContour,
  buildQuarterCircleContour,
  buildRegularPolygonContour,
  buildRightTriangleContour,
  buildSemicircleContour,
  buildShieldContour,
  buildSparkleContour,
  buildTagLabelContour,
  buildThoughtBubbleContour,
  buildTrapezoidContour,
} from './shape-geometry-extended';

export {
  BOARD_SHAPE_CATEGORIES,
  BOARD_SHAPE_KINDS,
  SHAPE_PRESETS,
  isBoardShapeKind,
  searchShapePresets,
  type BoardShapeCategory,
  type BoardShapeKind,
  type BoardShapePreset,
};

export interface ShapeGeometryParams {
  readonly cornerRadius?: number;
  readonly arrowHeadRatio?: number;
  readonly arrowShaftRatio?: number;
  readonly starPoints?: number;
  readonly starInnerRatio?: number;
  readonly polygonSides?: number;
  readonly tailTipX?: number;
  readonly tailTipY?: number;
  readonly tailWidth?: number;
  readonly bubbleRadius?: number;
}

/** Cubic Bezier approximation constant for a 90-degree circular arc: (4/3) * tan(pi/8). */
const KAPPA = (4 / 3) * (Math.SQRT2 - 1);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function polygon(vertices: readonly Point[]): ShapeContour {
  const [first, ...rest] = vertices;
  return {
    from: first,
    segments: rest.map((to): PathSegment => ({ kind: 'line', to })),
    closed: true,
  };
}

export function buildRectContour(width: number, height: number): ShapeContour {
  return polygon([
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ]);
}

export function buildRoundedRectContour(width: number, height: number, cornerRadius: number): ShapeContour {
  const r = clamp(cornerRadius, 0, Math.min(width, height) / 2);
  if (r < 0.01) return buildRectContour(width, height);
  const k = r * KAPPA;
  const segments: PathSegment[] = [
    { kind: 'line', to: [width - r, 0] },
    { kind: 'cubic', control1: [width - r + k, 0], control2: [width, r - k], to: [width, r] },
    { kind: 'line', to: [width, height - r] },
    { kind: 'cubic', control1: [width, height - r + k], control2: [width - r + k, height], to: [width - r, height] },
    { kind: 'line', to: [r, height] },
    { kind: 'cubic', control1: [r - k, height], control2: [0, height - r + k], to: [0, height - r] },
    { kind: 'line', to: [0, r] },
    { kind: 'cubic', control1: [0, r - k], control2: [r - k, 0], to: [r, 0] },
  ];
  return { from: [r, 0], segments, closed: true };
}

export function buildEllipseContour(width: number, height: number): ShapeContour {
  const rx = width / 2;
  const ry = height / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    from: [rx, 0],
    segments: [
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'cubic', control1: [width, ry + ky], control2: [rx + kx, height], to: [rx, height] },
      { kind: 'cubic', control1: [rx - kx, height], control2: [0, ry + ky], to: [0, ry] },
      { kind: 'cubic', control1: [0, ry - ky], control2: [rx - kx, 0], to: [rx, 0] },
    ],
    closed: true,
  };
}

export function buildDiamondContour(width: number, height: number): ShapeContour {
  return polygon([
    [width / 2, 0],
    [width, height / 2],
    [width / 2, height],
    [0, height / 2],
  ]);
}

export function buildTriangleContour(width: number, height: number): ShapeContour {
  return polygon([
    [width / 2, 0],
    [width, height],
    [0, height],
  ]);
}

export function buildHexagonContour(width: number, height: number): ShapeContour {
  const inset = Math.min(width * 0.25, height * 0.45);
  return polygon([
    [inset, 0],
    [width - inset, 0],
    [width, height / 2],
    [width - inset, height],
    [inset, height],
    [0, height / 2],
  ]);
}

export function buildPentagonContour(width: number, height: number): ShapeContour {
  return buildRegularPolygonContour(width, height, 5);
}

export function buildOctagonContour(width: number, height: number): ShapeContour {
  const cut = 1 - Math.SQRT1_2;
  const cx = width * cut;
  const cy = height * cut;
  return polygon([
    [cx, 0],
    [width - cx, 0],
    [width, cy],
    [width, height - cy],
    [width - cx, height],
    [cx, height],
    [0, height - cy],
    [0, cy],
  ]);
}

export function buildStarContour(width: number, height: number, points = 5, innerRatio = 0.42): ShapeContour {
  return buildParametricStarContour(width, height, points, innerRatio);
}

export function buildArrowRightContour(width: number, height: number, headRatio?: number, shaftRatio?: number): ShapeContour {
  const headLen = headRatio !== undefined
    ? clamp(width * headRatio, width * 0.12, width * 0.85)
    : Math.min(width * 0.42, height * 0.58);
  const shaftEnd = width - headLen;
  const shaftH = shaftRatio !== undefined ? clamp(height * shaftRatio, height * 0.12, height * 0.92) : height * 0.48;
  const shaftTop = (height - shaftH) / 2;
  const shaftBottom = height - shaftTop;
  return polygon([
    [0, shaftTop],
    [shaftEnd, shaftTop],
    [shaftEnd, 0],
    [width, height / 2],
    [shaftEnd, height],
    [shaftEnd, shaftBottom],
    [0, shaftBottom],
  ]);
}

export function buildArrowLeftContour(width: number, height: number, headRatio?: number, shaftRatio?: number): ShapeContour {
  const headLen = headRatio !== undefined
    ? clamp(width * headRatio, width * 0.12, width * 0.85)
    : Math.min(width * 0.42, height * 0.58);
  const shaftH = shaftRatio !== undefined ? clamp(height * shaftRatio, height * 0.12, height * 0.92) : height * 0.48;
  const shaftTop = (height - shaftH) / 2;
  const shaftBottom = height - shaftTop;
  return polygon([
    [0, height / 2],
    [headLen, 0],
    [headLen, shaftTop],
    [width, shaftTop],
    [width, shaftBottom],
    [headLen, shaftBottom],
    [headLen, height],
  ]);
}

export function buildArrowDoubleContour(width: number, height: number, headRatio?: number, shaftRatio?: number): ShapeContour {
  const headLen = headRatio !== undefined
    ? clamp(width * headRatio, width * 0.12, width * 0.44)
    : Math.min(width * 0.28, height * 0.46);
  const rightStart = width - headLen;
  const shaftH = shaftRatio !== undefined ? clamp(height * shaftRatio, height * 0.12, height * 0.9) : height * 0.44;
  const shaftTop = (height - shaftH) / 2;
  const shaftBottom = height - shaftTop;
  return polygon([
    [0, height / 2],
    [headLen, 0],
    [headLen, shaftTop],
    [rightStart, shaftTop],
    [rightStart, 0],
    [width, height / 2],
    [rightStart, height],
    [rightStart, shaftBottom],
    [headLen, shaftBottom],
    [headLen, height],
  ]);
}

export function buildCalloutContour(
  width: number,
  height: number,
  cornerRadius: number,
  tailTipXRatio = 0.13,
  tailTipYRatio = 1,
  tailWidthRatio = 0.14,
): ShapeContour {
  const bodyH = height * 0.78;
  const r = clamp(cornerRadius, 0, Math.min(width * 0.24, bodyH * 0.45));
  const k = r * KAPPA;
  const tipX = clamp(width * tailTipXRatio, 0, width);
  const tipY = clamp(height * tailTipYRatio, bodyH + 2, height);
  const baseSpan = clamp(width * tailWidthRatio, 8, Math.max(10, width - r * 2 - 4));
  const centerX = clamp(tipX + baseSpan * 0.35, r + 1 + baseSpan / 2, width - r - 1 - baseSpan / 2);
  const tailLeft = clamp(centerX - baseSpan / 2, r + 1, width - r - 5);
  const tailRight = clamp(tailLeft + baseSpan, tailLeft + 4, width - r - 1);

  const segments: PathSegment[] = [{ kind: 'line', to: [width - r, 0] }];
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [width - r + k, 0], control2: [width, r - k], to: [width, r] });
  }
  segments.push({ kind: 'line', to: [width, bodyH - r] });
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [width, bodyH - r + k], control2: [width - r + k, bodyH], to: [width - r, bodyH] });
  }
  segments.push(
    { kind: 'line', to: [tailRight, bodyH] },
    { kind: 'line', to: [tipX, tipY] },
    { kind: 'line', to: [tailLeft, bodyH] },
    { kind: 'line', to: [r, bodyH] },
  );
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [r - k, bodyH], control2: [0, bodyH - r + k], to: [0, bodyH - r] });
  }
  segments.push({ kind: 'line', to: [0, r] });
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [0, r - k], control2: [r - k, 0], to: [r, 0] });
  }
  return { from: [r, 0], segments, closed: true };
}

export function buildSpeechRoundContour(
  width: number,
  height: number,
  tailTipXRatio = 0.14,
  tailTipYRatio = 1,
  tailWidthRatio = 0.16,
  bubbleRadiusRatio = 0.5,
): ShapeContour {
  const bodyH = height * 0.8;
  const rx = width / 2;
  const ry = bodyH / 2;
  const roundFactor = clamp(bubbleRadiusRatio, 0.15, 0.5) / 0.5;
  const kx = rx * KAPPA * roundFactor;
  const ky = ry * KAPPA * roundFactor;
  const tipX = clamp(width * tailTipXRatio, 0, width);
  const tipY = clamp(height * tailTipYRatio, bodyH + 2, height);
  const span = clamp(width * tailWidthRatio, 10, width * 0.42);
  const tailRightX = clamp(tipX + span * 1.05, width * 0.22, width * 0.84);
  const tailLeftX = clamp(tailRightX - span, width * 0.08, tailRightX - 8);
  const rightAttachY = clamp(bodyH * (0.97 - Math.abs(tailRightX - rx) / width * 0.12), bodyH * 0.82, bodyH);
  const leftAttachY = clamp(bodyH * (0.94 - Math.abs(tailLeftX - rx) / width * 0.16), bodyH * 0.78, bodyH);

  return {
    from: [rx, 0],
    segments: [
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'cubic', control1: [width, ry + ky], control2: [rx + kx, bodyH], to: [rx, bodyH] },
      { kind: 'cubic', control1: [Math.max(tailRightX, rx - kx * 0.35), bodyH], control2: [tailRightX + 4, rightAttachY], to: [tailRightX, rightAttachY] },
      { kind: 'quad', control: [(tailRightX + tipX) * 0.5 + 2, Math.min(height, tipY * 0.96)], to: [tipX, tipY] },
      { kind: 'quad', control: [(tailLeftX + tipX) * 0.5 + 2, Math.min(height, tipY * 0.9)], to: [tailLeftX, leftAttachY] },
      { kind: 'cubic', control1: [Math.max(0, tailLeftX * 0.35), leftAttachY * 0.92], control2: [0, ry + ky * 0.7], to: [0, ry] },
      { kind: 'cubic', control1: [0, ry - ky], control2: [rx - kx, 0], to: [rx, 0] },
    ],
    closed: true,
  };
}

export function buildCloudContour(width: number, height: number): ShapeContour {
  return {
    from: [width * 0.22, height * 0.96],
    segments: [
      { kind: 'cubic', control1: [width * 0.04, height * 0.96], control2: [0, height * 0.78], to: [width * 0.03, height * 0.62] },
      { kind: 'cubic', control1: [width * 0.04, height * 0.44], control2: [width * 0.14, height * 0.3], to: [width * 0.28, height * 0.3] },
      { kind: 'cubic', control1: [width * 0.32, height * 0.05], control2: [width * 0.62, 0], to: [width * 0.7, height * 0.24] },
      { kind: 'cubic', control1: [width * 0.86, height * 0.22], control2: [width * 0.99, height * 0.38], to: [width * 0.97, height * 0.58] },
      { kind: 'cubic', control1: [width, height * 0.78], control2: [width * 0.92, height * 0.96], to: [width * 0.76, height * 0.96] },
      { kind: 'cubic', control1: [width * 0.58, height], control2: [width * 0.4, height], to: [width * 0.22, height * 0.96] },
    ],
    closed: true,
  };
}

export function buildDocumentWaveContour(width: number, height: number): ShapeContour {
  return {
    from: [0, 0],
    segments: [
      { kind: 'line', to: [width, 0] },
      { kind: 'line', to: [width, height * 0.82] },
      { kind: 'cubic', control1: [width * 0.82, height * 0.7], control2: [width * 0.66, height * 0.72], to: [width * 0.5, height * 0.86] },
      { kind: 'cubic', control1: [width * 0.34, height], control2: [width * 0.16, height], to: [0, height * 0.9] },
      { kind: 'line', to: [0, 0] },
    ],
    closed: true,
  };
}

export function buildParallelogramContour(width: number, height: number): ShapeContour {
  const skew = Math.min(width * 0.2, height * 0.42);
  return polygon([
    [skew, 0],
    [width, 0],
    [width - skew, height],
    [0, height],
  ]);
}

function cylinderCapRadiusY(width: number, height: number): number {
  return Math.min(height * 0.16, width * 0.24);
}

export function buildCylinderContour(width: number, height: number): ShapeContour {
  const rx = width / 2;
  const ry = cylinderCapRadiusY(width, height);
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const bottomCapY = height - ry;
  return {
    from: [0, ry],
    segments: [
      { kind: 'cubic', control1: [0, ry - ky], control2: [rx - kx, 0], to: [rx, 0] },
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'line', to: [width, bottomCapY] },
      { kind: 'cubic', control1: [width, bottomCapY + ky], control2: [rx + kx, height], to: [rx, height] },
      { kind: 'cubic', control1: [rx - kx, height], control2: [0, bottomCapY + ky], to: [0, bottomCapY] },
      { kind: 'line', to: [0, ry] },
    ],
    closed: true,
  };
}

/** Front arc of the top cap ellipse, used to give cylinder shapes clear 3D depth. */
export function buildCylinderRimPath(width: number, height: number): StrokePath {
  const rx = width / 2;
  const ry = cylinderCapRadiusY(width, height);
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    from: [0, ry],
    segments: [
      { kind: 'cubic', control1: [0, ry + ky], control2: [rx - kx, 2 * ry], to: [rx, 2 * ry] },
      { kind: 'cubic', control1: [rx + kx, 2 * ry], control2: [width, ry + ky], to: [width, ry] },
    ],
  };
}

/** Returns a single closed vector contour inscribed in [0, 0, width, height] for any of the 64 shapes. */
export function buildShapeContour(
  kind: BoardShapeKind,
  width: number,
  height: number,
  params?: ShapeGeometryParams,
): ShapeContour {
  const r = params?.cornerRadius ?? 14;
  switch (kind) {
    case 'rect':
    case 'predefined-process':
    case 'internal-storage':
      return buildRectContour(width, height);
    case 'rounded-rect':
      return buildRoundedRectContour(width, height, r);
    case 'card-panel':
      return buildRoundedRectContour(width, height, Math.min(16, Math.min(width, height) * 0.14));
    case 'browser-window':
      return buildRoundedRectContour(width, height, Math.min(12, Math.min(width, height) * 0.1));
    case 'phone-frame':
      return buildRoundedRectContour(width, height, Math.min(24, Math.min(width, height) * 0.18));
    case 'input-field':
      return buildRoundedRectContour(width, height, Math.min(10, height * 0.24));
    case 'ellipse':
    case 'circle':
      return buildEllipseContour(width, height);
    case 'capsule':
    case 'terminator':
    case 'button-pill':
      return buildCapsuleContour(width, height);
    case 'diamond':
      return buildDiamondContour(width, height);
    case 'triangle':
      return buildTriangleContour(width, height);
    case 'right-triangle':
      return buildRightTriangleContour(width, height);
    case 'trapezoid':
      return buildTrapezoidContour(width, height);
    case 'pentagon':
      return params?.polygonSides !== undefined
        ? buildRegularPolygonContour(width, height, params.polygonSides)
        : buildPentagonContour(width, height);
    case 'hexagon':
      return params?.polygonSides !== undefined
        ? buildRegularPolygonContour(width, height, params.polygonSides)
        : buildHexagonContour(width, height);
    case 'octagon':
      return params?.polygonSides !== undefined
        ? buildRegularPolygonContour(width, height, params.polygonSides)
        : buildOctagonContour(width, height);
    case 'polygon':
      return buildRegularPolygonContour(width, height, params?.polygonSides ?? 6);
    case 'star':
      return buildStarContour(width, height, params?.starPoints ?? 5, params?.starInnerRatio ?? 0.42);
    case 'star-4':
      return buildParametricStarContour(width, height, 4, 0.36);
    case 'star-6':
      return buildParametricStarContour(width, height, 6, 0.48);
    case 'star-8':
      return buildParametricStarContour(width, height, 8, 0.54);
    case 'star-12':
      return buildParametricStarContour(width, height, 12, 0.62);
    case 'sparkle':
      return buildSparkleContour(width, height);
    case 'badge-seal':
      return buildBadgeSealContour(width, height);
    case 'burst-explosion':
      return buildBurstExplosionContour(width, height);
    case 'arrow-right':
      return buildArrowRightContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'arrow-left':
      return buildArrowLeftContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'arrow-up':
      return buildArrowUpContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'arrow-down':
      return buildArrowDownContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'arrow-double':
      return buildArrowDoubleContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'arrow-double-vertical':
      return buildArrowDoubleVerticalContour(width, height, params?.arrowHeadRatio, params?.arrowShaftRatio);
    case 'chevron-right':
      return buildChevronRightContour(width, height);
    case 'arrow-bent-right':
      return buildArrowBentRightContour(width, height);
    case 'callout':
      return buildCalloutContour(
        width,
        height,
        r,
        params?.tailTipX ?? 0.13,
        params?.tailTipY ?? 1,
        params?.tailWidth ?? 0.14,
      );
    case 'speech-round':
    case 'speech-bubble':
      return buildSpeechRoundContour(
        width,
        height,
        params?.tailTipX ?? 0.14,
        params?.tailTipY ?? 1,
        params?.tailWidth ?? 0.16,
        params?.bubbleRadius ?? 0.5,
      );
    case 'thought-bubble':
      return buildThoughtBubbleContour(width, height);
    case 'banner-ribbon':
      return buildBannerRibbonContour(width, height);
    case 'tag-label':
      return buildTagLabelContour(width, height);
    case 'cloud':
      return buildCloudContour(width, height);
    case 'document-wave':
      return buildDocumentWaveContour(width, height);
    case 'parallelogram':
      return buildParallelogramContour(width, height);
    case 'cylinder':
      return buildCylinderContour(width, height);
    case 'delay':
      return buildDelayContour(width, height);
    case 'manual-input':
      return buildManualInputContour(width, height);
    case 'preparation':
      return buildPreparationContour(width, height);
    case 'display':
      return buildDisplayContour(width, height);
    case 'merge-triangle':
      return buildMergeTriangleContour(width, height);
    case 'semicircle':
      return buildSemicircleContour(width, height);
    case 'quarter-circle':
      return buildQuarterCircleContour(width, height);
    case 'crescent':
      return buildCrescentContour(width, height);
    case 'cross-plus':
      return buildCrossPlusContour(width, height);
    case 'arch':
      return buildArchContour(width, height);
    case 'chamfer-rect':
      return buildChamferRectContour(width, height);
    case 'folder-tab':
      return buildFolderTabContour(width, height);
    case 'heart':
      return buildHeartContour(width, height);
    case 'shield':
      return buildShieldContour(width, height);
    case 'bookmark':
      return buildBookmarkContour(width, height);
    case 'lightning':
      return buildLightningContour(width, height);
    case 'drop-tear':
      return buildDropTearContour(width, height);
  }
}

/** Returns closed vector contours inscribed in [0, 0, width, height] for any BoardShapeKind. */
export function buildShapeContours(
  kind: BoardShapeKind,
  width: number,
  height: number,
  cornerRadiusOrParams: number | ShapeGeometryParams = 14,
): readonly ShapeContour[] {
  const params: ShapeGeometryParams = typeof cornerRadiusOrParams === 'number'
    ? { cornerRadius: cornerRadiusOrParams }
    : cornerRadiusOrParams;
  return [buildShapeContour(kind, width, height, params)];
}

/** Returns the inner safe text rectangle [x, y, w, h] for centered multiline labels inside each shape. */
export function getShapeTextBox(kind: BoardShapeKind, width: number, height: number): readonly [number, number, number, number] {
  let padX = Math.min(18, width * 0.12);
  let padTop = Math.min(16, height * 0.12);
  let padBottom = Math.min(16, height * 0.12);

  switch (kind) {
    case 'diamond':
      padX = width * 0.24;
      padTop = height * 0.24;
      padBottom = height * 0.24;
      break;
    case 'triangle':
    case 'right-triangle':
      padX = width * 0.22;
      padTop = height * 0.36;
      padBottom = height * 0.1;
      break;
    case 'merge-triangle':
      padX = width * 0.22;
      padTop = height * 0.1;
      padBottom = height * 0.36;
      break;
    case 'pentagon':
    case 'polygon':
      padX = width * 0.18;
      padTop = height * 0.24;
      padBottom = height * 0.12;
      break;
    case 'octagon':
      padX = width * 0.18;
      padTop = height * 0.18;
      padBottom = height * 0.18;
      break;
    case 'star':
    case 'star-4':
    case 'star-6':
    case 'star-8':
    case 'star-12':
    case 'sparkle':
    case 'badge-seal':
    case 'burst-explosion':
      padX = width * 0.26;
      padTop = height * 0.28;
      padBottom = height * 0.24;
      break;
    case 'hexagon':
    case 'preparation':
    case 'parallelogram':
    case 'trapezoid':
      padX = width * 0.2;
      break;
    case 'callout':
      padBottom = height * 0.26;
      break;
    case 'speech-round':
    case 'speech-bubble':
    case 'thought-bubble':
      padX = width * 0.16;
      padTop = height * 0.16;
      padBottom = height * 0.28;
      break;
    case 'cloud':
      padX = width * 0.18;
      padTop = height * 0.28;
      padBottom = height * 0.14;
      break;
    case 'document-wave':
      padBottom = height * 0.24;
      break;
    case 'cylinder':
      padTop = cylinderCapRadiusY(width, height) * 2 + 6;
      padBottom = cylinderCapRadiusY(width, height) + 6;
      break;
    case 'arrow-right':
    case 'arrow-left':
    case 'chevron-right':
    case 'tag-label':
    case 'banner-ribbon':
      padX = width * 0.16;
      padTop = height * 0.24;
      padBottom = height * 0.24;
      break;
    case 'arrow-double':
      padX = width * 0.24;
      padTop = height * 0.26;
      padBottom = height * 0.26;
      break;
    case 'arrow-up':
    case 'arrow-down':
    case 'arrow-double-vertical':
      padX = width * 0.22;
      padTop = height * 0.22;
      padBottom = height * 0.22;
      break;
    case 'browser-window':
    case 'folder-tab':
      padTop = Math.min(34, height * 0.26);
      break;
    case 'ellipse':
    case 'circle':
    case 'heart':
    case 'shield':
      padX = width * 0.16;
      padTop = height * 0.18;
      padBottom = height * 0.18;
      break;
    default:
      break;
  }

  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padTop - padBottom);
  return [padX, padTop, innerW, innerH];
}
