import {
  canProjectAffine, connectorBounds, connectorControlHandles, connectorDecorations, connectorPath,
  connectorPathMidpoint, hitAffineClip, hitAffineRect, hitAffineShape, hitCompositeRegion, hitConnector,
  imageCropHandles, imageCropRect, localPoint, multiplyMatrix2D, pathControlHandles, sameRuntimeHit,
  type CompositeHitRegion, type ConnectorAnchor, type ConnectorDecorations, type ConnectorControlHandle,
  type ConnectorGroupRoute, type ConnectorRouteBoundary, type ConnectorRoutePlan, type ImageCropGesture,
  type Matrix2D, type PathControlHandle, type Point, type Rect, type StrokePath,
} from '@canvexa/core';
import { CANVAS_ANIMATED_IMAGE_LIMITS, type AnimatedImageSource } from './animated-image-playback.js';
import type { ReconnectPreview } from './sdk-reconnect.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { canvasGroupAllows, type CanvasGroupScope } from './sdk-group-editing.js';
import { mapSelectionPoint, type SelectionAffine } from './sdk-selection-transform.js';
import { nearestCanvasTextCaret, type CanvasTextCaret, type CanvasTextRange, type CanvasTextSelectionLayout } from './sdk-text-selection.js';
import { queryViewIndex } from './sdk-view-index.js';
import { runUiHit, type UiHitRuntime } from './ui-hit-runtime.js';
import { type CanvasToolbarTarget, type Connection, type MovedNodes, type Node, type SdkRenderFrame, type SdkScene, noMovedNodes } from './sdk-scene-types.js';

export function movedNodes(scene: SdkScene, target: string | readonly string[] | undefined): MovedNodes {
  'worklet';
  if (target === undefined) return noMovedNodes;
  const targets = typeof target === 'string' ? null : new Set(target);
  const mask: boolean[] = [];
  const indices: number[] = [];
  const connections = new Set<number>();
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const { id, parentIndex, connectionIndices } = scene.nodes[index];
    const moved = (targets ? targets.has(id) : id === target) || (parentIndex >= 0 && mask[parentIndex]);
    mask.push(moved);
    if (!moved) continue;
    indices.push(index);
    for (const connectionIndex of connectionIndices) connections.add(connectionIndex);
  }
  return { mask, indices, connections: [...connections] };
}

function transformControlBounds(scene: SdkScene, node: Node, moved: readonly boolean[]): Rect | null {
  'worklet';
  if (!node.transformBounds) return null;
  const [x, y, width, height] = node.transformBounds;
  let left = x, top = y, right = x + width, bottom = y + height;
  // A stationary ancestor clips rendering, but cannot resize the selected objects' handles.
  for (const index of node.clipChain) {
    const clip = moved[index] ? scene.nodes[index].clip : null;
    if (!clip) continue;
    const [cx, cy, cw, ch] = clip.worldBounds;
    left = Math.max(left, cx); top = Math.max(top, cy);
    right = Math.min(right, cx + cw); bottom = Math.min(bottom, cy + ch);
  }
  return left <= right && top <= bottom ? [left, top, right - left, bottom - top] : null;
}

export function selectionLayout(scene: SdkScene, ids: readonly string[]): { bounds: Rect; moved: MovedNodes } | null {
  'worklet';
  if (!ids.length) return null;
  const moved = movedNodes(scene, ids);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let editable = false;
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (node.locked || node.hasLockedDescendant) return null;
    editable ||= !!node.guard || !!(node.connection && (node.connection.sourceIndex < 0 || node.connection.targetIndex < 0));
    const bounds = transformControlBounds(scene, node, moved.mask);
    if (!bounds) continue;
    const [x, y, width, height] = bounds;
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x + width); bottom = Math.max(bottom, y + height);
  }
  return !editable || left === Infinity ? null : { bounds: [left, top, right - left, bottom - top], moved };
}

export function position(point: Point, moved: boolean | undefined, delta: Point, affine?: SelectionAffine): Point {
  'worklet';
  if (!moved) return point;
  return affine ? mapSelectionPoint(affine.matrix, point) : [point[0] + delta[0], point[1] + delta[1]];
}

