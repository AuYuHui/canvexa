import type { CameraPose, Rect, SceneStamp } from '@canvexa/core';
import { GRAPHITE_PENDING_LIMIT } from './graphite-recording.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import type { QualityState } from './sdk-image-quality.js';
import type { SdkRenderFrame } from './sdk-scene-types.js';

export const CanvasPass = { Background: 1, Content: 2, Interaction: 4 } as const;

type FrameKey = string | number | boolean | null | undefined;

export interface UnitElementGeneration {
  readonly id: string;
  readonly elementGeneration: number;
}

export interface UnitCommitCoverage {
  readonly sessionId: string;
  readonly sequence: number;
  readonly documentRevision: number;
}

export type VersionedResourceRef =
  | { readonly resourceId: string; readonly resourceVersion: number; readonly scope: 'cpu' }
  | { readonly resourceId: string; readonly resourceVersion: number; readonly scope: 'gpu'; readonly gpuGeneration: number }
  | {
    readonly resourceId: string;
    readonly resourceVersion: number;
    readonly scope: 'surface';
    readonly gpuGeneration: number;
    readonly surfaceGeneration: number;
  };

export type PresentationRouteKind = 'skia' | 'native' | 'hybrid';

/**
 * Cohesive minimum publishable presentation unit per spec §4.4 & §10.6.
 * Binds geometry, visual, hit, ports, and route to a single consistent version baseline.
 */
export interface ReadyPresentationUnit {
  readonly unitId: string;
  readonly unitGeneration: number;
  readonly producedFrom: SceneStamp;
  readonly retainedFrom?: SceneStamp;
  readonly elementGenerations: readonly UnitElementGeneration[];
  readonly atomicGroupId: string;
  readonly geometryVersion: number;
  readonly visualVersion: number;
  readonly hitVersion: number;
  readonly portsVersion: number;
  readonly routeVersion: number;
  readonly route: PresentationRouteKind;
  readonly resources?: readonly VersionedResourceRef[];
  readonly commitCoverage: readonly UnitCommitCoverage[];
}

export interface PresentationUnitValidation {
  readonly ok: boolean;
  readonly reason?: string;
  readonly atomicGroups: Readonly<Record<string, readonly string[]>>;
}

export interface CanvasFramePlan {
  readonly camera: CameraPose;
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  readonly background: readonly FrameKey[];
  readonly content: readonly FrameKey[];
  readonly interaction: readonly FrameKey[];
  readonly source?: NonNullable<ReturnType<typeof describeCanvasContent>>;
  readonly quality?: QualityState;
  readonly gpuGeneration?: number;
  readonly surfaceGeneration?: number;
  readonly units?: readonly ReadyPresentationUnit[];
}

export function describeCanvasContent(frame: SdkRenderFrame | undefined, visibleImagesOnly: boolean) {
  'worklet';
  if (!frame) return undefined;
  const atlas = frame.imageAtlas;
  return {
    stamp: frame.scene.stamp,
    revision: frame.revision,
    imageRevision: (visibleImagesOnly ? atlas?.visibleRevision : undefined) ?? atlas?.revision,
    viewport: frame.viewport,
    density: frame.imageDensityScale,
    showPorts: frame.showPorts,
    contentOnly: frame.contentOnly,
    moving: frame.movedIndices.length > 0 || frame.reconnect !== null || !!frame.affine
      || !!frame.pathControls?.preview || !!frame.cropControls?.preview || !!frame.connectorControls?.preview || !!frame.appearance,
    // These interactions explicitly change how content is painted or select the detail Picture.
    selectionAffectsContent: !!frame.scene.lodNodes?.length || !!frame.selectedConnection || !!frame.connectorControls
      || (!!frame.selectedElements && frame.scene.reconnectPorts.length > 0),
  };
}

