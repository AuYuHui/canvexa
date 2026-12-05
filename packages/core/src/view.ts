import { hitConnector, hitPath } from './connector.js';
import { identity, localPoint, multiply, point, rectangle, transform, transformBounds, transformPoint } from './math.js';
import { connectedIds, connectorGroupRoute, projectConnector } from './scene.js';
import { hitShape, hitShapeMask } from './shape.js';
import type { CameraConstraints, CameraPose, CompositeHitRegion, DrawInstruction, Endpoint, Matrix2D, Point, Rect, SceneSnapshot, ShapeDraw, ShapeMask, StrokePath } from './types.js';
import { check, dictionary } from './validation.js';

export const CAMERA_MIN_ZOOM = 1 / 64;
export const CAMERA_MAX_ZOOM = 32;

function camera(x: number, y: number, zoom: number): CameraPose {
  check(Number.isFinite(x) && Number.isFinite(y) && zoom >= CAMERA_MIN_ZOOM && zoom <= CAMERA_MAX_ZOOM,
    'INVALID_CAMERA', 'Invalid camera pose');
  return Object.freeze({ x, y, zoom });
}

export function screenToWorld(pose: CameraPose, [x, y]: Point): Point {
  check(pose.zoom >= CAMERA_MIN_ZOOM && pose.zoom <= CAMERA_MAX_ZOOM, 'INVALID_CAMERA', 'Invalid camera zoom');
  return point([(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
}

export function panCamera(pose: CameraPose, [dx, dy]: Point): CameraPose {
  return camera(pose.x + dx, pose.y + dy, pose.zoom);
}

function resolveZoomBounds(constraints?: Partial<CameraConstraints>): readonly [min: number, max: number] {
  const rawMin = constraints?.minZoom;
  const rawMax = constraints?.maxZoom;
  const min = rawMin !== undefined && Number.isFinite(rawMin)
    ? Math.max(CAMERA_MIN_ZOOM, Math.min(CAMERA_MAX_ZOOM, rawMin))
    : CAMERA_MIN_ZOOM;
  const max = rawMax !== undefined && Number.isFinite(rawMax)
    ? Math.max(min, Math.min(CAMERA_MAX_ZOOM, rawMax))
    : CAMERA_MAX_ZOOM;
  return [min, max];
}

export function zoomCameraAt(
  pose: CameraPose, anchor: Point, factor: number, constraints?: Partial<CameraConstraints>,
): CameraPose {
  check(Number.isFinite(factor) && factor > 0, 'INVALID_CAMERA', 'Invalid zoom factor');
  const [x, y] = screenToWorld(pose, anchor);
  const [minZoom, maxZoom] = resolveZoomBounds(constraints);
  const zoom = Math.min(maxZoom, Math.max(minZoom, pose.zoom * factor));
  return camera(anchor[0] - x * zoom, anchor[1] - y * zoom, zoom);
}

/** Fits projected world bounds in a viewport measured in canvas dp. */
export function fitCameraToBounds(
  [x, y, width, height]: Rect, [viewportWidth, viewportHeight]: Point, padding = 0,
  constraints?: Partial<CameraConstraints>,
): CameraPose {
  check([x, y, width, height, x + width, y + height, viewportWidth, viewportHeight, padding].every(Number.isFinite)
    && width >= 0 && height >= 0 && padding >= 0
    && viewportWidth > 2 * padding && viewportHeight > 2 * padding,
  'INVALID_CAMERA', 'Invalid camera bounds, viewport or padding');
  const [minZoom, maxZoom] = resolveZoomBounds(constraints);
  const zoom = Math.min(maxZoom, Math.max(minZoom,
    Math.min((viewportWidth - 2 * padding) / width, (viewportHeight - 2 * padding) / height)));
  return camera(viewportWidth / 2 - (x + width / 2) * zoom, viewportHeight / 2 - (y + height / 2) * zoom, zoom);
}

/** Returns an element's projected draw bounds intersected with clip bounding boxes. */
export function getElementDrawBounds(scene: SceneSnapshot, elementId: string): Rect | null {
  const element = scene.elements[elementId];
  if (!element || element.effectiveOpacity === 0 || !element.worldBounds || !element.draw.length) return null;
  const [x, y, width, height] = element.worldBounds;
  const outset = (element.connection?.style.width ?? 0) / 2;
  let x0 = x - outset, y0 = y - outset, x1 = x + width + outset, y1 = y + height + outset;
  for (const clipId of element.clipChain ?? []) {
    const clip = scene.elements[clipId].worldClipBounds;
    if (!clip) continue;
    x0 = Math.max(x0, clip[0]);
    y0 = Math.max(y0, clip[1]);
    x1 = Math.min(x1, clip[0] + clip[2]);
    y1 = Math.min(y1, clip[1] + clip[3]);
  }
  return x1 < x0 || y1 < y0 ? null : [x0, y0, x1 - x0, y1 - y0];
}

/** Returns projected draw bounds for the whole scene or specified subtrees. */
export function getSceneBounds(scene: SceneSnapshot, elementIds?: readonly string[]): Rect | null {
  const included = elementIds && new Set(elementIds);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const id of scene.order) {
    const element = scene.elements[id];
    if (included && !included.has(id)) {
      if (element.parentId === null || !included.has(element.parentId)) continue;
      included.add(id);
    }
    const bounds = getElementDrawBounds(scene, id);
    if (!bounds) continue;
    const [x, y, width, height] = bounds;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  return left === Infinity ? null : Object.freeze([left, top, right - left, bottom - top]);
}

function reprojectMovedConnectors(
  scene: SceneSnapshot,
  elements: Record<string, SceneSnapshot['elements'][string]>,
  moved: ReadonlySet<string>,
): void {
  const endpointAnchor = (endpoint: Endpoint) =>
    'point' in endpoint ? { position: endpoint.point } : elements[endpoint.elementId].ports.find(({ id }) => id === endpoint.portId);
  const affectedConnections = new Set<string>();
  for (const id of moved) {
    for (const connectionId of connectedIds(scene, id)) affectedConnections.add(connectionId);
  }
  for (const id of affectedConnections) {
    const element = elements[id];
    if (!element.connection || element.status !== 'ready') continue;
    const { source, target } = element.connection;
    const from = endpointAnchor(source);
    const to = endpointAnchor(target);
    if (from && to) {
      elements[id] = Object.freeze({
        ...element,
        ...projectConnector(element.connection, from, to, connectorGroupRoute(elements, element.connection)),
      });
    }
  }
}

export function translatePreview(scene: SceneSnapshot, targetId: string, [dx, dy]: Point): SceneSnapshot {
  if (dx === 0 && dy === 0) return scene;
  const elements = dictionary(scene.elements);
  const moved = new Set<string>();
  for (const id of scene.order) {
    const element = scene.elements[id];
    if (id !== targetId && (element.parentId === null || !moved.has(element.parentId))) continue;
    moved.add(id);
    const [a, b, c, d, x, y] = element.worldMatrix;
    const { worldBounds, worldClipBounds } = element;
    elements[id] = Object.freeze({
      ...element,
      worldMatrix: transform({ matrix: [a, b, c, d, x + dx, y + dy] }).matrix,
      worldBounds: worldBounds && rectangle([worldBounds[0] + dx, worldBounds[1] + dy, worldBounds[2], worldBounds[3]]),
      ...(worldClipBounds ? { worldClipBounds: rectangle([
        worldClipBounds[0] + dx, worldClipBounds[1] + dy, worldClipBounds[2], worldClipBounds[3],
      ]) } : {}),
      ports: Object.freeze(element.ports.map((port) => Object.freeze({
        ...port, position: point([port.position[0] + dx, port.position[1] + dy]),
      }))),
    });
  }
  reprojectMovedConnectors(scene, elements, moved);
  return Object.freeze({ ...scene, elements: Object.freeze(elements) });
}

function previewNormal([a, b, c, d]: Matrix2D, [x, y]: Point): Point {
  const nx = a * x + c * y;
  const ny = b * x + d * y;
  const length = Math.hypot(nx, ny);
  check(length > 0 && Number.isFinite(length), 'INVALID_TRANSFORM', 'Invalid transformed port normal');
  return point([nx / length, ny / length], 'world port normal');
}

/** Applies one world-space affine matrix to a target set and its descendants in a preview scene. */
export function affinePreview(scene: SceneSnapshot, targetIds: readonly string[], worldMatrixDelta: Matrix2D): SceneSnapshot {
  const matrix = transform({ matrix: worldMatrixDelta }).matrix;
  if (matrix.every((value, index) => value === identity[index])) return scene;
  const targets = new Set(targetIds);
  if (!targets.size) return scene;
  const elements = dictionary(scene.elements);
  const moved = new Set<string>();
  for (const id of scene.order) {
    const element = scene.elements[id];
    const inSubtree = element.parentId !== null && moved.has(element.parentId);
    if (!targets.has(id) && !inSubtree) continue;
    moved.add(id);
    const nextWorldMatrix = transform({ matrix: multiply(matrix, element.worldMatrix) }).matrix;
    const nextWorldBounds = element.bounds && transformBounds(nextWorldMatrix, element.bounds);
    const nextWorldClipBounds = element.clip && transformBounds(nextWorldMatrix, element.clip);
    elements[id] = Object.freeze({
      ...element,
      worldMatrix: nextWorldMatrix,
      worldBounds: nextWorldBounds,
      ...(nextWorldClipBounds ? { worldClipBounds: nextWorldClipBounds } : {}),
      ports: Object.freeze(element.ports.map((port) => Object.freeze({
        ...port,
        position: transformPoint(matrix, port.position),
        ...(port.normal ? { normal: previewNormal(matrix, port.normal) } : {}),
      }))),
    });
  }
  reprojectMovedConnectors(scene, elements, moved);
  return Object.freeze({ ...scene, elements: Object.freeze(elements) });
}

function contains([left, top, width, height]: Rect, x: number, y: number): boolean {
  'worklet';
  return x >= left && x <= left + width && y >= top && y <= top + height;
}

export { localPoint } from './math.js';

export function hitAffineRect(bounds: Rect, worldBounds: Rect, matrix: Matrix2D, x: number, y: number): boolean {
  'worklet';
  return contains(worldBounds, x, y) && contains(bounds, ...localPoint(matrix, x, y));
}

export function hitAffineClip(bounds: Rect, worldBounds: Rect, matrix: Matrix2D, shape: ShapeMask | undefined, x: number, y: number): boolean {
  'worklet';
  if (!contains(worldBounds, x, y)) return false;
  const [localX, localY] = localPoint(matrix, x, y);
  return contains(bounds, localX, localY) && (!shape || hitShapeMask(shape, localX, localY));
}

export function hitAffineShape(shape: ShapeDraw, worldBounds: Rect, matrix: Matrix2D, x: number, y: number): boolean {
  'worklet';
  return contains(worldBounds, x, y) && hitShape(shape, ...localPoint(matrix, x, y));
}

export function hitCompositeRegion(
  regions: readonly CompositeHitRegion[], matrix: Matrix2D, x: number, y: number,
): CompositeHitRegion | null {
  'worklet';
  const [localX, localY] = localPoint(matrix, x, y);
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const region = regions[index];
    if (contains(region.bounds, localX, localY)) return region;
  }
  return null;
}

export function singleShape(draw: readonly DrawInstruction[]): ShapeDraw | null {
  const first = draw[0];
  return draw.length === 1 && first.kind === 'shape' ? first : null;
}

/** Whether the element can present content at a point, before testing its own geometry. */
export function isScenePointVisible(scene: SceneSnapshot, elementId: string, [x, y]: Point): boolean {
  const element = scene.elements[elementId];
  if (!element || element.effectiveOpacity === 0) return false;
  if (!element.clipChain) return true;
  return element.clipChain.every((id) => {
    const owner = scene.elements[id];
    return !!owner.clip && !!owner.worldClipBounds && hitAffineClip(owner.clip, owner.worldClipBounds, owner.worldMatrix, owner.clipShape, x, y);
  });
}

export function hitTest(scene: SceneSnapshot, worldPoint: Point): string | null {
  const [x, y] = point(worldPoint);
  for (let index = scene.order.length - 1; index >= 0; index -= 1) {
    const element = scene.elements[scene.order[index]];
    if (!element.worldBounds || !element.bounds || element.effectiveOpacity === 0
      || (element.clipChain && !isScenePointVisible(scene, element.id, [x, y]))) continue;
    if (element.connection) {
      const stroke = element.draw[0];
      if (stroke?.kind !== 'line' && stroke?.kind !== 'path') continue;
      const path: StrokePath = stroke.kind === 'path' ? stroke : {
        from: stroke.from, segments: [{ kind: 'line', to: stroke.to }],
      };
      const decorations = element.connection.decorations;
      const hit = decorations ? hitConnector(path, decorations, stroke.width, x, y) : hitPath(path, stroke.width, x, y);
      if (hit) return element.id;
      continue;
    }
    const shape = singleShape(element.draw);
    if (shape ? hitAffineShape(shape, element.worldBounds, element.worldMatrix, x, y)
      : hitAffineRect(element.bounds, element.worldBounds, element.worldMatrix, x, y)) return element.id;
  }
  return null;
}