export function insideClips(scene: SdkScene, chain: readonly number[], [x, y]: Point, moved: readonly boolean[], [dx, dy]: Point,
  affine?: SelectionAffine): boolean {
  'worklet';
  for (const index of chain) {
    const owner = scene.nodes[index];
    const clip = owner.clip;
    const offset = moved[index];
    const p = affine && offset ? mapSelectionPoint(affine.inverse, [x, y]) : [x - (offset ? dx : 0), y - (offset ? dy : 0)] as const;
    if (!clip || !hitAffineClip(clip.bounds, clip.worldBounds, owner.matrix, clip.shape, ...p)) return false;
  }
  return true;
}

export function textSelectionNode(scene: SdkScene, layout: CanvasTextSelectionLayout): Node | null {
  'worklet';
  if (!sameCanvasSceneStamp(scene.stamp, layout.stamp)) return null;
  const node = scene.nodes[layout.nodeIndex];
  return node?.id === layout.elementId && node.elementGeneration === layout.elementGeneration && node.opacity ? node : null;
}

export function effectiveNodeMatrix(matrix: Matrix2D, moved: boolean, [dx, dy]: Point, affine?: SelectionAffine): Matrix2D {
  'worklet';
  if (!moved) return matrix;
  if (affine) return multiplyMatrix2D(affine.matrix, matrix);
  const [a, b, c, d, tx, ty] = matrix;
  return [a, b, c, d, tx + dx, ty + dy];
}

export function hitCanvasTextCaret(
  { scene, moved, delta, affine }: SdkRenderFrame, layout: CanvasTextSelectionLayout, pointer: Point, clampToText = false,
): CanvasTextCaret | null {
  'worklet';
  const node = textSelectionNode(scene, layout);
  if (!node) return null;
  const local = localPoint(effectiveNodeMatrix(node.matrix, moved[layout.nodeIndex], delta, affine), ...pointer);
  const [x, y, width, height] = layout.bounds;
  if (!clampToText && (local[0] < x || local[0] > x + width || local[1] < y || local[1] > y + height
    || !insideClips(scene, node.clipChain, pointer, moved, delta, affine))) return null;
  return nearestCanvasTextCaret(layout, local);
}

export function hitCanvasTextHandle(
  { scene, moved, delta, affine, zoom }: SdkRenderFrame, layout: CanvasTextSelectionLayout, range: CanvasTextRange, pointer: Point,
): 'anchor' | 'focus' | null {
  'worklet';
  const node = textSelectionNode(scene, layout);
  if (!node || range.start === range.end || !insideClips(scene, node.clipChain, pointer, moved, delta, affine)) return null;
  const matrix = effectiveNodeMatrix(node.matrix, moved[layout.nodeIndex], delta, affine);
  const anchor = mapSelectionPoint(matrix, [range.anchor.x, range.anchor.bottom]);
  const focus = mapSelectionPoint(matrix, [range.focus.x, range.focus.bottom]);
  const first = Math.hypot(pointer[0] - anchor[0], pointer[1] - anchor[1]);
  const last = Math.hypot(pointer[0] - focus[0], pointer[1] - focus[1]);
  return Math.min(first, last) > 10 / zoom ? null : first <= last ? 'anchor' : 'focus';
}

export function hitCanvasPathControl(scene: SdkScene, index: number, pointer: Point, zoom: number): PathControlHandle | null {
  'worklet';
  const node = scene.nodes[index];
  if (!node?.pathEditable || !node.shape || !insideClips(scene, node.clipChain, pointer, [], [0, 0])) return null;
  let distance = 14 / zoom;
  let result: PathControlHandle | null = null;
  for (const handle of pathControlHandles(node.shape, node.matrix, node.pathControls)) {
    const length = Math.hypot(handle.world[0] - pointer[0], handle.world[1] - pointer[1]);
    if (length < distance && insideClips(scene, node.clipChain, handle.world, [], [0, 0])) {
      result = handle;
      distance = length;
    }
  }
  return result;
}

