import { isConnector } from './document.js';
import { aroundPoint, equalTransform, point, transform } from './math.js';
import type { CanvasDocument, Matrix2D, Point, SceneSnapshot, TransformCommand, TransformGuard, TransformOperation } from './types.js';
import { CanvasError, check, integer, isObject } from './validation.js';

export function captureTransformGuard(document: CanvasDocument, scene: SceneSnapshot, id: string): TransformGuard {
  const first = document.elements[id];
  const prepared = scene.elements[id];
  check(!prepared?.locked && !prepared?.hasLockedDescendant, 'ELEMENT_LOCKED', 'Element cannot move while its subtree is locked');
  check(first && !isConnector(first) && prepared.status === 'ready' && !prepared.hiddenByCollapse,
    'UNAVAILABLE_TARGET', 'Element cannot start a transform');
  check(!prepared.layoutDragDisabled, 'LAYOUT_DRAG_DISABLED', 'The parent flow disables ordinary dragging for this item');
  const { documentId, documentGeneration, documentRevision, registryRevision, metricsRevision } = scene.stamp;
  const chain: TransformGuard['chain'][number][] = [];
  let record: CanvasDocument['elements'][string] | undefined = first;
  while (record) {
    const element = scene.elements[record.id];
    const geometry: unknown[] = element.clip || element.opacity !== undefined
      ? [element.bounds, element.ports, element.clip ?? null, element.opacity ?? 1] : [element.bounds, element.ports];
    if (element.clipShape || record.collapsed) geometry.push({ clipShape: element.clipShape, collapsed: record.collapsed });
    chain.push(Object.freeze({
      id: record.id, elementGeneration: element.elementGeneration, transform: record.transform,
      geometryKey: JSON.stringify(record.layout || element.layoutMatrix
        ? [...geometry, record.layout, element.layoutMatrix, element.layoutDragDisabled ?? false] : geometry),
    }));
    record = record.parentId === null ? undefined : document.elements[record.parentId];
  }
  return Object.freeze({
    documentId, documentGeneration, documentRevision, registryRevision, metricsRevision, chain: Object.freeze(chain),
  });
}

export function sameGuard(a: TransformGuard, b: TransformGuard): boolean {
  return a.documentId === b.documentId && a.documentGeneration === b.documentGeneration
    && a.registryRevision === b.registryRevision && a.metricsRevision === b.metricsRevision
    && a.chain.length === b.chain.length && a.chain.every((entry, index) => {
      const other = b.chain[index];
      return other && entry.id === other.id && entry.elementGeneration === other.elementGeneration
        && entry.geometryKey === other.geometryKey && equalTransform(entry.transform, other.transform);
    });
}

export function validateTransformGuardShape(guard: unknown): TransformGuard {
  check(isObject(guard) && Array.isArray(guard.chain) && guard.chain.length > 0 && guard.chain.length <= 32
    && guard.chain.every((entry) => isObject(entry) && typeof entry.id === 'string'
      && isObject(entry.transform) && Array.isArray(entry.transform.matrix)),
  'INVALID_GUARD', 'Invalid transform ancestry');
  integer(guard.documentRevision, 0, 'guard document revision');
  return guard as unknown as TransformGuard;
}

export function normalizeTransformOperation(input: unknown): TransformOperation {
  if (Array.isArray(input)) {
    return Object.freeze({ kind: 'translate', delta: point(input, 'world displacement') });
  }
  check(isObject(input), 'INVALID_TRANSFORM', 'Expected a transform delta or operation');
  switch (input.kind) {
    case 'translate':
      return Object.freeze({ kind: 'translate', delta: point(input.delta, 'world displacement') });
    case 'scale': {
      check(typeof input.sx === 'number' && Number.isFinite(input.sx) && input.sx !== 0
        && typeof input.sy === 'number' && Number.isFinite(input.sy) && input.sy !== 0,
      'INVALID_TRANSFORM', 'Scale factors must be finite and non-zero');
      const pivot = input.pivot === undefined ? undefined : point(input.pivot, 'transform pivot');
      return Object.freeze({ kind: 'scale', sx: input.sx, sy: input.sy, ...(pivot ? { pivot } : {}) });
    }
    case 'rotate': {
      check(typeof input.radians === 'number' && Number.isFinite(input.radians),
        'INVALID_TRANSFORM', 'Rotation angle must be a finite number in radians');
      const pivot = input.pivot === undefined ? undefined : point(input.pivot, 'transform pivot');
      return Object.freeze({ kind: 'rotate', radians: input.radians, ...(pivot ? { pivot } : {}) });
    }
    case 'matrix': {
      const matrix = transform({ matrix: input.matrix }).matrix;
      const pivot = input.pivot === undefined ? undefined : point(input.pivot, 'transform pivot');
      return Object.freeze({ kind: 'matrix', matrix, ...(pivot ? { pivot } : {}) });
    }
    default:
      throw new CanvasError('INVALID_TRANSFORM', 'Unsupported transform operation kind');
  }
}

