import type { CameraPose, Matrix2D, Rect } from '@canvexa/core';
import type { SkImage, SkPicture } from 'react-native-skia';
import type { SdkRenderFrame } from './sdk-scene.js';
import { canvasLodLevel } from './sdk-render-lod.js';
import { overlapsView, queryViewIndex } from './sdk-view-index.js';

export const CANVAS_RASTER_LIMITS = Object.freeze({ bytes: 4 * 1024 * 1024, entryBytes: 1024 * 1024, entries: 4,
  dimension: 1024, candidates: 512, settleMs: 150, deadlineMs: 2000 });

export interface CanvasRasterSource {
  readonly key: string;
  readonly bounds: Rect;
}

export interface CanvasRasterPlacement {
  readonly key: string;
  readonly rect: Rect;
  readonly width: number;
  readonly height: number;
  readonly scale: readonly [number, number];
  readonly bytes: number;
}

export interface CanvasRasterJob extends CanvasRasterPlacement {
  readonly pictures: readonly SkPicture[];
  readonly opacity: number;
}

export interface CanvasRasterEntry extends CanvasRasterPlacement {
  readonly image: SkImage;
}

export type CanvasRasterEntries = Readonly<Record<string, CanvasRasterEntry>>;

export interface CanvasRasterFrame {
  readonly camera: CameraPose;
  readonly pixelRatio: number;
  readonly entries: CanvasRasterEntries;
}

type Node = SdkRenderFrame['scene']['nodes'][number];

/** Selects a 1:1 pixel mapping for a bitmap on the current Graphite surface. */
export function canvasRasterPlacement(source: CanvasRasterSource, [a, b, c, d, x, y]: Matrix2D,
  camera: CameraPose, pixelRatio: number): CanvasRasterPlacement | null {
  'worklet';
  if (a <= 0 || d <= 0 || b !== 0 || c !== 0) return null;
  const sx = Math.round(a * camera.zoom * pixelRatio * 1e6) / 1e6;
  const sy = Math.round(d * camera.zoom * pixelRatio * 1e6) / 1e6;
  if (sx < 0.25 || sy < 0.25 || sx > 8 || sy > 8) return null;
  const tx = (x * camera.zoom + camera.x) * pixelRatio;
  const ty = (y * camera.zoom + camera.y) * pixelRatio;
  if (Math.abs(tx - Math.round(tx)) > 1e-5 || Math.abs(ty - Math.round(ty)) > 1e-5) return null;
  const [left, top, w, h] = source.bounds;
  const l = Math.floor(left * sx) - 2;
  const t = Math.floor(top * sy) - 2;
  const width = Math.ceil((left + w) * sx) + 2 - l;
  const height = Math.ceil((top + h) * sy) + 2 - t;
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > CANVAS_RASTER_LIMITS.entryBytes
    || width > CANVAS_RASTER_LIMITS.dimension || height > CANVAS_RASTER_LIMITS.dimension) return null;
  return { key: `${source.key}/${sx}/${sy}`, rect: [l / sx, t / sy, width / sx, height / sy], width, height, scale: [sx, sy], bytes };
}

export function canvasNodeRaster(frame: SdkRenderFrame, node: Node, index: number, camera: CameraPose, ratio: number) {
  'worklet';
  return node.rasterSource && !frame.contentOnly && !frame.moved[index] && frame.pathControls?.index !== index
    && frame.appearance?.program.id !== node.id && canvasLodLevel(frame, node, index) === 0
    ? canvasRasterPlacement(node.rasterSource, node.matrix, camera, ratio) : null;
}

export function collectCanvasRasterJobs(frame: SdkRenderFrame, camera: CameraPose, view: Rect, pixelRatio: number,
  budget: number): readonly CanvasRasterJob[] {
  'worklet';
  const { scene } = frame;
  if (!scene.rasterNodes?.length) return [];
  const candidates = scene.viewIndex ? queryViewIndex(scene.viewIndex, view, []) : scene.rasterNodes;
  const jobs: CanvasRasterJob[] = [];
  let bytes = 0;
  for (let i = 0; i < candidates.length && i < CANVAS_RASTER_LIMITS.candidates && jobs.length < CANVAS_RASTER_LIMITS.entries; i += 1) {
    const index = candidates[i];
    const node = scene.nodes[index];
    if (!node.rasterSource || !node.worldBounds || !overlapsView(node.worldBounds, view, [0, 0])) continue;
    const placement = canvasNodeRaster(frame, node, index, camera, pixelRatio);
    if (!placement || bytes + placement.bytes > budget) continue;
    const pictures: SkPicture[] = [];
    if (node.picture) pictures.push(node.picture);
    else for (const part of node.imageParts ?? []) {
      if (part.kind === 'picture') pictures.push(part.picture);
    }
    if (pictures.length) {
      jobs.push({ ...placement, pictures, opacity: node.picture ? 1 : node.opacity });
      bytes += placement.bytes;
    }
  }
  return jobs;
}

