import { expect, it } from 'vitest';
import { CanvasPass, canvasDirtyPasses, drawCanvasPasses, scheduleCanvasFrame } from '../dist/render-scheduler.js';
import { sampleCanvasResources } from '../dist/canvas-resource-sample.js';

const stamp = { documentId: 'scene', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0 };
const frame = {
  width: 400, height: 300, pixelRatio: 2, camera: { x: 0, y: 0, zoom: 1 },
  background: ['#123456'], content: [1], interaction: [0],
  source: { stamp, revision: 1, imageRevision: 1 },
};

it('invalidates independent passes while preserving full-frame composition order', () => {
  expect(canvasDirtyPasses(frame, { ...frame, background: ['#654321'] })).toBe(CanvasPass.Background);
  expect(canvasDirtyPasses(frame, { ...frame, source: { ...frame.source, revision: 2 } })).toBe(CanvasPass.Interaction);
  expect(canvasDirtyPasses(frame, { ...frame, source: { ...frame.source, revision: 2, moving: true } }))
    .toBe(CanvasPass.Content | CanvasPass.Interaction);
  expect(canvasDirtyPasses(frame, { ...frame, width: 401 })).toBe(7);
  expect(canvasDirtyPasses(frame, { ...frame, source: { ...frame.source, stamp: { ...stamp, documentGeneration: 2 } } }))
    .toBe(CanvasPass.Content | CanvasPass.Interaction);
  const calls = [];
  expect(drawCanvasPasses(calls, (c) => c.push('background'), (c) => c.push('content'), (c) => c.push('interaction'))).toBe(2);
  expect(calls).toEqual(['background', 'content', 'interaction']);
});

it('keeps the last submitted frame when new input hits either queue threshold', () => {
  const latest = { ...frame, camera: { x: 20, y: 0, zoom: 1 } };
  expect(scheduleCanvasFrame(frame, frame, 2)).toBe('idle');
  expect(scheduleCanvasFrame(frame, latest, 1, true)).toBe('held');
  expect(scheduleCanvasFrame(frame, latest, 2)).toBe('backpressure');
  expect(scheduleCanvasFrame(frame, latest, 1, false, false, 1)).toBe('backpressure');
  expect(scheduleCanvasFrame(frame, latest, 1)).toBe('record');
  expect(scheduleCanvasFrame(latest, latest, 0)).toBe('idle');
});

it('starts a new surface observation when dimensions change and retains the resource peak', () => {
  const first = sampleCanvasResources(null, 3, 100, 100, 0, 2, 100, {
    residentBytes: 200, reservedRasterBytes: 20, encoded: { reservedBytes: 30 },
  }, undefined, true);
  expect(first).toMatchObject({ surfaceGeneration: 1, peakNativePending: 2, peakAccountedBytes: 350, backpressureFrames: 1 });
  const resized = sampleCanvasResources(first, 3, 200, 100, 500, 0, 0, undefined, undefined, false);
  expect(resized).toMatchObject({ surfaceGeneration: 2, peakNativePending: 0, peakAccountedBytes: 350, backpressureFrames: 1 });
});
