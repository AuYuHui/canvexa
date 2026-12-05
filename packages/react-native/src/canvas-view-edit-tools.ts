import {
  commitCanvasConnectorControl, commitCanvasImageCrop, connectorControlHandles, createSmartSnap,
  getEditableCanvasImageCrop, isJsonObject, solveConnectorControl, solveImageCrop,
  type CameraPose, type CanvasEngine, type CanvasSnap, type ConnectorControlCommand,
  type ConnectorControlPreview, type ElementRecord, type ImageCropCommand, type ImageCropGesture,
  type ImageCropPreview, type PenDraft, type Point, type Rect, type SceneElement, type SceneStamp,
  type ShapeContour, type SnapGuideSegment, type TransformCommand,
} from '@canvexa/core';
import type { SkImage } from 'react-native-skia';
import type { CanvasHoverFeedback } from './canvas-hover-cursor.js';
import type { CanvasRuntime } from './canvas-runtime.js';
import type { CanvasRulerState } from './canvas-straightedge.js';
import { buildPenPreview, type CanvasPenStyle } from './canvas-view-tools.js';
import type { CanvasGraphiteFrame } from './graphite-canvas.js';
import { isOpaqueCoverColor } from './native-inplace-editor.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { dragOffset, type Delivery, type DragQueue } from './sdk-drag.js';
import type { ImageSnapshot } from './sdk-image-cache.js';
import {
  acceptsNewConnection, acceptsReconnect, closestHandle, nearestReconnectPort,
  previewCanvasConnection, type ConnectPreview, type ReconnectPreview,
} from './sdk-reconnect.js';
import type {
  CanvasMarqueeMode, CanvasParametricHandleDescriptor, CornerRadiusDragState, TextBoxScaleDragState,
} from './canvas-view-special-handles.js';
import type { PathEditDragTarget, PathEditFrameState } from './sdk-path-edit.js';
import {
  effectiveConnectorControlPlan, hitCanvasConnectorControl, hitCanvasImageCrop, movedNodes, noMovedNodes,
  selectedPortBadgeCenter, selectionLayout, type CanvasElementHandleMode, type CanvasSelectionStyle,
  type SdkRenderFrame, type SdkScene,
} from './sdk-scene.js';
import {
  containsRect, rectsIntersect, type SelectionAffine, type SelectionGesture, type SnapGuides,
} from './sdk-selection-transform.js';

export type CanvasPortsVisibility = 'connect-only' | 'selected' | 'all' | 'never';

export interface PendingDragDelivery {
  readonly delivery: Delivery;
  readonly stamp: SceneStamp | null;
}

export interface InPlaceEditorAppearance {
  readonly coverColor: string;
  readonly textColor: string;
  readonly borderColor: string;
  readonly textAlign?: 'left' | 'center' | 'right';
  readonly fontSize: number;
}

export type CanvasDragMode =
  | { readonly kind: 'pan' }
  | { readonly kind: 'marquee'; readonly start: Point }
  | { readonly kind: 'pen'; readonly rulerEdge?: 'top' | 'bottom' }
  | { readonly kind: 'eraser' }
  | { readonly kind: 'pixel-eraser' }
  | { readonly kind: 'ruler'; readonly startCenter: Point; readonly angleDeg: number }
  | { readonly kind: 'lasso' }
  | { readonly kind: 'crop'; readonly crop: ImageCropDragState }
  | { readonly kind: 'connector-control'; readonly control: ConnectorControlDragState }
  | { readonly kind: 'corner-radius'; readonly drag: CornerRadiusDragState }
  | { readonly kind: 'textbox-scale'; readonly drag: TextBoxScaleDragState }
  | { readonly kind: 'parametric-handle'; readonly handle: CanvasParametricHandleDescriptor }
  | { readonly kind: 'path-edit'; readonly elementId: string; readonly target: PathEditDragTarget; readonly baseContours: readonly ShapeContour[] }
  | { readonly kind: 'drag'; readonly elementId: string; readonly origin?: Point; readonly bounds?: Rect; readonly optionDuplicate?: boolean }
  | { readonly kind: 'transform'; readonly gesture: SelectionGesture; readonly bounds: Rect; readonly ids: readonly string[]; readonly optionDuplicate?: boolean }
  | { readonly kind: 'connect'; readonly preview: ConnectPreview }
  | { readonly kind: 'reconnect'; readonly preview: ReconnectPreview; readonly connectorIndex: number };

