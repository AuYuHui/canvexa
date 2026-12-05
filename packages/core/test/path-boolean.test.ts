import { describe, expect, it } from 'vitest';
import {
  booleanCombineContourSets, booleanPathOp, breakApartPathContours, CanvasEngine,
  flattenContourToPolygons, type Point, type ShapeContour,
} from '../src/index.js';

function rectContour(x: number, y: number, w: number, h: number): ShapeContour {
  return {
    from: [x, y],
    closed: true,
    segments: [
      { kind: 'line', to: [x + w, y] },
      { kind: 'line', to: [x + w, y + h] },
      { kind: 'line', to: [x, y + h] },
    ],
  };
}

function circleContour(cx: number, cy: number, r: number): ShapeContour {
  const k = 0.5522847498 * r;
  return {
    from: [cx, cy - r],
    closed: true,
    segments: [
      { kind: 'cubic', control1: [cx + k, cy - r], control2: [cx + r, cy - k], to: [cx + r, cy] },
      { kind: 'cubic', control1: [cx + r, cy + k], control2: [cx + k, cy + r], to: [cx, cy + r] },
      { kind: 'cubic', control1: [cx - k, cy + r], control2: [cx - r, cy + k], to: [cx - r, cy] },
      { kind: 'cubic', control1: [cx - r, cy - k], control2: [cx - k, cy - r], to: [cx, cy - r] },
    ],
  };
}

function ringArea(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return Math.abs(sum) * 0.5;
}

function totalContoursArea(contours: readonly ShapeContour[]): number {
  const rings = contours.flatMap((c) => flattenContourToPolygons(c, 0.5));
  // Compute even-odd net area: sort descending by area, subtract holes at odd depth.
  const areas = rings.map((r) => ringArea(r));
  let total = 0;
  for (let i = 0; i < rings.length; i += 1) {
    let depth = 0;
    const sample = rings[i][0];
    for (let j = 0; j < rings.length; j += 1) {
      if (i === j || areas[j] <= areas[i]) continue;
      // Ray-cast test
      let inside = false;
      const ring = rings[j];
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a, a += 1) {
        const xi = ring[a][0], yi = ring[a][1], xj = ring[b][0], yj = ring[b][1];
        if ((yi > sample[1]) !== (yj > sample[1])
          && sample[0] < xi + ((sample[1] - yi) * (xj - xi)) / (yj - yi)) {
          inside = !inside;
        }
      }
      if (inside) depth += 1;
    }
    total += depth % 2 === 0 ? areas[i] : -areas[i];
  }
  return total;
}

describe('Deterministic 2D Vector Boolean Path Operations (path-boolean.ts)', () => {
  it('adaptively flattens cubic circles into clean closed polygons with accurate area', () => {
    const circle = circleContour(100, 100, 50);
    const rings = flattenContourToPolygons(circle, 0.5);
    expect(rings.length).toBe(1);
    expect(rings[0].length).toBeGreaterThanOrEqual(16);
    expect(rings[0].length).toBeLessThanOrEqual(128);
    expect(ringArea(rings[0])).toBeCloseTo(Math.PI * 50 * 50, -2);
  });

  it('computes exact Unite, Intersect, Subtract, and Exclude on overlapping rectangles', () => {
    // A = [0..100, 0..100] (area 10,000), B = [50..150, 50..150] (area 10,000), overlap = 50x50 (2,500)
    const a = [rectContour(0, 0, 100, 100)];
    const b = [rectContour(50, 50, 100, 100)];

    const united = booleanPathOp('unite', a, b);
    expect(united.length).toBe(1);
    expect(totalContoursArea(united)).toBeCloseTo(17_500, 1);

    const intersected = booleanPathOp('intersect', a, b);
    expect(intersected.length).toBe(1);
    expect(totalContoursArea(intersected)).toBeCloseTo(2_500, 1);

    const subtracted = booleanPathOp('subtract', a, b);
    expect(subtracted.length).toBe(1);
    expect(totalContoursArea(subtracted)).toBeCloseTo(7_500, 1);

    const excluded = booleanPathOp('exclude', a, b);
    expect(excluded.length).toBe(2);
    expect(totalContoursArea(excluded)).toBeCloseTo(15_000, 1);
  });

  it('handles inner holes, collinear/shared edges, and disjoint shapes deterministically', () => {
    // Inner hole: subtract [25..75, 25..75] (2,500) from [0..100, 0..100] (10,000) -> 2 contours, net area 7,500.
    const outer = [rectContour(0, 0, 100, 100)];
    const inner = [rectContour(25, 25, 50, 50)];
    const donut = booleanPathOp('subtract', outer, inner);
    expect(donut.length).toBe(2);
    expect(totalContoursArea(donut)).toBeCloseTo(7_500, 1);

    // Collinear/shared edge: [0..100, 0..100] + [100..200, 0..100] -> 1 single 200x100 rectangle!
    const left = [rectContour(0, 0, 100, 100)];
    const right = [rectContour(100, 0, 100, 100)];
    const merged = booleanPathOp('unite', left, right);
    expect(merged.length).toBe(1);
    expect(totalContoursArea(merged)).toBeCloseTo(20_000, 1);

    // Disjoint shapes
    const far = [rectContour(300, 0, 100, 100)];
    expect(booleanPathOp('unite', left, far).length).toBe(2);
    expect(booleanPathOp('intersect', left, far)).toEqual([]);
    expect(totalContoursArea(booleanPathOp('subtract', left, far))).toBeCloseTo(10_000, 1);
  });

  it('combines overlapping cubic circles and produces core-valid path elements within segment limits', () => {
    const c1 = [circleContour(100, 100, 60)];
    const c2 = [circleContour(150, 100, 60)];
    const united = booleanPathOp('unite', c1, c2);
    expect(united.length).toBe(1);
    expect(united[0].segments.length).toBeLessThanOrEqual(128);
    expect(united[0].closed).toBe(true);

    // Verify result passes CanvasEngine built-in 'path' element validation cleanly!
    const engine = new CanvasEngine('boolean-validation-test');
    engine.transaction('Create combined path', (tx) => {
      tx.create('path', {
        id: 'combined-1',
        contours: united,
        fill: '#3B82F6',
        fillRule: 'evenodd',
      });
    });
    expect(engine.scene.elements['combined-1']?.status).toBe('ready');

    // Fold 3 overlapping rectangles with booleanCombineContourSets
    const sets = [
      [rectContour(0, 0, 100, 100)],
      [rectContour(60, 0, 100, 100)],
      [rectContour(120, 0, 100, 100)],
    ];
    const combined3 = booleanCombineContourSets('unite', sets);
    expect(combined3.length).toBe(1);
    expect(totalContoursArea(combined3)).toBeCloseTo(22_000, 1);
  });

  it('splits compound contours cleanly with breakApartPathContours', () => {
    // 1. Two disjoint outer contours (one with a hole) -> preserves hole on its parent outer!
    const donut1 = booleanPathOp('subtract', [rectContour(0, 0, 100, 100)], [rectContour(25, 25, 50, 50)]);
    const box2 = rectContour(200, 0, 80, 80);
    const brokenMixed = breakApartPathContours([...donut1, box2]);
    expect(brokenMixed.length).toBe(2);
    expect(brokenMixed.map((g) => g.length).sort()).toEqual([1, 2]);

    // 2. Single donut (1 outer + 1 hole) -> breaks apart into 2 individual contours!
    const brokenSingleDonut = breakApartPathContours(donut1);
    expect(brokenSingleDonut.length).toBe(2);
    expect(brokenSingleDonut.every((g) => g.length === 1)).toBe(true);
  });
});
