import type { SceneStamp, TransformGuard } from '@canvexa/core';
import type { PreparedPaintNode } from './sdk-scene-paint.js';
import type { SdkScene } from './sdk-scene.js';
import { VIEW_INDEX_CELL_SIZE, type ViewIndex } from './sdk-view-index.js';
import { measureCanvasScenePayload } from './scene-payload.js';

type Node = SdkScene['nodes'][number];
type CellUpdate = readonly [key: string, members: readonly number[] | null];

export interface CanvasSceneDelta {
  readonly base: SceneStamp;
  readonly stamp: SceneStamp;
  readonly nodeCount: number;
  readonly nodes: readonly (readonly [index: number, node: Node])[];
  readonly cells: readonly CellUpdate[];
  readonly reconnectPorts: SdkScene['reconnectPorts'];
  readonly hasVisualRegions: boolean;
  readonly lodNodes?: SdkScene['lodNodes'];
  readonly rasterNodes?: SdkScene['rasterNodes'];
  readonly imageNodes?: SdkScene['imageNodes'];
}

const maxNodeUpdates = 512;
const maxCellUpdates = 512;
const maxIndexedMembers = 4096;

export const CANVAS_SCENE_DELTA_LIMITS = Object.freeze({ estimatedBytes: 512 * 1024, ageMs: 10_000 });

export function canvasSceneDeltaExpired(enqueuedAt: number, now: number, maxAge: number): boolean {
  'worklet';
  const age = now - enqueuedAt;
  return !Number.isFinite(age) || age < 0 || age > maxAge;
}

function sameScope(a: SceneStamp, b: SceneStamp): boolean {
  'worklet';
  return a.documentId === b.documentId && a.documentGeneration === b.documentGeneration
    && a.registryRevision === b.registryRevision && a.metricsRevision === b.metricsRevision;
}

export function sameCanvasSceneStamp(a: SceneStamp, b: SceneStamp): boolean {
  'worklet';
  return sameScope(a, b) && a.documentRevision === b.documentRevision && a.sceneRevision === b.sceneRevision;
}

export function emptyCanvasScene(stamp: SceneStamp): SdkScene {
  'worklet';
  return { stamp, nodes: [], reconnectPorts: [], hasVisualRegions: false };
}

/** A complete replacement may change document scope, but no version in its current scope may regress. */
export function canActivateCanvasScene(previous: SceneStamp, candidate: SceneStamp): boolean {
  'worklet';
  if (candidate.documentGeneration !== previous.documentGeneration) return candidate.documentGeneration > previous.documentGeneration;
  return candidate.documentId === previous.documentId && candidate.documentRevision >= previous.documentRevision
    && candidate.sceneRevision >= previous.sceneRevision && candidate.registryRevision >= previous.registryRevision
    && candidate.metricsRevision >= previous.metricsRevision;
}

function sameNumbers(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameGuard(a: TransformGuard | null, b: TransformGuard | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.chain.length !== b.chain.length) return false;
  return a.chain.every((entry, index) => {
    const next = b.chain[index];
    return entry.id === next.id && entry.elementGeneration === next.elementGeneration && entry.geometryKey === next.geometryKey
      && sameNumbers(entry.transform.matrix, next.transform.matrix) && sameNumbers(entry.transform.pivot, next.transform.pivot);
  });
}

function samePreparedNode(a: Node, b: Node): boolean {
  if (a === b) return true;
  // The preparer shares a native Picture only when the complete draw content matches.
  // Opaque resources and route payloads are replaced as a whole.
  const pa = a as PreparedPaintNode;
  const pb = b as PreparedPaintNode;
  if (!a.picture || a.picture !== b.picture || a.clip || b.clip || a.imageParts || b.imageParts || a.connection || b.connection
    || a.runtimeHit || b.runtimeHit || a.visualHits || b.visualHits
    || pa.containerLayer || pb.containerLayer || pa.shapeBitmapMask || pb.shapeBitmapMask
    || pa.shapeVectorMask || pb.shapeVectorMask || pa.shapeEffects || pb.shapeEffects
    || pa.layerOpacity !== pb.layerOpacity || !sameNumbers(pa.isolationChain, pb.isolationChain)) return false;
  if (a.lod !== b.lod && (!a.lod || !b.lod || a.lod.length !== b.lod.length || a.lod.some((level, index) => {
    const next = b.lod![index];
    return level.picture !== next.picture || level.enterBelowDp !== next.enterBelowDp || level.exitAboveDp !== next.exitAboveDp;
  }))) return false;
  return a.id === b.id && a.elementGeneration === b.elementGeneration && a.group === b.group && a.locked === b.locked
    && a.pathEditable === b.pathEditable && a.pathControls === b.pathControls
    && a.hasLockedDescendant === b.hasLockedDescendant && a.parentIndex === b.parentIndex && a.opacity === b.opacity
    && a.blend === b.blend && a.rasterSource?.key === b.rasterSource?.key
    && a.snapTarget === b.snapTarget && a.textEditable === b.textEditable && sameNumbers(a.matrix, b.matrix)
    && sameNumbers(a.bounds, b.bounds) && sameNumbers(a.worldBounds, b.worldBounds) && sameNumbers(a.cullBounds, b.cullBounds)
    && sameNumbers(a.selectionBounds, b.selectionBounds) && sameNumbers(a.transformBounds, b.transformBounds)
    && sameNumbers(a.clipChain, b.clipChain) && sameNumbers(a.connectionIndices, b.connectionIndices)
    && a.ports.length === b.ports.length && a.ports.every((port, index) => sameNumbers(port, b.ports[index]))
    && sameGuard(a.guard, b.guard);
}

