import {
  penCalligraphyShape, penPressureShape, penStrokeContours, type PenBrushKind,
} from './pen.js';
import type { Point, ShapeContour, ShapeDraw, ShapeEffects, ShapeMask, ShapeStroke } from './types.js';

/** Multiply a 6- or 8-digit hex color's alpha by `alpha` (0..1), returning a core-valid `#RRGGBBAA` hex string. */
export function withHexAlpha(hexColor: string, alpha: number): string {
  'worklet';
  const clamped = Math.max(0.02, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  if (!/^#(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(hexColor)) return hexColor;
  const rgb = hexColor.slice(0, 7);
  const existingAlpha = hexColor.length === 9 ? parseInt(hexColor.slice(7, 9), 16) / 255 : 1;
  const outByte = Math.max(1, Math.min(255, Math.round(existingAlpha * clamped * 255)));
  const hex = outByte.toString(16);
  return `${rgb}${hex.length < 2 ? `0${hex}` : hex}`;
}

function shiftContours(contours: readonly ShapeContour[], dx: number, dy: number): ShapeContour[] {
  'worklet';
  return contours.map((c) => ({
    from: [c.from[0] + dx, c.from[1] + dy] as Point,
    ...(c.closed ? { closed: true } : {}),
    segments: c.segments.map((seg) => {
      if (seg.kind === 'line') return { kind: 'line' as const, to: [seg.to[0] + dx, seg.to[1] + dy] as Point };
      if (seg.kind === 'quad') {
        return {
          kind: 'quad' as const,
          control: [seg.control[0] + dx, seg.control[1] + dy] as Point,
          to: [seg.to[0] + dx, seg.to[1] + dy] as Point,
        };
      }
      return {
        kind: 'cubic' as const,
        control1: [seg.control1[0] + dx, seg.control1[1] + dy] as Point,
        control2: [seg.control2[0] + dx, seg.control2[1] + dy] as Point,
        to: [seg.to[0] + dx, seg.to[1] + dy] as Point,
      };
    }),
  }));
}

export interface PenBrushDrawOptions {
  readonly samples: readonly Point[];
  readonly pressures?: readonly number[];
  readonly stroke: ShapeStroke;
  readonly brushKind?: PenBrushKind;
  readonly brushOpacity?: number;
  readonly nibAngleDeg?: number;
  readonly fillRule?: 'nonzero' | 'evenodd';
  readonly mask?: ShapeMask;
  readonly effects?: ShapeEffects;
}

function mergeEffects(base: ShapeEffects | undefined, extra: Partial<ShapeEffects>): ShapeEffects {
  'worklet';
  return { ...(base ?? {}), ...extra };
}

function stripBlend(effects: ShapeEffects): ShapeEffects | undefined {
  'worklet';
  const { blend: _blend, ...rest } = effects;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

function samplesFitEffectBudget(samples: readonly Point[], pad: number): boolean {
  'worklet';
  if (samples.length === 0) return false;
  let minX = samples[0][0];
  let maxX = minX;
  let minY = samples[0][1];
  let maxY = minY;
  for (let i = 1; i < samples.length; i += 1) {
    const [x, y] = samples[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  return w <= 3800 && h <= 3800 && w * h <= 3_800_000;
}

/**
 * Clean-room Skia ShapeDraw recipes for all 9 Freeform / PencilKit brush kinds.
 * Every returned ShapeDraw obeys core validator limits (<= 128 segs/contour, <= 512 total, hex colors).
 */
export function buildPenBrushDraws(options: PenBrushDrawOptions): ShapeDraw[] | null {
  'worklet';
  const {
    samples,
    pressures,
    stroke,
    brushKind = 'pen',
    brushOpacity = 1,
    nibAngleDeg,
    fillRule = 'nonzero',
    mask,
    effects,
  } = options;

  const op = Math.max(0.05, Math.min(1, Number.isFinite(brushOpacity) ? brushOpacity : 1));
  const color = op < 0.999 ? withHexAlpha(stroke.color, op) : stroke.color;
  const width = stroke.width;

  if (brushKind === 'monoline') {
    const contours = penStrokeContours(samples, false);
    if (!contours) return null;
    return [{
      kind: 'shape',
      contours,
      fillRule,
      stroke: { color, width, cap: 'round', join: 'round' },
      ...(mask ? { mask } : {}),
      ...(effects ? { effects } : {}),
    }];
  }

  if (brushKind === 'marker') {
    const contours = penStrokeContours(samples, false);
    if (!contours) return null;
    const markerColor = withHexAlpha(stroke.color, op * 0.42);
    const markerWidth = Math.max(4, width * 2.1);
    const markerEffects = samplesFitEffectBudget(samples, markerWidth)
      ? mergeEffects(effects, { blend: effects?.blend ?? 'multiply' })
      : effects;
    return [{
      kind: 'shape',
      contours,
      fillRule,
      stroke: { color: markerColor, width: markerWidth, cap: 'square', join: 'round' },
      ...(mask ? { mask } : {}),
      ...(markerEffects ? { effects: markerEffects } : {}),
    }];
  }

  if (brushKind === 'pencil') {
    const contours = penStrokeContours(samples, false);
    if (!contours) return null;
    const avgPressure = pressures && pressures.length
      ? pressures.reduce((acc, p) => acc + p, 0) / pressures.length
      : 0.72;
    const pressureAlpha = 0.45 + 0.45 * avgPressure;
    const coreWidth = Math.max(1.2, width * (0.65 + 0.35 * avgPressure));
    const offset = Math.max(0.45, coreWidth * 0.24);
    const layerEffects = effects ? stripBlend(effects) : undefined;
    return [
      {
        kind: 'shape',
        contours,
        fillRule,
        stroke: { color: withHexAlpha(stroke.color, op * 0.36 * pressureAlpha), width: coreWidth * 1.15, cap: 'round', join: 'round' },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
      {
        kind: 'shape',
        contours: shiftContours(contours, offset, -offset * 0.5),
        fillRule,
        stroke: {
          color: withHexAlpha(stroke.color, op * 0.62 * pressureAlpha),
          width: Math.max(1, coreWidth * 0.78),
          cap: 'butt',
          join: 'round',
          dash: [1.8, 2.1],
        },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
      {
        kind: 'shape',
        contours: shiftContours(contours, -offset * 0.7, offset * 0.65),
        fillRule,
        stroke: {
          color: withHexAlpha(stroke.color, op * 0.48 * pressureAlpha),
          width: Math.max(0.9, coreWidth * 0.64),
          cap: 'butt',
          join: 'round',
          dash: [1.1, 2.9],
          dashOffset: 1.3,
        },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
    ];
  }

  if (brushKind === 'crayon') {
    const contours = penStrokeContours(samples, false);
    if (!contours) return null;
    const bodyWidth = Math.max(3, width * 1.55);
    const toothOffset = Math.max(0.9, bodyWidth * 0.18);
    const layerEffects = effects ? stripBlend(effects) : undefined;
    return [
      {
        kind: 'shape',
        contours,
        fillRule,
        stroke: {
          color: withHexAlpha(stroke.color, op * 0.76),
          width: bodyWidth,
          cap: 'round',
          join: 'round',
          dash: [4.2, 1.3],
        },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
      {
        kind: 'shape',
        contours: shiftContours(contours, toothOffset, toothOffset * 0.6),
        fillRule,
        stroke: {
          color: withHexAlpha(stroke.color, op * 0.54),
          width: bodyWidth * 0.72,
          cap: 'square',
          join: 'round',
          dash: [2.4, 2.5],
          dashOffset: 1.1,
        },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
      {
        kind: 'shape',
        contours: shiftContours(contours, -toothOffset * 0.85, -toothOffset * 0.55),
        fillRule,
        stroke: {
          color: withHexAlpha(stroke.color, op * 0.44),
          width: bodyWidth * 0.58,
          cap: 'butt',
          join: 'round',
          dash: [1.6, 3.2],
          dashOffset: 2.2,
        },
        ...(mask ? { mask } : {}),
        ...(layerEffects ? { effects: layerEffects } : {}),
      },
    ];
  }

  if (brushKind === 'fountain' || brushKind === 'reed') {
    const defaultAngle = brushKind === 'reed' ? 45 : 35;
    const shape = penCalligraphyShape(
      samples,
      pressures,
      Math.max(2, width * (brushKind === 'reed' ? 1.35 : 1.15)),
      color,
      nibAngleDeg ?? defaultAngle,
      brushKind,
    );
    if (!shape) return null;
    return [{
      ...shape,
      fillRule,
      ...(mask ? { mask } : {}),
      ...(effects ? { effects } : {}),
    }];
  }

  if (brushKind === 'watercolor') {
    const contours = penStrokeContours(samples, false);
    if (!contours) return null;
    const washWidth = Math.max(6, width * 2.5);
    const blurSigma = Math.min(12, Math.max(1.5, width * 0.45));
    const useBudgetedEffects = samplesFitEffectBudget(samples, washWidth + blurSigma * 3);
    const baseNoBlend = effects ? stripBlend(effects) : undefined;
    const haloEffects = useBudgetedEffects ? mergeEffects(baseNoBlend, { blur: blurSigma }) : baseNoBlend;
    return [
      {
        kind: 'shape',
        contours,
        fillRule,
        stroke: { color: withHexAlpha(stroke.color, op * 0.24), width: washWidth, cap: 'round', join: 'round' },
        ...(mask ? { mask } : {}),
        ...(haloEffects ? { effects: haloEffects } : {}),
      },
      {
        kind: 'shape',
        contours,
        fillRule,
        stroke: { color: withHexAlpha(stroke.color, op * 0.42), width: washWidth * 0.62, cap: 'round', join: 'round' },
        ...(mask ? { mask } : {}),
        ...(baseNoBlend ? { effects: baseNoBlend } : {}),
      },
    ];
  }

  if (brushKind === 'fill') {
    const contours = penStrokeContours(samples, true);
    if (!contours) return null;
    return [{
      kind: 'shape',
      contours,
      fillRule,
      fill: withHexAlpha(stroke.color, op * 0.92),
      stroke: { color: withHexAlpha(stroke.color, op), width: Math.max(1, width * 0.35), cap: 'round', join: 'round' },
      ...(mask ? { mask } : {}),
      ...(effects ? { effects } : {}),
    }];
  }

  // Default `'pen'` brush: preserve exact pressure/smooth centerline behavior.
  if (pressures !== undefined) {
    const shape = penPressureShape(samples, pressures, width, color);
    if (!shape) return null;
    return [{
      ...shape,
      fillRule,
      ...(mask ? { mask } : {}),
      ...(effects ? { effects } : {}),
    }];
  }
  const contours = penStrokeContours(samples, false);
  if (!contours) return null;
  return [{
    kind: 'shape',
    contours,
    fillRule,
    stroke: { ...stroke, color },
    ...(mask ? { mask } : {}),
    ...(effects ? { effects } : {}),
  }];
}