export function hitCanvasImageCrop(scene: SdkScene, index: number, pointer: Point, zoom: number): ImageCropGesture | null {
  'worklet';
  const node = scene.nodes[index];
  if (!node?.imageCrop || !insideClips(scene, node.clipChain, pointer, [], [0, 0])) return null;
  const rect = imageCropRect(node.imageCrop.rect, node.imageCrop.crop);
  let nearest = 12 / zoom;
  let result: ImageCropGesture | null = null;
  for (const { grip, world } of imageCropHandles(rect, node.matrix)) {
    const distance = Math.hypot(world[0] - pointer[0], world[1] - pointer[1]);
    if (distance < nearest && insideClips(scene, node.clipChain, world, [], [0, 0])) {
      nearest = distance;
      result = { grip, start: pointer };
    }
  }
  if (result) return result;
  const [x, y] = localPoint(node.matrix, ...pointer);
  return x >= rect[0] && x <= rect[0] + rect[2] && y >= rect[1] && y <= rect[1] + rect[3]
    ? { grip: [0, 0], start: pointer } : null;
}

export const SELECTED_PORT_BADGE_OFFSET = 22;

export function selectedPortBadgeCenter(point: Point, normal: Point | undefined, zoom: number): Point {
  'worklet';
  if (!normal) return point;
  const len = Math.hypot(normal[0], normal[1]);
  if (len <= 1e-6) return point;
  const offset = SELECTED_PORT_BADGE_OFFSET / Math.max(1e-6, zoom);
  return [point[0] + (normal[0] / len) * offset, point[1] + (normal[1] / len) * offset];
}

export function effectiveConnectorControlPlan(
  connection: Pick<Connection, 'route' | 'routePlan'>,
): ConnectorRoutePlan | undefined {
  'worklet';
  if (connection.routePlan) return connection.routePlan;
  if (connection.route === 'bezier') return { kind: 'quadratic', controls: [[0.5, 0]] };
  if (connection.route === 'smoothstep') return { kind: 'polyline', controls: [[0.5, 0]] };
  return undefined;
}

export function hitCanvasConnectorControl(node: Node, [x, y]: Point, zoom: number): ConnectorControlHandle | null {
  'worklet';
  if (!node.connection || node.locked || !node.opacity) return null;
  const routePlan = effectiveConnectorControlPlan(node.connection);
  if (!routePlan) return null;
  let closest = 14 / zoom;
  let result: ConnectorControlHandle | null = null;
  for (const handle of connectorControlHandles({ ...node.connection, routePlan })) {
    const distance = Math.hypot(handle.world[0] - x, handle.world[1] - y);
    if (distance < closest) {
      closest = distance;
      result = handle;
    }
  }
  return result;
}

function transformAnchor(anchor: ConnectorAnchor, matrix: Matrix2D): ConnectorAnchor {
  'worklet';
  const position = mapSelectionPoint(matrix, anchor.position);
  if (!anchor.normal) return { position };
  const [a, b, c, d] = matrix;
  const [x, y] = anchor.normal;
  const nx = a * x + c * y, ny = b * x + d * y;
  const scale = Math.hypot(nx, ny);
  return { position, normal: [nx / scale, ny / scale] };
}

function groupRouteBoundaries(scene: SdkScene, endpoint: number, moved: readonly boolean[], delta: Point,
  affine?: SelectionAffine): readonly ConnectorRouteBoundary[] {
  'worklet';
  const boundaries: ConnectorRouteBoundary[] = [];
  for (let index = scene.nodes[endpoint]?.parentIndex ?? -1; index >= 0; index = scene.nodes[index].parentIndex) {
    const { id, bounds, matrix } = scene.nodes[index];
    if (!bounds || bounds[2] <= 0 || bounds[3] <= 0) continue;
    const [a, b, c, d, x, y] = matrix;
    const effective: Matrix2D = !moved[index] ? matrix : affine ? multiplyMatrix2D(affine.matrix, matrix)
      : [a, b, c, d, x + delta[0], y + delta[1]];
    boundaries.push({ id, bounds, matrix: effective });
  }
  return boundaries;
}

function movingConnectorAnchor(anchor: ConnectorAnchor, moved: boolean, delta: Point, affine?: SelectionAffine): ConnectorAnchor {
  'worklet';
  if (!moved) return anchor;
  return affine ? transformAnchor(anchor, affine.matrix) : { ...anchor, position: position(anchor.position, true, delta) };
}

