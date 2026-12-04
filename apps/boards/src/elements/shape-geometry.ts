import type { PathSegment, Point, ShapeContour, StrokePath } from '@canvexa/core';

export type BoardShapeKind =
  | 'rect'
  | 'rounded-rect'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'hexagon'
  | 'star'
  | 'arrow-right'
  | 'arrow-double'
  | 'callout'
  | 'parallelogram'
  | 'cylinder'
  | 'cloud'
  | 'pentagon'
  | 'octagon'
  | 'speech-round'
  | 'document-wave'
  | 'arrow-left';

export const BOARD_SHAPE_KINDS: readonly BoardShapeKind[] = Object.freeze([
  'rect',
  'rounded-rect',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'star',
  'arrow-right',
  'arrow-double',
  'callout',
  'parallelogram',
  'cylinder',
  'cloud',
  'pentagon',
  'octagon',
  'speech-round',
  'document-wave',
  'arrow-left',
]);

export function isBoardShapeKind(value: unknown): value is BoardShapeKind {
  return typeof value === 'string' && (BOARD_SHAPE_KINDS as readonly string[]).includes(value);
}

/** Cubic Bezier approximation constant for a 90-degree circular arc: (4/3) * tan(pi/8). */
const KAPPA = (4 / 3) * (Math.SQRT2 - 1);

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
  const r = Math.max(0, Math.min(cornerRadius, width / 2, height / 2));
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
  const maxX = Math.sin((2 * Math.PI) / 5);
  const minY = -1;
  const maxY = Math.cos(Math.PI / 5);
  const vertices: Point[] = [];
  for (let index = 0; index < 5; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / 5;
    const x = Math.min(width, Math.max(0, ((Math.cos(angle) + maxX) / (2 * maxX)) * width));
    const y = Math.min(height, Math.max(0, ((Math.sin(angle) - minY) / (maxY - minY)) * height));
    vertices.push([x, y]);
  }
  return polygon(vertices);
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

export function buildStarContour(width: number, height: number): ShapeContour {
  const points = 5;
  const innerRatio = 0.42;
  const cx = width / 2;
  const cy = height / 2;
  const vertices: Point[] = [];
  for (let index = 0; index < points * 2; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    const scale = index % 2 === 0 ? 1 : innerRatio;
    const x = Math.min(width, Math.max(0, cx + cx * Math.cos(angle) * scale));
    const y = Math.min(height, Math.max(0, cy + cy * Math.sin(angle) * scale));
    vertices.push([x, y]);
  }
  return polygon(vertices);
}