function sameKeys(a: readonly FrameKey[], b: readonly FrameKey[]) {
  'worklet';
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameViewport(a: Rect | undefined, b: Rect | undefined) {
  'worklet';
  return a === b || !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function sceneChanged(a: SceneStamp, b: SceneStamp) {
  'worklet';
  return !sameCanvasSceneStamp(a, b) || a.registryRevision !== b.registryRevision || a.metricsRevision !== b.metricsRevision;
}

function sameUnits(a: readonly ReadyPresentationUnit[] | undefined, b: readonly ReadyPresentationUnit[] | undefined): boolean {
  'worklet';
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i], right = b[i];
    if (left.unitId !== right.unitId
      || left.unitGeneration !== right.unitGeneration
      || left.atomicGroupId !== right.atomicGroupId
      || left.geometryVersion !== right.geometryVersion
      || left.visualVersion !== right.visualVersion
      || left.hitVersion !== right.hitVersion
      || left.portsVersion !== right.portsVersion
      || left.routeVersion !== right.routeVersion
      || left.route !== right.route
      || sceneChanged(left.producedFrom, right.producedFrom)
      || (left.retainedFrom === undefined) !== (right.retainedFrom === undefined)
      || (left.retainedFrom && right.retainedFrom && sceneChanged(left.retainedFrom, right.retainedFrom))) {
      return false;
    }
  }
  return true;
}

/** Verifies that a single ReadyPresentationUnit binds geometry/visual/hit/ports/route cohesively. */
export function isPresentationUnitCoherent(unit: ReadyPresentationUnit): boolean {
  'worklet';
  if (!unit.unitId || !unit.atomicGroupId || unit.unitGeneration < 1 || !unit.elementGenerations.length) return false;
  const version = unit.geometryVersion;
  if (unit.visualVersion !== version || unit.hitVersion !== version || unit.portsVersion !== version || unit.routeVersion !== version) {
    return false;
  }
  if (unit.producedFrom.sceneRevision !== version) return false;
  for (let i = 0; i < unit.commitCoverage.length; i += 1) {
    if (unit.commitCoverage[i].documentRevision > unit.producedFrom.documentRevision) return false;
  }
  if (unit.retainedFrom && (unit.retainedFrom.documentId !== unit.producedFrom.documentId
    || unit.retainedFrom.documentGeneration !== unit.producedFrom.documentGeneration)) {
    return false;
  }
  return true;
}

/**
 * Validates that a set of ReadyPresentationUnits preserves atomicGroup cohesion,
 * never mixes incompatible versions within an atomic group, and never retains revoked generations.
 */
export function validatePresentationUnits(
  units: readonly ReadyPresentationUnit[],
  targetStamp: SceneStamp,
): PresentationUnitValidation {
  'worklet';
  const atomicGroups: Record<string, string[]> = {};
  const groupStamps: Record<string, { produced: SceneStamp; retained?: SceneStamp }> = {};
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i];
    if (!isPresentationUnitCoherent(unit)) {
      return { ok: false, reason: `Incoherent unit ${unit.unitId}: version mismatch or invalid coverage`, atomicGroups };
    }
    if (unit.producedFrom.documentId !== targetStamp.documentId
      || unit.producedFrom.documentGeneration !== targetStamp.documentGeneration) {
      return { ok: false, reason: `Unit ${unit.unitId} belongs to revoked document generation`, atomicGroups };
    }
    if (unit.producedFrom.sceneRevision > targetStamp.sceneRevision) {
      return { ok: false, reason: `Unit ${unit.unitId} exceeds target sceneRevision`, atomicGroups };
    }
    if (unit.retainedFrom && unit.retainedFrom.sceneRevision > unit.producedFrom.sceneRevision) {
      return { ok: false, reason: `Unit ${unit.unitId} retainedFrom exceeds producedFrom`, atomicGroups };
    }
    const existing = groupStamps[unit.atomicGroupId];
    if (!existing) {
      groupStamps[unit.atomicGroupId] = { produced: unit.producedFrom, retained: unit.retainedFrom };
      atomicGroups[unit.atomicGroupId] = [unit.unitId];
    } else {
      atomicGroups[unit.atomicGroupId].push(unit.unitId);
      const sameProduced = !sceneChanged(existing.produced, unit.producedFrom);
      const sameRetained = (existing.retained === undefined && unit.retainedFrom === undefined)
        || (!!existing.retained && !!unit.retainedFrom && !sceneChanged(existing.retained, unit.retainedFrom));
      if (!sameProduced || !sameRetained) {
        return {
          ok: false,
          reason: `Split atomicGroup ${unit.atomicGroupId}: unit ${unit.unitId} has mismatched stamp`,
          atomicGroups,
        };
      }
    }
  }
  return { ok: true, atomicGroups };
}