export function effectiveConnectorPath(
  scene: SdkScene, connection: Connection, moved: readonly boolean[], delta: Point, reconnect?: ReconnectPreview | null,
  affine?: SelectionAffine, selected = false,
): StrokePath {
  'worklet';
  const { route, routePlan, sourceIndex, targetIndex, anchors: [source, target] } = connection;
  const sourceMoved = moved[sourceIndex] || (selected && sourceIndex < 0);
  const targetMoved = moved[targetIndex] || (selected && targetIndex < 0);
  if (!reconnect && ((!sourceMoved && !targetMoved) || (!affine && delta[0] === 0 && delta[1] === 0))) return connection.path;
  const reconnectIndex = reconnect?.valid ? reconnect.candidate?.sceneIndex ?? -1 : -1;
  const group: ConnectorGroupRoute | undefined = route === 'group-boundary' ? [
    groupRouteBoundaries(scene, reconnect?.side === 'source' ? reconnectIndex : sourceIndex, moved, delta, affine),
    groupRouteBoundaries(scene, reconnect?.side === 'target' ? reconnectIndex : targetIndex, moved, delta, affine),
  ] : undefined;
  const start = reconnect ? (reconnect.side === 'source' ? reconnect.anchor : source)
    : movingConnectorAnchor(source, sourceMoved, delta, affine);
  const end = reconnect ? (reconnect.side === 'target' ? reconnect.anchor : target)
    : movingConnectorAnchor(target, targetMoved, delta, affine);
  return connectorPath(route, start, end, connection.style.cornerRadius, routePlan, group);
}

function projectedToolbarBounds(matrix: Matrix2D, [x, y, width, height]: Rect): Rect {
  'worklet';
  const first = mapSelectionPoint(matrix, [x, y]);
  const second = mapSelectionPoint(matrix, [x + width, y]);
  const third = mapSelectionPoint(matrix, [x, y + height]);
  const fourth = mapSelectionPoint(matrix, [x + width, y + height]);
  const left = Math.min(first[0], second[0], third[0], fourth[0]), top = Math.min(first[1], second[1], third[1], fourth[1]);
  return [left, top, Math.max(first[0], second[0], third[0], fourth[0]) - left, Math.max(first[1], second[1], third[1], fourth[1]) - top];
}

function toolbarNodeBounds(node: Node, world: Rect, local: Rect, moved: boolean, delta: Point, affine?: SelectionAffine): Rect {
  'worklet';
  if (moved && affine) return projectedToolbarBounds(multiplyMatrix2D(affine.matrix, node.matrix), local);
  const [x, y] = position([world[0], world[1]], moved, delta);
  return [x, y, world[2], world[3]];
}

function intersectViewport([x, y, width, height]: Rect, [left, top, w, h]: Rect): Rect | null {
  'worklet';
  const a = Math.max(x, left), b = Math.max(y, top);
  const right = Math.min(x + width, left + w), bottom = Math.min(y + height, top + h);
  return right > a && bottom > b ? [a, b, right - a, bottom - b] : null;
}

export function visibleCanvasAnimatedImages({ scene, moved, delta, affine }: SdkRenderFrame, viewport: Rect): readonly AnimatedImageSource[] {
  'worklet';
  const sources = new Map<string, AnimatedImageSource>();
  for (const { index, source } of scene.animatedImages ?? []) {
    const node = scene.nodes[index];
    if (sources.has(source.key) || !node.opacity || !node.worldBounds || !node.bounds) continue;
    let visible = intersectViewport(viewport, toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine));
    for (const ownerIndex of node.clipChain) {
      if (!visible) break;
      const clipOwner = scene.nodes[ownerIndex];
      const clip = clipOwner.clip;
      if (clip) visible = intersectViewport(visible, toolbarNodeBounds(clipOwner, clip.worldBounds, clip.bounds, !!moved[ownerIndex], delta, affine));
    }
    if (visible) sources.set(source.key, source);
    if (sources.size >= CANVAS_ANIMATED_IMAGE_LIMITS.visible) break;
  }
  return [...sources.values()];
}

