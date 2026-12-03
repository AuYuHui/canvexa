import type { SceneStamp } from '@canvexa/core';
import { expect, test } from 'vitest';
import { drawableWasPresented, matchesMarker, type DrawableSample } from '../src/probes/drawable-presentation';

const stamp: SceneStamp = {
  documentId: 'probe-test', documentGeneration: 2, documentRevision: 2,
  sceneRevision: 3, registryRevision: 1, metricsRevision: 0,
};
const sample: DrawableSample = {
  requestId: 11, documentGeneration: 2, sceneRevision: 3, drawableId: 8, surfaceGeneration: 1,
  gpuGeneration: 1, acquiredTime: 100.5, presentedTime: 100.53, presentationCallback: true, readbackMs: 2,
};

test('the marker must identify the requested recording and target scene', () => {
  expect(matchesMarker(sample, 11, stamp)).toBe(true);
  expect(matchesMarker(sample, 12, stamp)).toBe(false);
  expect(matchesMarker({ ...sample, sceneRevision: 2 }, 11, stamp)).toBe(false);
  expect(matchesMarker({ ...sample, documentGeneration: 1 }, 11, stamp)).toBe(false);
});

test('retirement requires a drawable presentation callback on a configured surface and GPU', () => {
  expect(drawableWasPresented(sample)).toBe(true);
  expect(drawableWasPresented({ ...sample, presentationCallback: false })).toBe(false);
  expect(drawableWasPresented({ ...sample, presentedTime: 0 })).toBe(false);
  expect(drawableWasPresented({ ...sample, presentedTime: 100.4 })).toBe(false);
  expect(drawableWasPresented({ ...sample, presentedTime: Infinity })).toBe(false);
  expect(drawableWasPresented({ ...sample, surfaceGeneration: 0 })).toBe(false);
  expect(drawableWasPresented({ ...sample, gpuGeneration: 0 })).toBe(false);
});
