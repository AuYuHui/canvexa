import { expect, test } from 'vitest';
import { beginCameraInertia, boundCamera, CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM, CanvasEngine, cameraPinch,
  cameraOverviewCenter, cameraOverviewMap, cameraOverviewViewport, cameraRulerTicks, cameraScrollCenter, cameraScrollRange, centerCameraAt,
  fitCameraToBounds, getSceneBounds, interpolateCamera, prepareCameraOverview, prepareCameraTimeline, sampleCameraInertia, sampleCameraTimeline,
  screenToWorld } from '@canvexa/core';

test('fit preserves the world center and pads the constraining viewport axis', () => {
  const fit = fitCameraToBounds([-45, 100, 120, 40], [360, 260], 24);
  expect(fit.zoom).toBeCloseTo(2.6);
  expect(screenToWorld(fit, [180, 130])).toStrictEqual([15, 120]);
  expect(screenToWorld(fit, [24, 130])[0]).toBeCloseTo(-45);
  expect(screenToWorld(fit, [336, 130])[0]).toBeCloseTo(75);
});

test('point and very large scene fits use the declared zoom limits', () => {
  const near = fitCameraToBounds([800_000, -800_000, 0, 0], [360, 240]);
  expect(near.zoom).toBe(CAMERA_MAX_ZOOM);
  expect(screenToWorld(near, [180, 120])).toStrictEqual([800_000, -800_000]);
  const far = fitCameraToBounds([-1_000_000, -1000, 2_000_000, 2000], [360, 240]);
  expect(far.zoom).toBe(CAMERA_MIN_ZOOM);
  expect(screenToWorld(far, [180, 120])).toStrictEqual([0, 0]);
  expect(() => fitCameraToBounds([0, 0, 0, 0], [48, 300], 24)).toThrow('Invalid camera');
  expect(() => fitCameraToBounds([NaN, 0, 0, 0], [300, 200])).toThrow('Invalid camera');
});

test('fits read the projected scene, include requested descendants and omit fully clipped or transparent geometry', () => {
  const engine = new CanvasEngine('fit');
  expect(getSceneBounds(engine.scene)).toBeNull();
  engine.transaction('Fixture', (tx) => {
    tx.create({ id: 'group', type: 'group', transform: { matrix: [1, 0, 0, 1, 100, 20] } });
    tx.create({ id: 'frame', type: 'frame', parentId: 'group', props: { width: 50, height: 40 } });
    tx.create({ id: 'part', type: 'rect', parentId: 'frame', props: { width: 30, height: 20, fill: '#334455' },
      transform: { matrix: [1, 0, 0, 1, 35, 10] } });
    tx.create({ id: 'clipped', type: 'rect', parentId: 'frame', props: { width: 20, height: 20, fill: '#334455' },
      transform: { matrix: [1, 0, 0, 1, 900, 0] } });
    tx.create({ id: 'transparent', type: 'rect', props: { width: 20, height: 20, fill: '#334455', opacity: 0 },
      transform: { matrix: [1, 0, 0, 1, 5_000, 0] } });
    tx.create({ id: 'outer', type: 'rect', props: { width: 20, height: 10, fill: '#334455' },
      transform: { matrix: [1, 0, 0, 1, -50, -30] } });
  });
  const before = engine.document;
  expect(getSceneBounds(engine.scene, ['part'])).toStrictEqual([135, 30, 15, 20]);
  expect(getSceneBounds(engine.scene, ['group'])).toStrictEqual([135, 30, 15, 20]);
  expect(getSceneBounds(engine.scene, ['clipped', 'transparent', 'missing'])).toBeNull();
  expect(getSceneBounds(engine.scene, ['part', 'outer'])).toStrictEqual([-50, -30, 200, 80]);
  expect(getSceneBounds(engine.scene)).toStrictEqual([-50, -30, 200, 80]);
  expect(engine.document).toBe(before);
});

