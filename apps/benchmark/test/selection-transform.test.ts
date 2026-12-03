import { expect, test } from 'vitest';
import { canProjectAffine, createSmartSnap, createSnapEdges, sampleTransformTransition, snapAxis, solveSmartSnap } from '@canvexa/core';
import {
  beginSelectionTransform, containsRect, mapSelectionPoint, MAX_SELECTION_SKEW, previewAffine, resolveSelectionTransform, selectionControls,
  selectionMatrix, selectionRect, selectionSkewHandles, solveSelectionTransform,
} from '@canvexa/react-native/interaction';

test('box selection normalizes both drag directions and requires full containment', () => {
  const bounds = selectionRect([80, 65], [10, 20]);
  expect(bounds).toStrictEqual([10, 20, 70, 45]);
  expect(containsRect(bounds, [16, 22, 50, 40])).toBe(true);
  expect(containsRect(bounds, [16, 22, 50, 50])).toBe(false);
});

test('transform transition samples a non-singular matrix through a half turn', () => {
  const target = { rotation: Math.PI, translation: [50, 20], scale: [4, 0.25] } as const;
  expect(sampleTransformTransition(target, 0)).toEqual([1, 0, 0, 1, 0, 0]);
  const halfway = sampleTransformTransition(target, 0.5);
  if (!halfway) throw Error('Missing transition sample');
  expect(halfway[1]).toBeCloseTo(2);
  expect(halfway[2]).toBeCloseTo(-0.5);
  expect(halfway.slice(4)).toEqual([25, 10]);
  expect(halfway[0] * halfway[3] - halfway[1] * halfway[2]).toBeCloseTo(1);
  expect(sampleTransformTransition(target, 2)).toEqual(sampleTransformTransition(target, 1));
  expect(sampleTransformTransition({ ...target, scale: [1, -1] }, 0.5)).toBeNull();
  expect(sampleTransformTransition({ ...target, scale: [1_000_000, 0.1] }, 0.5)).toBeNull();
});

test('a transformed handle accepts screen-space input and keeps the captured pose until the pointer moves', () => {
  const bounds = [0, 0, 100, 60] as const;
  const { center, rotate, corners } = selectionControls(bounds, 2);
  const base = previewAffine([0, 2, -0.5, 0, 150, 20], center);
  const worldHandle = mapSelectionPoint(base.matrix, rotate);
  expect(beginSelectionTransform(bounds, [worldHandle[0] + 5.5, worldHandle[1]], 2, base)?.kind).toBe('rotate');
  const start = mapSelectionPoint(base.matrix, corners[2]);
  const gesture = beginSelectionTransform(bounds, start, 2, base);
  if (gesture?.kind !== 'resize') throw Error('Missing visible resize handle');
  const stationary = resolveSelectionTransform(gesture, start, bounds, 2, undefined, base);
  expect(stationary.matrix).toEqual(base.matrix);
  const result = resolveSelectionTransform(gesture, [start[0] - 10, start[1] + 9], bounds, 2,
    { edges: createSnapEdges([[start[0] - 12, start[1] + 10, 20, 20]]) }, base);
  const preview = previewAffine(result.matrix, result.pivot);
  expect(mapSelectionPoint(preview.matrix, corners[0])).toEqual(mapSelectionPoint(base.matrix, corners[0]));
  const corner = mapSelectionPoint(preview.matrix, corners[2]);
  expect(corner[0]).toBeCloseTo(start[0] - 12);
  expect(corner[1]).toBeCloseTo(start[1] + 10);
  expect(result.guides).toEqual([start[0] - 12, start[1] + 10]);
});

test('resize keeps the opposite corner fixed and can cross one axis without a singular preview', () => {
  const gesture = beginSelectionTransform([10, 10, 80, 50], [90, 60], 2);
  if (!gesture || gesture.kind !== 'resize') throw Error('Missing resize control');
  const matrix = selectionMatrix(gesture, [-30, 110]);
  expect(matrix).toStrictEqual([-0.5, 0, 0, 2, 0, 0]);
  const preview = previewAffine(matrix, gesture.pivot);
  expect(mapSelectionPoint(preview.matrix, gesture.pivot)).toStrictEqual([10, 10]);
  expect(mapSelectionPoint(preview.matrix, [90, 60])).toStrictEqual([-30, 110]);
  expect(mapSelectionPoint(preview.inverse, [-30, 110])).toStrictEqual([90, 60]);
  expect(selectionMatrix(gesture, [10, 10])[0]).toBe(0.05);
});

