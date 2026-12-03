import { expect, test } from 'vitest';
import { advanceCanvasImageQuality, initialCanvasImageQuality, predictCanvasViewport,
  type CanvasImagePressure } from '../../../packages/react-native/dist/sdk-image-quality.js';

const safe: CanvasImagePressure = { nativePending: 0, stagingWaiting: 0, visiblePending: 0, rasterRatio: 0.2 };
const busy = { ...safe, nativePending: 2 };

test('filters transient GPU backlog and restores normal only after a quiet interval and recovery dwell', () => {
  const candidate = advanceCanvasImageQuality(initialCanvasImageQuality, busy, 0);
  expect(candidate.mode).toBe('normal');
  expect(advanceCanvasImageQuality(candidate, safe, 70).mode).toBe('normal');
  const pressure = advanceCanvasImageQuality(candidate, busy, 80);
  expect(pressure.mode).toBe('pressure');
  const clearing = advanceCanvasImageQuality(pressure, safe, 100);
  expect(advanceCanvasImageQuality(clearing, safe, 310).mode).toBe('pressure');
  const recovering = advanceCanvasImageQuality(clearing, safe, 330);
  expect(recovering.mode).toBe('recovering');
  expect(advanceCanvasImageQuality(recovering, { ...safe, visiblePending: 1 }, 510).mode).toBe('recovering');
  expect(advanceCanvasImageQuality(recovering, safe, 510).mode).toBe('normal');
});

test('escalates sustained real staging or raster occupancy independently of the native frame queue', () => {
  const staging = { ...safe, stagingWaiting: 1 };
  const first = advanceCanvasImageQuality(initialCanvasImageQuality, staging, 15);
  const pressured = advanceCanvasImageQuality(first, staging, 100);
  expect(advanceCanvasImageQuality(pressured, staging, 575).mode).toBe('saturated');
  const raster = { ...safe, rasterRatio: 0.96, visiblePending: 2 };
  const start = advanceCanvasImageQuality(initialCanvasImageQuality, raster, 10);
  expect(advanceCanvasImageQuality(start, raster, 90).mode).toBe('pressure');
  expect(advanceCanvasImageQuality(initialCanvasImageQuality, { ...raster, visiblePending: 0 }, 90)).toBe(initialCanvasImageQuality);
});

test('predicts only ahead of current motion and expires the forecast on stop or scale change', () => {
  const start = predictCanvasViewport(null, [0, 0, 200, 160], 0);
  const motion = predictCanvasViewport(start, [20, 0, 200, 160], 50);
  expect(motion.predicted).toEqual([116, 0, 200, 160]);
  expect(predictCanvasViewport(motion, [20, 0, 200, 160], 100)).toBe(motion);
  const reverse = predictCanvasViewport(motion, [0, 0, 200, 160], 95);
  expect(reverse.predicted?.[0]).toBeCloseTo(-106.67);
  expect(predictCanvasViewport(motion, [20, 0, 200, 160], 230).predicted).toBeUndefined();
  expect(predictCanvasViewport(motion, [25, 0, 180, 144], 110).predicted).toBeUndefined();
  expect(predictCanvasViewport(motion, [152, 0, 200, 160], 100).predicted).toEqual([262, 0, 200, 160]);
});
