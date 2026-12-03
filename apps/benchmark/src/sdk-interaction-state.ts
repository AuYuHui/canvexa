import {
  penPressureShape, penStroke, solveImageCrop, solvePathControl, type CameraPose,
  type CanvasAppearanceCommit, type CommandIdentity, type PenDraft, type CanvasSnap,
  type ConnectorRoute, type Endpoint, type ExtensionCommandReceipt, type ImageCropCommand,
  type ImageCropGesture, type ImageCropPreview, type Matrix2D, type PathControlCommand,
  type PathControlHandle, type PathControlPreview, type Point, type Rect, type PreparedDefinitionUpdate,
  type PreparedTransformTimeline, type ReconnectCommand, type ReconnectReceipt, type SceneStamp,
  type SelectionArrangement, type TextEditSession, type TransformCommand, type TransformTransition,
} from '@canvexa/core';
import { type CanvasAppearancePreview, type CanvasAppearanceProgram } from '@canvexa/react-native';
import { Easing } from 'react-native-reanimated';
import { type SvgAction } from './sdk-svg-io';
import { type TransferAction } from './sdk-transfer';
import {
  dragOffset, sameCanvasSceneStamp, type CanvasSceneDelta, type CanvasSceneSnapshotTransfer, type Delivery, type DragQueue,
  type PreparedDefinitionInstallation,
} from '@canvexa/react-native/interaction';
import { acceptsReconnect, nearestReconnectPort, type ReconnectPreview } from '@canvexa/react-native/interaction';
import { selectionLayout, type MovedNodes, type SdkPreparationCache, type SdkRenderFrame, type SdkScene } from './sdk-scene';
import { type SelectionAffine, type SelectionGesture } from '@canvexa/react-native/interaction';
import { canvasGroupAllows, type CanvasGroupScope } from '@canvexa/react-native/interaction';
import { type EditorPlacement } from './sdk-text-editor';

export const dragDistance = 4;
export const lodReplay = [
  { at: 0, ratio: 1.26 }, { at: 900, ratio: 1.01 }, { at: 1350, ratio: 0.9 },
  { at: 1800, ratio: 1.04 }, { at: 2250, ratio: 0.89 }, { at: 2700, ratio: 0.7 },
  { at: 3600, ratio: 1.26 }, { at: 4500, ratio: 0.7 }, { at: 5400, ratio: null },
] as const;
export const connectorRoutes: readonly ConnectorRoute[] = ['straight', 'bezier', 'step', 'smoothstep'];
export const affineLabels = { move: 'Move selection', resize: 'Resize selection', rotate: 'Rotate selection', skew: 'Skew selection' };
export const selectionEasing = Easing.bezier(0.77, 0, 0.175, 1).factory();
export const penPaint = { color: '#75e4ce', width: 9 } as const;
export const noAffine: Matrix2D = [1, 0, 0, 1, 0, 0];

export type Active = { kind: 'pan'; initial: CameraPose } | { kind: 'drag'; zoom: number } | { kind: 'reconnect' }
  | { kind: 'pen' }
  | { kind: 'path-control'; index: number; handle: PathControlHandle; start: Point; stamp: SceneStamp }
  | { kind: 'image-crop'; index: number; gesture: ImageCropGesture; stamp: SceneStamp }
  | { kind: 'marquee'; start: Point }
  | { kind: 'affine'; gesture: SelectionGesture; snap?: CanvasSnap; base?: SelectionAffine };
export type EditingTool = 'point' | 'marquee' | 'transform' | 'skew' | 'pen' | 'path' | 'crop';
export type Action = 'undo' | 'redo' | 'reload' | 'cycle-connector-route' | 'replace-image' | 'remove-images' | 'resize-layout-frame'
  | 'apply-source-layout' | 'cycle-flow' | 'measure-flow' | 'apply-flow' | 'toggle-layout-plugin' | 'cycle-star-tips' | 'reverse-arrow'
  | 'cycle-stroke-alignment' | 'cycle-paint-effects' | 'toggle-effect-plugin' | 'toggle-frame-collapse' | 'toggle-persistence-image' | 'move-persistence-source'
  | 'toggle-path-extension' | 'toggle-shader' | 'change-shader-palette' | 'reject-shader' | 'b10-effect' | TransferAction | SvgAction;
