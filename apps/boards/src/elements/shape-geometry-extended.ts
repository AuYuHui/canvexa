import type { PathSegment, Point, ShapeContour } from '@canvexa/core';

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

export function buildRegularPolygonContour(width: number, height: number, sides: number): ShapeContour {
  const n = Math.max(3, Math.min(12, Math.round(sides)));
  const startAngle = n % 2 === 1 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / n;
  const raw: Point[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const a = startAngle + (i * 2 * Math.PI) / n;
    const x = Math.cos(a);
    const y = Math.sin(a);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    raw.push([x, y]);
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  return polygon(
    raw.map(([rx, ry]): Point => [
      clamp(((rx - minX) / spanX) * width, 0, width),
      clamp(((ry - minY) / spanY) * height, 0, height),
    ]),
  );
}

export function buildParametricStarContour(
  width: number,
  height: number,
  points = 5,
  innerRatio = 0.42,
): ShapeContour {
  const n = Math.max(3, Math.min(16, Math.round(points)));
  const ratio = clamp(innerRatio, 0.15, 0.85);
  const cx = width / 2;
  const cy = height / 2;
  const vertices: Point[] = [];
  for (let i = 0; i < n * 2; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / n;
    const scale = i % 2 === 0 ? 1 : ratio;
    vertices.push([
      clamp(cx + cx * Math.cos(angle) * scale, 0, width),
      clamp(cy + cy * Math.sin(angle) * scale, 0, height),
    ]);
  }
  return polygon(vertices);
}

export function buildCapsuleContour(width: number, height: number): ShapeContour {
  const r = Math.min(width, height) / 2;
  const k = r * KAPPA;
  if (width >= height) {
    return {
      from: [r, 0],
      segments: [
        { kind: 'line', to: [width - r, 0] },
        { kind: 'cubic', control1: [width - r + k, 0], control2: [width, r - k], to: [width, r] },
        { kind: 'cubic', control1: [width, r + k], control2: [width - r + k, height], to: [width - r, height] },
        { kind: 'line', to: [r, height] },
        { kind: 'cubic', control1: [r - k, height], control2: [0, r + k], to: [0, r] },
        { kind: 'cubic', control1: [0, r - k], control2: [r - k, 0], to: [r, 0] },
      ],
      closed: true,
    };
  }
  return {
    from: [r, 0],
    segments: [
      { kind: 'cubic', control1: [r + k, 0], control2: [width, r - k], to: [width, r] },
      { kind: 'line', to: [width, height - r] },
      { kind: 'cubic', control1: [width, height - r + k], control2: [r + k, height], to: [r, height] },
      { kind: 'cubic', control1: [r - k, height], control2: [0, height - r + k], to: [0, height - r] },
      { kind: 'line', to: [0, r] },
      { kind: 'cubic', control1: [0, r - k], control2: [r - k, 0], to: [r, 0] },
    ],
    closed: true,
  };
}

export function buildRightTriangleContour(width: number, height: number): ShapeContour {
  return polygon([[0, 0], [width, height], [0, height]]);
}

export function buildTrapezoidContour(width: number, height: number): ShapeContour {
  const inset = width * 0.18;
  return polygon([[inset, 0], [width - inset, 0], [width, height], [0, height]]);
}

export function buildArrowUpContour(width: number, height: number, headRatio = 0.4, shaftRatio = 0.48): ShapeContour {
  const headLen = clamp(height * headRatio, height * 0.12, height * 0.85);
  const shaftW = clamp(width * shaftRatio, width * 0.12, width * 0.92);
  const left = (width - shaftW) / 2;
  const right = width - left;
  return polygon([
    [width / 2, 0],
    [width, headLen],
    [right, headLen],
    [right, height],
    [left, height],
    [left, headLen],
    [0, headLen],
  ]);
}

export function buildArrowDownContour(width: number, height: number, headRatio = 0.4, shaftRatio = 0.48): ShapeContour {
  const headLen = clamp(height * headRatio, height * 0.12, height * 0.85);
  const shaftW = clamp(width * shaftRatio, width * 0.12, width * 0.92);
  const left = (width - shaftW) / 2;
  const right = width - left;
  const headStart = height - headLen;
  return polygon([
    [left, 0],
    [right, 0],
    [right, headStart],
    [width, headStart],
    [width / 2, height],
    [0, headStart],
    [left, headStart],
  ]);
}

export function buildArrowDoubleVerticalContour(
  width: number,
  height: number,
  headRatio = 0.28,
  shaftRatio = 0.44,
): ShapeContour {
  const headLen = clamp(height * headRatio, height * 0.12, height * 0.44);
  const shaftW = clamp(width * shaftRatio, width * 0.14, width * 0.9);
  const left = (width - shaftW) / 2;
  const right = width - left;
  const bottomStart = height - headLen;
  return polygon([
    [width / 2, 0],
    [width, headLen],
    [right, headLen],
    [right, bottomStart],
    [width, bottomStart],
    [width / 2, height],
    [0, bottomStart],
    [left, bottomStart],
    [left, headLen],
    [0, headLen],
  ]);
}

export function buildChevronRightContour(width: number, height: number): ShapeContour {
  const tip = Math.min(width * 0.26, height * 0.55);
  return polygon([
    [0, 0],
    [width - tip, 0],
    [width, height / 2],
    [width - tip, height],
    [0, height],
    [tip, height / 2],
  ]);
}

export function buildArrowBentRightContour(width: number, height: number): ShapeContour {
  const shaftW = width * 0.28;
  const armH = height * 0.28;
  const headLen = width * 0.34;
  const headCenterY = height * 0.28;
  const headTop = 0;
  const headBottom = Math.min(height * 0.56, headCenterY * 2);
  const armTop = headCenterY - armH / 2;
  const armBottom = headCenterY + armH / 2;
  const headBaseX = width - headLen;
  return polygon([
    [0, height],
    [0, armTop],
    [headBaseX, armTop],
    [headBaseX, headTop],
    [width, headCenterY],
    [headBaseX, headBottom],
    [headBaseX, armBottom],
    [shaftW, armBottom],
    [shaftW, height],
  ]);
}

export function buildDelayContour(width: number, height: number): ShapeContour {
  const rx = Math.min(width * 0.45, height * 0.5);
  const ry = height / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const curveX = width - rx;
  return {
    from: [0, 0],
    segments: [
      { kind: 'line', to: [curveX, 0] },
      { kind: 'cubic', control1: [curveX + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'cubic', control1: [width, ry + ky], control2: [curveX + kx, height], to: [curveX, height] },
      { kind: 'line', to: [0, height] },
    ],
    closed: true,
  };
}

export function buildManualInputContour(width: number, height: number): ShapeContour {
  return polygon([[0, height * 0.22], [width, 0], [width, height], [0, height]]);
}

export function buildPreparationContour(width: number, height: number): ShapeContour {
  const inset = Math.min(width * 0.18, height * 0.45);
  return polygon([
    [inset, 0],
    [width - inset, 0],
    [width, height / 2],
    [width - inset, height],
    [inset, height],
    [0, height / 2],
  ]);
}

export function buildDisplayContour(width: number, height: number): ShapeContour {
  const tip = width * 0.18;
  const rx = width * 0.16;
  const ry = height / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const rightCurve = width - rx;
  return {
    from: [tip, 0],
    segments: [
      { kind: 'line', to: [rightCurve, 0] },
      { kind: 'cubic', control1: [rightCurve + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'cubic', control1: [width, ry + ky], control2: [rightCurve + kx, height], to: [rightCurve, height] },
      { kind: 'line', to: [tip, height] },
      { kind: 'line', to: [0, ry] },
    ],
    closed: true,
  };
}

export function buildMergeTriangleContour(width: number, height: number): ShapeContour {
  return polygon([[0, 0], [width, 0], [width / 2, height]]);
}

export function buildThoughtBubbleContour(width: number, height: number): ShapeContour {
  const bH = height * 0.84;
  return {
    from: [width * 0.24, bH * 0.92],
    segments: [
      { kind: 'cubic', control1: [width * 0.05, bH * 0.92], control2: [0, bH * 0.72], to: [width * 0.05, bH * 0.54] },
      { kind: 'cubic', control1: [width * 0.02, bH * 0.3], control2: [width * 0.16, bH * 0.14], to: [width * 0.32, bH * 0.18] },
      { kind: 'cubic', control1: [width * 0.4, 0], control2: [width * 0.66, 0], to: [width * 0.74, bH * 0.18] },
      { kind: 'cubic', control1: [width * 0.92, bH * 0.16], control2: [width, bH * 0.36], to: [width * 0.95, bH * 0.56] },
      { kind: 'cubic', control1: [width, bH * 0.76], control2: [width * 0.88, bH * 0.94], to: [width * 0.7, bH * 0.92] },
      { kind: 'cubic', control1: [width * 0.56, bH], control2: [width * 0.42, bH], to: [width * 0.32, bH * 0.92] },
      { kind: 'quad', control: [width * 0.22, height], to: [width * 0.16, height] },
      { kind: 'quad', control: [width * 0.22, bH * 0.95], to: [width * 0.24, bH * 0.92] },
    ],
    closed: true,
  };
}

export function buildBannerRibbonContour(width: number, height: number): ShapeContour {
  const notch = Math.min(width * 0.12, height * 0.42);
  return polygon([
    [0, 0],
    [width, 0],
    [width - notch, height / 2],
    [width, height],
    [0, height],
    [notch, height / 2],
  ]);
}

export function buildTagLabelContour(width: number, height: number): ShapeContour {
  const tip = Math.min(width * 0.24, height * 0.55);
  return polygon([
    [0, 0],
    [width - tip, 0],
    [width, height / 2],
    [width - tip, height],
    [0, height],
  ]);
}

export function buildSparkleContour(width: number, height: number): ShapeContour {
  const cx = width / 2;
  const cy = height / 2;
  return {
    from: [cx, 0],
    segments: [
      { kind: 'quad', control: [cx * 1.12, cy * 0.88], to: [width, cy] },
      { kind: 'quad', control: [cx * 1.12, cy * 1.12], to: [cx, height] },
      { kind: 'quad', control: [cx * 0.88, cy * 1.12], to: [0, cy] },
      { kind: 'quad', control: [cx * 0.88, cy * 0.88], to: [cx, 0] },
    ],
    closed: true,
  };
}

export function buildBadgeSealContour(width: number, height: number): ShapeContour {
  return buildParametricStarContour(width, height, 14, 0.84);
}

export function buildBurstExplosionContour(width: number, height: number): ShapeContour {
  const cx = width / 2;
  const cy = height / 2;
  const spikes = 11;
  const vertices: Point[] = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / spikes;
    const outer = i % 2 === 0 ? (i % 4 === 0 ? 1 : 0.86) : 0.56;
    vertices.push([
      clamp(cx + cx * Math.cos(angle) * outer, 0, width),
      clamp(cy + cy * Math.sin(angle) * outer, 0, height),
    ]);
  }
  return polygon(vertices);
}

export function buildSemicircleContour(width: number, height: number): ShapeContour {
  const rx = width / 2;
  const kx = rx * KAPPA;
  const ky = height * KAPPA;
  return {
    from: [0, height],
    segments: [
      { kind: 'cubic', control1: [0, height - ky], control2: [rx - kx, 0], to: [rx, 0] },
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, height - ky], to: [width, height] },
    ],
    closed: true,
  };
}

