import { hitConnector, hitPath } from './connector.js';
import { point, rectangle, transform } from './math.js';
import { connectedIds, projectConnector } from './scene.js';
import type { CameraPose, Endpoint, Matrix2D, Point, Rect, SceneSnapshot, StrokePath } from './types.js';
import { check, dictionary } from './validation.js';

const MIN_ZOOM = 1 / 64;
const MAX_ZOOM = 32;

function camera(x: number, y: number, zoom: number): CameraPose {
  check(Number.isFinite(x) && Number.isFinite(y) && zoom >= MIN_ZOOM && zoom <= MAX_ZOOM,
    'INVALID_CAMERA', 'Invalid camera pose');
  return Object.freeze({ x, y, zoom });
}

export function screenToWorld(pose: CameraPose, [x, y]: Point): Point {
  check(pose.zoom >= MIN_ZOOM && pose.zoom <= MAX_ZOOM, 'INVALID_CAMERA', 'Invalid camera zoom');
  return point([(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
}

export function panCamera(pose: CameraPose, [dx, dy]: Point): CameraPose {
  return camera(pose.x + dx, pose.y + dy, pose.zoom);
}

export function zoomCameraAt(pose: CameraPose, anchor: Point, factor: number): CameraPose {
  check(Number.isFinite(factor) && factor > 0, 'INVALID_CAMERA', 'Invalid zoom factor');
  const [x, y] = screenToWorld(pose, anchor);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pose.zoom * factor));
  return camera(anchor[0] - x * zoom, anchor[1] - y * zoom, zoom);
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
    const worldBounds = element.worldBounds;
    elements[id] = Object.freeze({
      ...element,
      worldMatrix: transform({ matrix: [a, b, c, d, x + dx, y + dy] }).matrix,
      worldBounds: worldBounds && rectangle([worldBounds[0] + dx, worldBounds[1] + dy, worldBounds[2], worldBounds[3]]),
      ports: Object.freeze(element.ports.map((port) => Object.freeze({
        ...port, position: point([port.position[0] + dx, port.position[1] + dy]),
      }))),
    });
  }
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
    if (from && to) elements[id] = Object.freeze({ ...element, ...projectConnector(element.connection, from, to) });
  }
  return Object.freeze({ ...scene, elements: Object.freeze(elements) });
}

function contains([left, top, width, height]: Rect, x: number, y: number): boolean {
  'worklet';
  return x >= left && x <= left + width && y >= top && y <= top + height;
}

/** The matrix and its bounds have already passed Scene projection. */
export function hitAffineRect(bounds: Rect, worldBounds: Rect, [a, b, c, d, tx, ty]: Matrix2D, x: number, y: number): boolean {
  'worklet';
  if (!contains(worldBounds, x, y)) return false;
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  const na = a / scale;
  const nb = b / scale;
  const nc = c / scale;
  const nd = d / scale;
  const determinant = (na * nd - nb * nc) * scale;
  const dx = x - tx;
  const dy = y - ty;
  return contains(bounds, (nd * dx - nc * dy) / determinant, (na * dy - nb * dx) / determinant);
}

export function hitTest(scene: SceneSnapshot, worldPoint: Point): string | null {
  const [x, y] = point(worldPoint);
  for (let index = scene.order.length - 1; index >= 0; index -= 1) {
    const element = scene.elements[scene.order[index]];
    if (!element.worldBounds || !element.bounds) continue;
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
    if (hitAffineRect(element.bounds, element.worldBounds, element.worldMatrix, x, y)) return element.id;
  }
  return null;
}