export type EditSource = 'canvas' | 'semantics';
export type CameraCommand = 'fit-all' | 'fit-selection' | 'zoom-to-element';
export type SelectionCommand = 'group' | 'ungroup' | 'duplicate' | 'delete' | 'lock' | 'unlock';
export type SelectionTarget = { readonly id: string; readonly elementGeneration: number; readonly connection: boolean };
export type AuthorRequest = { kind: 'drag'; command: TransformCommand }
  | { kind: 'pen-create'; draft: PenDraft; stamp: SceneStamp; finishedAt: number }
  | { kind: 'path-edit'; command: PathControlCommand }
  | { kind: 'appearance'; command: CanvasAppearanceCommit }
  | { kind: 'image-crop'; command: ImageCropCommand }
  | { kind: 'reconnect'; command: ReconnectCommand }
  | { kind: 'action'; action: Action }
  | { kind: 'selection-edit'; command: SelectionCommand; ids: readonly string[]; stamp: SceneStamp }
  | { kind: 'arrange'; operation: SelectionArrangement; ids: readonly string[]; stamp: SceneStamp }
  | { kind: 'affine-edit'; label: string; matrix: Matrix2D; pivot: Point; ids: readonly string[]; stamp: SceneStamp }
  | { kind: 'inspect'; target: SelectionTarget; stamp: SceneStamp }
  | { kind: 'edit'; elementId: string; pose: CameraPose; stamp: SceneStamp; source: EditSource };
export type AuthorUpdate =
  | { kind: 'drag'; scene: SdkScene; delivery: Delivery }
  | { kind: 'reconnect'; scene: SdkScene; receipt: ReconnectReceipt }
  | { kind: 'replace'; scene: SdkScene; retainEditor: boolean; select?: readonly string[]; pressure?: ProjectionPressure;
    inspectorReceipt?: ExtensionCommandReceipt }
  | { kind: 'fault'; scene: SdkScene };
export type AuthorMessage = AuthorUpdate | { kind: 'activate-definition'; requestId: number; installId: number };
type SceneReplacement = Extract<AuthorUpdate, { kind: 'replace' }>;
type SnapshotMessage<Update> = Update extends AuthorUpdate ? Omit<Update, 'scene'> & { snapshot: CanvasSceneSnapshotTransfer } : never;
export type AuthorWireMessage = Exclude<AuthorMessage, AuthorUpdate> | SnapshotMessage<AuthorUpdate> | Omit<SceneReplacement, 'kind' | 'scene'> & {
  kind: 'delta'; delta: CanvasSceneDelta; enqueuedAt: number; attempt: 0 | 1;
};
export type SnapshotRecoveryReason = 'expired-delta' | 'missed-baseline';
export type AcknowledgementRoute = 'direct' | 'query' | 'redelivery';
export type SceneAcknowledgement = { readonly serial: number; readonly stamp: SceneStamp; readonly appliedAt: number; readonly applied: boolean;
  readonly phases?: { readonly serializeMs: number; readonly transportAndMaterializeMs: number | null;
    readonly decodeMs: number; readonly validateMs: number; readonly installAndActivateMs: number } };
export type ProjectionProbe = 'normal' | 'expired-delta' | 'missing-ack';
export const sceneStalledStatus = 'Scene confirmation pending · Editing paused';
export type DefinitionInstallation = PreparedDefinitionInstallation & { readonly requestId: number };

interface ProjectionPressure {
  readonly testSnapshotRecovery: boolean;
  readonly final: boolean;
  readonly coverage: readonly CommandIdentity[];
  readonly preparedAt: number;
}

export interface PendingDefinition {
  readonly requestId: number;
  readonly candidate: PreparedDefinitionUpdate;
  readonly cache: SdkPreparationCache;
  readonly timeout: ReturnType<typeof setTimeout>;
}

export interface EditorRoute {
  readonly session: TextEditSession;
  readonly placement: EditorPlacement | null;
  readonly source: EditSource;
  readonly multiline: boolean;
  readonly retiringTo: SceneStamp | null;
}

export interface VisualTap {
  readonly stamp: SceneStamp;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly visualKey: string;
}