export function visibleCanvasImageKeys({ scene, moved, movedIndices, delta, affine }: SdkRenderFrame, viewport: Rect,
  maximum: number, thumbnailsOnly = false, exclude: readonly string[] = []): readonly string[] {
  'worklet';
  if (!scene.imageNodes?.length || maximum <= 0) return [];
  const candidates = scene.imageNodes.length <= 512 ? scene.imageNodes
    : scene.viewIndex ? queryViewIndex(scene.viewIndex, viewport, movedIndices) : scene.imageNodes;
  const keys = new Set<string>();
  const blocked = new Set(exclude);
  for (let i = 0; i < candidates.length && i < 1024 && keys.size < maximum; i += 1) {
    const index = candidates[i];
    const node = scene.nodes[index];
    if (!node.opacity || !node.worldBounds || !node.bounds || !node.imageParts) continue;
    let area = intersectViewport(viewport, toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine));
    for (const ownerIndex of node.clipChain) {
      if (!area) break;
      const owner = scene.nodes[ownerIndex];
      if (owner.clip) area = intersectViewport(area, toolbarNodeBounds(owner, owner.clip.worldBounds, owner.clip.bounds, !!moved[ownerIndex], delta, affine));
    }
    if (!area) continue;
    const matrix = moved[index] ? effectiveNodeMatrix(node.matrix, true, delta, affine) : node.matrix;
    for (const part of node.imageParts) {
      if (part.kind !== 'image' || blocked.has(part.key) || (!part.originalKey && (thumbnailsOnly || part.bootstrap))) continue;
      if (intersectViewport(area, projectedToolbarBounds(matrix, part.rect))) keys.add(part.key);
      if (keys.size >= maximum) break;
    }
  }
  return [...keys];
}

/** A world-space anchor from the active selected unit and the same transient pose used by its renderer. */
export function canvasSelectionToolbarBounds(
  { scene, selectedConnection, selectedElements, moved, delta, affine, reconnect, connectorControls, pathControls }: SdkRenderFrame,
  target: CanvasToolbarTarget,
): Rect | null {
  'worklet';
  if (scene.stamp.documentId !== target.documentId || scene.stamp.documentGeneration !== target.documentGeneration
    || (selectedConnection !== target.id && selectedElements?.[target.id] !== true)) return null;
  const index = scene.nodes.findIndex(({ id, elementGeneration }) => id === target.id && elementGeneration === target.elementGeneration);
  const node = scene.nodes[index];
  if (!node?.opacity || !node.worldBounds || !node.bounds) return null;
  if (node.connection) {
    const movingEnd = reconnect?.connectorId === node.id ? reconnect : undefined;
    const edit = connectorControls?.id === node.id && !movingEnd ? connectorControls.preview : undefined;
    const path = edit?.path ?? effectiveConnectorPath(scene, node.connection, moved, delta, movingEnd, affine, !!affine && moved[index]);
    const [x, y] = connectorPathMidpoint(path);
    return [x, y, 0, 0];
  }
  const preview = pathControls?.index === index ? pathControls.preview : undefined;
  const bounds = preview ? projectedToolbarBounds(node.matrix, preview.bounds)
    : toolbarNodeBounds(node, node.worldBounds, node.bounds, !!moved[index], delta, affine);
  const [bx, by, width, height] = bounds;
  let left = bx, top = by;
  let right = left + width, bottom = top + height;
  for (const ownerIndex of node.clipChain) {
    const owner = scene.nodes[ownerIndex];
    if (!owner.clip) return null;
    const [clipX, clipY, clipWidth, clipHeight] =
      toolbarNodeBounds(owner, owner.clip.worldBounds, owner.clip.bounds, !!moved[ownerIndex], delta, affine);
    left = Math.max(left, clipX);
    top = Math.max(top, clipY);
    right = Math.min(right, clipX + clipWidth);
    bottom = Math.min(bottom, clipY + clipHeight);
  }
  return left <= right && top <= bottom ? [left, top, right - left, bottom - top] : null;
}

function pointInWorld([x, y]: Point): boolean {
  'worklet';
  return Math.abs(x) <= 1_000_000 && Math.abs(y) <= 1_000_000;
}

export function canPreviewSelection(scene: SdkScene, moved: MovedNodes, matrix: Matrix2D, checkCondition = false): boolean {
  'worklet';
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (checkCondition && !canProjectAffine(multiplyMatrix2D(matrix, node.matrix))) return false;
    if (!pointInWorld(mapSelectionPoint(matrix, [node.matrix[4], node.matrix[5]]))) return false;
    for (const bounds of [node.worldBounds, node.clip?.worldBounds]) {
      if (!bounds) continue;
      const [x, y, width, height] = bounds;
      const right = x + width, bottom = y + height;
      if (!pointInWorld(mapSelectionPoint(matrix, [x, y])) || !pointInWorld(mapSelectionPoint(matrix, [right, y]))
        || !pointInWorld(mapSelectionPoint(matrix, [right, bottom])) || !pointInWorld(mapSelectionPoint(matrix, [x, bottom]))) return false;
    }
  }
  return true;
}