test('the rotation grip and hit tolerance are in screen points', () => {
  const gesture = beginSelectionTransform([10, 10, 80, 50], [50, -4], 2);
  if (!gesture || gesture.kind !== 'rotate') throw Error('Missing rotation control');
  const matrix = selectionMatrix(gesture, [89, 35]);
  const preview = previewAffine(matrix, gesture.pivot);
  const point = mapSelectionPoint(preview.matrix, [50, -4]);
  expect(point[0]).toBeCloseTo(89);
  expect(point[1]).toBeCloseTo(35);
  expect(beginSelectionTransform([10, 10, 80, 50], [-40, -40], 2)).toBeNull();
});

test('skew grips follow either axis and hold the entire opposite edge fixed', () => {
  const bounds = [10, 20, 100, 60] as const;
  const [top, , left] = selectionSkewHandles(bounds);
  for (const [grip, pointer, fixed, expected] of [
    [top, [84, 35], [[10, 80], [110, 80]], [84, 20]],
    [left, [20, 75], [[110, 20], [110, 80]], [10, 75]],
  ] as const) {
    const gesture = beginSelectionTransform(bounds, grip.handle, 2, undefined, 'skew');
    if (!gesture || gesture.kind !== 'skew') throw new Error('Expected a skew grip');
    const affine = previewAffine(selectionMatrix(gesture, pointer), gesture.pivot);
    expect(mapSelectionPoint(affine.matrix, grip.handle)).toEqual(expected);
    for (const point of fixed) expect(mapSelectionPoint(affine.matrix, point)).toEqual(point);
    expect(affine.matrix[0] * affine.matrix[3] - affine.matrix[1] * affine.matrix[2]).toBe(1);
    expect(canProjectAffine(affine.matrix)).toBe(true);
  }
  const gesture = beginSelectionTransform(bounds, top.handle, 2, undefined, 'skew')!;
  expect(selectionMatrix(gesture, [1_000, 20])[2]).toBe(-MAX_SELECTION_SKEW);
  expect(beginSelectionTransform(bounds, [top.handle[0], top.handle[1] - 7], 2, undefined, 'skew')).toBeNull();
  expect(selectionSkewHandles([10, 20, 0, 80])).toEqual([]);
});

test('skew snaps only the moving axis, including in a rotated installed pose', () => {
  const bounds = [10, 20, 100, 60] as const;
  const [top] = selectionSkewHandles(bounds);
  const gesture = beginSelectionTransform(bounds, top.handle, 1, undefined, 'skew')!;
  const settings = { edges: createSnapEdges([[83, 3, 17, 8]]) };
  const result = resolveSelectionTransform(gesture, [81, 200], bounds, 1, settings);
  expect(result.guides).toEqual([83, null]);
  expect(mapSelectionPoint(previewAffine(result.matrix, result.pivot).matrix, top.handle)[0]).toBeCloseTo(83);

  const base = previewAffine([0, 1, -1, 0, 0, 0], [60, 50]);
  const start = mapSelectionPoint(base.matrix, top.handle);
  const rotatedGesture = beginSelectionTransform(bounds, start, 1, base, 'skew')!;
  const rotated = resolveSelectionTransform(rotatedGesture, [start[0] - 5, start[1] + 21], bounds, 1,
    { edges: createSnapEdges([[10, start[1] + 23, 10, 12]]) }, base);
  expect(rotated.guides).toEqual([null, start[1] + 23]);
  expect(mapSelectionPoint(rotated.matrix, top.handle)[1]).toBeCloseTo(start[1] + 23);
  expect(mapSelectionPoint(rotated.matrix, top.pivot)).toEqual(mapSelectionPoint(base.matrix, top.pivot));
});

test('snap indexes deduplicate edges and choose the closest within a fixed screen tolerance', () => {
  const edges = createSnapEdges([[96, 40, 16, 16], [112, 40, 16, 16]]);
  expect(edges).toStrictEqual({ x: [96, 112, 128], y: [40, 56] });
  expect(snapAxis([103], edges.x, 0.5)).toStrictEqual({ position: 96, correction: -7 });
  expect(snapAxis([103], edges.x, 1)).toBeNull();
  expect(snapAxis([109], edges.x, 2)).toStrictEqual({ position: 112, correction: 3 });
  expect(snapAxis([110.5], edges.x, 2, 11)).toStrictEqual({ position: 110, correction: -0.5 });
  expect(snapAxis([113], edges.x, 2, 19)).toStrictEqual({ position: 112, correction: -1 });
  expect(snapAxis([-31], [], 2, 16)).toStrictEqual({ position: -32, correction: -1 });
  expect(snapAxis([32], edges.x, 0, 16)).toBeNull();
});

