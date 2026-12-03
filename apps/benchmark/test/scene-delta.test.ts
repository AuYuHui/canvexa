import type { Matrix2D, Rect, SceneStamp } from '@canvexa/core';
import type { SdkScene } from '@canvexa/react-native';
import { applyCanvasSceneDelta, buildViewIndex, CANVAS_SCENE_DELTA_LIMITS, canvasNodeTransformGuard, canvasSceneDeltaExpired,
  measureCanvasScenePayload, prepareCanvasSceneDelta, queryViewIndex } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

type Node = SdkScene['nodes'][number];

const picture = Object.freeze({ fixture: 'picture' }) as unknown as Node['picture'];
const firstStamp: SceneStamp = { documentId: 'delta', documentGeneration: 2, documentRevision: 5, sceneRevision: 8,
  registryRevision: 1, metricsRevision: 1 };
const nextStamp = { ...firstStamp, documentRevision: 6, sceneRevision: 9 };

function makeScene(stamp: SceneStamp, shift = 0): SdkScene {
  const nodes = [1 + shift, 300, 500, 700, 900, 1100].map((x, index): Node => {
    const id = 'node-' + index;
    const matrix: Matrix2D = [1, 0, 0, 1, x, 5];
    const cullBounds: Rect = [x, 5, 12, 8];
    return { id, elementGeneration: index + 1, group: false, parentIndex: -1, matrix, picture, imageParts: null,
      bounds: [0, 0, 12, 8], worldBounds: cullBounds, cullBounds, textEditable: false, clip: null, clipChain: [],
      opacity: 1, shape: null, connection: null, ports: [], connectionIndices: [], guard: { ...stamp, chain: [{ id,
        elementGeneration: index + 1, transform: { matrix }, geometryKey: 'same-bounds' }] } };
  });
  return { stamp, nodes, reconnectPorts: [], hasVisualRegions: false,
    viewIndex: buildViewIndex(nodes.map(({ cullBounds }, index) => ({ index, bounds: cullBounds }))) };
}

test('applies a sparse node and index replacement atomically while retaining unchanged preparation', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp, 160);
  const delta = prepareCanvasSceneDelta(base, next)!;
  expect(delta.nodes.map(([index]) => index)).toEqual([0]);
  expect(delta.cells).toEqual(expect.arrayContaining([['0,0', null], ['1,0', [0]]]));
  const applied = applyCanvasSceneDelta(base, delta)!;
  expect(applied.stamp).toEqual(next.stamp);
  expect(applied.nodes[0]).toBe(next.nodes[0]);
  expect(applied.nodes[1]).toBe(base.nodes[1]);
  expect(canvasNodeTransformGuard(applied, applied.nodes[1])?.documentRevision).toBe(6);
  expect(applied.viewIndex).toEqual(next.viewIndex);
  expect(queryViewIndex(applied.viewIndex!, [0, 0, 100, 100], [])).toEqual([]);
  expect(queryViewIndex(applied.viewIndex!, [150, 0, 60, 100], [])).toEqual([0]);
  expect(queryViewIndex(base.viewIndex!, [0, 0, 100, 100], [])).toEqual([0]);
});

test('requires the exact active baseline and a full snapshot for topology or version-domain changes', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp, 160);
  const delta = prepareCanvasSceneDelta(base, next)!;
  for (const stamp of [nextStamp, { ...firstStamp, metricsRevision: 2 }, { ...firstStamp, documentRevision: 4 },
    { ...firstStamp, registryRevision: 2 }, { ...firstStamp, documentId: 'other' }, { ...firstStamp, documentGeneration: 1 }]) {
    expect(applyCanvasSceneDelta({ ...base, stamp }, delta)).toBeNull();
  }
  expect(prepareCanvasSceneDelta(base, { ...next, nodes: [...next.nodes].reverse() })).toBeNull();
  expect(prepareCanvasSceneDelta(base, { ...next, stamp: { ...nextStamp, documentGeneration: 3 } })).toBeNull();
  expect(prepareCanvasSceneDelta(base, { ...next, nodes: next.nodes.map((node) => ({ ...node, locked: true })) })).toBeNull();
});