export interface BuildEngineFrameInput {
  readonly pose: CameraPose;
  readonly current: SdkScene | null;
  readonly bootstrap: SdkScene;
  readonly ids: readonly string[];
  readonly viewport: Point;
  readonly dragQueue: DragQueue;
  readonly mode: CanvasDragMode | null;
  readonly activeTool: string;
  readonly showPorts: CanvasPortsVisibility;
  readonly selectionStyle?: CanvasSelectionStyle;
  readonly showRotationHandle?: boolean;
  readonly selectionHandleMode?: CanvasElementHandleMode;
  readonly selectionLocked?: boolean;
  readonly parentGroupBounds?: Rect;
  readonly cornerRadiusKnob?: Point;
  readonly parametricHandles?: readonly CanvasParametricHandleDescriptor[];
  readonly freeformPathEdit?: PathEditFrameState;
  readonly lassoPoints?: readonly Point[];
  readonly hoverFeedback?: CanvasHoverFeedback;
  readonly renderCustomHoverCursor?: boolean;
  readonly marquee: Rect | undefined;
  readonly affine: SelectionAffine | undefined;
  readonly snapGuides: SnapGuides | undefined;
  readonly snapGuideSegments: readonly SnapGuideSegment[] | undefined;
  readonly penDraft: PenDraft | null;
  readonly penStyle: CanvasPenStyle;
  readonly ruler?: CanvasRulerState | null;
  readonly pixelEraserCursor?: { readonly center: Point; readonly radius: number };
  readonly cropElementId: string | null;
  readonly cropPreview: ImageCropPreview | undefined;
  readonly enableConnectorControls: boolean;
  readonly connectorControlPreview: ConnectorControlPreview | undefined;
  readonly reconnect: ReconnectPreview | null;
  readonly connecting: ConnectPreview | undefined;
  readonly revision: number;
  readonly imageAtlas: ImageSnapshot<SkImage> | undefined;
}

export interface ConnectionPreviewUpdate {
  readonly status: 'idle' | 'connecting' | 'reconnecting';
  readonly sourceElementId?: string | null;
  readonly sourcePortId?: string | null;
  readonly connectorId?: string | null;
  readonly side?: ReconnectPreview['side'] | null;
  readonly anchor?: ConnectPreview['anchor'] | null;
  readonly candidateElementId?: string | null;
  readonly candidatePortId?: string | null;
  readonly valid?: boolean;
}

export interface ImageCropDragState {
  readonly index: number;
  readonly id: string;
  readonly elementGeneration: number;
  readonly stamp: SceneStamp;
  readonly gesture: ImageCropGesture;
}

export interface ConnectorControlDragState {
  readonly index: number;
  readonly id: string;
  readonly elementGeneration: number;
  readonly stamp: SceneStamp;
  readonly handleIndex: number;
}

export function buildSceneSnap(
  scene: SdkScene,
  excluded: Readonly<Record<string, true>>,
  gridSpacing?: number,
): CanvasSnap {
  'worklet';
  const rects: Rect[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.snapTarget && !excluded[node.id] && node.worldBounds) rects.push(node.worldBounds);
  }
  return createSmartSnap(rects, gridSpacing);
}

export function collectMarqueeHits(
  scene: SdkScene,
  box: Rect,
  mode: CanvasMarqueeMode = 'contain',
): readonly string[] {
  'worklet';
  const hits: string[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (!node.worldBounds || !(node.opacity > 0)) continue;
    const matched = mode === 'intersect'
      ? rectsIntersect(box, node.worldBounds)
      : containsRect(box, node.worldBounds);
    if (matched) hits.push(node.id);
  }
  return hits;
}