test('pinch preserves the world focus as both touch centroid and scale change', () => {
  const start = { x: 20, y: -10, zoom: 2 };
  const before = [125, 70], after = [151, 115], viewport = [400, 350];
  const next = cameraPinch(start, before, after, 1.4, viewport);
  expect(screenToWorld(next, after)).toStrictEqual(screenToWorld(start, before));
  const atMaximum = cameraPinch(start, before, after, 500, viewport);
  expect(atMaximum.zoom).toBe(CAMERA_MAX_ZOOM);
  expect(screenToWorld(atMaximum, after)).toStrictEqual(screenToWorld(start, before));
  expect(cameraPinch(start, before, after, NaN, viewport)).toBe(start);
});

test('inertia depends on elapsed time, preserves zoom, and stops at the world boundary', () => {
  const viewport = [400, 350], start = { x: 0, y: 0, zoom: 1 };
  expect(beginCameraInertia(start, [8, -6])).toBeNull();
  expect(beginCameraInertia(start, [Infinity, 0])).toBeNull();
  const motion = beginCameraInertia(start, [1200, -600]);
  const first = sampleCameraInertia(motion, 80, viewport);
  const second = sampleCameraInertia(motion, 160, viewport);
  expect(first.x).toBeGreaterThan(0);
  expect(second.x - first.x).toBeLessThan(first.x);
  expect(second.y).toBeCloseTo(-second.x / 2);
  expect(second.zoom).toBe(start.zoom);
  expect(sampleCameraInertia(motion, 10000, viewport)).toStrictEqual(sampleCameraInertia(motion, motion.durationMs, viewport));
  const edge = { x: 1_000_190, y: 0, zoom: 1 };
  const bounded = sampleCameraInertia(beginCameraInertia(edge, [4000, 300]), 120, viewport);
  expect(screenToWorld(bounded, [200, 175])[0]).toBe(-1_000_000);
  expect(bounded.y).toBeGreaterThan(0);
  expect(() => boundCamera({ ...edge, x: Infinity }, viewport)).toThrow('Invalid camera');
});

test('camera transitions use geometric zoom, exact endpoints, and the currently sampled takeover pose', () => {
  const viewport = [400, 340], center = [200, 170];
  const from = { x: 120, y: 70, zoom: 1 }, to = { x: -1320, y: -1030, zoom: 4 };
  expect(interpolateCamera(from, to, 0, viewport)).toBe(from);
  const middle = interpolateCamera(from, to, 0.5, viewport);
  expect(middle.zoom).toBe(2);
  expect(screenToWorld(middle, center)).toStrictEqual([230, 200]);
  expect(interpolateCamera(from, to, 1, viewport)).toBe(to);
  const takeover = beginCameraInertia(middle, [800, 0]);
  expect(sampleCameraInertia(takeover, 0, viewport)).toStrictEqual(middle);
  expect(sampleCameraInertia(takeover, 100, viewport).zoom).toBe(middle.zoom);
});

test('overview is bounded and maps its viewport outline and gestures in the same world coordinates', () => {
  const engine = new CanvasEngine('overview');
  expect(prepareCameraOverview(engine.scene)).toBeNull();
  engine.transaction('Create overview content', (tx) => {
    for (let i = 0; i < 120; i++) tx.create({ id: `tile-${i}`, type: 'rect', transform: { matrix: [1, 0, 0, 1, i * 2, 5] },
      props: { width: 2, height: 80, fill: '#5875ab' } });
    tx.create({ id: 'group', type: 'group', collapsed: true });
    tx.create({ id: 'hidden', type: 'rect', parentId: 'group', transform: { matrix: [1, 0, 0, 1, 5000, 20] } });
  });
  const overview = prepareCameraOverview(engine.scene);
  expect(overview.bounds).toStrictEqual([0, 5, 240, 80]);
  expect(overview.items).toHaveLength(96);
  expect(engine.document.documentRevision).toBe(1);
  const mapSize = [120, 80], viewport = [160, 100];
  expect(cameraOverviewMap(overview.bounds, mapSize)).toStrictEqual({ x: 0, y: 20, width: 120, height: 40, scale: 0.5 });
  const center = cameraOverviewCenter(overview.bounds, mapSize, [60, 40]);
  expect(center).toStrictEqual([120, 45]);
  const pose = centerCameraAt({ x: 0, y: 0, zoom: 2 }, viewport, center);
  expect(cameraOverviewViewport(pose, viewport, overview.bounds, mapSize)).toStrictEqual([40, 27.5, 40, 25]);
  const outside = centerCameraAt(pose, viewport, [1_000_000, 100_000]);
  expect(cameraOverviewViewport(outside, viewport, overview.bounds, mapSize)).toStrictEqual([117, 57, 3, 3]);
});