test('move snaps either box edge while preserving an unsnapped axis', () => {
  const bounds = [10, 10, 80, 50] as const;
  const gesture = beginSelectionTransform(bounds, [52, 34], 2);
  if (!gesture || gesture.kind !== 'move') throw Error('Missing move gesture');
  const settings = { edges: createSnapEdges([[120, 100, 20, 20]]) };
  expect(solveSelectionTransform(gesture, [80, 51], bounds, 2, settings)).toStrictEqual({
    matrix: [1, 0, 0, 1, 30, 17], guides: [120, null],
  });
  expect(solveSelectionTransform(gesture, [52, 34], bounds, 2, settings).matrix).toStrictEqual([1, 0, 0, 1, 0, 0]);
});

test('resize snaps the moving corner and keeps the opposite corner fixed', () => {
  const bounds = [10, 10, 80, 50] as const;
  const gesture = beginSelectionTransform(bounds, [91, 61], 2);
  if (!gesture || gesture.kind !== 'resize') throw Error('Missing resize gesture');
  const result = solveSelectionTransform(gesture, [98, 81], bounds, 2,
    { edges: createSnapEdges([[100, 100, 20, 20]]), gridSpacing: 16 });
  const preview = previewAffine(result.matrix, gesture.pivot);
  expect(mapSelectionPoint(preview.matrix, [10, 10])).toStrictEqual([10, 10]);
  const [x, y] = mapSelectionPoint(preview.matrix, [90, 60]);
  expect(x).toBeCloseTo(96);
  expect(y).toBeCloseTo(80);
  expect(result.guides).toStrictEqual([96, 80]);
  const singularTarget = solveSelectionTransform(gesture, [11, 85], bounds, 2,
    { edges: createSnapEdges([[10, 100, 20, 20]]) });
  expect(singularTarget.matrix[0]).toBe(0.05);
  expect(singularTarget.guides).toBeUndefined();
});

test('moving a selection uses a finite center guide at fixed screen tolerance', () => {
  const bounds = [326, 416, 64, 49] as const;
  const gesture = { kind: 'move', start: [358, 440], pivot: [358, 440] } as const;
  const settings = createSmartSnap([[400, 481, 120, 54]]);
  const near = solveSelectionTransform(gesture, [464, 440], bounds, 1, settings);
  expect(near.matrix).toStrictEqual([1, 0, 0, 1, 102, 0]);
  expect(near.guides).toBeUndefined();
  expect(near.guideSegments).toStrictEqual([{ kind: 'alignment', start: [460, 416], end: [460, 535] }]);
  expect(solveSelectionTransform(gesture, [464, 440], bounds, 2, settings).matrix[4]).toBe(106);
});

test('equal-gap preview measures visible neighbors and draws two equal intervals even from a captured affine pose', () => {
  const settings = createSmartSnap([[90, 298, 58, 92], [454, 294, 70, 108]]);
  const target = [266, 323, 62, 50] as const;
  const snap = solveSmartSnap(target, 1, settings);
  expect(snap.correction).toStrictEqual([4, 0]);
  expect(snap.guideSegments?.filter(({ kind }) => kind === 'spacing').map(({ start, end }) => [start[0], end[0]]))
    .toEqual([[148, 270], [332, 454]]);
  expect(solveSmartSnap([266, 170, 62, 50], 1, settings).guideSegments).toBeUndefined();
  const bounds = [225, 323, 62, 50] as const;
  const start = [256, 348] as const;
  const gesture = { kind: 'move', start, pivot: start } as const;
  const base = previewAffine([1, 0, 0, 1, 20, 0], [0, 0]);
  const result = resolveSelectionTransform(gesture, [297, 348], bounds, 1, settings, base);
  expect(result.matrix).toStrictEqual([1, 0, 0, 1, 45, 0]);
  expect(result.guideSegments).toStrictEqual(snap.guideSegments);
});
