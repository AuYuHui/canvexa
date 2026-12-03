import type { SdkRenderFrame, SdkScene } from '@canvexa/react-native';
import { expect, test } from 'vitest';
import { advanceCanvasLod, canvasLodLevel } from '../../../packages/react-native/dist/sdk-render-lod.js';

type Node = SdkScene['nodes'][number];
type Frame = Parameters<typeof advanceCanvasLod>[1] & {};
const stamp = { documentId: 'lod', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 1 };
const node: Node = {
  id: 'card', elementGeneration: 1, bounds: [0, 0, 108, 80], matrix: [1, 0, 0, 1, 42, 52], parentIndex: -1,
  group: false, worldBounds: null, cullBounds: null, clipChain: [], clip: null, picture: null, imageParts: null, shape: null,
  opacity: 1, ports: [], connection: null, connectionIndices: [], guard: null, textEditable: false,
  lod: [{ enterBelowDp: 48, exitAboveDp: 64 }, { enterBelowDp: 22, exitAboveDp: 32 }]
    .map((thresholds) => ({ ...thresholds, picture: {} as NonNullable<Node['picture']> })),
};
const frame = (options: Partial<Frame> = {}, next: Partial<Node> = {}): Frame => ({
  scene: { stamp, nodes: [{ ...node, ...next }], lodNodes: [0], reconnectPorts: [], hasVisualRegions: false },
  revision: 1, moved: [], ...options,
});
const level = (view: Frame, state: SdkRenderFrame['lod']) => canvasLodLevel({ ...view, lod: state }, view.scene.nodes[0], 0);

test('settles after zoom stops, holds between thresholds, and cancels a brief reversal', () => {
  const view = frame();
  const near = advanceCanvasLod(undefined, view, 1, 0);
  const pending = advanceCanvasLod(near, view, 0.5, 10);
  expect(level(view, pending)).toBe(0);
  expect(pending?.wakeAt).toBe(170);
  expect(advanceCanvasLod(pending, view, 0.5, 169)).toBe(pending);
  const compact = advanceCanvasLod(pending, view, 0.5, 170);
  expect(level(view, compact)).toBe(1);
  expect(compact?.revision).toBe(1);
  const between = advanceCanvasLod(compact, view, 0.69, 171);
  expect(level(view, between)).toBe(1);
  expect(between?.wakeAt).toBe(Infinity);
  const brief = advanceCanvasLod(between, view, 0.85, 174);
  const returnToBand = advanceCanvasLod(brief, view, 0.69, 200);
  expect(advanceCanvasLod(returnToBand, view, 0.69, 900)).toBe(returnToBand);
  expect(level(view, returnToBand)).toBe(1);
  const exit = advanceCanvasLod(returnToBand, view, 0.85, 910);
  expect(level(view, advanceCanvasLod(exit, view, 0.85, 1070))).toBe(0);
});

test('chooses the appropriate level from current dp scale and keeps editing and export in detail', () => {
  const view = frame({}, { matrix: [0, 2, -0.5, 0, 200, 100] });
  const pending = advanceCanvasLod(undefined, view, 0.5, 0);
  const tiny = advanceCanvasLod(pending, view, 0.5, 160);
  expect(level(view, tiny)).toBe(2);
  for (const target of [{ selectedElements: { card: true as const } }, { moved: [true] }, { pathControls: { index: 0 } }]) {
    const active = frame({ scene: view.scene, revision: 2, ...target });
    expect(level(active, tiny)).toBe(0);
    const forced = advanceCanvasLod(tiny, active, 0.5, 161);
    expect(forced?.entries.$card.pending).toBeUndefined();
    expect(level(view, advanceCanvasLod(forced, view, 0.5, 162))).toBe(0);
  }
  const output = frame({ scene: view.scene, contentOnly: true });
  expect(level(output, tiny)).toBe(0);
  expect(advanceCanvasLod(tiny, output, 0.5, 161)).toBeUndefined();
});

test('resets dwell on a generation change, clock regression or retired scene', () => {
  const view = frame();
  const pending = advanceCanvasLod(undefined, view, 0.5, 100);
  const regressed = advanceCanvasLod(pending, view, 0.5, 30);
  expect(regressed?.wakeAt).toBe(190);
  const compact = advanceCanvasLod(regressed, view, 0.5, 190);
  const replacement = frame({ revision: 2, scene: { ...view.scene, stamp: { ...stamp, documentGeneration: 2 } } });
  expect(level(replacement, compact)).toBe(0);
  expect(advanceCanvasLod(compact, replacement, 0.5, 200)?.wakeAt).toBe(360);
  const newElement = frame({ revision: 2 }, { elementGeneration: 2 });
  expect(level(newElement, compact)).toBe(0);
  expect(advanceCanvasLod(compact, newElement, 0.5, 200)?.wakeAt).toBe(360);
});