export function buildQuarterCircleContour(width: number, height: number): ShapeContour {
  const kx = width * KAPPA;
  const ky = height * KAPPA;
  return {
    from: [0, height],
    segments: [
      { kind: 'line', to: [0, 0] },
      { kind: 'cubic', control1: [kx, 0], control2: [width, height - ky], to: [width, height] },
    ],
    closed: true,
  };
}

export function buildCrescentContour(width: number, height: number): ShapeContour {
  const ry = height / 2;
  const ky = ry * KAPPA;
  return {
    from: [width * 0.72, height * 0.06],
    segments: [
      { kind: 'cubic', control1: [width * 0.28, 0], control2: [0, ry - ky], to: [0, ry] },
      { kind: 'cubic', control1: [0, ry + ky], control2: [width * 0.28, height], to: [width * 0.72, height * 0.94] },
      { kind: 'cubic', control1: [width * 0.36, height * 0.82], control2: [width * 0.36, height * 0.18], to: [width * 0.72, height * 0.06] },
    ],
    closed: true,
  };
}

export function buildCrossPlusContour(width: number, height: number): ShapeContour {
  const x1 = width * 0.32;
  const x2 = width * 0.68;
  const y1 = height * 0.32;
  const y2 = height * 0.68;
  return polygon([
    [x1, 0], [x2, 0], [x2, y1], [width, y1],
    [width, y2], [x2, y2], [x2, height], [x1, height],
    [x1, y2], [0, y2], [0, y1], [x1, y1],
  ]);
}