test('scrolling preserves zoom and the other axis, even when returning from outside the document', () => {
  const viewport = [200, 140], world = [0, 0, 500, 400];
  const pose = centerCameraAt({ x: 0, y: 0, zoom: 2 }, viewport, [850, 160]);
  const range = cameraScrollRange(pose, viewport, world, 0, 180);
  expect(range.start).toBe(50);
  expect(range.end).toBe(850);
  expect(cameraScrollCenter(range, range.offset)).toBe(850);
  const left = cameraScrollCenter(range, -30);
  const result = centerCameraAt(pose, viewport, [left, null]);
  expect(result.y).toBe(pose.y);
  expect(result.zoom).toBe(pose.zoom);
  expect(screenToWorld(result, [100, 70])).toEqual([50, 160]);
  expect(cameraScrollCenter(range, 220)).toBe(850);
});

test('rulers keep world labels aligned with ticks at extreme supported zoom and origin', () => {
  const viewport = [420, 340];
  for (const zoom of [1 / 64, 1, 3.37, 32]) {
    const pose = centerCameraAt({ x: 0, y: 0, zoom }, viewport, [-999_993.25, 999_991.75]);
    for (const axis of [0, 1]) {
      const ticks = cameraRulerTicks(pose, viewport[axis], axis);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThan(16);
      for (const { position, label } of ticks) {
        expect(position).toBeCloseTo(Number(label) * zoom + (axis === 0 ? pose.x : pose.y), 6);
      }
    }
  }
  for (const { position, label } of cameraRulerTicks({ x: 67_400, y: 0, zoom: 3.37 }, 420, 0)) {
    expect(position).toBeCloseTo(Number(label) * 3.37 + 67_400, 6);
  }
});

test('camera tour interpolates from a captured pose, holds exact cues, and supports absolute seek', () => {
  const viewport = [400, 300], start = { x: 80, y: 50, zoom: 1 };
  const firstCue = { center: [400, 300], zoom: 4, durationMs: 1000, holdMs: 200, easing: 'linear' };
  const timeline = prepareCameraTimeline([firstCue, { center: [-70, 500], zoom: 2, durationMs: 800 }]);
  expect(timeline.durationMs).toBe(2000);
  expect(sampleCameraTimeline(timeline, start, 0, viewport)).toBe(start);
  const middle = sampleCameraTimeline(timeline, start, 500, viewport);
  expect(middle.zoom).toBe(2);
  expect(screenToWorld(middle, [200, 150])).toEqual([260, 200]);
  const cueEnd = { x: -1400, y: -1050, zoom: 4 };
  for (const t of [1000, 1090, 1200]) expect(sampleCameraTimeline(timeline, start, t, viewport)).toEqual(cueEnd);
  expect(screenToWorld(sampleCameraTimeline(timeline, start, 2001, viewport), [200, 150])).toEqual([-70, 500]);
  expect(sampleCameraTimeline(timeline, middle, 0, viewport)).toBe(middle);
  expect(() => prepareCameraTimeline([{ ...firstCue, zoom: 33 }])).toThrow(/zoom/);
  expect(() => prepareCameraTimeline([{ ...firstCue, durationMs: 60001 }])).toThrow(/duration/);
  expect(() => sampleCameraTimeline(timeline, start, 1000, [0, 300])).toThrow(/viewport/);
});
