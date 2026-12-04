import type { CameraPose } from '@canvexa/core';
import { createContext, useContext, useEffect, useMemo } from 'react';
import { PaintStyle, Skia, type SkCanvas, type SkPaint } from 'react-native-skia';

export const GRID_DWELL_MS = 160;
export const DEFAULT_GRID_COLOR = '#29374a';
export const DEFAULT_GRID_MAJOR_COLOR = '#3d526e';
export const DEFAULT_GRID_DOT_RADIUS = 1.25;

const DEFAULT_TARGET_SCREEN_SPACING = 28;
const DEFAULT_MIN_SCREEN_SPACING = 24;
const DEFAULT_MAX_SCREEN_SPACING = 72;

export type CanvasBackgroundVariant = 'dots' | 'lines' | 'none';

export interface GridLOD {
  readonly worldSpacing: number;
  readonly pendingSince: number | null;
  readonly pendingDirection?: 'denser' | 'sparser';
}

export interface GridLodOptions {
  readonly gap?: number;
  readonly minScreenSpacing?: number;
  readonly maxScreenSpacing?: number;
  readonly dwellMs?: number;
}

export interface ProjectedCanvasGrid {
  readonly step: number;
  readonly left: number;
  readonly top: number;
  readonly majorGap: number;
  readonly majorStep: number;
  readonly majorLeft: number;
  readonly majorTop: number;
}

export interface CanvasBackgroundConfig {
  readonly variant: CanvasBackgroundVariant;
  readonly gap?: number;
  readonly majorGap?: number;
  readonly color: string;
  readonly majorColor?: string;
  readonly lineWidth?: number;
  readonly dotRadius: number;
  readonly dwellMs: number;
  readonly minScreenSpacing?: number;
  readonly maxScreenSpacing?: number;
}

export interface CanvasBackgroundDrawInput {
  readonly variant: CanvasBackgroundVariant;
  readonly worldSpacing: number;
  readonly pixelRatio: number;
  readonly majorGap?: number;
  readonly color?: string;
  readonly majorColor?: string;
  readonly lineWidth?: number;
  readonly dotRadius?: number;
}

export interface CanvasBackgroundDrawStats {
  readonly variant: CanvasBackgroundVariant;
  readonly step: number;
  readonly minorCount: number;
  readonly majorCount: number;
}

export interface CanvasBackgroundCanvasLike {
  drawLine(x1: number, y1: number, x2: number, y2: number, paint: SkPaint): void;
  drawCircle(cx: number, cy: number, radius: number, paint: SkPaint): void;
}

export interface CanvasBackgroundPaints {
  readonly minor: SkPaint;
  readonly major?: SkPaint;
}