export function effectiveDecorations(connection: Connection, path: StrokePath): ConnectorDecorations {
  'worklet';
  return path === connection.path ? connection.decorations : connectorDecorations(path, connection.style, connection.label);
}

function boundsFit([left, top, width, height]: Rect, dx: number, dy: number, limit: number): boolean {
  'worklet';
  return left + dx >= -limit && top + dy >= -limit && left + dx + width <= limit && top + dy + height <= limit;
}

export function canPreview(scene: SdkScene, moved: MovedNodes, [x, y]: Point): boolean {
  'worklet';
  const limit = 1_000_000;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return false;
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (Math.abs(node.matrix[4] + x) > limit || Math.abs(node.matrix[5] + y) > limit) return false;
    if ((node.worldBounds && !boundsFit(node.worldBounds, x, y, limit))
      || (node.clip && !boundsFit(node.clip.worldBounds, x, y, limit))) return false;
    for (const [px, py] of node.ports) {
      if (Math.abs(px + x) > limit || Math.abs(py + y) > limit) return false;
    }
  }
  for (const index of moved.connections) {
    const connection = scene.nodes[index].connection;
    if (!connection) continue;
    const path = effectiveConnectorPath(scene, connection, moved.mask, [x, y]);
    const [left, top, width, height] = connectorBounds(path, effectiveDecorations(connection, path));
    if (left < -limit || top < -limit || left + width > limit || top + height > limit
      || width > limit || height > limit) return false;
  }
  return true;
}

export function hitSdkScene({ scene, moved, delta, affine, reconnect, connectorControls }: SdkRenderFrame, [x, y]: Point,
  runtime?: UiHitRuntime, groupScope?: CanvasGroupScope | null): Node | null {
  'worklet';
  if (groupScope && (groupScope.documentGeneration !== scene.stamp.documentGeneration
    || groupScope.sceneRevision !== scene.stamp.sceneRevision)) return null;
  let runtimeAttempts = 0;
  for (let index = scene.nodes.length - 1; index >= 0; index -= 1) {
    const node = scene.nodes[index];
    if (!node.opacity) continue;
    const connection = node.connection;
    if (connection) {
      const preview = connectorControls?.id === node.id ? connectorControls.preview : undefined;
      const movingEnd = reconnect?.connectorId === node.id ? reconnect : null;
      const path = preview?.path ?? effectiveConnectorPath(scene, connection, moved, delta, movingEnd, affine, !!affine && moved[index]);
      if (hitConnector(path, preview?.decorations ?? effectiveDecorations(connection, path), connection.style.width, x, y)) {
        return canvasGroupAllows(groupScope, node.id) ? node : null;
      }
    } else if (node.bounds && node.worldBounds) {
      if (node.clipChain.length && !insideClips(scene, node.clipChain, [x, y], moved, delta, affine)) continue;
      const [px, py] = !moved[index] ? [x, y] : affine ? mapSelectionPoint(affine.inverse, [x, y]) : [x - delta[0], y - delta[1]];
      const hit = node.shape ? hitAffineShape(node.shape, node.worldBounds, node.matrix, px, py)
        : hitAffineRect(node.bounds, node.worldBounds, node.matrix, px, py);
      if (!hit) continue;
      if (runtime && node.runtimeHit && runtimeAttempts < 4) {
        const program = scene.uiHitPrograms?.find(({ descriptor }) => sameRuntimeHit(node.runtimeHit, descriptor));
        if (program) {
          runtimeAttempts += 1;
          if (!runUiHit(runtime, program, localPoint(node.matrix, px, py), node.bounds)) continue;
        }
      }
      return canvasGroupAllows(groupScope, node.id) ? node : null;
    }
  }
  return null;
}

export function hitSdkVisualRegion(frame: SdkRenderFrame, node: Node, [x, y]: Point): CompositeHitRegion | null {
  'worklet';
  if (!node.visualHits) return null;
  const moved = frame.moved[frame.scene.nodes.indexOf(node)];
  const [px, py] = !moved ? [x, y] : frame.affine ? mapSelectionPoint(frame.affine.inverse, [x, y])
    : [x - frame.delta[0], y - frame.delta[1]];
  return hitCompositeRegion(node.visualHits, node.matrix, px, py);
}