export type CanvasRasterReport = { readonly kind: 'prepared'; readonly ready: number; readonly bytes: number; readonly built: number;
  readonly reused: number; readonly elapsedMs: number } | { readonly kind: 'draw'; readonly rasters: number };

type RasterRequest = { readonly id: number; readonly token: string; readonly startedAt: number; readonly keys: readonly string[] };
export type RasterReply = { readonly id: number; readonly entries: readonly CanvasRasterEntry[]; readonly elapsedMs: number; readonly busy?: true };

export interface CanvasRasterState {
  readonly token: string;
  readonly scope: string;
  readonly settleAt: number;
  readonly evaluated: boolean;
  readonly entries: CanvasRasterEntries;
  readonly bytes: number;
  readonly revision: number;
  readonly serial: number;
  readonly request?: RasterRequest;
}

export const emptyCanvasRasterState: CanvasRasterState = {
  token: '', scope: '', settleAt: 0, evaluated: false, bytes: 0, entries: {}, revision: 0, serial: 0,
};

function retireEntries(entries: CanvasRasterEntries, keep?: CanvasRasterEntries) {
  'worklet';
  for (const key of Object.keys(entries)) {
    if (keep?.[key] !== entries[key]) entries[key].image.dispose();
  }
}

function acceptRasters(state: CanvasRasterState, reply: RasterReply, timestamp: number) {
  'worklet';
  const { request } = state;
  if (!request || request.id !== reply.id || request.token !== state.token || Date.now() - request.startedAt > CANVAS_RASTER_LIMITS.deadlineMs) {
    for (const { image } of reply.entries) image.dispose();
    return { state: request?.id === reply.id ? { ...state, request: undefined } : state };
  }
  if (reply.busy) return { state: { ...state, request: undefined, evaluated: false, settleAt: timestamp + CANVAS_RASTER_LIMITS.settleMs } };
  const entries: Record<string, CanvasRasterEntry> = {};
  let bytes = 0, reused = 0;
  for (const key of request.keys) {
    const retained = state.entries[key];
    const entry = retained ?? reply.entries.find((candidate) => candidate.key === key);
    if (!entry) continue;
    entries[key] = entry;
    bytes += entry.bytes;
    if (retained) reused += 1;
  }
  retireEntries(state.entries, entries);
  return { state: { ...state, entries, bytes, request: undefined, revision: state.revision + 1 },
    report: { kind: 'prepared' as const, ready: Object.keys(entries).length, bytes, built: reply.entries.length, reused, elapsedMs: reply.elapsedMs } };
}

export function advanceCanvasRasterCache(previous: CanvasRasterState, reply: RasterReply | null, frame: SdkRenderFrame, camera: CameraPose,
  viewport: Rect, ratio: number, budget: number, timestamp: number, drained: boolean): {
    readonly state: CanvasRasterState; readonly consume?: true; readonly build?: readonly CanvasRasterJob[]; readonly report?: CanvasRasterReport;
  } {
  'worklet';
  const { documentId, documentGeneration, registryRevision, metricsRevision, sceneRevision } = frame.scene.stamp;
  const enabled = budget > 0 && !!frame.scene.rasterNodes?.length;
  const scope = enabled ? `${documentId}/${documentGeneration}/${registryRevision}/${metricsRevision}/${budget}` : '';
  const token = enabled ? `${scope}/${sceneRevision}/${frame.revision}/${frame.lod?.revision ?? 0}/${camera.x}/${camera.y}/${camera.zoom}/${ratio}/${viewport.join('/')}` : '';
  let state = previous;
  if (state.token !== token) state = { ...state, token, settleAt: timestamp + CANVAS_RASTER_LIMITS.settleMs, evaluated: false };
  if (drained && state.scope !== scope) {
    retireEntries(state.entries);
    state = { ...state, scope, entries: {}, bytes: 0, revision: state.revision + 1 };
  }
  if (reply && drained) return { ...acceptRasters(state, reply, timestamp), consume: true };
  if (!enabled || !drained || state.request || state.evaluated || timestamp < state.settleAt) return { state };
  const jobs = collectCanvasRasterJobs(frame, camera, viewport, ratio, budget);
  const work = jobs.filter((job) => !state.entries[job.key]);
  if (!work.length) return { state: { ...state, evaluated: true }, report: { kind: 'prepared', ready: jobs.length,
    bytes: state.bytes, built: 0, reused: jobs.length, elapsedMs: 0 } };
  const id = state.serial + 1;
  const request = { id, token, startedAt: Date.now(), keys: jobs.map((job) => job.key) };
  return { state: { ...state, serial: id, request, evaluated: true }, build: work };
}