export interface LastTapState {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

export function isDoubleTapHit(
  prev: LastTapState | null,
  id: string,
  x: number,
  y: number,
  now: number,
): boolean {
  'worklet';
  return !!prev && prev.id === id && now - prev.at <= 380 && Math.hypot(x - prev.x, y - prev.y) <= 36;
}

export function sceneStampReached(current: SceneStamp, target: SceneStamp): boolean {
  'worklet';
  if (current.documentGeneration !== target.documentGeneration) {
    return current.documentGeneration > target.documentGeneration;
  }
  return current.documentRevision >= target.documentRevision && current.sceneRevision >= target.sceneRevision;
}

export function resolveShowPorts(
  visibility: CanvasPortsVisibility,
  activeTool: string,
  selectedCount: number,
  connecting: boolean,
  reconnecting: boolean,
): SdkRenderFrame['showPorts'] {
  'worklet';
  if (visibility === 'never') return false;
  if (visibility === 'all') return true;
  if (activeTool === 'connect' || connecting || reconnecting) return true;
  if (visibility === 'selected') return selectedCount > 0 ? 'selected' : false;
  return false;
}

export function resolveCropControls(
  scene: SdkScene,
  cropElementId: string | null | undefined,
  preview: ImageCropPreview | undefined,
): SdkRenderFrame['cropControls'] {
  'worklet';
  if (!cropElementId) return undefined;
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.id === cropElementId) {
      if (node.locked || !node.imageCrop) return undefined;
      return preview ? { index: i, preview } : { index: i };
    }
  }
  return undefined;
}

export function resolveConnectorControls(
  scene: SdkScene,
  selectedConnection: string | null,
  enabled: boolean,
  preview: ConnectorControlPreview | undefined,
  reconnecting: boolean,
): SdkRenderFrame['connectorControls'] {
  'worklet';
  if (!enabled || !selectedConnection || reconnecting) return undefined;
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.id === selectedConnection) {
      if (node.locked || !node.connection) return undefined;
      const bendable = node.connection.route === 'bezier' || node.connection.route === 'smoothstep';
      if (!bendable && connectorControlHandles(node.connection).length === 0) return undefined;
      return preview ? { id: node.id, preview } : { id: node.id };
    }
  }
  return undefined;
}