export type RunningTransition = ({ readonly target: TransformTransition } | {
  readonly timeline: PreparedTransformTimeline | undefined;
  readonly appearance?: CanvasAppearanceProgram;
  readonly paint?: CanvasAppearancePreview;
  readonly elementId: string;
  readonly pausedAt?: number;
}) & {
  readonly pivot: Point;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly frames: number;
};

export interface InteractionState {
  readonly scene: SdkScene;
  readonly bootstrapping?: true;
  readonly drag: DragQueue;
  readonly moved: MovedNodes;
  readonly selection: readonly SelectionTarget[];
  readonly groupScope: CanvasGroupScope | null;
  readonly tool: EditingTool;
  readonly layout: ReturnType<typeof selectionLayout>;
  readonly marquee?: Rect;
  readonly affine?: SelectionAffine;
  readonly penDraft?: PenDraft;
  readonly hover?: { readonly index: number; readonly stamp: SdkScene['stamp'] };
  readonly controlIndex?: number;
  readonly pathPreview?: PathControlPreview;
  readonly cropPreview?: ImageCropPreview;
  readonly transition?: RunningTransition;
  readonly pendingAppearance?: CanvasAppearancePreview;
  readonly guideOverlay?: Pick<SdkRenderFrame, 'snapGuides' | 'snapGuideSegments'>;
  readonly reconnect: ReconnectGesture | null;
  readonly reconnectSequence: number;
  readonly revision: number;
  readonly locked: boolean;
  readonly cameraWhileLocked?: boolean;
  readonly halted: boolean;
  readonly topologyTiming?: Omit<NonNullable<SdkRenderFrame['topology']>, 'active' | 'movedNodes' | 'affectedRoutes'>;
}

interface ReconnectGesture extends ReconnectPreview {
  readonly base: SceneStamp;
  readonly elementGeneration: number;
  readonly pointer: Point;
  readonly previous: Endpoint;
  readonly sequence?: number;
}

export function usesSelectionLayout(tool: EditingTool): boolean {
  'worklet';
  return tool === 'transform' || tool === 'skew';
}

export function renderFrame({ scene, drag, moved, revision, selection, tool, layout, marquee, affine, guideOverlay, reconnect, penDraft, hover,
  locked, topologyTiming, controlIndex, pathPreview, cropPreview, transition, pendingAppearance }: InteractionState,
  zoom: number): SdkRenderFrame {
  'worklet';
  const last = drag.items[drag.items.length - 1];
  const connector = tool === 'point' && selection.length === 1 && selection[0].connection ? selection[0].id : null;
  const motion = affine && layout ? layout.moved : moved;
  const dragActive = !!last && !last.ended;
  const delta = dragOffset(drag);
  let penPreview: SdkRenderFrame['penPreview'];
  if (penDraft?.pressures) {
    const shape = penPressureShape(penDraft.points, penDraft.pressures, penPaint.width, penPaint.color);
    if (shape) penPreview = { origin: penDraft.origin, shape, tail: penDraft.points[penDraft.points.length - 1] };
  } else if (penDraft) {
    const path = penStroke(penDraft.points);
    if (path) penPreview = { origin: penDraft.origin, path, ...penPaint };
  }
  return { scene, moved: motion.mask, movedIndices: motion.indices, delta, dragActive, revision,
    selectedConnection: connector,
    marquee, transformBox: usesSelectionLayout(tool) ? layout?.bounds : undefined, ...(tool === 'skew' ? { skewHandles: true } : {}), affine, ...guideOverlay,
    appearance: pendingAppearance ?? (transition && 'timeline' in transition ? transition.paint : undefined),
    penPreview, hoveredIndex: !locked && tool === 'point' && !dragActive && hover && sameCanvasSceneStamp(scene.stamp, hover.stamp)
      ? hover.index : undefined,
    pathControls: tool === 'path' && controlIndex !== undefined ? { index: controlIndex, preview: pathPreview } : undefined,
    cropControls: tool === 'crop' && controlIndex !== undefined ? { index: controlIndex, preview: cropPreview } : undefined,
    selectedElements: selection.length ? Object.fromEntries(selection.map(({ id }) => [id, true] as const)) : undefined, reconnect, zoom,
    topology: topologyTiming && { ...topologyTiming, active: (!!affine && !locked) || (dragActive && !!(delta[0] || delta[1])),
      movedNodes: motion.indices.length, affectedRoutes: motion.connections.length } };
}