/**
 * Retains an older ReadyPresentationUnit across a newer target frame without falsifying
 * producedFrom or copying newer commitCoverage. Returns null if the document generation was revoked.
 */
export function retainFallbackUnit(
  previousUnit: ReadyPresentationUnit,
  targetStamp: SceneStamp,
): ReadyPresentationUnit | null {
  'worklet';
  if (previousUnit.producedFrom.documentId !== targetStamp.documentId
    || previousUnit.producedFrom.documentGeneration !== targetStamp.documentGeneration) {
    return null;
  }
  return {
    ...previousUnit,
    retainedFrom: previousUnit.retainedFrom ?? previousUnit.producedFrom,
  };
}

/**
 * Builds cohesive ReadyPresentationUnit descriptors for a prepared SdkRenderFrame.
 * Coupled nodes (ancestor groups + attached connectors) share an atomicGroupId closure
 * so geometry, visual, hit, ports, and route are never split across versions.
 */
export function buildScenePresentationUnits(
  frame: SdkRenderFrame,
  options?: {
    readonly commitCoverage?: readonly UnitCommitCoverage[];
    readonly gpuGeneration?: number;
    readonly surfaceGeneration?: number;
    readonly previousUnits?: readonly ReadyPresentationUnit[];
  },
): readonly ReadyPresentationUnit[] {
  'worklet';
  const { scene } = frame;
  const { stamp, nodes } = scene;
  const count = nodes.length;
  if (!count) return [];
  // Union-find to group parent/child hierarchies and connector endpoints into atomic closures.
  const parent: number[] = [];
  for (let i = 0; i < count; i += 1) parent.push(i);
  const find = (idx: number): number => {
    let cur = idx;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const unite = (a: number, b: number) => {
    if (a < 0 || b < 0 || a >= count || b >= count) return;
    const ra = find(a), rb = find(b);
    if (ra !== rb) {
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    }
  };
  for (let i = 0; i < count; i += 1) {
    const node = nodes[i];
    if (node.parentIndex >= 0) unite(i, node.parentIndex);
    if (node.connection) {
      if (node.connection.sourceIndex >= 0) unite(i, node.connection.sourceIndex);
      if (node.connection.targetIndex >= 0) unite(i, node.connection.targetIndex);
    }
  }
  const groupMembers: Record<number, number[]> = {};
  const groupRoots: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const root = find(i);
    if (!groupMembers[root]) {
      groupMembers[root] = [i];
      groupRoots.push(root);
    } else {
      groupMembers[root].push(i);
    }
  }
  const coverage = (options?.commitCoverage ?? []).filter((entry) => entry.documentRevision <= stamp.documentRevision);
  const previousMap: Record<string, ReadyPresentationUnit> = {};
  if (options?.previousUnits) {
    for (let i = 0; i < options.previousUnits.length; i += 1) {
      const prev = options.previousUnits[i];
      previousMap[prev.unitId] = prev;
    }
  }
  const version = stamp.sceneRevision;
  const units: ReadyPresentationUnit[] = [];
  for (let r = 0; r < groupRoots.length; r += 1) {
    const root = groupRoots[r];
    const indices = groupMembers[root];
    const unitId = `unit:${nodes[root].id}`;
    const atomicGroupId = `group:${nodes[root].id}`;
    const elementGenerations: UnitElementGeneration[] = [];
    for (let m = 0; m < indices.length; m += 1) {
      const node = nodes[indices[m]];
      elementGenerations.push({ id: node.id, elementGeneration: node.elementGeneration });
    }
    const prev = previousMap[unitId];
    const sameContent = !!prev
      && !sceneChanged(prev.producedFrom, stamp)
      && prev.elementGenerations.length === elementGenerations.length
      && prev.elementGenerations.every((eg, idx) =>
        eg.id === elementGenerations[idx].id && eg.elementGeneration === elementGenerations[idx].elementGeneration);
    const unitGeneration = sameContent ? prev.unitGeneration : (prev ? prev.unitGeneration + 1 : 1);
    const resources: VersionedResourceRef[] = [
      { resourceId: `scene:${stamp.documentId}:${stamp.documentGeneration}`, resourceVersion: stamp.sceneRevision, scope: 'cpu' },
    ];
    if (options?.gpuGeneration !== undefined) {
      if (options.surfaceGeneration !== undefined) {
        resources.push({
          resourceId: `surface:${unitId}`,
          resourceVersion: version,
          scope: 'surface',
          gpuGeneration: options.gpuGeneration,
          surfaceGeneration: options.surfaceGeneration,
        });
      } else {
        resources.push({
          resourceId: `gpu:${unitId}`,
          resourceVersion: version,
          scope: 'gpu',
          gpuGeneration: options.gpuGeneration,
        });
      }
    }
    units.push({
      unitId,
      unitGeneration,
      producedFrom: stamp,
      elementGenerations,
      atomicGroupId,
      geometryVersion: version,
      visualVersion: version,
      hitVersion: version,
      portsVersion: version,
      routeVersion: version,
      route: 'skia',
      resources,
      commitCoverage: coverage,
    });
  }
  return units;
}

