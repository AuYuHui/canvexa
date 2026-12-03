import type { Point, Rect } from '@canvexa/core';

declare const performance: { now(): number };

export function insetCardHit(point: Point, bounds: Rect): boolean {
  'worklet';
  return point[0] >= bounds[0] + 32;
}

function authorOnlyHit(): boolean {
  return true;
}

export function capturedCardHit(): boolean {
  'worklet';
  return authorOnlyHit();
}

export function faultingCardHit(point: Point, bounds: Rect): boolean {
  'worklet';
  if (bounds[2] > 100 && point[0] < bounds[0] + 32) throw new Error('Fixture hit failure');
  return point[0] >= bounds[0] + 32;
}

export function slowCardHit(point: Point, bounds: Rect): boolean {
  'worklet';
  if (bounds[2] > 100 && point[0] < bounds[0] + 32) {
    const deadline = performance.now() + 3;
    for (let sample = 0; sample < 100_000 && performance.now() < deadline; sample += 1) {
      // Exercise the post-return budget check with a bounded loop.
    }
  }
  return point[0] >= bounds[0] + 32;
}
