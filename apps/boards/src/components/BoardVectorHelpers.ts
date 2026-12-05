import {
  isJsonObject,
  type BooleanPathOperation, type CanvasEngine, type ElementRecord, type JsonObject,
  type Matrix2D, type Point, type ShapeContour,
} from '@canvexa/core';
import {
  applyPhotoShapeMaskProps, applyPhotoStylePatch, BOARD_ELEMENT_TYPES, breakApartElementPaths,
  canBreakApartElement, clearPhotoShapeMaskProps, combineElementsWithBoolean,
  convertShapeToEditablePathProps, getPhotoMaskShape, getPhotoStyle, isBoardShapeKind,
  isBooleanEligibleElement, isPhotoElement, resetShapeParametricProps,
  type PhotoMaskShapeKind,
} from '../elements';
import { nextFrontOrder } from './BoardHelpers';

/** Applies a shape mask (`none` clears mask) to a photo element in 1 atomic Undo step. */
export function applyPhotoMaskShape(
  engine: CanvasEngine,
  record: ElementRecord,
  maskKind: PhotoMaskShapeKind,
): string | null {
  if (!isPhotoElement(record)) return null;
  const result = maskKind === 'none'
    ? clearPhotoShapeMaskProps(record)
    : applyPhotoShapeMaskProps(record, maskKind);
  if (!result) return null;
  let finalId = record.id;
  engine.transaction(maskKind === 'none' ? 'Clear photo mask' : `Mask photo (${maskKind})`, (tx) => {
    if (!result.convertedToRect) {
      tx.setProps(record.id, result.props);
    } else {
      finalId = tx.create(result.type, {
        transform: record.transform,
        order: record.order,
        parentId: record.parentId,
        locked: record.locked,
        props: result.props,
      });
      tx.remove(record.id);
    }
  });
  return finalId;
}

/** Resets both shape mask and crop framing on a photo in 1 atomic Undo step. */
export function resetPhotoMaskAndCrop(engine: CanvasEngine, record: ElementRecord): string | null {
  if (!isPhotoElement(record)) return null;
  const result = applyPhotoStylePatch(record, { maskShape: 'none', crop: null });
  if (!result) return null;
  let finalId = record.id;
  engine.transaction('Reset photo mask', (tx) => {
    if (!result.convertedToRect) {
      tx.setProps(record.id, result.props);
    } else {
      finalId = tx.create(result.type, {
        transform: record.transform,
        order: record.order,
        parentId: record.parentId,
        locked: record.locked,
        props: result.props,
      });
      tx.remove(record.id);
    }
  });
  return finalId;
}

/** Returns current crop zoom percentage for the active photo (100% when uncropped). */
export function getPhotoCropZoomPercent(record: ElementRecord | undefined): number {
  const style = isPhotoElement(record) ? getPhotoStyle(record) : null;
  if (!style?.crop) return 100;
  const minSpan = Math.max(0.2, Math.min(style.crop[2], style.crop[3]));
  return Math.round(100 / minSpan);
}

/** Steps photo crop zoom in or out around the current crop center in 1 Undo step. */
export function zoomPhotoInsideMask(
  engine: CanvasEngine,
  record: ElementRecord,
  direction: 'in' | 'out',
): string | null {
  const style = isPhotoElement(record) ? getPhotoStyle(record) : null;
  if (!style) return null;
  const [cu, cv, cw, ch] = style.crop ?? [0, 0, 1, 1];
  const factor = direction === 'in' ? 0.85 : 1 / 0.85;
  const nextW = Math.max(0.2, Math.min(1, cw * factor));
  const nextH = Math.max(0.2, Math.min(1, ch * factor));
  const cx = cu + cw * 0.5;
  const cy = cv + ch * 0.5;
  const nextU = Math.max(0, Math.min(1 - nextW, cx - nextW * 0.5));
  const nextV = Math.max(0, Math.min(1 - nextH, cy - nextH * 0.5));
  const isFull = nextW >= 0.995 && nextH >= 0.995;
  const result = applyPhotoStylePatch(record, {
    crop: isFull ? null : [nextU, nextV, nextW, nextH],
  });
  if (!result) return null;
  let finalId = record.id;
  engine.transaction(direction === 'in' ? 'Zoom photo in' : 'Zoom photo out', (tx) => {
    if (!result.convertedToRect) {
      tx.setProps(record.id, result.props);
    } else {
      finalId = tx.create(result.type, {
        transform: record.transform,
        order: record.order,
        parentId: record.parentId,
        locked: record.locked,
        props: result.props,
      });
      tx.remove(record.id);
    }
  });
  return finalId;
}

/** Reads the active photo's mask shape kind safely. */
export function readPhotoMaskKind(record: ElementRecord | undefined): PhotoMaskShapeKind {
  return isPhotoElement(record) ? getPhotoMaskShape(record) : 'none';
}