export function canvasDirtyPasses(previous: CanvasFramePlan | null, next: CanvasFramePlan): number {
  'worklet';
  const { Background, Content, Interaction } = CanvasPass;
  if (!previous || previous.width !== next.width || previous.height !== next.height || previous.pixelRatio !== next.pixelRatio
    || previous.camera.x !== next.camera.x || previous.camera.y !== next.camera.y || previous.camera.zoom !== next.camera.zoom
    || previous.gpuGeneration !== next.gpuGeneration || previous.surfaceGeneration !== next.surfaceGeneration) {
    return Background | Content | Interaction;
  }
  let dirty = sameKeys(previous.background, next.background) ? 0 : Background;
  if (!sameKeys(previous.content, next.content)) dirty |= Content;
  if (!sameKeys(previous.interaction, next.interaction)) dirty |= Interaction;
  if (previous.quality !== next.quality) dirty |= Content;
  if (!sameUnits(previous.units, next.units)) dirty |= Content | Interaction;

  const a = previous.source, b = next.source;
  if (!a || !b) return a || b ? dirty | Content | Interaction : dirty;
  if (sceneChanged(a.stamp, b.stamp) || a.contentOnly !== b.contentOnly || !sameViewport(a.viewport, b.viewport)) {
    dirty |= Content | Interaction;
  }
  if (a.imageRevision !== b.imageRevision || a.density !== b.density) dirty |= Content;
  if (a.showPorts !== b.showPorts) dirty |= Interaction;
  if (a.revision !== b.revision) {
    dirty |= Interaction;
    if (a.moving || b.moving || a.selectionAffectsContent || b.selectionAffectsContent) dirty |= Content;
  }
  return dirty;
}

/** A plan samples one pose and the newest content. A deferred plan never supersedes the last submitted one. */
export function scheduleCanvasFrame(previous: CanvasFramePlan | null, next: CanvasFramePlan, pending: number, held = false,
  force = false, pendingLimit?: 1 | 2) {
  'worklet';
  const dirty = canvasDirtyPasses(previous, next);
  if (!dirty && !force) return 'idle';
  if (held) return 'held';
  return pending >= (pendingLimit ?? GRAPHITE_PENDING_LIMIT) ? 'backpressure' : 'record';
}

/** Commands share the same Surface. A new recording always paints all passes in composition order. */
export function drawCanvasPasses<T, C>(canvas: C, background: (canvas: C) => void, content: (canvas: C) => T,
  interaction: (canvas: C) => void): T {
  'worklet';
  background(canvas);
  const result = content(canvas);
  interaction(canvas);
  return result;
}