test('carries added, updated, and removed LOD recordings with the corresponding sparse publications', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp);
  const [first, ...rest] = next.nodes;
  const lod = [{ enterBelowDp: 40, exitAboveDp: 56, picture: picture! }];
  const detailed = { ...next, nodes: [{ ...first, lod }, ...rest], lodNodes: [0] };
  const add = prepareCanvasSceneDelta(base, detailed)!;
  expect(add.nodes.map(([index]) => index)).toEqual([0]);
  expect(applyCanvasSceneDelta(base, add)?.lodNodes).toEqual([0]);
  const changedStamp = { ...nextStamp, sceneRevision: 10 };
  const resized = { ...detailed, stamp: changedStamp, nodes: [{ ...first, lod: [{ ...lod[0], exitAboveDp: 58 }] }, ...rest] };
  expect(prepareCanvasSceneDelta(detailed, resized)?.nodes.map(([index]) => index)).toEqual([0]);
  const removed = makeScene({ ...nextStamp, sceneRevision: 11 });
  const remove = prepareCanvasSceneDelta(resized, removed)!;
  expect(applyCanvasSceneDelta(resized, remove)?.lodNodes).toBeUndefined();
});

test('publishes the raster candidate and its source identity with each sparse geometry update', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp);
  const [first, ...rest] = next.nodes;
  const bounds: Rect = [0, 0, 12, 8];
  const raster = { ...next, nodes: [{ ...first, rasterSource: { key: 'current-paint', bounds } }, ...rest], rasterNodes: [0] };
  const add = prepareCanvasSceneDelta(base, raster)!;
  expect(add.nodes.map(([index]) => index)).toEqual([0]);
  const applied = applyCanvasSceneDelta(base, add)!;
  expect(applied.rasterNodes).toEqual([0]);
  expect(applied.nodes[0].rasterSource?.key).toBe('current-paint');
  const removed = makeScene({ ...nextStamp, sceneRevision: nextStamp.sceneRevision + 1 });
  const remove = prepareCanvasSceneDelta(applied, removed)!;
  expect(applyCanvasSceneDelta(applied, remove)?.nodes[0].rasterSource).toBeUndefined();
  expect(applyCanvasSceneDelta(applied, remove)?.rasterNodes).toBeUndefined();
});

test('recognizes guard pivot and lock changes for visually unchanged nodes', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp);
  const [first, second, ...rest] = next.nodes;
  const baseGuard = first.guard!;
  const entry = baseGuard.chain[0];
  const guard = { ...baseGuard, chain: [{ ...entry, transform: { ...entry.transform, pivot: [4, 5] as const } }] };
  const modified = { ...next, nodes: [{ ...first, guard }, { ...second, locked: true as const, guard: null }, ...rest] };
  const delta = prepareCanvasSceneDelta(base, modified)!;
  const applied = applyCanvasSceneDelta(base, delta)!;
  expect(delta.nodes.map(([index]) => index)).toEqual([0, 1]);
  expect(canvasNodeTransformGuard(applied, applied.nodes[0])?.chain[0].transform.pivot).toEqual([4, 5]);
  expect(canvasNodeTransformGuard(applied, applied.nodes[1])).toBeNull();
});

test('routes large sparse updates to a full snapshot on the byte budget even with one changed node', () => {
  const base = makeScene(firstStamp);
  const next = makeScene(nextStamp, 160);
  const [first, ...rest] = next.nodes;
  const guard = first.guard!;
  const richGuard = { ...guard, chain: guard.chain.map((entry) => ({ ...entry,
    geometryKey: 'curve'.repeat(CANVAS_SCENE_DELTA_LIMITS.estimatedBytes / 4) })) };
  const oversized = { ...next, nodes: [{ ...first, guard: richGuard }, ...rest] };
  expect(prepareCanvasSceneDelta(base, oversized)).toBeNull();
  const delta = prepareCanvasSceneDelta(base, next)!;
  const bytes = measureCanvasScenePayload(delta);
  expect(bytes.handles).toBe(1);
  expect(prepareCanvasSceneDelta(base, next, bytes.estimatedBytes - 1)).toBeNull();
  expect(prepareCanvasSceneDelta(base, next, bytes.estimatedBytes)).toEqual(delta);
});

test('requires recovery for a late delta and for an invalid clock reading', () => {
  const { ageMs } = CANVAS_SCENE_DELTA_LIMITS;
  expect(canvasSceneDeltaExpired(40, 40 + ageMs, ageMs)).toBe(false);
  expect(canvasSceneDeltaExpired(40, 41 + ageMs, ageMs)).toBe(true);
  expect(canvasSceneDeltaExpired(40, 39, ageMs)).toBe(true);
  expect(canvasSceneDeltaExpired(40, NaN, ageMs)).toBe(true);
});