/** Converts a `boards.shape` into an editable core `path` (1 Undo) or returns an existing `path` ID. */
export function convertSelectionToEditablePath(
  engine: CanvasEngine,
  record: ElementRecord | undefined,
): string | null {
  if (!record || record.locked) return null;
  if (record.type === 'path') return record.id;
  if (!isBooleanEligibleElement(record)) return null;
  const spec = convertShapeToEditablePathProps(record);
  if (!spec) return null;
  let nextId = '';
  engine.transaction('Make editable', (tx) => {
    nextId = tx.create('path', {
      transform: spec.transform,
      order: record.order,
      parentId: record.parentId,
      props: spec.props,
    });
    tx.remove(record.id);
  });
  return nextId || null;
}

/** Combines 2+ selected shapes/paths via Boolean CSG (`unite` | `intersect` | `subtract` | `exclude`) in 1 Undo step. */
export function combineSelectionWithBoolean(
  engine: CanvasEngine,
  selectedIds: readonly string[],
  op: BooleanPathOperation,
): string | null {
  const records = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec && !rec.locked && isBooleanEligibleElement(rec)));
  if (records.length < 2) return null;

  const worldMatrices: Record<string, Matrix2D> = {};
  for (const rec of records) {
    const sceneEl = engine.scene.elements[rec.id];
    if (sceneEl?.worldMatrix) worldMatrices[rec.id] = sceneEl.worldMatrix;
  }

  const spec = combineElementsWithBoolean(op, records, worldMatrices);
  if (!spec) return null;

  const order = nextFrontOrder(engine);
  let createdId = '';
  engine.transaction(`Combine shapes (${op})`, (tx) => {
    createdId = tx.create('path', {
      transform: spec.transform,
      order,
      props: spec.props,
    });
    for (const rec of records) {
      tx.remove(rec.id);
    }
  });
  return createdId || null;
}

/** Splits a multi-contour `path` element into independent `path` elements in 1 Undo step. */
export function breakApartSelectedPath(
  engine: CanvasEngine,
  record: ElementRecord | undefined,
): readonly string[] {
  if (!record || record.locked || !canBreakApartElement(record)) return [];
  const worldMatrix = engine.scene.elements[record.id]?.worldMatrix;
  const specs = breakApartElementPaths(record, worldMatrix);
  if (specs.length <= 1) return [];

  const baseOrder = record.order;
  const createdIds: string[] = [];
  engine.transaction('Break apart path', (tx) => {
    for (let i = 0; i < specs.length; i += 1) {
      const spec = specs[i];
      const id = tx.create('path', {
        transform: spec.transform,
        order: i === 0 ? baseOrder : `${baseOrder}${i}`,
        parentId: record.parentId,
        props: spec.props,
      });
      if (id) createdIds.push(id);
    }
    tx.remove(record.id);
  });
  return createdIds;
}

/** Creates an immediately editable core `path` element from `Draw with Pen` world vertices. */
export function createPenPathElement(
  engine: CanvasEngine,
  worldPoints: readonly Point[],
  closed: boolean,
  isDark: boolean,
): string | null {
  if (worldPoints.length < 2) return null;
  let minX = Infinity;
  let minY = Infinity;
  for (const [x, y] of worldPoints) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  const localPts: Point[] = worldPoints.map(([x, y]) => [x - minX, y - minY]);
  const contour: ShapeContour = {
    from: localPts[0],
    closed,
    segments: localPts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  };
  const order = nextFrontOrder(engine);
  const props: JsonObject = {
    contours: [contour as unknown as JsonObject],
    ...(closed ? { fill: isDark ? '#1E3A8A' : '#DBEAFE' } : {}),
    stroke: {
      color: isDark ? '#60A5FA' : '#007AFF',
      width: 2.5,
      cap: 'round',
      join: 'round',
    },
  };
  let createdId = '';
  engine.transaction('Draw vector path', (tx) => {
    createdId = tx.create('path', {
      transform: { matrix: [1, 0, 0, 1, Math.round(minX), Math.round(minY)] },
      order,
      props,
    });
  });
  return createdId || null;
}

/** Resets all customized parametric green knob properties on a `boards.shape` back to defaults. */
export function resetSelectedShapeHandles(
  engine: CanvasEngine,
  record: ElementRecord | undefined,
): boolean {
  if (!record || record.locked || record.type !== BOARD_ELEMENT_TYPES.shape || !isJsonObject(record.props)) {
    return false;
  }
  if (!isBoardShapeKind(record.props.kind)) return false;
  const defaults = resetShapeParametricProps(record.props.kind);
  const nextProps: Record<string, unknown> = { ...record.props, ...defaults };
  engine.transaction('Reset shape handles', (tx) => {
    tx.setProps(record.id, nextProps as JsonObject);
  });
  return true;
}