export function buildArchContour(width: number, height: number): ShapeContour {
  const rx = width / 2;
  const ry = Math.min(height * 0.55, rx);
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    from: [0, height],
    segments: [
      { kind: 'line', to: [0, ry] },
      { kind: 'cubic', control1: [0, ry - ky], control2: [rx - kx, 0], to: [rx, 0] },
      { kind: 'cubic', control1: [rx + kx, 0], control2: [width, ry - ky], to: [width, ry] },
      { kind: 'line', to: [width, height] },
    ],
    closed: true,
  };
}

export function buildChamferRectContour(width: number, height: number): ShapeContour {
  const c = Math.min(width, height) * 0.18;
  return polygon([
    [c, 0], [width - c, 0], [width, c], [width, height - c],
    [width - c, height], [c, height], [0, height - c], [0, c],
  ]);
}

export function buildFolderTabContour(width: number, height: number): ShapeContour {
  const tabH = Math.min(26, height * 0.2);
  const tabW = width * 0.4;
  const slope = Math.min(18, width * 0.1);
  return polygon([
    [0, 0],
    [tabW, 0],
    [tabW + slope, tabH],
    [width, tabH],
    [width, height],
    [0, height],
  ]);
}

export function buildHeartContour(width: number, height: number): ShapeContour {
  const cx = width / 2;
  return {
    from: [cx, height],
    segments: [
      { kind: 'cubic', control1: [width * 0.14, height * 0.72], control2: [0, height * 0.44], to: [0, height * 0.28] },
      { kind: 'cubic', control1: [0, height * 0.06], control2: [width * 0.26, 0], to: [cx, height * 0.22] },
      { kind: 'cubic', control1: [width * 0.74, 0], control2: [width, height * 0.06], to: [width, height * 0.28] },
      { kind: 'cubic', control1: [width, height * 0.44], control2: [width * 0.86, height * 0.72], to: [cx, height] },
    ],
    closed: true,
  };
}

