import { sampleCameraTimeline } from '@canvexa/core';
import { expect, test } from 'vitest';

import { createVectorLoadEngine, prepareVectorLoadCamera } from '../src/fixtures/vector-load';

test.each([
  ['b02', 10_000, 1_000, 40],
  ['b06', 1_000, 100, 10],
] as const)('%s keeps its fixed visible density, connected edges, and replay duration', (mode, total, shapes, edges) => {
  const engine = createVectorLoadEngine(mode);
  const elements = Object.values(engine.scene.elements);
  const visibleShapes = elements.filter(({ connection, worldBounds }) => {
    if (connection || !worldBounds) return false;
    const [x, y, width, height] = worldBounds;
    return x >= 0 && y >= 0 && x + width <= 640 && y + height <= 560;
  });
  const connections = elements.filter(({ connection }) => connection);
  expect(elements).toHaveLength(total);
  expect(visibleShapes).toHaveLength(shapes);
  expect(connections).toHaveLength(edges);
  expect(connections.every(({ connection }) => connection?.anchors?.length === 2)).toBe(true);
  expect(engine.getConnections('tile-0', 'out')).toEqual(['edge-0']);

  const viewport = [320, 280] as const;
  const start = { x: 0, y: 0, zoom: 0.5 };
  const timeline = prepareVectorLoadCamera(viewport[0]);
  expect(timeline.durationMs).toBe(25_000);
  expect(sampleCameraTimeline(timeline, start, 5000, viewport)).toEqual({ x: -360, y: 0, zoom: 0.5 });
  expect(sampleCameraTimeline(timeline, start, 10_000, viewport).zoom).toBeGreaterThan(start.zoom);
  expect(sampleCameraTimeline(timeline, start, timeline.durationMs, viewport)).toEqual(start);
});