export function transformOperationMatrix(operation: TransformOperation): Matrix2D {
  switch (operation.kind) {
    case 'translate': {
      const [dx, dy] = point(operation.delta, 'world displacement');
      return transform({ matrix: [1, 0, 0, 1, dx, dy] }).matrix;
    }
    case 'scale': {
      const pivot: Point = operation.pivot ?? [0, 0];
      return transform({ matrix: aroundPoint([operation.sx, 0, 0, operation.sy, 0, 0], pivot) }).matrix;
    }
    case 'rotate': {
      const pivot: Point = operation.pivot ?? [0, 0];
      const cos = Math.cos(operation.radians);
      const sin = Math.sin(operation.radians);
      return transform({ matrix: aroundPoint([cos, sin, -sin, cos, 0, 0], pivot) }).matrix;
    }
    case 'matrix': {
      const pivot: Point = operation.pivot ?? [0, 0];
      return transform({ matrix: aroundPoint(operation.matrix, pivot) }).matrix;
    }
  }
}

export function resolveCommandGuards(command: TransformCommand): readonly TransformGuard[] {
  const raw = command.guards === undefined ? [command.guard] : command.guards;
  check(Array.isArray(raw) && raw.length > 0, 'INVALID_GUARD', 'Transform command requires at least one guard');
  const seen = new Set<string>();
  const guards = raw.map((entry) => {
    const validated = validateTransformGuardShape(entry);
    const targetId = validated.chain[0].id;
    check(!seen.has(targetId), 'INVALID_GUARD', 'Duplicate transform target in command');
    seen.add(targetId);
    return validated;
  });
  return guards;
}

export function resolveCommandOperation(command: TransformCommand): TransformOperation {
  if (command.operation !== undefined) return normalizeTransformOperation(command.operation);
  check(command.delta !== undefined, 'INVALID_TRANSFORM', 'Transform command requires a delta or operation');
  return normalizeTransformOperation(command.delta);
}

export function formatTransformLabel(targetIds: readonly string[], operation: TransformOperation): string {
  if (targetIds.length === 1 && operation.kind === 'translate') return 'Translate ' + targetIds[0];
  const verb = operation.kind === 'translate' ? 'Translate'
    : operation.kind === 'scale' ? 'Scale'
      : operation.kind === 'rotate' ? 'Rotate' : 'Transform';
  return targetIds.length === 1 ? `${verb} ${targetIds[0]}` : `${verb} selection`;
}

/**
 * Returns true if two guard sets share a target or have an ancestor-descendant
 * transform read/write conflict (§5.4).
 */
export function guardHasTargetOrAncestorConflict(
  left: readonly TransformGuard[],
  right: readonly TransformGuard[],
): boolean {
  const leftTargets = new Set<string>();
  const leftAncestry = new Set<string>();
  for (const guard of left) {
    leftTargets.add(guard.chain[0].id);
    for (const entry of guard.chain) leftAncestry.add(entry.id);
  }
  for (const guard of right) {
    const targetId = guard.chain[0].id;
    if (leftAncestry.has(targetId)) return true;
    for (const entry of guard.chain) {
      if (leftTargets.has(entry.id)) return true;
    }
  }
  return false;
}

/**
 * Rebases a pending session's guard after an earlier command in the same chain settles.
 * Updates direct target guards, splices updated ancestor chains, and advances documentRevision.
 */
export function rebaseGuardFromSettled(
  guard: TransformGuard,
  settledTargets: readonly TransformGuard[],
  documentRevision: number,
): TransformGuard {
  const byTarget = new Map<string, TransformGuard>();
  for (const entry of settledTargets) byTarget.set(entry.chain[0].id, entry);
  const direct = byTarget.get(guard.chain[0].id);
  if (direct) return direct;
  for (let index = 1; index < guard.chain.length; index += 1) {
    const ancestor = byTarget.get(guard.chain[index].id);
    if (ancestor) {
      return Object.freeze({
        ...guard,
        documentRevision,
        chain: Object.freeze([...guard.chain.slice(0, index), ...ancestor.chain]),
      });
    }
  }
  return Object.freeze({ ...guard, documentRevision });
}