function positiveFinite(value: number | undefined, fallback: number): number {
  'worklet';
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function spacingAt(zoom: number, gap?: number, targetScreenSpacing?: number): number {
  'worklet';
  const safeZoom = Math.max(1e-6, zoom);
  if (gap !== undefined && Number.isFinite(gap) && gap > 0) {
    const target = targetScreenSpacing ?? gap;
    return gap * 2 ** Math.ceil(Math.log2(target / (gap * safeZoom)));
  }
  return 2 ** Math.ceil(Math.log2((targetScreenSpacing ?? DEFAULT_TARGET_SCREEN_SPACING) / safeZoom));
}

function resolveHysteresisBounds(options?: GridLodOptions): readonly [min: number, max: number, target: number, dwellMs: number] {
  'worklet';
  const gap = options?.gap !== undefined && Number.isFinite(options.gap) && options.gap > 0 ? options.gap : undefined;
  const minSpacing = positiveFinite(options?.minScreenSpacing, gap ? Math.min(DEFAULT_MIN_SCREEN_SPACING, gap * 0.75) : DEFAULT_MIN_SCREEN_SPACING);
  const maxSpacing = Math.max(minSpacing * 2, positiveFinite(options?.maxScreenSpacing, gap ? Math.max(DEFAULT_MAX_SCREEN_SPACING, minSpacing * 3) : DEFAULT_MAX_SCREEN_SPACING));
  const target = gap ? Math.min(maxSpacing, Math.max(minSpacing, gap)) : DEFAULT_TARGET_SCREEN_SPACING;
  const dwellMs = options?.dwellMs !== undefined && Number.isFinite(options.dwellMs) && options.dwellMs >= 0 ? options.dwellMs : GRID_DWELL_MS;
  return [minSpacing, maxSpacing, target, dwellMs];
}

/**
 * Advances infinite-grid LOD spacing with hysteresis and minimum dwell time
 * to eliminate moire and threshold oscillation across zoom boundaries.
 */
export function gridLevel(previous: GridLOD | null, zoom: number, now: number, options?: GridLodOptions): GridLOD {
  'worklet';
  const [minSpacing, maxSpacing, target, dwellMs] = resolveHysteresisBounds(options);
  if (!previous) return { worldSpacing: spacingAt(zoom, options?.gap, target), pendingSince: null };
  const screenSpacing = previous.worldSpacing * zoom;
  const direction = screenSpacing < minSpacing ? 'sparser' : screenSpacing > maxSpacing ? 'denser' : undefined;
  if (!direction) {
    return previous.pendingSince === null ? previous : { worldSpacing: previous.worldSpacing, pendingSince: null };
  }
  if (previous.pendingSince === null || previous.pendingDirection !== direction) {
    return { worldSpacing: previous.worldSpacing, pendingSince: now, pendingDirection: direction };
  }
  if (now - previous.pendingSince < dwellMs) return previous;
  return { worldSpacing: spacingAt(zoom, options?.gap, target), pendingSince: null };
}

/**
 * Projects world-space grid spacing into screen-space step & origin offsets.
 * Performs modulo origin relocation in float64 before Skia float32 drawing so far coordinates stay sharp.
 */
export function projectGrid(
  pose: CameraPose, worldSpacing: number, width: number, height: number, majorGap = 0,
): ProjectedCanvasGrid {
  'worklet';
  const projected = Math.max(1e-6, worldSpacing * pose.zoom);
  // A sudden zoom out can temporarily retain a fine level while the dwell timer runs.
  const minimum = Math.max(12, width / 96, height / 96);
  const step = projected * 2 ** Math.max(0, Math.ceil(Math.log2(minimum / projected)));
  const left = ((pose.x % step) + step) % step;
  const top = ((pose.y % step) + step) % step;
  const safeMajorGap = Number.isInteger(majorGap) && majorGap >= 2 ? majorGap : 0;
  const majorStep = safeMajorGap > 0 ? step * safeMajorGap : 0;
  const majorLeft = majorStep > 0 ? ((pose.x % majorStep) + majorStep) % majorStep : 0;
  const majorTop = majorStep > 0 ? ((pose.y % majorStep) + majorStep) % majorStep : 0;
  return { step, left, top, majorGap: safeMajorGap, majorStep, majorLeft, majorTop };
}

function resolvePaints(
  variant: 'dots' | 'lines',
  pixelRatio: number,
  color: string,
  majorColor: string,
  lineWidth: number | undefined,
  paints?: CanvasBackgroundPaints,
): { readonly minor: SkPaint; readonly major: SkPaint; readonly owned: boolean } {
  'worklet';
  if (paints) {
    return { minor: paints.minor, major: paints.major ?? paints.minor, owned: false };
  }
  const minor = Skia.Paint();
  const major = Skia.Paint();
  const stroke = lineWidth !== undefined && lineWidth > 0 ? lineWidth : 1 / pixelRatio;
  minor.setColor(Skia.Color(color));
  minor.setAntiAlias(variant === 'dots');
  minor.setStyle(variant === 'lines' ? PaintStyle.Stroke : PaintStyle.Fill);
  if (variant === 'lines') minor.setStrokeWidth(stroke);

  major.setColor(Skia.Color(majorColor));
  major.setAntiAlias(variant === 'dots');
  major.setStyle(variant === 'lines' ? PaintStyle.Stroke : PaintStyle.Fill);
  if (variant === 'lines') major.setStrokeWidth(stroke * 1.5);
  return { minor, major, owned: true };
}

function isMajorCoordinate(coord: number, majorOrigin: number, majorStep: number, tolerance: number): boolean {
  'worklet';
  if (majorStep <= 0) return false;
  const delta = (((coord - majorOrigin) % majorStep) + majorStep) % majorStep;
  return delta <= tolerance || majorStep - delta <= tolerance;
}

/**
 * Draws the L1 infinite background grid ('lines' or 'dots') onto a Skia canvas in viewport dp.
 */
export function drawCanvasBackground(
  canvas: SkCanvas | CanvasBackgroundCanvasLike,
  pose: CameraPose,
  width: number,
  height: number,
  input: CanvasBackgroundDrawInput,
  paints?: CanvasBackgroundPaints,
): CanvasBackgroundDrawStats {
  'worklet';
  if (input.variant === 'none' || width <= 0 || height <= 0 || !Number.isFinite(pose.zoom) || pose.zoom <= 0) {
    return { variant: input.variant, step: 0, minorCount: 0, majorCount: 0 };
  }
  const ratio = positiveFinite(input.pixelRatio, 1);
  const grid = projectGrid(pose, positiveFinite(input.worldSpacing, 32), width, height, input.majorGap ?? 0);
  const { minor, major, owned } = resolvePaints(
    input.variant,
    ratio,
    input.color ?? DEFAULT_GRID_COLOR,
    input.majorColor ?? DEFAULT_GRID_MAJOR_COLOR,
    input.lineWidth,
    paints,
  );
  try {
    const tolerance = Math.min(0.5, grid.step * 0.1);
    let minorCount = 0;
    let majorCount = 0;

    if (input.variant === 'lines') {
      for (let x = grid.left; x < width; x += grid.step) {
        const aligned = (Math.floor(x * ratio) + 0.5) / ratio;
        const isMajor = isMajorCoordinate(x, grid.majorLeft, grid.majorStep, tolerance);
        canvas.drawLine(aligned, 0, aligned, height, isMajor ? major : minor);
        if (isMajor) majorCount += 1;
        else minorCount += 1;
      }
      for (let y = grid.top; y < height; y += grid.step) {
        const aligned = (Math.floor(y * ratio) + 0.5) / ratio;
        const isMajor = isMajorCoordinate(y, grid.majorTop, grid.majorStep, tolerance);
        canvas.drawLine(0, aligned, width, aligned, isMajor ? major : minor);
        if (isMajor) majorCount += 1;
        else minorCount += 1;
      }
      return { variant: 'lines', step: grid.step, minorCount, majorCount };
    }

    const dotRadius = positiveFinite(input.dotRadius, DEFAULT_GRID_DOT_RADIUS);
    const majorDotRadius = dotRadius * 1.5;
    for (let x = grid.left; x < width; x += grid.step) {
      const alignedX = (Math.floor(x * ratio) + 0.5) / ratio;
      const majorX = isMajorCoordinate(x, grid.majorLeft, grid.majorStep, tolerance);
      for (let y = grid.top; y < height; y += grid.step) {
        const alignedY = (Math.floor(y * ratio) + 0.5) / ratio;
        const isMajor = majorX && isMajorCoordinate(y, grid.majorTop, grid.majorStep, tolerance);
        canvas.drawCircle(alignedX, alignedY, isMajor ? majorDotRadius : dotRadius, isMajor ? major : minor);
        if (isMajor) majorCount += 1;
        else minorCount += 1;
      }
    }
    return { variant: 'dots', step: grid.step, minorCount, majorCount };
  } finally {
    if (owned) {
      minor.dispose?.();
      major.dispose?.();
    }
  }
}

export type CanvasBackgroundRegisterCallback = (config: CanvasBackgroundConfig | null) => void;

/** Context hook point for Stage 2's CanvasProvider to receive declarative <Background /> configs. */
export const CanvasBackgroundRegistrationContext = createContext<CanvasBackgroundRegisterCallback | null>(null);

export interface BackgroundProps {
  readonly variant?: CanvasBackgroundVariant;
  readonly gap?: number;
  readonly majorGap?: number;
  readonly color?: string;
  readonly majorColor?: string;
  readonly lineWidth?: number;
  readonly dotRadius?: number;
  readonly dwellMs?: number;
  readonly minScreenSpacing?: number;
  readonly maxScreenSpacing?: number;
  readonly onRegister?: CanvasBackgroundRegisterCallback;
}

export function normalizeCanvasBackgroundConfig(props: Omit<BackgroundProps, 'onRegister'>): CanvasBackgroundConfig {
  return Object.freeze({
    variant: props.variant ?? 'dots',
    ...(props.gap !== undefined ? { gap: props.gap } : {}),
    ...(props.majorGap !== undefined ? { majorGap: props.majorGap } : {}),
    color: props.color ?? DEFAULT_GRID_COLOR,
    ...(props.majorColor !== undefined ? { majorColor: props.majorColor } : {}),
    ...(props.lineWidth !== undefined ? { lineWidth: props.lineWidth } : {}),
    dotRadius: positiveFinite(props.dotRadius, DEFAULT_GRID_DOT_RADIUS),
    dwellMs: props.dwellMs !== undefined && Number.isFinite(props.dwellMs) && props.dwellMs >= 0 ? props.dwellMs : GRID_DWELL_MS,
    ...(props.minScreenSpacing !== undefined ? { minScreenSpacing: props.minScreenSpacing } : {}),
    ...(props.maxScreenSpacing !== undefined ? { maxScreenSpacing: props.maxScreenSpacing } : {}),
  });
}

/**
 * Declarative L1 infinite grid configuration component for use inside <CanvasView>.
 * Registers its background config with CanvasProvider context or an explicit onRegister callback.
 */
export function Background({
  variant = 'dots', gap, majorGap, color, majorColor, lineWidth, dotRadius, dwellMs, minScreenSpacing, maxScreenSpacing, onRegister,
}: BackgroundProps) {
  const contextRegister = useContext(CanvasBackgroundRegistrationContext);
  const register = onRegister ?? contextRegister;
  const config = useMemo(
    () => normalizeCanvasBackgroundConfig({ variant, gap, majorGap, color, majorColor, lineWidth, dotRadius, dwellMs, minScreenSpacing, maxScreenSpacing }),
    [variant, gap, majorGap, color, majorColor, lineWidth, dotRadius, dwellMs, minScreenSpacing, maxScreenSpacing],
  );

  useEffect(() => {
    if (!register) return;
    register(config);
    return () => { register(null); };
  }, [config, register]);

  return null;
}