export function buildEngineGraphiteFrame(input: BuildEngineFrameInput): CanvasGraphiteFrame {
  'worklet';
  const { pose, current, bootstrap, ids, dragQueue, mode } = input;
  const [width, height] = input.viewport;
  const selectedMap: Record<string, true> = {};
  for (let i = 0; i < ids.length; i += 1) selectedMap[ids[i]] = true;

  const activeScene = current ?? bootstrap;
  const layout = ids.length ? selectionLayout(activeScene, ids) : null;
  const pendingDragId = mode?.kind === 'drag'
    ? mode.elementId
    : dragQueue.items.length > 0
      ? dragQueue.guard?.chain[0]?.id
      : undefined;
  const moving = pendingDragId
    ? movedNodes(activeScene, pendingDragId)
    : (mode?.kind === 'transform' || !!input.affine) && layout
      ? layout.moved
      : noMovedNodes;
  const delta = pendingDragId ? dragOffset(dragQueue) : ([0, 0] as const);
  const primary = ids.length === 1 ? activeScene.nodes.find((n) => n.id === ids[0]) : undefined;
  const selectedConnection = primary?.connection ? primary.id : null;
  const cropControls = resolveCropControls(activeScene, input.cropElementId, input.cropPreview);
  const connectorControls = resolveConnectorControls(
    activeScene, selectedConnection, input.enableConnectorControls, input.connectorControlPreview, !!input.reconnect,
  );
  const isLocked = input.selectionLocked === true;
  const isPathEditing = Boolean(input.freeformPathEdit);
  const hideFreeformDragChrome = input.selectionStyle === 'freeform'
    && (mode?.kind === 'drag' || (mode?.kind === 'transform' && mode.gesture.kind === 'move'));
  let transformBox: Rect | undefined = !cropControls && !isPathEditing && !hideFreeformDragChrome && layout && !primary?.connection
    ? layout.bounds
    : undefined;
  if (!transformBox && isLocked && !cropControls && !isPathEditing && !primary?.connection && ids.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const inLockedSelection: boolean[] = [];
    for (let i = 0; i < activeScene.nodes.length; i += 1) {
      const node = activeScene.nodes[i];
      const included = Boolean(selectedMap[node.id])
        || (node.parentIndex >= 0 && inLockedSelection[node.parentIndex] === true);
      inLockedSelection.push(included);
      if (!included) continue;
      const wb = node.selectionBounds ?? node.worldBounds;
      if (!wb) continue;
      if (wb[0] < minX) minX = wb[0];
      if (wb[1] < minY) minY = wb[1];
      if (wb[0] + wb[2] > maxX) maxX = wb[0] + wb[2];
      if (wb[1] + wb[3] > maxY) maxY = wb[1] + wb[3];
    }
    if (Number.isFinite(minX)) {
      transformBox = [minX, minY, maxX - minX, maxY - minY];
    }
  }
  if (transformBox && pendingDragId && (delta[0] !== 0 || delta[1] !== 0) && layout) {
    let allSelectedMoving = layout.moved.indices.length > 0;
    for (let i = 0; i < layout.moved.indices.length; i += 1) {
      if (!moving.mask[layout.moved.indices[i]]) {
        allSelectedMoving = false;
        break;
      }
    }
    if (allSelectedMoving) {
      transformBox = [transformBox[0] + delta[0], transformBox[1] + delta[1], transformBox[2], transformBox[3]];
    }
  }
  const showPorts = (isLocked || isPathEditing) && !input.connecting && !input.reconnect
    ? false
    : resolveShowPorts(
      input.showPorts, input.activeTool, ids.length, !!input.connecting, !!input.reconnect,
    );

  return {
    camera: pose,
    ...(!current ? { ready: false as const } : {}),
    content: {
      scene: activeScene,
      moved: moving.mask,
      movedIndices: moving.indices,
      delta,
      dragActive: Boolean(pendingDragId) || mode?.kind === 'transform' || !!input.affine,
      selectedConnection,
      showPorts,
      selectionStyle: input.selectionStyle,
      showRotationHandle: isLocked || isPathEditing ? false : input.showRotationHandle,
      selectionEdgeHandles: !isLocked && !isPathEditing && input.selectionStyle === 'freeform' && ids.length === 1 && !hideFreeformDragChrome,
      selectionHandleMode: input.selectionHandleMode,
      selectionLocked: isLocked ? true : undefined,
      parentGroupBounds: input.parentGroupBounds,
      cornerRadiusKnob: isLocked || isPathEditing ? undefined : input.cornerRadiusKnob,
      parametricHandles: isLocked || isPathEditing || hideFreeformDragChrome || cropControls ? undefined : input.parametricHandles,
      freeformPathEdit: input.freeformPathEdit,
      lassoPoints: input.lassoPoints,
      hoverFeedback: input.hoverFeedback,
      renderCustomHoverCursor: input.renderCustomHoverCursor,
      selectedElements: ids.length ? selectedMap : undefined,
      marquee: input.marquee,
      transformBox,
      affine: input.affine,
      cropControls,
      connectorControls,
      snapGuides: input.snapGuides,
      snapGuideSegments: input.snapGuideSegments,
      penPreview: buildPenPreview(input.penDraft, input.penStyle),
      ruler: input.ruler?.visible ? { ...input.ruler, cameraX: pose.x, cameraY: pose.y } : undefined,
      pixelEraserCursor: input.pixelEraserCursor,
      reconnect: input.reconnect,
      connecting: input.connecting,
      zoom: pose.zoom,
      revision: input.revision,
      imageAtlas: input.imageAtlas,
      viewport: [-pose.x / pose.zoom, -pose.y / pose.zoom, width / pose.zoom, height / pose.zoom],
    },
  };
}

