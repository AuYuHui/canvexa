import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native-skia', () => ({
  PaintStyle: { Fill: 0, Stroke: 1 },
  Skia: {
    Color: (hex: string) => hex,
    Paint: () => ({
      setColor: vi.fn(),
      setAntiAlias: vi.fn(),
      setStyle: vi.fn(),
      setStrokeWidth: vi.fn(),
    }),
  },
}));

import {
  DEFAULT_GRID_COLOR,
  DEFAULT_GRID_DOT_RADIUS,
  drawCanvasBackground,
  GRID_DWELL_MS,
  gridLevel,
  normalizeCanvasBackgroundConfig,
  projectGrid,
  type CanvasBackgroundCanvasLike,
} from '../src/canvas-background.js';

describe('L1 Background infinite grid', () => {
  it('enforces LOD hysteresis and dwell time without threshold jitter', () => {
    expect(GRID_DWELL_MS).toBe(160);

    // Initial level at zoom=1 chooses power-of-two spacing 32.
    const initial = gridLevel(null, 1, 0);
    expect(initial).toEqual({ worldSpacing: 32, pendingSince: null });

    // Inside hysteresis band [24, 72] stays unchanged with no pending transition.
    expect(gridLevel(initial, 0.8, 100)).toBe(initial); // 25.6px
    expect(gridLevel(initial, 2.2, 120)).toBe(initial); // 70.4px

    // Drop below 24px -> starts sparser dwell timer, does not switch before 160ms.
    const pendingSparser = gridLevel(initial, 0.7, 200); // 22.4px
    expect(pendingSparser).toEqual({ worldSpacing: 32, pendingSince: 200, pendingDirection: 'sparser' });
    expect(gridLevel(pendingSparser, 0.7, 359)).toBe(pendingSparser);

    // Returning inside band before dwell cancels the pending switch.
    const cancelled = gridLevel(pendingSparser, 0.9, 300); // 28.8px
    expect(cancelled).toEqual({ worldSpacing: 32, pendingSince: null });

    // Staying below 24px for full dwell switches to coarser level 64.
    const switchedSparser = gridLevel(pendingSparser, 0.7, 360);
    expect(switchedSparser).toEqual({ worldSpacing: 64, pendingSince: null });

    // Zooming in past 72px -> starts denser dwell timer, switches at 160ms.
    const pendingDenser = gridLevel(switchedSparser, 1.2, 500); // 76.8px
    expect(pendingDenser).toEqual({ worldSpacing: 64, pendingSince: 500, pendingDirection: 'denser' });
    const switchedDenser = gridLevel(pendingDenser, 1.2, 660);
    expect(switchedDenser).toEqual({ worldSpacing: 32, pendingSince: null });
  });

  it('supports custom gap units and direction reversal during dwell', () => {
    const base = gridLevel(null, 1, 0, { gap: 24 });
    expect(base.worldSpacing).toBe(24);

    // Crossing below min (18px) then reversing above max resets pending timestamp.
    const sparser = gridLevel(base, 0.5, 100, { gap: 24 });
    expect(sparser).toEqual({ worldSpacing: 24, pendingSince: 100, pendingDirection: 'sparser' });
    const reversed = gridLevel(sparser, 4, 200, { gap: 24 });
    expect(reversed).toEqual({ worldSpacing: 24, pendingSince: 200, pendingDirection: 'denser' });
  });

  it('bounds sudden zoom-out grid density and relocates far coordinates cleanly', () => {
    // Sudden zoom-out while worldSpacing=32 is temporarily retained during dwell.
    const safe = projectGrid({ x: 0, y: 0, zoom: 0.01 }, 32, 960, 640);
    expect(safe.step).toBeGreaterThanOrEqual(12);
    expect(Math.ceil(960 / safe.step)).toBeLessThanOrEqual(96);

    // Far coordinates keep modulo screen offsets within [0, step) and [0, majorStep).
    const far = projectGrid({ x: 1_000_013, y: -1_000_007, zoom: 1 }, 32, 400, 300, 4);
    expect(far.step).toBe(32);
    expect(far.left).toBeCloseTo(13, 6);
    expect(far.top).toBeCloseTo(25, 6);
    expect(far.majorStep).toBe(128);
    expect(far.majorLeft).toBeGreaterThanOrEqual(0);
    expect(far.majorLeft).toBeLessThan(128);
    expect(far.majorTop).toBeGreaterThanOrEqual(0);
    expect(far.majorTop).toBeLessThan(128);
  });

  it('draws pixel-snapped lines, dots, major emphasis, and no-op none variants', () => {
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number; paint: unknown }> = [];
    const circles: Array<{ cx: number; cy: number; r: number; paint: unknown }> = [];
    const mockCanvas: CanvasBackgroundCanvasLike = {
      drawLine: (x1, y1, x2, y2, paint) => lines.push({ x1, y1, x2, y2, paint }),
      drawCircle: (cx, cy, r, paint) => circles.push({ cx, cy, r, paint }),
    };
    const minorPaint = { id: 'minor' } as never;
    const majorPaint = { id: 'major' } as never;

    // 'none' draws nothing.
    const noneStats = drawCanvasBackground(mockCanvas, { x: 0, y: 0, zoom: 1 }, 128, 128, {
      variant: 'none', worldSpacing: 32, pixelRatio: 2,
    }, { minor: minorPaint, major: majorPaint });
    expect(noneStats).toEqual({ variant: 'none', step: 0, minorCount: 0, majorCount: 0 });
    expect(lines).toHaveLength(0);
    expect(circles).toHaveLength(0);

    // 'lines' with majorGap=4 at 128x128 (positions 0, 32, 64, 96 -> 1 major + 3 minor per axis).
    const lineStats = drawCanvasBackground(mockCanvas, { x: 0, y: 0, zoom: 1 }, 128, 128, {
      variant: 'lines', worldSpacing: 32, pixelRatio: 2, majorGap: 4,
    }, { minor: minorPaint, major: majorPaint });
    expect(lineStats).toEqual({ variant: 'lines', step: 32, minorCount: 6, majorCount: 2 });
    expect(lines[0]).toEqual({ x1: 0.25, y1: 0, x2: 0.25, y2: 128, paint: majorPaint });
    expect(lines[1]).toEqual({ x1: 32.25, y1: 0, x2: 32.25, y2: 128, paint: minorPaint });

    // 'dots' with majorGap=4 at 128x128 (4x4 = 16 dots: 1 major at (0,0) + 15 minor).
    const dotStats = drawCanvasBackground(mockCanvas, { x: 0, y: 0, zoom: 1 }, 128, 128, {
      variant: 'dots', worldSpacing: 32, pixelRatio: 2, majorGap: 4, dotRadius: 2,
    }, { minor: minorPaint, major: majorPaint });
    expect(dotStats).toEqual({ variant: 'dots', step: 32, minorCount: 15, majorCount: 1 });
    expect(circles[0]).toEqual({ cx: 0.25, cy: 0.25, r: 3, paint: majorPaint });
    expect(circles[1]).toEqual({ cx: 0.25, cy: 32.25, r: 2, paint: minorPaint });
  });

  it('normalizes declarative <Background /> config with sensible defaults', () => {
    expect(normalizeCanvasBackgroundConfig({})).toEqual({
      variant: 'dots',
      color: DEFAULT_GRID_COLOR,
      dotRadius: DEFAULT_GRID_DOT_RADIUS,
      dwellMs: GRID_DWELL_MS,
    });

    expect(normalizeCanvasBackgroundConfig({
      variant: 'lines',
      gap: 20,
      majorGap: 5,
      color: '#112233',
      majorColor: '#445566',
      lineWidth: 1.5,
      dwellMs: 200,
    })).toEqual({
      variant: 'lines',
      gap: 20,
      majorGap: 5,
      color: '#112233',
      majorColor: '#445566',
      lineWidth: 1.5,
      dotRadius: DEFAULT_GRID_DOT_RADIUS,
      dwellMs: 200,
    });
  });
});
