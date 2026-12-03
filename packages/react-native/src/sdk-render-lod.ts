import type { SceneStamp } from '@canvexa/core';
import type { SdkRenderFrame, SdkScene } from './sdk-scene.js';

type Node = SdkScene['nodes'][number];
type LodFrame = Pick<SdkRenderFrame, 'scene' | 'revision' | 'moved' | 'selectedElements' | 'contentOnly' | 'pathControls'>;

interface LodEntry {
  readonly generation: number;
  readonly level: number;
  readonly pending?: { readonly level: number; readonly since: number };
}

export interface CanvasLodState {
  readonly stamp: SceneStamp;
  readonly frameRevision: number;
  readonly zoom: number;
  readonly updatedAt: number;
  readonly wakeAt: number;
  readonly revision: number;
  readonly entries: Readonly<Record<string, LodEntry>>;
}

export const CANVAS_LOD_DWELL_MS = 160;

function holdsDetail(frame: LodFrame, node: Node, index: number): boolean {
  'worklet';
  return frame.contentOnly === true || frame.moved[index] === true || frame.selectedElements?.[node.id] === true
    || frame.pathControls?.index === index;
}

export function canvasLodLevel(frame: LodFrame & Pick<SdkRenderFrame, 'lod'>, node: Node, index: number): number {
  'worklet';
  if (holdsDetail(frame, node, index)) return 0;
  const { stamp } = frame.scene;
  const state = frame.lod;
  if (!state || state.stamp.documentId !== stamp.documentId || state.stamp.documentGeneration !== stamp.documentGeneration
    || state.stamp.registryRevision !== stamp.registryRevision || state.stamp.sceneRevision !== stamp.sceneRevision
    || state.stamp.metricsRevision !== stamp.metricsRevision) return 0;
  const entry = state.entries[`$${node.id}`];
  return entry?.generation === node.elementGeneration ? entry.level : 0;
}

/** Advances presentation state on the frame worklet. Call even when the camera has settled. */
export function advanceCanvasLod(previous: CanvasLodState | undefined, frame: LodFrame | undefined,
  zoom: number, now: number): CanvasLodState | undefined {
  'worklet';
  if (!frame || frame.contentOnly) return undefined;
  const { scene } = frame;
  const { stamp, lodNodes } = scene;
  if (!lodNodes?.length) return undefined;
  const coherent = previous && previous.stamp.documentId === stamp.documentId
    && previous.stamp.documentGeneration === stamp.documentGeneration && previous.stamp.registryRevision === stamp.registryRevision;
  const monotonic = previous && now >= previous.updatedAt;
  if (coherent && monotonic && previous.stamp.sceneRevision === stamp.sceneRevision && previous.stamp.metricsRevision === stamp.metricsRevision
    && previous.frameRevision === frame.revision && previous.zoom === zoom && now < previous.wakeAt) return previous;

  const entries: Record<string, LodEntry> = {};
  let wakeAt = Infinity;
  let changed = false;
  for (const index of lodNodes) {
    const node = scene.nodes[index];
    if (!node.bounds || !node.lod?.length) continue;
    const key = `$${node.id}`;
    const before = previous?.entries[key];
    const retained = coherent && before?.generation === node.elementGeneration ? before : undefined;
    let level = Math.min(retained?.level ?? 0, node.lod.length);
    let pending: LodEntry['pending'];
    if (holdsDetail(frame, node, index)) level = 0;
    else {
      const [a, b, c, d] = node.matrix;
      const size = zoom * Math.min(node.bounds[2] * Math.hypot(a, b), node.bounds[3] * Math.hypot(c, d));
      let target = level;
      while (target > 0 && size >= node.lod[target - 1].exitAboveDp) target -= 1;
      while (target < node.lod.length && size <= node.lod[target].enterBelowDp) target += 1;
      if (target !== level) {
        const since = monotonic && retained?.pending?.level === target ? retained.pending.since : now;
        const due = since + CANVAS_LOD_DWELL_MS;
        if (now >= due) level = target;
        else {
          pending = { since, level: target };
          wakeAt = Math.min(wakeAt, due);
        }
      }
    }
    if (level !== (before?.level ?? 0)) changed = true;
    entries[key] = { generation: node.elementGeneration, level, ...(pending ? { pending } : {}) };
  }
  return { stamp, entries, wakeAt, frameRevision: frame.revision, zoom, updatedAt: now, revision: (previous?.revision ?? 0) + Number(changed) };
}