export function emptyResetFrame(bootstrap: SdkScene): CanvasGraphiteFrame {
  return {
    camera: { x: 0, y: 0, zoom: 1 },
    ready: false,
    content: {
      scene: bootstrap,
      moved: noMovedNodes.mask,
      movedIndices: noMovedNodes.indices,
      delta: [0, 0],
      dragActive: false,
      selectedConnection: null,
      showPorts: false,
      reconnect: null,
      zoom: 1,
      revision: 0,
    },
  };
}

export function tryBeginImageCrop(
  scene: SdkScene,
  cropElementId: string | null | undefined,
  world: Point,
  zoom: number,
): ImageCropDragState | null {
  'worklet';
  if (!cropElementId) return null;
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.id !== cropElementId) continue;
    if (node.locked || !node.imageCrop) return null;
    const gesture = hitCanvasImageCrop(scene, i, world, zoom);
    if (!gesture) return null;
    return {
      index: i,
      id: node.id,
      elementGeneration: node.elementGeneration,
      stamp: scene.stamp,
      gesture,
    };
  }
  return null;
}

export function sampleCanvasImageCrop(
  scene: SdkScene,
  state: ImageCropDragState,
  world: Point,
): ImageCropPreview | null {
  'worklet';
  if (!sameCanvasSceneStamp(state.stamp, scene.stamp)) return null;
  const node = scene.nodes[state.index];
  if (!node?.imageCrop || node.id !== state.id || node.elementGeneration !== state.elementGeneration) return null;
  return solveImageCrop(node.imageCrop, node.matrix, state.gesture, world);
}

export function tryBeginConnectorControl(
  scene: SdkScene,
  selectedConnection: string | null,
  enabled: boolean,
  world: Point,
  zoom: number,
): ConnectorControlDragState | null {
  'worklet';
  if (!enabled || !selectedConnection) return null;
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.id !== selectedConnection) continue;
    if (node.locked || !node.connection) return null;
    const handle = hitCanvasConnectorControl(node, world, zoom);
    if (!handle) return null;
    return {
      index: i,
      id: node.id,
      elementGeneration: node.elementGeneration,
      stamp: scene.stamp,
      handleIndex: handle.index,
    };
  }
  return null;
}

export function sampleCanvasConnectorControl(
  scene: SdkScene,
  state: ConnectorControlDragState,
  world: Point,
): ConnectorControlPreview | null {
  'worklet';
  if (!sameCanvasSceneStamp(state.stamp, scene.stamp)) return null;
  const node = scene.nodes[state.index];
  if (!node?.connection || node.id !== state.id || node.elementGeneration !== state.elementGeneration) return null;
  const routePlan = effectiveConnectorControlPlan(node.connection);
  if (!routePlan) return null;
  return solveConnectorControl({ ...node.connection, routePlan }, state.handleIndex, world);
}

export function commitImageCropEdit(engine: CanvasEngine, command: ImageCropCommand): boolean {
  if (!getEditableCanvasImageCrop(engine, command.id)) return false;
  try {
    return commitCanvasImageCrop(engine, command) !== null;
  } catch {
    return false;
  }
}

export function commitConnectorControlEdit(engine: CanvasEngine, command: ConnectorControlCommand): boolean {
  try {
    return commitCanvasConnectorControl(engine, command) !== null;
  } catch {
    return false;
  }
}

export function commitReconnectEdit(
  engine: CanvasEngine,
  runtime: CanvasRuntime,
  connectorId: string,
  side: ReconnectPreview['side'],
  endpoint: ReconnectPreview['candidate'],
): void {
  if (endpoint) {
    const target = engine.scene.elements[connectorId];
    if (target) {
      engine.commitReconnect({
        originId: 'canvas-view',
        sequence: Date.now(),
        base: engine.scene.stamp,
        connectorId,
        elementGeneration: target.elementGeneration,
        side,
        next: endpoint.endpoint,
      });
    }
  }
  runtime.clearConnectionState();
}

