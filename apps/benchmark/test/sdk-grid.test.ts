import { expect, test } from 'vitest';
import { GRID_DWELL_MS, gridLevel, projectGrid } from '../src/sdk-grid';

test('grid level keeps the world spacing through threshold reversals and changes after dwell', () => {
  const initial = gridLevel(null, 1, 0);
  expect(initial.worldSpacing).toBe(32);
  let pending = gridLevel(initial, 2.3, 100);
  expect(gridLevel(pending, 2.3, 100 + GRID_DWELL_MS - 1)).toBe(pending);
  pending = gridLevel(pending, 2.1, 180);
  expect(pending.pendingSince).toBeNull();
  pending = gridLevel(pending, 2.3, 200);
  const denser = gridLevel(pending, 2.3, 200 + GRID_DWELL_MS);
  expect(denser.worldSpacing).toBe(16);
  pending = gridLevel(denser, 1.4, 500);
  expect(gridLevel(pending, 1.4, 500 + GRID_DWELL_MS).worldSpacing).toBe(32);
});

test('grid projects a world-anchored phase at far coordinates and bounds drawing during zoom jumps', () => {
  const zoom = 32;
  const x = -999_999.25 * zoom;
  const y = 999_999.25 * zoom;
  const a = projectGrid({ x, y, zoom }, 1, 400, 300);
  expect(a).toStrictEqual({ step: 32, left: 24, top: 8 });
  expect(projectGrid({ x: x + 32, y: y - 32, zoom }, 1, 400, 300)).toStrictEqual(a);
  const jump = projectGrid({ x, y, zoom: 1 / 64 }, 1, 430, 384);
  expect(jump.step).toBeGreaterThanOrEqual(12);
  expect(Math.ceil(430 / jump.step) + Math.ceil(384 / jump.step)).toBeLessThan(100);
});
