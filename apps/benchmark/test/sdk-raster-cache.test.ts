import type { CameraPose, Rect } from '@canvexa/core';
import type { SdkRenderFrame, SdkScene } from '@canvexa/react-native';
import { expect, test, vi } from 'vitest';
import { advanceCanvasRasterCache, CANVAS_RASTER_LIMITS, canvasRasterPlacement, collectCanvasRasterJobs, emptyCanvasRasterState,
  type CanvasRasterEntry, type CanvasRasterJob, type CanvasRasterState } from '../../../packages/react-native/dist/sdk-raster-plan.js';

type Node = SdkScene['nodes'][number];
const viewport: Rect = [0, 0, 640, 480];
const initialCamera: CameraPose = { x: 0, y: 0, zoom: 1 };
const stamp = { documentId: 'raster', documentGeneration: 1, documentRevision: 1, registryRevision: 1, metricsRevision: 0, sceneRevision: 1 };

function node(id: string, x: number, overrides: Partial<Node> = {}): Node {
  return { id, elementGeneration: 1, group: false, parentIndex: -1, matrix: [1, 0, 0, 1, x, 0], bounds: [0, 0, 124, 88],
    rasterSource: { key: id, bounds: [0, 0, 124, 88] }, worldBounds: [x, 0, 124, 88], cullBounds: null, clipChain: [], clip: null, opacity: 1,
    picture: {} as NonNullable<Node['picture']>, imageParts: null, shape: null, ports: [], connection: null, connectionIndices: [], guard: null,
    textEditable: false, ...overrides };
}

function frame(nodes: readonly Node[], overrides?: Partial<SdkRenderFrame>): SdkRenderFrame {
  return { scene: { stamp, nodes, rasterNodes: nodes.map((_, i) => i), reconnectPorts: [], hasVisualRegions: false }, moved: [], movedIndices: [],
    delta: [0, 0], dragActive: false, selectedConnection: null, reconnect: null, revision: 1, zoom: 1, ...overrides };
}

function imageFor({ pictures: _pictures, opacity: _opacity, ...job }: CanvasRasterJob): CanvasRasterEntry {
  return { ...job, image: { dispose: vi.fn() } as unknown as CanvasRasterEntry['image'] };
}

test('computes padded 1:1 device-pixel mappings and falls back for incompatible transforms', () => {
  const item = node('cache', 8);
  const placement = canvasRasterPlacement(item.rasterSource!, item.matrix, initialCamera, 2.625);
  expect(placement).toMatchObject({ width: 330, height: 235, bytes: 310200, scale: [2.625, 2.625] });
  expect(canvasRasterPlacement(item.rasterSource!, item.matrix, { ...initialCamera, x: 16 }, 2.625)?.key).toBe(placement?.key);
  expect(canvasRasterPlacement(item.rasterSource!, item.matrix, { ...initialCamera, x: 0.5 }, 2.625)).toBeNull();
  expect(canvasRasterPlacement(item.rasterSource!, [1, 0.2, 0, 1, 8, 0], initialCamera, 2.625)).toBeNull();
  expect(canvasRasterPlacement(item.rasterSource!, [-1, 0, 0, 1, 8, 0], initialCamera, 2.625)).toBeNull();
  expect(canvasRasterPlacement(item.rasterSource!, item.matrix, initialCamera, 6)).toBeNull();
});

test('retains original Picture drawing for oversized, offscreen, and moving units and caps visible jobs by bytes', () => {
  const nodes = [node('offscreen', 700), node('moving', 0), node('large', 24, { rasterSource: { key: 'large', bounds: [0, 0, 1024, 1024] } }),
    node('first', 168), node('second', 344)];
  const view = frame(nodes, { moved: [false, true] });
  const jobs = collectCanvasRasterJobs(view, initialCamera, viewport, 3, 410000);
  expect(jobs.map(({ key }) => key)).toEqual(['first/3/3']);
  expect(collectCanvasRasterJobs({ ...view, contentOnly: true }, initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes)).toEqual([]);
  expect(collectCanvasRasterJobs(view, initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes).map(({ key }) => key)).toEqual(['first/3/3', 'second/3/3']);
});

test('waits for settled input and drained Graphite ownership, then reuses on a pure pan', () => {
  const view = frame([node('card', 8)]);
  const advance = (state: CanvasRasterState, now: number, camera = initialCamera, drained = true) =>
    advanceCanvasRasterCache(state, null, view, camera, viewport, 3, CANVAS_RASTER_LIMITS.bytes, now, drained);
  const setup = advance(emptyCanvasRasterState, 0).state;
  expect(advance(setup, 149).build).toBeUndefined();
  expect(advance(setup, 150, initialCamera, false).build).toBeUndefined();
  const pending = advance(setup, 150);
  const first = imageFor(pending.build![0]);
  const reply = { id: pending.state.serial, entries: [first], elapsedMs: 1.3 };
  const held = advanceCanvasRasterCache(pending.state, reply, view, initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes, 160, false);
  expect(held.state).toBe(pending.state);
  expect(held.consume).toBeUndefined();
  const ready = advanceCanvasRasterCache(pending.state, reply, view, initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes, 160, true);
  expect(ready.report).toMatchObject({ ready: 1, built: 1, reused: 0, bytes: first.bytes });
  const panned = { ...initialCamera, x: 16 };
  const panning = advance(ready.state, 170, panned).state;
  const settled = advance(panning, 320, panned);
  expect(settled.build).toBeUndefined();
  expect(settled.state.revision).toBe(ready.state.revision);
  expect(settled.report).toMatchObject({ ready: 1, built: 0, reused: 1 });
  expect(first.image.dispose).not.toHaveBeenCalled();
});

test('retires changed scope only after drain and discards worker output for a stale request', () => {
  const view = frame([node('card', 8)]);
  const advance = (state: CanvasRasterState, now: number, next = view, budget = CANVAS_RASTER_LIMITS.bytes, drained = true) =>
    advanceCanvasRasterCache(state, null, next, initialCamera, viewport, 3, budget, now, drained);
  const setup = advance(emptyCanvasRasterState, 0).state;
  const pending = advance(setup, 150);
  const stale = imageFor(pending.build![0]);
  const request = { id: pending.state.serial, entries: [stale], elapsedMs: 5 };
  const changed = { ...view, scene: { ...view.scene, stamp: { ...stamp, documentGeneration: 2 } } };
  const staleResult = advanceCanvasRasterCache(pending.state, request, changed, initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes, 200, true);
  expect(staleResult.state.entries).toEqual({});
  expect(stale.image.dispose).toHaveBeenCalledTimes(1);
  const next = advance(staleResult.state, 351, changed);
  const image = imageFor(next.build![0]);
  const installed = advanceCanvasRasterCache(next.state, { id: next.state.serial, entries: [image], elapsedMs: 2 }, changed,
    initialCamera, viewport, 3, CANVAS_RASTER_LIMITS.bytes, 360, true);
  const shrinking = advance(installed.state, 370, changed, 4096, false);
  expect(shrinking.state.bytes).toBeGreaterThan(4096);
  expect(image.image.dispose).not.toHaveBeenCalled();
  const shrunk = advance(shrinking.state, 380, changed, 4096);
  expect(shrunk.state.bytes).toBe(0);
  expect(image.image.dispose).toHaveBeenCalledOnce();
  expect(advance(shrunk.state, 600, changed, 4096).build).toBeUndefined();
});