export function tryBeginReconnect(
  content: SdkRenderFrame,
  world: Point,
  zoom: number,
): { readonly preview: ReconnectPreview; readonly connectorIndex: number; readonly update: ConnectionPreviewUpdate } | null {
  'worklet';
  if (!content.selectedConnection) return null;
  const idx = content.scene.nodes.findIndex((n) => n.id === content.selectedConnection);
  const connNode = idx >= 0 ? content.scene.nodes[idx] : undefined;
  if (!connNode?.connection) return null;
  const side = closestHandle(connNode.connection.anchors, world, 16 / zoom, connNode.connection.visibleHandles);
  if (!side) return null;
  const preview: ReconnectPreview = { connectorId: connNode.id, side, anchor: { position: world }, candidate: null, valid: false };
  return {
    preview,
    connectorIndex: idx,
    update: { status: 'reconnecting', connectorId: connNode.id, side, anchor: preview.anchor, valid: false },
  };
}

export function tryBeginConnect(
  content: SdkRenderFrame,
  world: Point,
  zoom: number,
): { readonly preview: ConnectPreview; readonly update: ConnectionPreviewUpdate } | null {
  'worklet';
  if (!content.showPorts) return null;
  const radius = 14 / zoom;
  let port: ConnectPreview['source'] | null = null;
  if (content.showPorts === 'selected') {
    const selected = content.selectedElements;
    if (!selected) return null;
    if (content.selectionStyle === 'freeform' && content.selectionEdgeHandles !== true) return null;
    let bestDistance = radius * radius;
    const ports = content.scene.reconnectPorts;
    for (let i = 0; i < ports.length; i += 1) {
      const candidate = ports[i];
      if (selected[candidate.endpoint.elementId] !== true || !acceptsNewConnection(candidate, 'source')) continue;
      const badge = selectedPortBadgeCenter(candidate.anchor.position, candidate.anchor.normal, zoom);
      const dist = (badge[0] - world[0]) ** 2 + (badge[1] - world[1]) ** 2;
      if (dist <= bestDistance) {
        bestDistance = dist;
        port = candidate;
      }
    }
    if (!port && content.selectionStyle !== 'freeform') {
      const direct = nearestReconnectPort(ports, world, radius, content.viewport);
      if (direct && selected[direct.endpoint.elementId] === true && acceptsNewConnection(direct, 'source')) {
        port = direct;
      }
    }
  } else {
    const direct = nearestReconnectPort(content.scene.reconnectPorts, world, radius, content.viewport);
    if (direct && acceptsNewConnection(direct, 'source')) port = direct;
  }
  if (!port) return null;
  const preview = previewCanvasConnection(port, world, null);
  return {
    preview,
    update: {
      status: 'connecting',
      sourceElementId: port.endpoint.elementId,
      sourcePortId: port.endpoint.portId,
      anchor: preview.anchor,
      valid: false,
    },
  };
}

export function stepConnectPreview(
  current: SdkScene | null,
  source: ConnectPreview['source'],
  world: Point,
  zoom: number,
): { readonly preview: ConnectPreview; readonly update: ConnectionPreviewUpdate } {
  'worklet';
  const candidate = current ? nearestReconnectPort(current.reconnectPorts, world, 18 / zoom) : null;
  const preview = previewCanvasConnection(source, world, candidate);
  return {
    preview,
    update: {
      status: 'connecting',
      sourceElementId: preview.source.endpoint.elementId,
      sourcePortId: preview.source.endpoint.portId,
      anchor: preview.anchor,
      candidateElementId: preview.candidate?.endpoint.elementId ?? null,
      candidatePortId: preview.candidate?.endpoint.portId ?? null,
      valid: preview.valid,
    },
  };
}