function changedCells(base: ViewIndex, next: ViewIndex): CellUpdate[] | null {
  if (!sameNumbers(base.all, next.all) || !sameNumbers(base.always, next.always)) return null;
  const cells: CellUpdate[] = [];
  let members = 0;
  for (const key of Object.keys(next.cells)) {
    const entries = next.cells[key];
    if (sameNumbers(base.cells[key], entries)) continue;
    cells.push([key, entries]);
    members += entries.length;
    if (cells.length > maxCellUpdates || members > maxIndexedMembers) return null;
  }
  for (const key of Object.keys(base.cells)) {
    if (next.cells[key]) continue;
    cells.push([key, null]);
    if (cells.length > maxCellUpdates) return null;
  }
  return cells;
}

/** Build a sparse update when both snapshots have the same indexed topology and resource scope. */
export function prepareCanvasSceneDelta(base: SdkScene, next: SdkScene, byteLimit: number = CANVAS_SCENE_DELTA_LIMITS.estimatedBytes): CanvasSceneDelta | null {
  if (!sameScope(base.stamp, next.stamp) || next.stamp.sceneRevision <= base.stamp.sceneRevision
    || next.stamp.documentRevision < base.stamp.documentRevision || base.nodes.length !== next.nodes.length
    || !base.viewIndex || !next.viewIndex || base.runtimeHits?.length || next.runtimeHits?.length
    || base.uiHitPrograms?.length || next.uiHitPrograms?.length || next.reconnectPorts.length > maxNodeUpdates) return null;
  const nodes: [number, Node][] = [];
  for (let index = 0; index < next.nodes.length; index += 1) {
    const node = next.nodes[index];
    if (base.nodes[index].id !== node.id) return null;
    if (!samePreparedNode(base.nodes[index], node)) nodes.push([index, node]);
    if (nodes.length > maxNodeUpdates || nodes.length * 2 > next.nodes.length) return null;
  }
  const cells = changedCells(base.viewIndex, next.viewIndex);
  if (!cells) return null;
  const delta = { base: base.stamp, stamp: next.stamp, nodeCount: next.nodes.length, nodes, cells,
    reconnectPorts: next.reconnectPorts, hasVisualRegions: next.hasVisualRegions, ...(next.lodNodes ? { lodNodes: next.lodNodes } : {}),
    ...(next.rasterNodes ? { rasterNodes: next.rasterNodes } : {}), ...(next.imageNodes ? { imageNodes: next.imageNodes } : {}) };
  return measureCanvasScenePayload(delta, byteLimit).complete ? delta : null;
}

/** Apply to the exact active baseline, or leave the current scene intact and request a full snapshot. */
export function applyCanvasSceneDelta(active: SdkScene, delta: CanvasSceneDelta): SdkScene | null {
  'worklet';
  if (!sameCanvasSceneStamp(active.stamp, delta.base) || !sameScope(delta.base, delta.stamp)
    || delta.stamp.sceneRevision <= delta.base.sceneRevision || delta.stamp.documentRevision < delta.base.documentRevision
    || active.nodes.length !== delta.nodeCount || !active.viewIndex) return null;
  const nodes = active.nodes.slice();
  let staticBatches = active.staticBatches;
  let batchesCopied = false;
  const invalidateBatch = (batchId: number) => {
    if (!staticBatches || staticBatches[batchId] === null || staticBatches[batchId] === undefined) return;
    if (!batchesCopied) {
      staticBatches = staticBatches.slice();
      batchesCopied = true;
    }
    (staticBatches as (typeof staticBatches[number])[])[batchId] = null;
  };
  for (let i = 0; i < delta.nodes.length; i += 1) {
    const [index, node] = delta.nodes[i];
    if (nodes[index]?.id !== node.id) return null;
    const oldBatchId = nodes[index].batchId;
    if (oldBatchId !== undefined) invalidateBatch(oldBatchId);
    nodes[index] = node.batchId === undefined ? node : { ...node, batchId: undefined };
  }
  const cells = { ...active.viewIndex.cells };
  let changedCellKeys: Record<string, true> | null = null;
  for (const [key, entries] of delta.cells) {
    if (entries) cells[key] = entries;
    else delete cells[key];
    if (staticBatches?.length) {
      changedCellKeys ??= {};
      changedCellKeys[key] = true;
    }
  }
  if (staticBatches?.length && changedCellKeys) {
    for (let b = 0; b < staticBatches.length; b += 1) {
      const batch = staticBatches[b];
      if (!batch) continue;
      const cellKey = `${Math.round(batch.origin[0] / VIEW_INDEX_CELL_SIZE)},${Math.round(batch.origin[1] / VIEW_INDEX_CELL_SIZE)}`;
      if (changedCellKeys[cellKey]) invalidateBatch(b);
    }
  }
  return { ...active, stamp: delta.stamp, nodes, viewIndex: { ...active.viewIndex, cells },
    ...(staticBatches ? { staticBatches } : {}),
    reconnectPorts: delta.reconnectPorts, hasVisualRegions: delta.hasVisualRegions, lodNodes: delta.lodNodes,
    rasterNodes: delta.rasterNodes, imageNodes: delta.imageNodes };
}

/** Refresh the revision of a guard carried by an unchanged node in a sparse publication. */
export function canvasNodeTransformGuard(scene: Pick<SdkScene, 'stamp'>, node: Pick<Node, 'guard'>): TransformGuard | null {
  'worklet';
  const guard = node.guard;
  return guard && (guard.documentRevision === scene.stamp.documentRevision ? guard :
    { ...guard, documentRevision: scene.stamp.documentRevision });
}
