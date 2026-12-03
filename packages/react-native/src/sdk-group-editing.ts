import type { SceneStamp } from '@canvexa/core';

interface CanvasGroupTarget {
  readonly id: string;
  readonly elementGeneration: number;
}

interface GroupScene {
  readonly stamp: Pick<SceneStamp, 'documentGeneration' | 'sceneRevision'>;
  readonly nodes: readonly (CanvasGroupTarget & {
    readonly group: boolean;
    readonly locked?: true;
    readonly opacity: number;
    readonly parentIndex: number;
  })[];
}

export interface CanvasGroupPath {
  readonly documentGeneration: number;
  readonly groups: readonly CanvasGroupTarget[];
}

export interface CanvasGroupScope extends CanvasGroupPath {
  readonly sceneRevision: number;
  readonly members: Readonly<Partial<Record<string, true>>>;
}

/** Reproject a view-local group path against a new parent-first scene. */
export function resolveCanvasGroupScope(scene: GroupScene, path: CanvasGroupPath | null): CanvasGroupScope | null {
  'worklet';
  if (!path || path.documentGeneration !== scene.stamp.documentGeneration) return null;
  let root = -1;
  let count = 0;
  for (const { id, elementGeneration } of path.groups) {
    const index = scene.nodes.findIndex((node) => node.id === id && node.elementGeneration === elementGeneration
      && node.group && !node.locked && node.opacity > 0);
    if (index < 0 || index === root) break;
    if (root !== -1) {
      let parent = scene.nodes[index].parentIndex;
      while (parent > root) parent = scene.nodes[parent].parentIndex;
      if (parent !== root) break;
    }
    root = index;
    count += 1;
  }
  if (root < 0) return null;
  const entries: (readonly [string, true])[] = [];
  const included: boolean[] = [];
  included[root] = true;
  for (let index = root + 1; index < scene.nodes.length; index += 1) {
    const node = scene.nodes[index];
    if (included[node.parentIndex]) {
      included[index] = true;
      entries.push([node.id, true]);
    }
  }
  const groups = count === path.groups.length ? path.groups : path.groups.slice(0, count);
  return { documentGeneration: path.documentGeneration, sceneRevision: scene.stamp.sceneRevision, groups, members: Object.fromEntries(entries) };
}

export function canvasGroupAllows(scope: CanvasGroupScope | null | undefined, id: string): boolean {
  'worklet';
  return !scope || scope.members[id] === true;
}

export function enterCanvasGroupScope(scene: GroupScene, scope: CanvasGroupScope | null,
  target: CanvasGroupTarget): CanvasGroupScope | null {
  'worklet';
  if (!canvasGroupAllows(scope, target.id)) return null;
  const documentGeneration = scene.stamp.documentGeneration;
  if (scope && (scope.documentGeneration !== documentGeneration || scope.sceneRevision !== scene.stamp.sceneRevision)) return null;
  const groups = [...(scope?.groups ?? []), { id: target.id, elementGeneration: target.elementGeneration }];
  const next = resolveCanvasGroupScope(scene, { documentGeneration, groups });
  return next?.groups.length === groups.length ? next : null;
}

export function sameCanvasGroupPath(first: CanvasGroupPath | null, second: CanvasGroupPath | null): boolean {
  'worklet';
  if (!first || !second) return first === second;
  return first.documentGeneration === second.documentGeneration && first.groups.length === second.groups.length
    && first.groups.every(({ id, elementGeneration }, index) =>
      id === second.groups[index].id && elementGeneration === second.groups[index].elementGeneration);
}