export function buildArrowRightContour(width: number, height: number): ShapeContour {
  const headLen = Math.min(width * 0.42, height * 0.58);
  const shaftEnd = width - headLen;
  const shaftTop = height * 0.26;
  const shaftBottom = height * 0.74;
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

export function buildArrowLeftContour(width: number, height: number): ShapeContour {
  const headLen = Math.min(width * 0.42, height * 0.58);
  const shaftTop = height * 0.26;
  const shaftBottom = height * 0.74;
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

export function buildArrowDoubleContour(width: number, height: number): ShapeContour {
  const headLen = Math.min(width * 0.28, height * 0.46);
  const rightStart = width - headLen;
  const shaftTop = height * 0.28;
  const shaftBottom = height * 0.72;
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

export function buildCalloutContour(width: number, height: number, cornerRadius: number): ShapeContour {
  const bodyH = height * 0.78;
  const r = Math.max(0, Math.min(cornerRadius, width * 0.2, bodyH * 0.4));
  const k = r * KAPPA;
  const tailLeft = Math.max(r + 1, width * 0.16);
  const tailWidth = Math.min(width - r - 1 - tailLeft, Math.max(12, width * 0.14));
  const tailRight = tailLeft + Math.max(4, tailWidth);
  const tailTipX = Math.max(r * 0.5, width * 0.13);

  const segments: PathSegment[] = [
    { kind: 'line', to: [width - r, 0] },
  ];
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [width - r + k, 0], control2: [width, r - k], to: [width, r] });
  }
  segments.push({ kind: 'line', to: [width, bodyH - r] });
  if (r > 0.01) {
    segments.push({ kind: 'cubic', control1: [width, bodyH - r + k], control2: [width - r + k, bodyH], to: [width - r, bodyH] });
  }
  segments.push(
    { kind: 'line', to: [tailRight, bodyH] },
    { kind: 'line', to: [tailTipX, height] },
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

export function buildSpeechRoundContour(width: number, height: number): ShapeContour {
  const bodyH = height * 0.8;
  const rx = width / 2;
  const ry = bodyH / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    from: [rx, 0],
    segments: [
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'cubic', control1: [width, ry + ky], control2: [rx + kx, bodyH], to: [rx, bodyH] },
      { kind: 'cubic', control1: [rx - kx * 0.35, bodyH], control2: [width * 0.38, bodyH * 0.99], to: [width * 0.33, bodyH * 0.97] },
      { kind: 'quad', control: [width * 0.25, height * 0.96], to: [width * 0.14, height] },
      { kind: 'quad', control: [width * 0.19, height * 0.88], to: [width * 0.17, bodyH * 0.87] },
      { kind: 'cubic', control1: [width * 0.06, bodyH * 0.79], control2: [0, ry + ky * 0.7], to: [0, ry] },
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

/** Returns closed vector contours inscribed in [0, 0, width, height] for any BoardShapeKind. */
export function buildShapeContours(
  kind: BoardShapeKind,
  width: number,
  height: number,
  cornerRadius = 14,
): readonly ShapeContour[] {
  switch (kind) {
    case 'rect':
      return [buildRectContour(width, height)];
    case 'rounded-rect':
      return [buildRoundedRectContour(width, height, cornerRadius)];
    case 'ellipse':
      return [buildEllipseContour(width, height)];
    case 'diamond':
      return [buildDiamondContour(width, height)];
    case 'triangle':
      return [buildTriangleContour(width, height)];
    case 'hexagon':
      return [buildHexagonContour(width, height)];
    case 'pentagon':
      return [buildPentagonContour(width, height)];
    case 'octagon':
      return [buildOctagonContour(width, height)];
    case 'star':
      return [buildStarContour(width, height)];
    case 'arrow-right':
      return [buildArrowRightContour(width, height)];
    case 'arrow-left':
      return [buildArrowLeftContour(width, height)];
    case 'arrow-double':
      return [buildArrowDoubleContour(width, height)];
    case 'callout':
      return [buildCalloutContour(width, height, cornerRadius)];
    case 'speech-round':
      return [buildSpeechRoundContour(width, height)];
    case 'cloud':
      return [buildCloudContour(width, height)];
    case 'document-wave':
      return [buildDocumentWaveContour(width, height)];
    case 'parallelogram':
      return [buildParallelogramContour(width, height)];
    case 'cylinder':
      return [buildCylinderContour(width, height)];
  }
}

/**
 * Returns the inner safe text rectangle [x, y, w, h] for centered multiline labels inside each shape.
 */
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
      padX = width * 0.22;
      padTop = height * 0.36;
      padBottom = height * 0.1;
      break;
    case 'pentagon':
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
      padX = width * 0.26;
      padTop = height * 0.28;
      padBottom = height * 0.24;
      break;
    case 'hexagon':
      padX = width * 0.2;
      break;
    case 'callout':
      padBottom = height * 0.26;
      break;
    case 'speech-round':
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
    case 'parallelogram':
      padX = width * 0.2;
      break;
    case 'cylinder':
      padTop = cylinderCapRadiusY(width, height) * 2 + 6;
      padBottom = cylinderCapRadiusY(width, height) + 6;
      break;
    case 'arrow-right':
    case 'arrow-left':
      padX = width * 0.14;
      padTop = height * 0.26;
      padBottom = height * 0.26;
      break;
    case 'arrow-double':
      padX = width * 0.24;
      padTop = height * 0.26;
      padBottom = height * 0.26;
      break;
    case 'ellipse':
      padX = width * 0.16;
      padTop = height * 0.16;
      padBottom = height * 0.16;
      break;
    case 'rect':
    case 'rounded-rect':
      break;
  }

  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padTop - padBottom);
  return [padX, padTop, innerW, innerH];
}