export function stepReconnectPreview(
  current: SdkScene | null,
  previous: ReconnectPreview,
  connectorIndex: number,
  world: Point,
  zoom: number,
): { readonly preview: ReconnectPreview; readonly update: ConnectionPreviewUpdate } {
  'worklet';
  const candidate = current ? nearestReconnectPort(current.reconnectPorts, world, 18 / zoom) : null;
  const connNode = current?.nodes[connectorIndex];
  const prev = connNode?.connection
    ? (previous.side === 'source' ? connNode.connection.source : connNode.connection.target)
    : undefined;
  const valid = !!candidate && acceptsReconnect(candidate, previous.side, prev);
  const preview: ReconnectPreview = {
    ...previous,
    candidate,
    anchor: valid && candidate ? candidate.anchor : { position: world },
    valid,
  };
  return {
    preview,
    update: {
      status: 'reconnecting',
      connectorId: preview.connectorId,
      side: preview.side,
      anchor: preview.anchor,
      candidateElementId: candidate?.endpoint.elementId ?? null,
      candidatePortId: candidate?.endpoint.portId ?? null,
      valid,
    },
  };
}

export function commitDragCommand(engine: CanvasEngine, command: TransformCommand): PendingDragDelivery {
  const receipt = engine.commitTransform(command);
  const pub = engine.getPublication();
  const incorporated = pub.coverage.some(
    (entry) => entry.receipt.sequence === receipt.sequence && entry.disposition === 'incorporated',
  ) || receipt.status !== 'rejected';
  const delivery: Delivery = { receipt, incorporated };
  return {
    delivery,
    stamp: receipt.status === 'rejected' || !incorporated ? null : engine.scene.stamp,
  };
}

export function resolveInPlaceEditorAppearance(
  element: SceneElement | undefined,
  record: ElementRecord | undefined,
): InPlaceEditorAppearance {
  const props = record && isJsonObject(record.props) ? record.props : undefined;
  let coverColor = '#FFFFFF';
  const propFill = typeof props?.fill === 'string'
    ? props.fill
    : typeof props?.backgroundColor === 'string'
      ? props.backgroundColor
      : undefined;
  if (propFill && isOpaqueCoverColor(propFill)) {
    coverColor = propFill;
  } else if (element) {
    for (const draw of element.draw) {
      if ((draw.kind === 'rect' || draw.kind === 'shape') && typeof draw.fill === 'string' && isOpaqueCoverColor(draw.fill)) {
        coverColor = draw.fill;
        break;
      }
    }
  }

  let textColor = '#1E293B';
  let fontSize = 16;
  let textAlign: 'left' | 'center' | 'right' | undefined;
  const textDraw = element?.draw.find((draw) => draw.kind === 'text');
  if (textDraw && textDraw.kind === 'text') {
    if (typeof textDraw.color === 'string') textColor = textDraw.color;
    if (typeof textDraw.size === 'number' && Number.isFinite(textDraw.size)) fontSize = textDraw.size;
    const align = textDraw.paragraph?.align;
    if (align === 'left' || align === 'center' || align === 'right') textAlign = align;
  }
  if (typeof props?.textColor === 'string') textColor = props.textColor;
  else if (typeof props?.color === 'string' && !textDraw) textColor = props.color;
  if (typeof props?.fontSize === 'number' && Number.isFinite(props.fontSize)) fontSize = props.fontSize;
  if (props?.align === 'left' || props?.align === 'center' || props?.align === 'right') textAlign = props.align;

  return { coverColor, textColor, borderColor: '#2563EB', ...(textAlign ? { textAlign } : {}), fontSize };
}

export function applyConnectionPreviewToRuntime(runtime: CanvasRuntime, next: ConnectionPreviewUpdate): void {
  if (next.status === 'idle') {
    runtime.clearConnectionState();
    return;
  }
  runtime.setConnectionState({
    status: next.status,
    sourceElementId: next.sourceElementId ?? null,
    sourcePortId: next.sourcePortId ?? null,
    connectorId: next.connectorId ?? null,
    side: next.side ?? null,
    anchor: next.anchor ?? null,
    candidateElementId: next.candidateElementId ?? null,
    candidatePortId: next.candidatePortId ?? null,
    valid: next.valid === true,
  });
}
