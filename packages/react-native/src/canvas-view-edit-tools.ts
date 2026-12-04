import {
  commitCanvasConnectorControl, commitCanvasImageCrop, connectorControlHandles, createSmartSnap,
  getEditableCanvasImageCrop, solveConnectorControl, solveImageCrop,
  type CameraPose, type CanvasEngine, type CanvasSnap, type ConnectorControlCommand,
  type ConnectorControlPreview, type ImageCropCommand, type ImageCropGesture,
  type ImageCropPreview, type PenDraft, type Point, type Rect, type SceneStamp,
  type SnapGuideSegment, type TransformCommand,
} from '@canvexa/core';
import type { SkImage } from 'react-native-skia';
import type { CanvasRuntime } from './canvas-runtime.js';
import { buildPenPreview, type CanvasPenStyle } from './canvas-view-tools.js';
import type { CanvasGraphiteFrame } from './graphite-canvas.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { consumeDelivery, dragOffset, type Delivery, type DragQueue } from './sdk-drag.js';
import type { ImageSnapshot } from './sdk-image-cache.js';
import {
  acceptsNewConnection, acceptsReconnect, closestHandle, nearestReconnectPort,
  previewCanvasConnection, type ConnectPreview, type ReconnectPreview,
} from './sdk-reconnect.js';
import {
  hitCanvasConnectorControl, hitCanvasImageCrop, movedNodes, noMovedNodes, selectionLayout,
  type SdkRenderFrame, type SdkScene,
} from './sdk-scene.js';
import {
  containsRect, type SelectionAffine, type SelectionGesture, type SnapGuides,
} from './sdk-selection-transform.js';

export type CanvasDragMode =
  | { readonly kind: 'pan' }
  | { readonly kind: 'marquee'; readonly start: Point }
  | { readonly kind: 'pen' }
  | { readonly kind: 'eraser' }
  | { readonly kind: 'crop'; readonly crop: ImageCropDragState }
  | { readonly kind: 'connector-control'; readonly control: ConnectorControlDragState }
  | { readonly kind: 'drag'; readonly elementId: string }
  | { readonly kind: 'transform'; readonly gesture: SelectionGesture; readonly bounds: Rect; readonly ids: readonly string[] }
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
  readonly marquee: Rect | undefined;
  readonly affine: SelectionAffine | undefined;
  readonly snapGuides: SnapGuides | undefined;
  readonly snapGuideSegments: readonly SnapGuideSegment[] | undefined;
  readonly penDraft: PenDraft | null;
  readonly penStyle: CanvasPenStyle;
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

export function collectMarqueeHits(scene: SdkScene, box: Rect): readonly string[] {
  'worklet';
  const hits: string[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.worldBounds && node.opacity > 0 && containsRect(box, node.worldBounds)) hits.push(node.id);
  }
  return hits;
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
      if (connectorControlHandles(node.connection).length === 0) return undefined;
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
  const moving = mode?.kind === 'drag'
    ? movedNodes(activeScene, mode.elementId)
    : mode?.kind === 'transform' && layout
      ? layout.moved
      : noMovedNodes;
  const delta = mode?.kind === 'drag' ? dragOffset(dragQueue) : ([0, 0] as const);
  const primary = ids.length === 1 ? activeScene.nodes.find((n) => n.id === ids[0]) : undefined;
  const selectedConnection = primary?.connection ? primary.id : null;
  const cropControls = resolveCropControls(activeScene, input.cropElementId, input.cropPreview);
  const connectorControls = resolveConnectorControls(
    activeScene, selectedConnection, input.enableConnectorControls, input.connectorControlPreview, !!input.reconnect,
  );

  return {
    camera: pose,
    ...(!current ? { ready: false as const } : {}),
    content: {
      scene: activeScene,
      moved: moving.mask,
      movedIndices: moving.indices,
      delta,
      dragActive: mode?.kind === 'drag' || mode?.kind === 'transform',
      selectedConnection,
      showPorts: ids.length > 0 || input.activeTool === 'connect' || !!input.connecting || !!input.reconnect,
      selectedElements: ids.length ? selectedMap : undefined,
      marquee: input.marquee,
      transformBox: !cropControls && layout && !primary?.connection ? layout.bounds : undefined,
      affine: input.affine,
      cropControls,
      connectorControls,
      snapGuides: input.snapGuides,
      snapGuideSegments: input.snapGuideSegments,
      penPreview: buildPenPreview(input.penDraft, input.penStyle),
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
  return solveConnectorControl(node.connection, state.handleIndex, world);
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
  const port = nearestReconnectPort(content.scene.reconnectPorts, world, 14 / zoom, content.viewport);
  if (!port || !acceptsNewConnection(port, 'source')) return null;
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

export function commitDragCommand(engine: CanvasEngine, command: TransformCommand, queue: DragQueue): DragQueue {
  const receipt = engine.commitTransform(command);
  const pub = engine.getPublication();
  const incorporated = pub.coverage.some(
    (entry) => entry.receipt.sequence === receipt.sequence && entry.disposition === 'incorporated',
  ) || receipt.status !== 'rejected';
  const delivery: Delivery = { receipt, incorporated };
  return consumeDelivery(queue, delivery);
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