export function buildShieldContour(width: number, height: number): ShapeContour {
  const cx = width / 2;
  return {
    from: [cx, 0],
    segments: [
      { kind: 'line', to: [width, height * 0.16] },
      { kind: 'cubic', control1: [width, height * 0.56], control2: [width * 0.8, height * 0.84], to: [cx, height] },
      { kind: 'cubic', control1: [width * 0.2, height * 0.84], control2: [0, height * 0.56], to: [0, height * 0.16] },
    ],
    closed: true,
  };
}

export function buildBookmarkContour(width: number, height: number): ShapeContour {
  return polygon([
    [0, 0],
    [width, 0],
    [width, height],
    [width / 2, height * 0.78],
    [0, height],
  ]);
}

export function buildLightningContour(width: number, height: number): ShapeContour {
  return polygon([
    [width * 0.58, 0],
    [0, height * 0.56],
    [width * 0.44, height * 0.56],
    [width * 0.34, height],
    [width, height * 0.42],
    [width * 0.54, height * 0.42],
  ]);
}

export function buildDropTearContour(width: number, height: number): ShapeContour {
  const cx = width / 2;
  const bulbY = height * 0.64;
  return {
    from: [cx, 0],
    segments: [
      { kind: 'cubic', control1: [width * 0.72, height * 0.28], control2: [width, height * 0.46], to: [width, bulbY] },
      { kind: 'cubic', control1: [width, height * 0.88], control2: [width * 0.78, height], to: [cx, height] },
      { kind: 'cubic', control1: [width * 0.22, height], control2: [0, height * 0.88], to: [0, bulbY] },
      { kind: 'cubic', control1: [0, height * 0.46], control2: [width * 0.28, height * 0.28], to: [cx, 0] },
    ],
    closed: true,
  };
}