export function selectedControlIndex(scene: SdkScene, selection: readonly SelectionTarget[], tool: EditingTool): number | undefined {
  'worklet';
  if ((tool !== 'path' && tool !== 'crop') || selection.length !== 1) return undefined;
  const { id, elementGeneration } = selection[0];
  const index = scene.nodes.findIndex((node) => node.id === id && node.elementGeneration === elementGeneration
    && (tool === 'path' ? node.pathEditable : node.imageCrop !== undefined));
  return index < 0 ? undefined : index;
}

export function samplePathControl(gesture: Extract<Active, { kind: 'path-control' }>, scene: SdkScene, pointer: Point) {
  'worklet';
  const node = scene.nodes[gesture.index];
  if (!node?.pathEditable || !node.shape || !sameCanvasSceneStamp(gesture.stamp, scene.stamp)) return null;
  const world: Point = [
    gesture.handle.world[0] + pointer[0] - gesture.start[0],
    gesture.handle.world[1] + pointer[1] - gesture.start[1],
  ];
  const control = node.pathControls?.find(({ id }) => id === gesture.handle.controlId);
  const preview = solvePathControl(node.shape, node.matrix, gesture.handle.address, world, control);
  return preview && { preview, world };
}

export function sampleImageCrop(gesture: Extract<Active, { kind: 'image-crop' }>, scene: SdkScene, world: Point) {
  'worklet';
  const node = scene.nodes[gesture.index];
  if (!node?.imageCrop || !sameCanvasSceneStamp(gesture.stamp, scene.stamp)) return null;
  return solveImageCrop(node.imageCrop, node.matrix, gesture.gesture, world);
}

export function selectNode(node: SdkScene['nodes'][number]): SelectionTarget {
  'worklet';
  return { id: node.id, elementGeneration: node.elementGeneration, connection: !!node.connection };
}

export function sameSelection(first: readonly SelectionTarget[], second: readonly SelectionTarget[]): boolean {
  'worklet';
  return first.length === second.length
    && first.every((target, index) => target.id === second[index].id && target.elementGeneration === second[index].elementGeneration
      && target.connection === second[index].connection);
}

export function selectionAfterPublication(update: AuthorUpdate, current: InteractionState,
  groupScope: CanvasGroupScope | null): readonly SelectionTarget[] {
  'worklet';
  if (update.kind === 'replace' && update.select) {
    if (!update.select.length) return [];
    const ids = new Set(update.select);
    return update.scene.nodes.filter(({ id }) => ids.has(id) && canvasGroupAllows(groupScope, id)).map(selectNode);
  }
  if (update.kind === 'fault' || update.scene.stamp.documentGeneration !== current.scene.stamp.documentGeneration) return [];
  if (!current.selection.length) return current.selection;
  const generations = new Map(current.selection.map(({ id, elementGeneration }) => [id, elementGeneration]));
  return update.scene.nodes.filter(({ id, elementGeneration }) =>
    generations.get(id) === elementGeneration && canvasGroupAllows(groupScope, id)).map(selectNode);
}

export function worldAt([x, y]: Point, pose: CameraPose): Point {
  'worklet';
  return [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
}

export function moveReconnect(gesture: ReconnectGesture, scene: SdkScene, pose: CameraPose, pointer: Point): ReconnectGesture {
  'worklet';
  const world = worldAt(pointer, pose);
  const candidate = nearestReconnectPort(scene.reconnectPorts, world, 18 / pose.zoom);
  return {
    ...gesture, pointer, candidate,
    anchor: candidate?.anchor ?? { position: world },
    valid: !!(candidate && acceptsReconnect(candidate, gesture.side, gesture.previous)),
  };
}

export interface SdkMotionCallbacks {
  readonly reportTransition: (event: string, motion: RunningTransition, matrix: Matrix2D | undefined,
    endedAt: number, wallTime: number, reason?: string) => void;
  readonly interruptTransition: (current: InteractionState, reason: string, keepPose?: boolean) => InteractionState;
}
