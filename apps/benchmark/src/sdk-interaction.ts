import {
  appendPenSample, beginPenDraft, commitCanvasImageCrop, commitCanvasPathControl, createSmartSnap, createSnapEdges, fitCameraToBounds,
  CanvasError, canvasInspectorRequest, getCanvasInspector, getCanvasSemanticNode, getEditableCanvasImageCrop, getSceneBounds, penPressureShape, penStroke, solveImageCrop,
  isJsonObject, isScenePointVisible, sameEndpoint, sampleTransformTimeline, sampleTransformTransition, screenToWorld, SELECTION_ARRANGEMENT_LABELS, solvePathControl,
  type CameraCenter, type CameraPose, type CanvasAppearanceCommit, type CanvasEngine, type CanvasSemanticAction, type CanvasSemanticIdentity,
  type CommandIdentity, type PenDraft,
  type CanvasInspectorModel, type CanvasSnap, type ConnectorRoute, type DefinitionInstallReceipt, type Endpoint, type ExtensionCommandReceipt,
  type ImageCropCommand, type ImageCropGesture, type JsonObject,
  type ImageCropPreview, type Matrix2D, type PathControlCommand,
  type PathControlHandle, type PathControlPreview, type Point, type Rect,
  type PreparedCameraTimeline, type PreparedDefinitionUpdate, type PreparedTransformTimeline, type ReconnectCommand, type ReconnectReceipt,
  type SceneStamp, type SelectionArrangement, type TextEditSession,
  type TransformCommand, type TransformTransition,
} from '@canvexa/core';
import { exampleCardVariants } from '@canvexa/example-card';
import { channelSwapEffect } from '@canvexa/example-card/effect';
import { masonryLayout } from '@canvexa/example-card/layout';
import { ribbon } from '@canvexa/example-card/path-controls';
import { stripeShader } from '@canvexa/example-card/shader';
import { previewCanvasAppearance, registerCanvasShaderEffect, type CanvasAppearancePreview, type CanvasAppearanceProgram } from '@canvexa/react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PixelRatio } from 'react-native';
import {
  MouseButton, PointerType, useCompetingGestures, useHoverGesture, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { Easing, useAnimatedReaction, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import type { SkImage, SkTypefaceFontProvider } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import { runSvgAction, type SvgAction } from './sdk-svg-io';
import { B03_IMAGE_WIDTH, B03_THUMBNAIL_WIDTH } from './fixtures/b03';
import { applyB10FirstEffect, B10_INPUT_TARGET } from './fixtures/b10';
import { channelSwapReference } from './fixtures/advanced-paint';
import { flowModes, masonryFlow, measureFlowCard } from './fixtures/flow-layout';
import { layoutFrameLarge, layoutFrameSmall } from './fixtures/layout';
import { stripeReference } from './fixtures/path-edit';
import type { Frame } from './probes/camera';
import type { PreparedB10Effect } from './probes/b10';
import { b10LaunchElapsedMs, reportB10 } from './probes/presentation-probe';
import { B07_ORIGIN, B07_PRODUCER_HOLD_MS, B07_WRITES, performB07Write } from './probes/b07';
import type { SdkFrameSample } from './hosts/graphite-host';
import { EMPTY_INK } from './probes/ink';
import { useSdkCamera, type CameraPlaybackAction } from './sdk-camera';
import { runTransfer, type TransferAction } from './sdk-transfer';
import {
  acknowledgeDefinitionInstallation, consumeDelivery, dragOffset, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
  applyCanvasSceneDelta, CANVAS_SCENE_DELTA_LIMITS, canvasNodeTransformGuard, canvasSceneDeltaExpired, measureCanvasScenePayload,
  prepareCanvasSceneDelta, sameCanvasSceneStamp, SceneHandoff,
  type CanvasSceneDelta, type Delivery, type DragQueue, type ImageCacheLimits, type PreparedDefinitionInstallation, type SceneHandoffEnvelope,
} from '@canvexa/react-native/interaction';
import { gridLevel, projectGrid } from './sdk-grid';
import {
  acceptsReconnect, closestHandle, nearestReconnectPort, reconnectAutoPan, type ReconnectPreview,
} from '@canvexa/react-native/interaction';
import {
  canPreview, canPreviewSelection, hitCanvasImageCrop, hitCanvasPathControl, hitSdkScene, hitSdkVisualRegion, movedNodes, noMovedNodes,
  prepareSdkScene, selectionLayout,
  type MovedNodes, type SdkPreparationCache, type SdkRenderFrame, type SdkScene,
} from './sdk-scene';
import {
  beginSelectionTransform, containsRect, previewAffine, resolveSelectionTransform, selectionControls, selectionRect,
  type SelectionAffine, type SelectionGesture,
} from '@canvexa/react-native/interaction';
import {
  canvasGroupAllows, enterCanvasGroupScope, resolveCanvasGroupScope, sameCanvasGroupPath, type CanvasGroupPath, type CanvasGroupScope,
} from '@canvexa/react-native/interaction';
import { editorPlacement, type EditorPlacement } from './sdk-text-editor';
import { useSdkImages } from './sdk-images';
import { overlapsView } from '@canvexa/react-native/interaction';

const dragDistance = 4;
const lodReplay = [
  { at: 0, ratio: 1.26 }, { at: 900, ratio: 1.01 }, { at: 1350, ratio: 0.9 },
  { at: 1800, ratio: 1.04 }, { at: 2250, ratio: 0.89 }, { at: 2700, ratio: 0.7 },
  { at: 3600, ratio: 1.26 }, { at: 4500, ratio: 0.7 }, { at: 5400, ratio: null },
] as const;
const connectorRoutes: readonly ConnectorRoute[] = ['straight', 'bezier', 'step', 'smoothstep'];
const affineLabels = { move: 'Move selection', resize: 'Resize selection', rotate: 'Rotate selection', skew: 'Skew selection' };
const selectionEasing = Easing.bezier(0.77, 0, 0.175, 1).factory();
const penPaint = { color: '#75e4ce', width: 9 } as const;
const noAffine: Matrix2D = [1, 0, 0, 1, 0, 0];

type Active = { kind: 'pan'; initial: CameraPose } | { kind: 'drag'; zoom: number } | { kind: 'reconnect' }
  | { kind: 'pen' }
  | { kind: 'path-control'; index: number; handle: PathControlHandle; start: Point; stamp: SceneStamp }
  | { kind: 'image-crop'; index: number; gesture: ImageCropGesture; stamp: SceneStamp }
  | { kind: 'marquee'; start: Point }
  | { kind: 'affine'; gesture: SelectionGesture; snap?: CanvasSnap; base?: SelectionAffine };
type EditingTool = 'point' | 'marquee' | 'transform' | 'skew' | 'pen' | 'path' | 'crop';
type Action = 'undo' | 'redo' | 'reload' | 'cycle-connector-route' | 'replace-image' | 'remove-images' | 'resize-layout-frame'
  | 'apply-source-layout' | 'cycle-flow' | 'measure-flow' | 'apply-flow' | 'toggle-layout-plugin' | 'cycle-star-tips' | 'reverse-arrow'
  | 'cycle-stroke-alignment' | 'cycle-paint-effects' | 'toggle-effect-plugin' | 'toggle-frame-collapse' | 'toggle-persistence-image' | 'move-persistence-source'
  | 'toggle-path-extension' | 'toggle-shader' | 'change-shader-palette' | 'reject-shader' | 'b10-effect' | TransferAction | SvgAction;
type EditSource = 'canvas' | 'semantics';
type CameraCommand = 'fit-all' | 'fit-selection' | 'zoom-to-element';
type SelectionCommand = 'group' | 'ungroup' | 'duplicate' | 'delete' | 'lock' | 'unlock';
type SelectionTarget = { readonly id: string; readonly elementGeneration: number; readonly connection: boolean };
type AuthorRequest = { kind: 'drag'; command: TransformCommand }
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
type AuthorUpdate =
  | { kind: 'drag'; scene: SdkScene; delivery: Delivery }
  | { kind: 'reconnect'; scene: SdkScene; receipt: ReconnectReceipt }
  | { kind: 'replace'; scene: SdkScene; retainEditor: boolean; select?: readonly string[]; pressure?: ProjectionPressure;
    inspectorReceipt?: ExtensionCommandReceipt }
  | { kind: 'fault'; scene: SdkScene };
type AuthorMessage = AuthorUpdate | { kind: 'activate-definition'; requestId: number; installId: number };
type SceneReplacement = Extract<AuthorUpdate, { kind: 'replace' }>;
type AuthorWireMessage = AuthorMessage | Omit<SceneReplacement, 'kind' | 'scene'> & {
  kind: 'delta'; delta: CanvasSceneDelta; enqueuedAt: number;
};
type SnapshotRecoveryReason = 'expired-delta' | 'missed-baseline';
type AcknowledgementRoute = 'direct' | 'query' | 'redelivery';
type SceneAcknowledgement = { readonly serial: number; readonly stamp: SceneStamp; readonly appliedAt: number; readonly applied: boolean };
type ProjectionProbe = 'normal' | 'expired-delta' | 'missing-ack';
const sceneStalledStatus = 'Scene confirmation pending · Editing paused';
type DefinitionInstallation = PreparedDefinitionInstallation & { readonly requestId: number };

interface ProjectionPressure {
  readonly final: boolean;
  readonly coverage: readonly CommandIdentity[];
  readonly preparedAt: number;
}

interface PendingDefinition {
  readonly requestId: number;
  readonly candidate: PreparedDefinitionUpdate;
  readonly cache: SdkPreparationCache;
  readonly timeout: ReturnType<typeof setTimeout>;
}

interface EditorRoute {
  readonly session: TextEditSession;
  readonly placement: EditorPlacement | null;
  readonly source: EditSource;
  readonly multiline: boolean;
  readonly retiringTo: SceneStamp | null;
}

interface VisualTap {
  readonly stamp: SceneStamp;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly visualKey: string;
}

type RunningTransition = ({ readonly target: TransformTransition } | {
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

interface InteractionState {
  readonly scene: SdkScene;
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

function usesSelectionLayout(tool: EditingTool): boolean {
  'worklet';
  return tool === 'transform' || tool === 'skew';
}

function renderFrame({ scene, drag, moved, revision, selection, tool, layout, marquee, affine, guideOverlay, reconnect, penDraft, hover,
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

function selectedControlIndex(scene: SdkScene, selection: readonly SelectionTarget[], tool: EditingTool): number | undefined {
  'worklet';
  if ((tool !== 'path' && tool !== 'crop') || selection.length !== 1) return undefined;
  const { id, elementGeneration } = selection[0];
  const index = scene.nodes.findIndex((node) => node.id === id && node.elementGeneration === elementGeneration
    && (tool === 'path' ? node.pathEditable : node.imageCrop !== undefined));
  return index < 0 ? undefined : index;
}

function samplePathControl(gesture: Extract<Active, { kind: 'path-control' }>, scene: SdkScene, pointer: Point) {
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

function sampleImageCrop(gesture: Extract<Active, { kind: 'image-crop' }>, scene: SdkScene, world: Point) {
  'worklet';
  const node = scene.nodes[gesture.index];
  if (!node?.imageCrop || !sameCanvasSceneStamp(gesture.stamp, scene.stamp)) return null;
  return solveImageCrop(node.imageCrop, node.matrix, gesture.gesture, world);
}

function selectNode(node: SdkScene['nodes'][number]): SelectionTarget {
  'worklet';
  return { id: node.id, elementGeneration: node.elementGeneration, connection: !!node.connection };
}

function sameSelection(first: readonly SelectionTarget[], second: readonly SelectionTarget[]): boolean {
  'worklet';
  return first.length === second.length
    && first.every((target, index) => target.id === second[index].id && target.elementGeneration === second[index].elementGeneration
      && target.connection === second[index].connection);
}

function selectionAfterPublication(update: AuthorUpdate, current: InteractionState,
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

function worldAt([x, y]: Point, pose: CameraPose): Point {
  'worklet';
  return [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
}

function moveReconnect(gesture: ReconnectGesture, scene: SdkScene, pose: CameraPose, pointer: Point): ReconnectGesture {
  'worklet';
  const world = worldAt(pointer, pose);
  const candidate = nearestReconnectPort(scene.reconnectPorts, world, 18 / pose.zoom);
  return {
    ...gesture, pointer, candidate,
    anchor: candidate?.anchor ?? { position: world },
    valid: !!(candidate && acceptsReconnect(candidate, gesture.side, gesture.previous)),
  };
}

function createAuthorHandoff(initial: SdkScene, engine: CanvasEngine, send: (envelope: SceneHandoffEnvelope<AuthorWireMessage>) => void,
  query: (serial: number) => void, setStalled: (stalled: boolean) => void) {
  let authorBase: SdkScene | null = initial;
  let pending: { envelope: SceneHandoffEnvelope<AuthorMessage>; sentDelta: boolean } | null = null;
  const handoff = new SceneHandoff<AuthorMessage>((update) => {
    const { value } = update;
    const flight = { envelope: update, sentDelta: false };
    pending = flight;
    const diffStarted = performance.now();
    const delta = value.kind === 'replace' && authorBase ? prepareCanvasSceneDelta(authorBase, value.scene) : null;
    const diffMs = performance.now() - diffStarted;
    flight.sentDelta = !!delta;
    const started = performance.now();
    if (delta && value.kind === 'replace') {
      send({ serial: update.serial, value: { kind: 'delta', delta, retainEditor: value.retainEditor,
        select: value.select, pressure: value.pressure, enqueuedAt: Date.now() } });
    } else {
      send(update);
    }
    if (value.kind === 'replace' && value.pressure) {
      const enqueueMs = performance.now() - started;
      console.info('[Canvexa B07 transport]', JSON.stringify({ event: 'enqueued', serial: update.serial,
        documentRevision: value.scene.stamp.documentRevision, enqueueMs, diffMs,
        mode: delta ? 'delta' : 'snapshot', changedNodes: delta?.nodes.length, changedCells: delta?.cells.length,
        payload: measureCanvasScenePayload(delta ?? value.scene), timing: handoff.timing }));
    }
  }, undefined, {
    acknowledgeMs: 700,
    recoveryMs: 1_500,
    query(serial) {
      console.info('[Canvexa scene]', JSON.stringify({ event: 'ack-query', serial }));
      query(serial);
    },
    retry(envelope) {
      const flight = pending;
      if (!flight || flight.envelope.serial !== envelope.serial) return;
      send(envelope);
      flight.sentDelta = false;
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'publication-redelivery', serial: envelope.serial }));
    },
    stalled(serial) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'ack-stalled', serial, timing: handoff.timing }));
      setStalled(true);
    },
    failed(serial, attempt, error) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'transport-failure', serial, attempt, error: String(error) }));
    },
  });

  const consume = ({ serial, stamp, appliedAt, applied }: SceneAcknowledgement, via: AcknowledgementRoute) => {
    if (pending?.envelope.serial !== serial) return;
    const { value } = pending.envelope;
    if (applied && 'scene' in value && !sameCanvasSceneStamp(value.scene.stamp, stamp)) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'ack-mismatch', serial, via, applied: stamp, expected: value.scene.stamp }));
      return;
    }
    authorBase = applied && 'scene' in value ? value.scene : null;
    if (applied) {
      if (value.kind === 'drag') engine.acknowledgeTransform(value.delivery.receipt);
      if (value.kind === 'reconnect') engine.acknowledgeReconnect(value.receipt);
      if (value.kind === 'replace' && value.inspectorReceipt) engine.acknowledgeExtensionCommand(value.inspectorReceipt);
      if (value.kind === 'replace' && value.pressure) {
        const acknowledged = value.pressure.coverage.filter((receipt) => engine.acknowledgeTransform(receipt));
        console.info('[Canvexa B07 projection]', JSON.stringify({ event: 'ui-applied', documentRevision: stamp.documentRevision,
          sceneRevision: stamp.sceneRevision, sequences: acknowledged.map(({ sequence }) => sequence), final: value.pressure.final,
          prepareToApplyMs: appliedAt - value.pressure.preparedAt,
          stillPending: engine.getPublication().coverage.filter(({ receipt }) => receipt.originId === B07_ORIGIN).length,
          handoff: handoff.stats, timing: handoff.timing, via }));
      }
    }
    if (via !== 'direct') {
      console.info('[Canvexa scene]', JSON.stringify({ event: 'ack-recovered', serial, documentRevision: stamp.documentRevision,
        sceneRevision: stamp.sceneRevision, applied, via }));
    }
    if (handoff.stalled) setStalled(false);
    pending = null;
    handoff.consume(serial);
  };

  const recover = (serial: number, reason: SnapshotRecoveryReason, deltaAgeMs: number) => {
    if (pending?.envelope.serial !== serial || !pending.sentDelta) return;
    const previous = pending.envelope.value;
    // The pressure refresh rebuilds its coverage from every unacknowledged author receipt.
    let envelope = pending.envelope;
    try {
      const refreshed = previous.kind === 'replace' && previous.pressure && handoff.replaceWithLatest(serial, (value) => {
        const replacement = { serial, value };
        send(replacement);
        envelope = replacement;
      });
      if (!refreshed) send(envelope);
    } catch (error) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'transport-failure', serial, attempt: 'snapshot-recovery', error: String(error) }));
      return;
    }
    pending = { envelope, sentDelta: false };
    const { value } = envelope;
    console.warn('[Canvexa scene]', JSON.stringify({ event: 'snapshot-recovery', serial, reason, deltaAgeMs,
      ...(value.kind === 'replace' && value.pressure ? { documentRevision: value.scene.stamp.documentRevision,
        supersededRevision: previous.kind === 'replace' ? previous.scene.stamp.documentRevision : undefined,
        payload: measureCanvasScenePayload(value.scene), timing: handoff.timing } : {}) }));
  };

  return { handoff, consume, recover };
}

export function useSdkInteraction(
  engine: CanvasEngine, width: number, tile: SkImage, canObservePresentation: boolean, topologyProfile: string | undefined,
  topologyFixture: 'B04' | 'B09', indexViewport = false, selectionTools = false,
  imageBudgets?: Partial<Pick<ImageCacheLimits, 'bytes' | 'encodedBytes'>>, smartGuides = false,
  paragraphFonts?: SkTypefaceFontProvider,
  observeColdEffect?: (effect: PreparedB10Effect, publish: () => void) => void,
) {
  const measureTopology = topologyProfile !== undefined;
  const prepareWithCache = useCallback((cache: SdkPreparationCache | undefined) => prepareSdkScene(engine, tile, indexViewport, selectionTools,
    cache, (counts) => {
      const { documentRevision, sceneRevision } = engine.scene.stamp;
      if (topologyProfile && selectionTools) {
        console.info(`[Canvexa ${topologyFixture}]`, JSON.stringify({ event: 'prepared-scene', profile: topologyProfile,
          documentRevision, sceneRevision, ...counts }));
      } else if (counts.visualPictureBuilds || counts.visualPicturesReused) {
        console.info('[Canvexa composite]', JSON.stringify({ event: 'prepared-scene', documentRevision, sceneRevision, ...counts }));
      }
    }, paragraphFonts), [engine, tile, indexViewport, paragraphFonts, selectionTools, topologyFixture, topologyProfile]);
  const [{ scene: initial, prepareMs, cache }] = useState(() => {
    const start = performance.now();
    const cache: SdkPreparationCache = { pictures: new Map(), strokes: new Map() };
    const scene = prepareWithCache(cache);
    return { scene, prepareMs: performance.now() - start, cache };
  });
  const preparationCache = useRef(cache);
  const prepare = useCallback(() => prepareWithCache(preparationCache.current), [prepareWithCache]);
  const [document, setDocument] = useState(engine.document);
  const { atlas, status: imageStatus, requestOriginals, pinImages } = useSdkImages(engine, document, tile, imageBudgets);
  const [status, setStatus] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [groupPath, setGroupPath] = useState<CanvasGroupPath | null>(null);
  const [multiSelectEnabled, setMultiSelectEnabled] = useState(false);
  const [tool, setTool] = useState<EditingTool>('point');
  const [gridEnabled, setGridEnabled] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(smartGuides);
  const [transitioning, setTransitioning] = useState(false);
  const [timelineState, setTimelineState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [editor, setEditor] = useState<EditorRoute | null>(null);
  const route = useRef<EditorRoute | null>(null);
  const [inspector, setInspector] = useState<CanvasInspectorModel | null>(null);
  const inspectorRoute = useRef<CanvasInspectorModel | null>(null);
  const inspectorOrigin = useRef({ generation: 0, sequence: 0 });
  const fit = width / WORLD_WIDTH;
  const pixelRatio = PixelRatio.get();
  const { camera, setPose: setCameraPose, fitTo, coast, pinchBy, settle: settleCamera, stop: stopCamera,
    stopFit, navigate, controlPlayback, zoom, motionLabel, reducedMotion, foreground } = useSdkCamera([width, fit * WORLD_HEIGHT], fit);
  const grid = useSharedValue<ReturnType<typeof gridLevel> | null>(null);
  const snap = useSharedValue(smartGuides);
  const multiSelect = useSharedValue(false);
  const nextGroupId = useRef(0);
  const nextPenId = useRef(0);
  const lodRun = useSharedValue<{ readonly start: number; readonly step: number } | null>(null);
  const active = useSharedValue<Active | null>(null);
  const panStart = useSharedValue<Point | null>(null);
  const pinch = useSharedValue<{ readonly scale: number; readonly focus: Point } | null>(null);
  const multiTouchTap = useSharedValue(false);
  const visualTap = useSharedValue<VisualTap | null>(null);
  const state = useSharedValue<InteractionState>({
    scene: initial, drag: emptyDragQueue, moved: noMovedNodes, selection: [], groupScope: null, tool: 'point', layout: null,
    reconnect: null, reconnectSequence: 0, revision: 0, locked: false, halted: false,
  });
  const publication = useSharedValue<SceneHandoffEnvelope<AuthorWireMessage> | null>(null);
  const acknowledgementProbe = useSharedValue(0);
  const transportStalled = useSharedValue(false);
  const [{ handoff, consume: consumePublication, recover: recoverPublication }] = useState(() =>
    createAuthorHandoff(initial, engine, (update) => publication.set(update), (serial) => acknowledgementProbe.set(serial), (stalled) => {
      transportStalled.set(stalled);
      setStatus((previous) => stalled ? sceneStalledStatus : previous === sceneStalledStatus ? '' : previous);
    }));
  const consumedPublication = useSharedValue<SceneAcknowledgement | null>(null);
  const dropNextAcknowledgement = useSharedValue(false);
  const requestedRecovery = useSharedValue(0);
  const pausePublication = useSharedValue(false);
  const producerHoldUntil = useSharedValue(0);
  const pressureTarget = useSharedValue<{ readonly documentRevision: number; readonly releasedAt: number;
    readonly producerHolds: number; readonly maxNativePending: number } | null>(null);
  const pressureTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pressureRecoveryPaused = useRef(false);
  const pressureSequence = useRef({ generation: 0, sequence: 0 });
  const [projectionPressure, setProjectionPressure] = useState<'idle' | 'running' | 'recovered' | 'failed'>('idle');
  const definitionRequest = useSharedValue(0);
  const installedDefinition = useSharedValue<DefinitionInstallation | null>(null);
  const pendingDefinition = useRef<PendingDefinition | null>(null);
  const installedVariant = useRef<0 | 1>(0);

  const publish = useCallback((update: AuthorMessage) => {
    if (!handoff.publishOrdered(update)) throw new Error('The ordered scene handoff is busy');
  }, [handoff]);

  useEffect(() => () => {
    if (pressureTimer.current !== undefined) clearTimeout(pressureTimer.current);
    handoff.stopRecovery();
  }, [handoff]);

  const runProjectionBurst = useCallback((probe: ProjectionProbe) => {
    const expireDelta = probe === 'expired-delta';
    pressureRecoveryPaused.current = true;
    handoff.setRecoveryPaused(true);
    setProjectionPressure('running');
    const { documentRevision: baseline, documentGeneration: generation } = engine.scene.stamp;
    const expected = baseline + B07_WRITES;
    const initialStats = handoff.stats;
    if (pressureSequence.current.generation !== generation) pressureSequence.current = { generation, sequence: 0 };
    let completed = 0;
    let preparations = 0;
    const started = performance.now();
    const requestLatest = () => handoff.publishLatest(() => {
      preparations += 1;
      const started = performance.now();
      const coverage = engine.getPublication().coverage.filter(({ receipt }) => receipt.originId === B07_ORIGIN);
      const scene = prepare();
      console.info('[Canvexa B07 transport]', JSON.stringify({ event: 'prepared', documentRevision: scene.stamp.documentRevision,
        nodes: scene.nodes.length, prepareMs: performance.now() - started }));
      return { kind: 'replace', scene, retainEditor: false, pressure: {
        preparedAt: Date.now(),
        final: engine.document.documentRevision === expected, coverage: coverage.map(({ receipt }) => receipt),
      } };
    });
    const finish = (failure?: unknown) => {
      pressureTimer.current = undefined;
      setDocument(engine.document);
      const { documentRevision } = engine.document;
      console.info('[Canvexa B07 projection]', JSON.stringify({ event: 'author-burst', baseline, documentRevision,
        completed, preparationsBeforeRelease: preparations, elapsedMs: performance.now() - started,
        coalesced: handoff.stats.coalesced - initialStats.coalesced, awaitingUI: handoff.stats.awaitingUI,
        deferredRefresh: handoff.stats.deferredRefresh, expireDelta, probe, timing: handoff.timing,
        failure: failure === undefined ? undefined : String(failure) }));
      if (failure !== undefined) setProjectionPressure('failed');
      const success = failure === undefined && documentRevision === expected;
      scheduleOnUI((revision: number, success: boolean) => {
        'worklet';
        const releasedAt = performance.now();
        pressureTarget.set(success ? { documentRevision: revision, releasedAt, producerHolds: 0, maxNativePending: 0 } : null);
        producerHoldUntil.set(success ? releasedAt + B07_PRODUCER_HOLD_MS : 0);
        pausePublication.set(false);
        if (!success) {
          dropNextAcknowledgement.set(false);
          state.set({ ...state.get(), locked: lodRun.get() !== null });
        }
      }, documentRevision, success);
      pressureRecoveryPaused.current = false;
      handoff.setRecoveryPaused(AppState.currentState !== 'active');
    };
    const write = () => {
      try {
        pressureSequence.current.sequence = performB07Write(engine, completed, pressureSequence.current.sequence);
        completed += 1;
        requestLatest();
        if (completed === B07_WRITES && expireDelta) {
          pressureTimer.current = setTimeout(finish, Math.max(0, CANVAS_SCENE_DELTA_LIMITS.ageMs + 80 - handoff.timing.inFlightMs));
        } else if (completed === B07_WRITES) finish();
        else pressureTimer.current = setTimeout(write, 0);
      } catch (error) {
        finish(error);
      }
    };
    write();
  }, [dropNextAcknowledgement, engine, handoff, lodRun, pausePublication, prepare, pressureTarget, producerHoldUntil, state]);

  const reportProjectionSubmission = useCallback((documentRevision: number, delayMs: number, producerHolds: number, maxNativePending: number) => {
    console.info('[Canvexa B07 projection]', JSON.stringify({ event: 'submitted', documentRevision, afterReleaseMs: delayMs,
      producerHolds, maxNativePending }));
    setProjectionPressure('recovered');
  }, []);

  const observeProjection = useCallback((frame: SdkRenderFrame, sample: SdkFrameSample) => {
    'worklet';
    const target = pressureTarget.get();
    if (!target) return;
    const maxNativePending = Math.max(target.maxNativePending, sample.pending + Number(!!sample.draw));
    if (sample.draw && frame.scene.stamp.documentRevision === target.documentRevision) {
      pressureTarget.set(null);
      state.set({ ...state.get(), locked: lodRun.get() !== null });
      scheduleOnRN(reportProjectionSubmission, target.documentRevision, sample.submittedAt - target.releasedAt,
        target.producerHolds, maxNativePending);
      return;
    }
    pressureTarget.set({ ...target, maxNativePending,
      producerHolds: target.producerHolds + Number(!sample.draw && sample.producerHeld === true) });
  }, [lodRun, pressureTarget, reportProjectionSubmission, state]);

  const release = useCallback(() => {
    scheduleOnUI(() => {
      'worklet';
      const current = state.get();
      state.set({ ...current, locked: false, cameraWhileLocked: undefined, affine: undefined, guideOverlay: undefined, penDraft: undefined,
        pathPreview: undefined, cropPreview: undefined, pendingAppearance: undefined,
        revision: current.revision + (current.affine || current.penDraft || current.pathPreview || current.cropPreview || current.pendingAppearance ? 1 : 0) });
    });
  }, [state]);

  const abortDefinition = useCallback((requestId: number, reason: string) => {
    const pending = pendingDefinition.current;
    if (pending?.requestId === requestId) {
      clearTimeout(pending.timeout);
      engine.discardDefinitionUpdate(pending.candidate);
      pendingDefinition.current = null;
    }
    scheduleOnUI((requestId: number) => {
      'worklet';
      if (definitionRequest.get() !== requestId) return;
      installedDefinition.set(null);
      state.set({ ...state.get(), locked: false });
    }, requestId);
    setStatus('Definition update rejected · ' + reason);
    console.info('[Canvexa registry]', JSON.stringify({ event: 'rejected', requestId, reason, registryRevision: engine.scene.stamp.registryRevision }));
  }, [definitionRequest, engine, installedDefinition, state]);

  const onDefinitionReceipt = useCallback((requestId: number, receipt: DefinitionInstallReceipt | null, reason?: string) => {
    const pending = pendingDefinition.current;
    if (!pending || pending.requestId !== requestId) return;
    if (!receipt) {
      abortDefinition(requestId, reason ?? 'UI did not acknowledge the installation');
      return;
    }
    try {
      engine.activateDefinitionUpdate(pending.candidate, receipt);
      clearTimeout(pending.timeout);
      pendingDefinition.current = null;
      preparationCache.current = pending.cache;
      installedVariant.current = installedVariant.current === 0 ? 1 : 0;
      console.info('[Canvexa registry]', JSON.stringify({ event: 'acknowledged', requestId, ...receipt }));
      publish({ kind: 'activate-definition', requestId, installId: receipt.installId });
      setDocument(engine.document);
      setStatus('Definition activated');
    } catch (error) {
      abortDefinition(requestId, String(error));
    }
  }, [abortDefinition, engine, publish]);

  const beginDefinitionUpdate = useCallback((requestId: number, rejectAbi: boolean) => {
    let candidate: PreparedDefinitionUpdate | undefined;
    try {
      const variant = exampleCardVariants[installedVariant.current === 0 ? 1 : 0];
      candidate = engine.stageDefinitionUpdate(variant.definition, variant.hash);
      const cache = { ...preparationCache.current };
      const scene = prepareSdkScene(candidate, tile, indexViewport, selectionTools, cache, undefined, paragraphFonts);
      const manifest = rejectAbi ? { ...candidate.manifest, abiVersion: candidate.manifest.abiVersion + 1 } : candidate.manifest;
      const installation: DefinitionInstallation = { requestId, base: candidate.base, scene, manifest };
      const timeout = setTimeout(() => abortDefinition(requestId, 'UI installation timed out'), 2000);
      pendingDefinition.current = { requestId, candidate, cache, timeout };
      console.info('[Canvexa registry]', JSON.stringify({ event: 'staged', requestId, activeRegistryRevision: engine.scene.stamp.registryRevision,
        ...manifest }));
      scheduleOnUI((installation: DefinitionInstallation) => {
        'worklet';
        const current = state.get();
        if (definitionRequest.get() !== installation.requestId || !current.locked) return;
        const acknowledgement = acknowledgeDefinitionInstallation(current.scene.stamp, installation);
        if (!acknowledgement.ok) {
          scheduleOnRN(onDefinitionReceipt, installation.requestId, null, acknowledgement.reason);
          return;
        }
        installedDefinition.set(installation);
        scheduleOnRN(onDefinitionReceipt, installation.requestId, acknowledgement.receipt);
      }, installation);
    } catch (error) {
      if (candidate) engine.discardDefinitionUpdate(candidate);
      abortDefinition(requestId, String(error));
    }
  }, [abortDefinition, definitionRequest, engine, indexViewport, installedDefinition, onDefinitionReceipt, paragraphFonts, selectionTools, state, tile]);

  useEffect(() => () => {
    const pending = pendingDefinition.current;
    if (pending) {
      clearTimeout(pending.timeout);
      engine.discardDefinitionUpdate(pending.candidate);
      pendingDefinition.current = null;
    }
  }, [engine]);

  const closeEditor = useCallback(() => {
    route.current = null;
    setEditor(null);
    release();
  }, [release]);

  const onAuthorRequest = useCallback((request: AuthorRequest) => {
    try {
      if (request.kind === 'appearance') {
        const commit = engine.commitAppearanceTimeline(request.command);
        if (!commit) {
          release();
          setStatus('Appearance unchanged');
          return;
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        setStatus('Appearance committed');
        console.info('[Canvexa appearance]', JSON.stringify({ event: 'committed', documentRevision: engine.document.documentRevision }));
        return;
      }
      if (request.kind === 'inspect') {
        const model = sameCanvasSceneStamp(request.stamp, engine.scene.stamp) ? getCanvasInspector(engine, request.target.id) : null;
        if (!model || model.elementGeneration !== request.target.elementGeneration || AppState.currentState === 'background') {
          setStatus('Inspector target is unavailable');
          release();
          return;
        }
        inspectorRoute.current = model;
        setInspector(model);
        setStatus('');
        return;
      }
      if (request.kind === 'path-edit' || request.kind === 'image-crop') {
        let commit;
        try {
          commit = request.kind === 'path-edit' ? commitCanvasPathControl(engine, request.command) : commitCanvasImageCrop(engine, request.command);
        } catch (error) {
          release();
          setStatus(String(error));
          return;
        }
        if (!commit) {
          release();
          setStatus(request.kind === 'path-edit' ? 'Path unchanged' : 'Image crop unchanged');
          return;
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        if (request.kind === 'path-edit') {
          setStatus('Path point moved');
          console.info('[Canvexa path]', JSON.stringify({ event: 'committed', address: request.command.address, controlId: request.command.controlId, world: request.command.world,
            revision: engine.document.documentRevision }));
        } else {
          setStatus('Image cropped');
          const { id, gesture, world } = request.command;
          console.info('[Canvexa crop]', JSON.stringify({ event: 'committed', id, gesture, world,
            crop: getEditableCanvasImageCrop(engine, id)?.crop, revision: engine.document.documentRevision }));
        }
        return;
      }
      if (request.kind === 'pen-create') {
        if (!sameCanvasSceneStamp(engine.scene.stamp, request.stamp)) {
          setStatus('The scene changed before the stroke could be saved');
          release();
          return;
        }
        let id: string;
        const existing = Object.values(engine.document.elements);
        do id = 'zz-pen-' + String(++nextPenId.current).padStart(6, '0');
        while (engine.document.elements[id] || existing.some((record) => record.parentId === null && record.order === id));
        const { origin, points, pressures } = request.draft;
        engine.transaction('Draw pen stroke', (tx) => tx.create({ id, type: 'pen', transform: { matrix: [1, 0, 0, 1, ...origin] },
          props: { points, stroke: penPaint, ...(pressures ? { pressures } : {}) } }));
        setStatus('Pen stroke saved');
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        console.info('[Canvexa pen]', JSON.stringify({ event: 'committed', id, origin, points: points.length, finish: request.finishedAt,
          committedAt: Date.now(), documentRevision: engine.document.documentRevision, lastPoint: points[points.length - 1],
          ...(pressures ? { pressureRange: [Math.min(...pressures), Math.max(...pressures)] } : {}) }));
        return;
      }
      if (request.kind === 'edit') {
        const { elementId, pose, stamp } = request;
        const scene = engine.scene;
        const target = scene.elements[elementId];
        if (!target?.textEditable || stamp.documentGeneration !== scene.stamp.documentGeneration
          || stamp.sceneRevision !== scene.stamp.sceneRevision) {
          setStatus('The text is no longer available for editing.');
          release();
          return;
        }
        const multiline = target.draw.some((draw) => draw.kind === 'text' && !!draw.paragraph);
        const shapedClip = target.clipChain?.some((id) => scene.elements[id].clipShape);
        if (multiline || shapedClip || request.source === 'semantics') {
          const session = engine.beginTextEdit(elementId);
          const opened = { session, placement: null, retiringTo: null, source: request.source, multiline };
          route.current = opened;
          setEditor(opened);
          setStatus('');
          return;
        }
        if (!canObservePresentation) {
          setStatus('A native presentation probe is required for in-place editing.');
          release();
          return;
        }
        const placement = editorPlacement(target, pose, width, fit * WORLD_HEIGHT);
        if (!placement) {
          setStatus('Bring the card fully into view before editing its label.');
          release();
          return;
        }
        if (target.effectiveOpacity !== undefined) {
          setStatus('In-place editing requires a fully opaque element.');
          release();
          return;
        }
        if (target.clipChain?.length) {
          const { left, top, width: inputWidth, height: inputHeight } = placement;
          const corners: readonly Point[] = [[left, top], [left + inputWidth, top],
            [left, top + inputHeight], [left + inputWidth, top + inputHeight]];
          if (!corners.every((corner) => isScenePointVisible(scene, elementId, screenToWorld(pose, corner)))) {
            setStatus('The in-place editor is clipped by a container.');
            release();
            return;
          }
        }
        const session = engine.beginTextEdit(elementId);
        const opened = { session, placement, retiringTo: null, source: request.source, multiline };
        route.current = opened;
        setEditor(opened);
        setStatus('Use Done to commit the label.');
        return;
      }
      if (request.kind === 'selection-edit' || request.kind === 'affine-edit' || request.kind === 'arrange') {
        const live = engine.scene.stamp;
        if (live.documentGeneration !== request.stamp.documentGeneration || live.sceneRevision !== request.stamp.sceneRevision) {
          setStatus('Selection changed before the edit command');
          release();
          return;
        }
        let select: readonly string[];
        if (request.kind === 'arrange') {
          const commit = engine.arrangeSelection(request.ids, request.operation, request.stamp);
          select = request.ids;
          setStatus(commit ? SELECTION_ARRANGEMENT_LABELS[request.operation] : 'Selection unchanged');
        } else if (request.kind === 'affine-edit') {
          const commit = engine.transaction(request.label, (tx) => tx.transformSelection(request.ids, request.matrix, request.pivot));
          select = request.ids;
          setStatus(commit ? request.label : 'Selection unchanged');
          if (commit && request.label === affineLabels.skew) {
            console.info('[Canvexa skew]', JSON.stringify({ event: 'committed', documentRevision: engine.document.documentRevision,
              matrix: request.matrix, pivot: request.pivot,
              targets: request.ids.map((id) => ({ id, worldMatrix: engine.scene.elements[id].worldMatrix })) }));
          }
        } else if (request.command === 'group') {
          let groupId: string;
          do groupId = 'editor-group-' + ++nextGroupId.current;
          while (engine.document.elements[groupId]);
          engine.transaction('Group selection', (tx) => tx.group(groupId, request.ids));
          select = [groupId];
          setStatus('Selection grouped');
        } else if (request.command === 'ungroup') {
          select = [];
          engine.transaction('Ungroup selection', (tx) => { select = tx.ungroup(request.ids[0]); });
          setStatus('Selection ungrouped');
        } else if (request.command === 'duplicate') {
          select = [];
          engine.transaction('Duplicate selection', (tx) => { select = tx.duplicate(request.ids, [32, 28]).roots; });
          setStatus('Selection duplicated');
        } else if (request.command === 'delete') {
          engine.transaction('Delete selection', (tx) => tx.removeMany(request.ids));
          select = [];
          setStatus('Selection deleted');
        } else {
          const locked = request.command === 'lock';
          engine.transaction(locked ? 'Lock selection' : 'Unlock selection', (tx) => tx.setLocked(request.ids, locked));
          select = request.ids;
          setStatus(locked ? 'Selection locked' : 'Selection unlocked');
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false, select });
        setDocument(engine.document);
        return;
      }
      if (request.kind === 'reconnect') {
        const receipt = engine.commitReconnect(request.command);
        const publication = engine.getPublication();
        const incorporated = publication.reconnectCoverage?.some((entry) =>
          entry.receipt.commandId === receipt.commandId && entry.disposition === 'incorporated');
        publish({ kind: 'reconnect', scene: prepare(), receipt });
        setStatus(receipt.status === 'rejected' ? 'Reconnect rejected · ' + receipt.reason
          : incorporated ? 'Connector reconnected' : 'Reconnect superseded');
      } else if (request.kind === 'action') {
        const { action } = request;
        if (action === 'b10-effect') {
          if (!observeColdEffect || engine.document.elements[B10_INPUT_TARGET]?.effect) {
            release();
            return;
          }
          const started = performance.now();
          const launchElapsedMs = b10LaunchElapsedMs();
          reportB10({ event: 'effect-requested', launchElapsedMs, effect: stripeShader.key });
          registerCanvasShaderEffect(engine, stripeShader);
          const installed = performance.now();
          applyB10FirstEffect(engine);
          const projected = performance.now();
          const { worldBounds, draw } = engine.scene.elements[B10_INPUT_TARGET];
          if (!worldBounds || draw[0]?.kind !== 'shape' || !draw[0].shaderFill) throw new Error('B10 shader projection is unavailable');
          const scene = prepare();
          const effect = { started, launchElapsedMs, stamp: scene.stamp, bounds: worldBounds,
            installMs: installed - started, projectionMs: projected - installed, pictureMs: performance.now() - projected };
          reportB10({ event: 'effect-prepared', effect: stripeShader.key, ...effect });
          observeColdEffect(effect, () => {
            try {
              publish({ kind: 'replace', scene, retainEditor: false });
              setDocument(engine.document);
            } catch (error) {
              release();
              reportB10({ event: 'effect-publication-failed', reason: String(error) });
            }
          });
          return;
        }
        if (action === 'save-svg' || action === 'clear-svg' || action === 'open-svg'
          || action === 'save-svg-plugin' || action === 'open-svg-plugin') {
          setTransferBusy(true);
          void runSvgAction(engine, action).then(({ status, changed }) => {
            if (changed) {
              publish({ kind: 'replace', scene: prepare(), retainEditor: false, select: [] });
              setDocument(engine.document);
            } else release();
            setStatus(status);
          }).catch((error: unknown) => {
            release();
            setStatus('SVG failed · ' + String(error));
          }).finally(() => setTransferBusy(false));
          return;
        } else if (action === 'copy-transfer' || action === 'paste-transfer' || action === 'save-transfer' || action === 'open-transfer') {
          setTransferBusy(true);
          void runTransfer(engine, action).then(({ status, select }) => {
            if (select) {
              publish({ kind: 'replace', scene: prepare(), retainEditor: false, select });
              setDocument(engine.document);
            } else release();
            setStatus(status);
          }).catch((error: unknown) => {
            release();
            setStatus('Transfer failed · ' + String(error));
          }).finally(() => setTransferBusy(false));
          return;
        } else if (action === 'reload') {
          engine.replaceDocument(engine.save());
          setStatus('JSON saved and reloaded');
        } else if (action === 'toggle-path-extension') {
          const installed = engine.scene.elements.source?.status === 'ready';
          if (installed) engine.unregister(ribbon.type);
          else engine.register(ribbon);
          setStatus(installed ? 'Controls unloaded' : 'Controls registered');
        } else if (action === 'toggle-shader') {
          const unavailable = engine.scene.elements.source.effectPluginUnavailable;
          if (unavailable) registerCanvasShaderEffect(engine, stripeShader);
          else engine.unregisterEffectPlugin(stripeShader.key);
          setStatus(unavailable ? 'Shader active' : 'Shader unavailable · Authored paint');
        } else if (action === 'change-shader-palette') {
          const effect = engine.document.elements.source.effect ?? stripeReference;
          const palette = isJsonObject(effect.options) && effect.options.palette === 'cool' ? 'warm' : 'cool';
          engine.transaction('Change shader palette', (tx) => tx.setEffect('source', { ...effect, options: { palette, band: 24 } }));
          setStatus('Shader palette · ' + palette);
        } else if (action === 'reject-shader') {
          const probes = [
            { definition: { ...stripeShader, key: 'example.invalid-sksl' as const, source: 'half4 main(float2 p) { return undeclared; }' },
              code: 'SHADER_COMPILATION_FAILED' },
            { definition: { ...stripeShader, key: 'example.invalid-shader-abi' as const,
              uniforms: [{ name: 'unknownColor', size: 3 as const }, ...stripeShader.uniforms.slice(1)] }, code: 'SHADER_ABI_MISMATCH' },
          ];
          for (const { definition, code } of probes) {
            try {
              registerCanvasShaderEffect(engine, definition);
              engine.unregisterEffectPlugin(definition.key);
              throw new Error('Invalid shader was installed');
            } catch (error) {
              if (!(error instanceof CanvasError) || error.code !== code) throw error;
            }
          }
          setStatus('Rejected invalid source and uniform layout');
        } else if (action === 'cycle-connector-route') {
          const wire = engine.document.elements.wire;
          const route = engine.scene.elements.wire?.connection?.route;
          if (!wire || !route || !isJsonObject(wire.props)) {
            release();
            return;
          }
          const props = wire.props;
          const next = connectorRoutes[(connectorRoutes.indexOf(route) + 1) % connectorRoutes.length];
          engine.transaction('Change connector route', (tx) => {
            tx.setProps(wire.id, { ...props, route: next });
          });
          setStatus('');
        } else if (action === 'replace-image') {
          const photo = engine.document.assets.photo;
          if (photo) engine.transaction('Replace photo', (tx) => tx.putAsset({ ...photo, version: photo.version + 1,
            contentId: 'sample-photo-b', uri: 'asset:replacement-photo', thumbnailUri: 'asset:damaged-photo' }));
          setStatus('Image replaced');
        } else if (action === 'remove-images') {
          engine.transaction('Remove photo uses', (tx) => {
            for (const id of ['source', 'contained', 'windows']) if (engine.document.elements[id]) tx.remove(id);
            if (engine.document.assets.photo) tx.removeAsset('photo');
          });
          setStatus('Shared image removed');
        } else if (action === 'resize-layout-frame') {
          const props = engine.document.elements.frame?.props;
          if (isJsonObject(props)) {
            const size = props.width === layoutFrameSmall.width ? layoutFrameLarge : layoutFrameSmall;
            engine.transaction('Resize layout frame', (tx) => tx.setProps('frame', { ...props, ...size }));
          }
          setStatus('Frame resized');
        } else if (action === 'apply-source-layout') {
          engine.transaction('Apply layout', (tx) => tx.applyLayout('source'));
          setStatus('Layout applied');
        } else if (action === 'cycle-flow') {
          const mode = engine.document.elements.frame.layout?.flow?.mode;
          const next = flowModes[(flowModes.findIndex((flow) => flow.mode === mode) + 1) % flowModes.length];
          engine.transaction('Change flow mode', (tx) => tx.setLayout('frame', { flow: next }));
          setStatus('Flow changed · ' + next.mode);
        } else if (action === 'toggle-layout-plugin') {
          if (engine.document.elements.frame.layout?.flow?.mode !== 'plugin') {
            engine.transaction('Use masonry layout', (tx) => tx.setLayout('frame', { flow: masonryFlow }));
          } else if (engine.scene.elements.frame.layoutPluginUnavailable) {
            engine.registerLayoutPlugin(masonryLayout);
          } else {
            engine.unregisterLayoutPlugin(masonryLayout.key);
          }
          setStatus(engine.scene.elements.frame.layoutPluginUnavailable ? 'Layout plugin unavailable · Built-in fallback' : 'Layout plugin active');
        } else if (action === 'measure-flow') {
          const props = engine.document.elements.source.props;
          if (isJsonObject(props) && typeof props.label === 'string') {
            const measurement = measureFlowCard(props.label);
            engine.applyMeasurements(engine.scene.stamp, { source: measurement });
            console.info('[Canvexa flow]', JSON.stringify({ event: 'measurement', measurement, stamp: engine.scene.stamp,
              frame: engine.scene.elements.frame.bounds, grid: engine.scene.elements.grid.worldMatrix.slice(4) }));
            setStatus('Measured text');
          }
        } else if (action === 'apply-flow') {
          engine.transaction('Apply flow', (tx) => tx.applyLayout('frame'));
          setStatus('Flow applied');
        } else if (action === 'move-persistence-source') {
          engine.transaction('Move source', (tx) => tx.transformSelection(['source'], [1, 0, 0, 1, 16, 0]));
          setStatus('Source moved');
        } else if (action === 'toggle-persistence-image') {
          const hasImage = !!engine.document.elements.image;
          engine.transaction(hasImage ? 'Remove image and asset' : 'Restore image and asset', (tx) => {
            if (hasImage) {
              tx.remove('image');
              tx.removeAsset('tile');
            } else {
              tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });
              tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
                props: { assetId: 'tile', width: 80, height: 80 } });
            }
          });
          setStatus(hasImage ? 'Image removed' : 'Image restored');
        } else if (action === 'toggle-frame-collapse') {
          const frame = engine.document.elements.frame;
          if (!frame) {
            release();
            return;
          }
          const collapsed = !frame.collapsed;
          const message = collapsed ? 'Collapse frame' : 'Expand frame';
          engine.transaction(message, (tx) => tx.setCollapsed('frame', collapsed));
          setStatus(collapsed ? 'Frame collapsed' : 'Frame expanded');
        } else if (action === 'cycle-stroke-alignment') {
          const props = engine.document.elements.source?.props;
          if (props && isJsonObject(props) && props.stroke && isJsonObject(props.stroke)) {
            const stroke = props.stroke;
            const alignment = stroke.alignment === 'inside' ? 'outside' : 'inside';
            engine.transaction('Change stroke alignment', (tx) => tx.setProps('source', { ...props, stroke: { ...stroke, alignment } }));
            setStatus('Stroke · ' + alignment);
          }
        } else if (action === 'cycle-paint-effects') {
          const blurred = engine.document.elements.blurred?.props, top = engine.document.elements['blend-top']?.props;
          if (blurred && isJsonObject(blurred) && top && isJsonObject(top)) {
            const currentEffects = blurred.effects;
            const inverted = currentEffects && isJsonObject(currentEffects) && currentEffects.filter === 'invert';
            const filter = inverted ? 'grayscale' : 'invert';
            const blend = inverted ? 'multiply' : 'screen';
            engine.transaction('Change paint effects', (tx) => {
              tx.setProps('blurred', { ...blurred, effects: { blur: 6, filter } });
              tx.setProps('blend-top', { ...top, effects: { blend } });
            });
            setStatus('Effects · ' + filter + ' / ' + blend);
          }
        } else if (action === 'toggle-effect-plugin') {
          if (!engine.document.elements.masked.effect) {
            engine.transaction('Apply channel swap effect', (tx) => {
              tx.setEffect('masked', channelSwapReference);
              tx.setEffect('shadow', channelSwapReference);
            });
          } else if (engine.scene.elements.masked.effectPluginUnavailable) {
            engine.registerEffectPlugin(channelSwapEffect);
          } else {
            engine.unregisterEffectPlugin(channelSwapEffect.key);
          }
          setStatus(engine.scene.elements.masked.effectPluginUnavailable ? 'Effect plugin unavailable · Authored paint' : 'Effect plugin active');
        } else if (action === 'cycle-star-tips' || action === 'reverse-arrow') {
          const element = engine.document.elements[action === 'cycle-star-tips' ? 'source' : 'arrow'];
          if (element && isJsonObject(element.props)) {
            const props = element.props;
            if (action === 'cycle-star-tips') {
              const tips = props.tips === 5 ? 8 : 5;
              engine.transaction('Change star tips', (tx) => tx.setProps(element.id, { ...props, tips }));
              setStatus('Star tips · ' + tips);
            } else {
              engine.transaction('Reverse arrow', (tx) => tx.setProps(element.id, { ...props, from: props.to, to: props.from }));
              setStatus('Arrow reversed');
            }
          }
        } else {
          engine[action]();
          setStatus('');
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
      } else {
        const receipt = engine.commitTransform(request.command);
        const { coverage } = engine.getPublication();
        const incorporated = coverage.some((entry) => entry.receipt.commandId === receipt.commandId &&
          entry.disposition === 'incorporated');
        publish({ kind: 'drag', scene: prepare(), delivery: { receipt, incorporated } });
        console.info('[Canvexa M1]', JSON.stringify({
          event: 'drag-receipt', timestamp: Date.now(), sequence: receipt.sequence,
          status: receipt.status, documentRevision: engine.document.documentRevision,
        }));
        if (receipt.status === 'rejected') setStatus(receipt.reason);
      }
      setDocument(engine.document);
    } catch (error) {
      if (request.kind === 'edit' || request.kind === 'inspect'
        || (request.kind === 'appearance' && sameCanvasSceneStamp(request.command.base, engine.scene.stamp))
        || ((request.kind === 'selection-edit' || request.kind === 'affine-edit' || request.kind === 'pen-create')
        && engine.scene.stamp.sceneRevision === request.stamp.sceneRevision)) {
        release();
      } else {
        publish({ kind: 'fault', scene: prepare() });
        setDocument(engine.document);
      }
      setStatus(String(error));
    }
  }, [canObservePresentation, engine, fit, observeColdEffect, prepare, publish, release, width]);

  const cancelInspector = (model: CanvasInspectorModel) => {
    if (inspectorRoute.current !== model) return;
    inspectorRoute.current = null;
    setInspector(null);
    setStatus('Property edit cancelled');
    release();
  };

  const applyInspector = (model: CanvasInspectorModel, changes: JsonObject): string | undefined => {
    if (inspectorRoute.current !== model || handoff.stalled || handoff.stats.ordered) return 'The Inspector is unavailable.';
    if (!sameCanvasSceneStamp(model.stamp, engine.scene.stamp) || model.extensionRevision !== engine.extensionRevision) {
      return 'The canvas changed. Close and reopen Inspector.';
    }
    const { documentGeneration } = model.stamp;
    if (inspectorOrigin.current.generation !== documentGeneration) inspectorOrigin.current = { generation: documentGeneration, sequence: 0 };
    const sequence = inspectorOrigin.current.sequence + 1;
    let receipt: ExtensionCommandReceipt;
    try {
      receipt = engine.dispatchCommand(canvasInspectorRequest(model, changes, 'benchmark-inspector', sequence));
    } catch (error) { return String(error); }
    inspectorOrigin.current.sequence = sequence;
    if (receipt.status === 'rejected') {
      engine.acknowledgeExtensionCommand(receipt);
      return receipt.reason === 'INVALID_PROPS' ? 'These values are incompatible with the card.' : `Cannot apply properties (${receipt.reason}).`;
    }
    inspectorRoute.current = null;
    setInspector(null);
    if (receipt.commit) {
      try {
        publish({ kind: 'replace', scene: prepare(), retainEditor: false, inspectorReceipt: receipt });
        setStatus('Properties applied');
      } catch (error) {
        engine.acknowledgeExtensionCommand(receipt);
        release();
        setStatus(`Properties saved. Scene refresh failed (${String(error)}).`);
      }
      setDocument(engine.document);
    } else {
      engine.acknowledgeExtensionCommand(receipt);
      setStatus('Properties unchanged');
      release();
    }
    return undefined;
  };

  const commitEdit = (session: TextEditSession) => {
    if (handoff.stalled) return;
    const current = route.current;
    if (current?.session !== session || current.retiringTo) return;
    try {
      const commit = session.commit();
      if (!commit) {
        setStatus('Label unchanged');
        closeEditor();
        return;
      }
      if (!current.placement) {
        const scene = prepare();
        route.current = null;
        setEditor(null);
        setDocument(engine.document);
        setStatus(current.multiline ? 'Paragraph committed' : 'Label committed');
        publish({ kind: 'replace', scene, retainEditor: false });
        return;
      }
      const retiring = { ...current, retiringTo: engine.scene.stamp };
      route.current = retiring;
      setEditor(retiring);
      setDocument(engine.document);
      publish({ kind: 'replace', scene: prepare(), retainEditor: true });
    } catch (error) {
      setStatus(String(error));
    }
  };

  const cancelEdit = () => {
    const current = route.current;
    if (!current || current.retiringTo) return;
    current.session.cancel();
    setStatus('Label edit cancelled');
    closeEditor();
  };

  const onEditorActivationFailure = useCallback((session: TextEditSession, reason: string) => {
    const current = route.current;
    if (current?.session !== session || current.retiringTo) return;
    if (session.snapshot.draftRevision === 0) {
      session.cancel();
      closeEditor();
    }
    setStatus(reason);
  }, [closeEditor]);

  const onEditorSceneObserved = useCallback((stamp: SceneStamp, routeEpoch: number) => {
    const current = route.current;
    const expected = current?.retiringTo;
    const live = engine.scene.stamp;
    if (!current || !expected || expected.documentGeneration !== stamp.documentGeneration
      || expected.sceneRevision !== stamp.sceneRevision
      || live.documentGeneration !== stamp.documentGeneration || live.sceneRevision !== stamp.sceneRevision
      || routeEpoch !== current.session.snapshot.routeEpoch) return false;
    setStatus('Label committed');
    closeEditor();
    return true;
  }, [closeEditor, engine]);

  const dispatch = (current: InteractionState) => {
    'worklet';
    const command = nextDragCommand(current.drag);
    state.set(command ? {
      ...current, drag: { ...current.drag, sent: true, sequence: command.sequence },
    } : current);
    if (command) scheduleOnRN(onAuthorRequest, { kind: 'drag', command });
  };

  const reportTransition = useCallback((event: string, motion: RunningTransition, matrix: Matrix2D | undefined,
    endedAt: number, wallTime: number, reason?: string) => {
    console.info('[Canvexa element motion]', JSON.stringify({ event, matrix, startedAt: motion.startedAt,
      endedAt, frames: motion.frames, wallTime, reason,
      ...('timeline' in motion ? { timeline: true, appearance: !!motion.appearance,
        elapsedMs: motion.pausedAt ?? Math.min(motion.durationMs, endedAt - motion.startedAt) } : {}),
    }));
  }, []);

  const interruptTransition = useCallback((current: InteractionState, reason: string, keepPose = false): InteractionState => {
    'worklet';
    const motion = current.transition;
    if (!motion) return current;
    scheduleOnRN(reportTransition, keepPose ? 'takeover' : 'cancelled', motion, current.affine?.matrix, performance.now(), Date.now(), reason);
    return { ...current, transition: undefined, affine: keepPose ? current.affine : undefined,
      revision: current.revision + (keepPose && !('timeline' in motion && motion.paint) ? 0 : 1) };
  }, [reportTransition]);

  const reportDefinitionPublication = useCallback((requestId: number, registryRevision: number) => {
    console.info('[Canvexa registry]', JSON.stringify({ event: 'published', requestId, registryRevision }));
  }, []);

  const reportDroppedAcknowledgement = useCallback(({ serial, stamp }: SceneAcknowledgement) => {
    console.info('[Canvexa scene]', JSON.stringify({ event: 'ack-dropped', serial, documentRevision: stamp.documentRevision }));
  }, []);

  useAnimatedReaction(
    () => acknowledgementProbe.get(),
    (serial) => {
      'worklet';
      const applied = consumedPublication.get();
      if (serial === applied?.serial) scheduleOnRN(consumePublication, applied, 'query');
    },
  );

  useAnimatedReaction(
    () => pausePublication.get() ? null : publication.get(),
    (envelope) => {
      'worklet';
      if (!envelope) return;
      const previous = consumedPublication.get();
      if (previous && envelope.serial <= previous.serial) {
        if (publication.get()?.serial === envelope.serial) publication.set(null);
        if (envelope.serial === previous.serial) scheduleOnRN(consumePublication, previous, 'redelivery');
        return;
      }
      const received = envelope.value;
      let message: AuthorMessage;
      if (received.kind === 'delta') {
        const now = Date.now();
        const expired = canvasSceneDeltaExpired(received.enqueuedAt, now, CANVAS_SCENE_DELTA_LIMITS.ageMs);
        const scene = expired ? null : applyCanvasSceneDelta(state.get().scene, received.delta);
        if (!scene) {
          if (requestedRecovery.get() !== envelope.serial) {
            requestedRecovery.set(envelope.serial);
            scheduleOnRN(recoverPublication, envelope.serial, expired ? 'expired-delta' : 'missed-baseline', now - received.enqueuedAt);
          }
          return;
        }
        message = { kind: 'replace', scene, retainEditor: received.retainEditor, select: received.select, pressure: received.pressure };
      } else {
        message = received;
      }
      let applied = false;
      try {
        const before = state.get();
        let update: AuthorUpdate;
        if (message.kind === 'activate-definition') {
          const installation = installedDefinition.get();
          if (!installation || definitionRequest.get() !== message.requestId || installation.requestId !== message.requestId
            || installation.manifest.installId !== message.installId) return;
          installedDefinition.set(null);
          update = { kind: 'replace', scene: installation.scene, retainEditor: false, select: before.selection.map(({ id }) => id) };
        } else {
          update = message;
        }
        const { documentGeneration, sceneRevision } = update.scene.stamp;
        const currentStamp = before.scene.stamp;
        if (documentGeneration < currentStamp.documentGeneration
          || (documentGeneration === currentStamp.documentGeneration && sceneRevision < currentStamp.sceneRevision)) return;
        if (update.kind === 'reconnect' && (before.reconnect?.sequence !== update.receipt.sequence
          || update.receipt.documentGeneration !== currentStamp.documentGeneration)) return;
        const changed = documentGeneration !== currentStamp.documentGeneration || sceneRevision !== currentStamp.sceneRevision;
        if (changed) {
          stopFit('scene changed');
        }
        const current = changed || update.kind !== 'drag' ? interruptTransition(before, 'scene publication') : before;
        const groupScope = update.kind === 'fault' ? null : resolveCanvasGroupScope(update.scene, current.groupScope);
        const selection = selectionAfterPublication(update, current, groupScope);
        const layout = usesSelectionLayout(current.tool) ? selectionLayout(update.scene, selection.map(({ id }) => id)) : null;
        const controlIndex = selectedControlIndex(update.scene, selection, current.tool);
        if (update.kind !== 'drag') {
          const retainEditor = update.kind === 'replace' && update.retainEditor;
          const pressure = update.kind === 'replace' ? update.pressure : undefined;
          state.set({
            scene: update.scene,
            drag: { ...emptyDragQueue, sequence: documentGeneration === currentStamp.documentGeneration ? current.drag.sequence : 0 },
            moved: noMovedNodes, selection, groupScope, tool: current.tool, layout, controlIndex, reconnect: null,
            reconnectSequence: documentGeneration === currentStamp.documentGeneration ? current.reconnectSequence : 0,
            revision: current.revision + 1, locked: retainEditor || (!!pressure && (pressureTarget.get() !== null || lodRun.get() !== null)),
            halted: update.kind === 'fault',
          });
          applied = true;
          if (active.get()?.kind !== 'pan') active.set(null);
          if (message.kind === 'activate-definition') {
            scheduleOnRN(reportDefinitionPublication, message.requestId, update.scene.stamp.registryRevision);
          }
          return;
        }
        let drag = consumeDelivery(current.drag, update.delivery);
        if (drag === current.drag) {
          if (current !== before) state.set(current);
          return;
        }
        let moved = movedNodes(update.scene, drag.guard?.chain[0].id);
        if ((drag.guard && !canvasGroupAllows(groupScope, drag.guard.chain[0].id))
          || !canPreview(update.scene, moved, dragOffset(drag))) {
          drag = { ...emptyDragQueue, sequence: drag.sequence };
          moved = noMovedNodes;
        }
        if (!drag.guard && active.get()?.kind === 'drag') active.set(null);
        dispatch({ ...current, scene: update.scene, drag, moved, selection, groupScope, layout, controlIndex, revision: current.revision + 1 });
        applied = true;
      } finally {
        const acknowledgement = { serial: envelope.serial, stamp: state.get().scene.stamp, appliedAt: Date.now(), applied };
        consumedPublication.set(acknowledgement);
        if (publication.get()?.serial === envelope.serial) publication.set(null);
        if (dropNextAcknowledgement.get()) {
          dropNextAcknowledgement.set(false);
          scheduleOnRN(reportDroppedAcknowledgement, acknowledgement);
        } else {
          scheduleOnRN(consumePublication, acknowledgement, 'direct');
        }
      }
    },
  );

  useAnimatedReaction(
    () => state.get().selection,
    (selection, previous) => {
      'worklet';
      if (!previous || !sameSelection(selection, previous)) scheduleOnRN(setSelectedIds, selection.map(({ id }) => id));
    },
  );

  useAnimatedReaction(
    () => {
      'worklet';
      const scope = state.get().groupScope;
      return scope ? { documentGeneration: scope.documentGeneration, groups: scope.groups } : null;
    },
    (path, previous) => {
      'worklet';
      if (!sameCanvasGroupPath(path, previous)) scheduleOnRN(setGroupPath, path);
    },
  );

  useAnimatedReaction(
    () => !!state.get().transition,
    (running, previous) => {
      'worklet';
      if (running !== previous) scheduleOnRN(setTransitioning, running);
    },
  );

  useAnimatedReaction(() => {
    'worklet';
    const motion = state.get().transition;
    if (!motion || !('timeline' in motion)) return 'idle' as const;
    return motion.pausedAt === undefined ? 'playing' as const : 'paused' as const;
  }, (phase, previous) => {
    'worklet';
    if (phase !== previous) scheduleOnRN(setTimelineState, phase);
  });

  const cancelGesture = () => {
    'worklet';
    const gesture = active.get();
    active.set(null);
    if (gesture?.kind === 'path-control' || gesture?.kind === 'image-crop') {
      const current = state.get();
      state.set({ ...current, pathPreview: undefined, cropPreview: undefined, revision: current.revision + 1 });
      scheduleOnRN(setStatus, gesture.kind === 'path-control' ? 'Path edit cancelled' : 'Image crop cancelled');
      return;
    }
    if (gesture?.kind === 'pen') {
      const current = state.get();
      state.set({ ...current, penDraft: undefined, revision: current.revision + 1 });
      return;
    }
    if (gesture?.kind === 'marquee' || gesture?.kind === 'affine') {
      const current = state.get();
      state.set({ ...current, marquee: undefined, affine: undefined, guideOverlay: undefined, revision: current.revision + 1 });
      return;
    }
    if (gesture?.kind === 'reconnect') {
      const current = state.get();
      state.set({ ...current, reconnect: null, revision: current.revision + 1 });
      return;
    }
    if (gesture?.kind !== 'drag') return;
    const current = state.get();
    const drag = finishDrag(current.drag, true);
    dispatch({ ...current, drag, moved: drag.guard ? current.moved : noMovedNodes, revision: current.revision + 1 });
  };

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (stateName) => {
      handoff.setRecoveryPaused(stateName !== 'active' || pressureRecoveryPaused.current);
      if (stateName === 'active') return;
      scheduleOnUI(() => {
        'worklet';
        if (pinch.get()) {
          pinch.set(null);
          settleCamera();
        }
        const before = state.get();
        const current = interruptTransition(before, 'background');
        const kind = active.get()?.kind;
        if (kind === 'pan') active.set(null);
        if (kind !== 'reconnect' && kind !== 'marquee' && kind !== 'affine' && kind !== 'pen' && kind !== 'path-control' && kind !== 'image-crop') {
          if (current !== before) state.set(current);
          return;
        }
        active.set(null);
        state.set({ ...current, reconnect: null, marquee: undefined, affine: undefined, guideOverlay: undefined,
          penDraft: undefined, pathPreview: undefined, cropPreview: undefined, revision: current.revision + 1 });
      });
    });
    return () => subscription.remove();
  }, [active, handoff, interruptTransition, pinch, settleCamera, state]);

  const commitAffine = (current: InteractionState, label: string, matrix: Matrix2D, pivot: Point, paint?: CanvasAppearancePreview): boolean => {
    'worklet';
    const identity = matrix.every((value, i) => value === noAffine[i]);
    if (!current.layout || (identity && !paint)) {
      state.set({ ...current, affine: undefined, guideOverlay: undefined, revision: current.revision + 1 });
      return false;
    }
    const affine = previewAffine(matrix, pivot);
    if (!canPreviewSelection(current.scene, current.layout.moved, affine.matrix, current.tool === 'skew')) {
      state.set({ ...current, affine: undefined, guideOverlay: undefined, revision: current.revision + 1 });
      scheduleOnRN(setStatus, 'Selection exceeds the coordinate range');
      return false;
    }
    state.set({ ...current, affine, guideOverlay: undefined, pendingAppearance: paint, locked: true, revision: current.revision + 1 });
    if (paint) {
      const { id, elementGeneration } = paint.program;
      scheduleOnRN(onAuthorRequest, { kind: 'appearance', command: { id, elementGeneration, base: current.scene.stamp,
        ...(identity ? {} : { affine: { matrix, pivot } }) } });
    } else scheduleOnRN(onAuthorRequest, { kind: 'affine-edit', label, matrix, pivot,
      ids: current.selection.map(({ id }) => id), stamp: current.scene.stamp });
    return true;
  };

  useFrameCallback(() => {
    'worklet';
    const current = state.get();
    const motion = current.transition;
    if (!motion || !current.layout) return;
    if (!foreground.get()) {
      state.set(interruptTransition(current, 'background'));
      return;
    }
    if ('timeline' in motion && motion.pausedAt !== undefined) return;
    const now = performance.now();
    const elapsed = Math.max(0, now - motion.startedAt);
    const progress = elapsed / motion.durationMs;
    const finished = progress >= 1 || reducedMotion.get();
    const at = finished ? motion.durationMs : elapsed;
    const matrix = 'timeline' in motion ? motion.timeline ? sampleTransformTimeline(motion.timeline, at) : noAffine
      : sampleTransformTransition(motion.target, finished ? 1 : selectionEasing(progress));
    const paint = 'timeline' in motion && motion.appearance ? previewCanvasAppearance(motion.appearance, at) ?? undefined : undefined;
    if (!matrix) {
      state.set(interruptTransition(current, 'invalid transform'));
      return;
    }
    const affine = previewAffine(matrix, motion.pivot);
    const sampled = { ...motion, frames: motion.frames + 1, ...(paint ? { paint } : {}) };
    if (!canPreviewSelection(current.scene, current.layout.moved, affine.matrix)) {
      state.set(interruptTransition(current, 'coordinate range'));
      scheduleOnRN(setStatus, 'Selection exceeds the coordinate range');
      return;
    }
    if (finished) {
      if (commitAffine({ ...current, transition: undefined }, 'timeline' in motion ? 'Play transform timeline' : 'Animate selection', matrix, motion.pivot, paint)) {
        scheduleOnRN(reportTransition, 'submitted', sampled, affine.matrix, now, Date.now());
      }
      return;
    }
    state.set({ ...current, transition: sampled, affine, revision: current.revision + 1 });
  }, selectionTools);

  const marqueeWorldPoint = (x: number, y: number): Point => {
    'worklet';
    return worldAt([Math.min(width, Math.max(0, x)), Math.min(fit * WORLD_HEIGHT, Math.max(0, y))], camera.get());
  };

  useFrameCallback(({ timeSincePreviousFrame }) => {
    'worklet';
    if (active.get()?.kind !== 'reconnect' || timeSincePreviousFrame === null) return;
    const current = state.get();
    if (!current.reconnect) return;
    const pose = camera.get();
    const [dx, dy] = reconnectAutoPan(current.reconnect.pointer, width, fit * WORLD_HEIGHT, timeSincePreviousFrame);
    if (!dx && !dy) return;
    setCameraPose({ ...pose, x: pose.x + dx, y: pose.y + dy });
    const next = camera.get();
    state.set({ ...current, reconnect: moveReconnect(current.reconnect, current.scene, next, current.reconnect.pointer),
      revision: current.revision + 1 });
  });

  const clearHover = () => {
    'worklet';
    const current = state.get();
    if (current.hover) state.set({ ...current, hover: undefined, revision: current.revision + 1 });
  };
  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: dragDistance,
    mouseButton: MouseButton.LEFT,
    onTouchesDown: ({ numberOfTouches, allTouches }) => {
      'worklet';
      clearHover();
      if (!state.get().locked) stopCamera('touch');
      if (numberOfTouches === 1 && allTouches[0]) panStart.set([allTouches[0].x, allTouches[0].y]);
      const kind = active.get()?.kind;
      if (numberOfTouches > 1 && (kind === 'reconnect' || kind === 'marquee' || kind === 'affine' || kind === 'pen'
        || kind === 'path-control' || kind === 'image-crop')) cancelGesture();
    },
    onActivate: (event) => {
      'worklet';
      const current = state.get();
      if (pinch.get() !== null || (current.locked && !current.cameraWhileLocked)) return;
      stopCamera('touch');
      const pose = camera.get();
      if (transportStalled.get() || current.cameraWhileLocked) {
        active.set({ kind: 'pan', initial: pose });
        return;
      }
      const start = worldAt(panStart.get() ?? [event.x - event.translationX, event.y - event.translationY], pose);
      if (current.tool === 'path') {
        const index = current.controlIndex;
        const handle = !current.halted && index !== undefined ? hitCanvasPathControl(current.scene, index, start, pose.zoom) : null;
        if (handle && index !== undefined) active.set({ kind: 'path-control', index, handle, start, stamp: current.scene.stamp });
        else active.set({ kind: 'pan', initial: pose });
        return;
      }
      if (current.tool === 'crop') {
        const index = current.controlIndex;
        const gesture = !current.halted && index !== undefined ? hitCanvasImageCrop(current.scene, index, start, pose.zoom) : null;
        if (gesture && index !== undefined) active.set({ kind: 'image-crop', index, gesture, stamp: current.scene.stamp });
        else active.set({ kind: 'pan', initial: pose });
        return;
      }
      if (current.tool !== 'point') {
        if (current.halted || current.drag.items.length) return;
        if (current.tool === 'pen') {
          const pressure = event.pointerType === PointerType.STYLUS ? event.stylusData?.pressure : undefined;
          const draft = beginPenDraft(start, 2 / pose.zoom, pressure);
          if (!draft) return;
          active.set({ kind: 'pen' });
          state.set({ ...current, penDraft: appendPenSample(draft, worldAt([event.x, event.y], pose), false, pressure), revision: current.revision + 1 });
        } else if (current.tool === 'marquee') {
          active.set({ kind: 'marquee', start });
        } else if (current.layout) {
          const base = current.transition ? current.affine : undefined;
          const gesture = beginSelectionTransform(current.layout.bounds, start, pose.zoom, base, current.tool === 'skew' ? 'skew' : 'transform');
          if (!gesture) {
            active.set({ kind: 'pan', initial: pose });
            return;
          }
          const started = measureTopology ? performance.now() : 0;
          let settings: CanvasSnap | undefined;
          if (snap.get() && gesture.kind !== 'rotate') {
            const targets: Rect[] = [];
            const { mask } = current.layout.moved;
            const height = fit * WORLD_HEIGHT;
            const viewport: Rect = [-pose.x / pose.zoom, -pose.y / pose.zoom, width / pose.zoom, height / pose.zoom];
            current.scene.nodes.forEach((node, index) => {
              if (!mask[index] && node.snapTarget && node.selectionBounds && canvasGroupAllows(current.groupScope, node.id)
                && overlapsView(node.selectionBounds, viewport, [0, 0])) {
                targets.push(node.selectionBounds);
              }
            });
            const level = grid.get();
            const gridSpacing = level ? projectGrid(pose, level.worldSpacing, width, height).step / pose.zoom : undefined;
            settings = smartGuides && gesture.kind === 'move' ? createSmartSnap(targets, gridSpacing) : { edges: createSnapEdges(targets), gridSpacing };
          }
          active.set({ kind: 'affine', gesture, snap: settings, base });
          const taken = interruptTransition(current, 'selection gesture', true);
          if (measureTopology) state.set({ ...taken,
            topologyTiming: { dependencyMs: performance.now() - started, inputAt: null, validationMs: 0 } });
          else if (taken !== current) state.set(taken);
        } else {
          active.set({ kind: 'pan', initial: pose });
        }
        return;
      }
      const selected = current.selection.length === 1 ? current.selection[0] : null;
      const link = selected?.connection && !current.halted && !current.drag.items.length
        ? current.scene.nodes.find((node) => node.id === selected.id && node.elementGeneration === selected.elementGeneration) : undefined;
      const side = link?.connection && closestHandle(link.connection.anchors, start, 14 / pose.zoom, link.connection.visibleHandles);
      if (link?.connection && side) {
        const pointer: Point = [event.x, event.y];
        const reconnect = moveReconnect({
          connectorId: link.id, elementGeneration: link.elementGeneration, side, base: current.scene.stamp,
          pointer, previous: link.connection[side], anchor: { position: start }, candidate: null, valid: false,
        }, current.scene, pose, pointer);
        active.set({ kind: 'reconnect' });
        state.set({ ...current, reconnect, revision: current.revision + 1 });
        return;
      }
      let node = hitSdkScene(renderFrame(current, pose.zoom), start, undefined, current.groupScope);
      if (node && selected) {
        let ancestor = node.parentIndex;
        while (ancestor >= 0) {
          const parent = current.scene.nodes[ancestor];
          if (parent.group && parent.id === selected.id) {
            node = parent;
            break;
          }
          ancestor = parent.parentIndex;
        }
      }
      if (node?.locked || node?.hasLockedDescendant) return;
      const guard = node && canvasNodeTransformGuard(current.scene, node);
      if (!node || !guard) {
        active.set({ kind: 'pan', initial: pose });
      } else if (!current.halted) {
        const drag = startDrag(current.drag, guard);
        if (drag === current.drag) return;
        const started = measureTopology ? performance.now() : 0;
        const moved = current.drag.guard ? current.moved : movedNodes(current.scene, node.id);
        const topologyTiming = measureTopology ? { dependencyMs: performance.now() - started, inputAt: null, validationMs: 0 } : undefined;
        state.set({ ...current, drag, moved, topologyTiming });
        active.set({ kind: 'drag', zoom: pose.zoom });
      }
    },
    onUpdate: (event) => {
      'worklet';
      const gesture = active.get();
      if (!gesture || event.numberOfPointers !== 1) return;
      const { translationX: x, translationY: y } = event;
      if (gesture.kind === 'pan') {
        const pose = gesture.initial;
        setCameraPose({ x: pose.x + x, y: pose.y + y, zoom: pose.zoom });
        return;
      }
      const current = state.get();
      if (gesture.kind === 'path-control') {
        const sample = samplePathControl(gesture, current.scene, worldAt([event.x, event.y], camera.get()));
        state.set({ ...current, pathPreview: sample?.preview.changed ? sample.preview : undefined, revision: current.revision + 1 });
        return;
      }
      if (gesture.kind === 'image-crop') {
        const preview = sampleImageCrop(gesture, current.scene, worldAt([event.x, event.y], camera.get()));
        state.set({ ...current, cropPreview: preview?.offset ? preview : undefined, revision: current.revision + 1 });
        return;
      }
      if (gesture.kind === 'pen') {
        if (!current.penDraft) return;
        const pressure = event.pointerType === PointerType.STYLUS ? event.stylusData?.pressure : undefined;
        const draft = appendPenSample(current.penDraft, worldAt([event.x, event.y], camera.get()), false, pressure);
        if (draft !== current.penDraft) state.set({ ...current, penDraft: draft, revision: current.revision + 1 });
        return;
      }
      if (gesture.kind === 'marquee') {
        state.set({ ...current, marquee: selectionRect(gesture.start, marqueeWorldPoint(event.x, event.y)),
          revision: current.revision + 1 });
        return;
      }
      if (gesture.kind === 'affine') {
        if (!current.layout) return;
        const inputAt = measureTopology ? performance.now() : 0;
        const pose = camera.get();
        const { matrix, pivot, guides, guideSegments } = resolveSelectionTransform(gesture.gesture, worldAt([event.x, event.y], pose),
          current.layout.bounds, pose.zoom, gesture.snap, gesture.base);
        const affine = previewAffine(matrix, pivot);
        const valid = canPreviewSelection(current.scene, current.layout.moved, affine.matrix, gesture.gesture.kind === 'skew');
        const topologyTiming = current.topologyTiming && { ...current.topologyTiming, inputAt, validationMs: performance.now() - inputAt };
        const guideOverlay = valid && (guides || guideSegments) ? { snapGuides: guides, snapGuideSegments: guideSegments } : undefined;
        state.set({ ...current, affine: valid ? affine : undefined, guideOverlay, topologyTiming,
          revision: current.revision + 1 });
        return;
      }
      if (gesture.kind === 'reconnect') {
        if (!current.reconnect) return;
        const reconnect = moveReconnect(current.reconnect, current.scene, camera.get(), [event.x, event.y]);
        state.set({ ...current, reconnect, revision: current.revision + 1 });
        return;
      }
      const drag = updateDrag(current.drag, [x / gesture.zoom, y / gesture.zoom]);
      const started = measureTopology ? performance.now() : 0;
      if (drag !== current.drag && canPreview(current.scene, current.moved, dragOffset(drag))) {
        const topologyTiming = current.topologyTiming && {
          ...current.topologyTiming, inputAt: started, validationMs: performance.now() - started,
        };
        state.set({ ...current, drag, topologyTiming, revision: current.revision + 1 });
      }
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) {
        cancelGesture();
        return;
      }
      const gesture = active.get();
      active.set(null);
      if (gesture?.kind === 'pan') {
        coast([event.velocityX, event.velocityY]);
        return;
      }
      if (gesture?.kind === 'path-control') {
        const current = state.get();
        const sample = samplePathControl(gesture, current.scene, worldAt([event.x, event.y], camera.get()));
        state.set({ ...current, locked: !!sample?.preview.changed,
          pathPreview: sample?.preview.changed ? sample.preview : undefined, revision: current.revision + 1 });
        if (!sample) { scheduleOnRN(setStatus, 'Path point outside the geometry budget'); return; }
        if (!sample.preview.changed) return;
        const { id, elementGeneration } = current.scene.nodes[gesture.index];
        scheduleOnRN(onAuthorRequest, { kind: 'path-edit', command: { id, elementGeneration,
          base: gesture.stamp, address: gesture.handle.address, controlId: gesture.handle.controlId, world: sample.world } });
        return;
      }
      if (gesture?.kind === 'image-crop') {
        const current = state.get();
        const world = worldAt([event.x, event.y], camera.get());
        const preview = sampleImageCrop(gesture, current.scene, world);
        state.set({ ...current, locked: !!preview?.offset, cropPreview: preview?.offset ? preview : undefined, revision: current.revision + 1 });
        if (!preview?.offset) return;
        const { id, elementGeneration } = current.scene.nodes[gesture.index];
        scheduleOnRN(onAuthorRequest, { kind: 'image-crop', command: { id, elementGeneration, base: gesture.stamp, gesture: gesture.gesture, world } });
        return;
      }
      if (gesture?.kind === 'pen') {
        const current = state.get();
        if (!current.penDraft) return;
        const pressure = event.pointerType === PointerType.STYLUS ? event.stylusData?.pressure : undefined;
        const draft = appendPenSample(current.penDraft, worldAt([event.x, event.y], camera.get()), true, pressure);
        if (!penStroke(draft.points)) {
          state.set({ ...current, penDraft: undefined, revision: current.revision + 1 });
          return;
        }
        state.set({ ...current, penDraft: draft, locked: true, revision: current.revision + 1 });
        scheduleOnRN(onAuthorRequest, { kind: 'pen-create', draft, stamp: current.scene.stamp, finishedAt: Date.now() });
        return;
      }
      if (gesture?.kind === 'marquee') {
        const current = state.get();
        const box = selectionRect(gesture.start, marqueeWorldPoint(event.x, event.y));
        const selection = current.scene.nodes.filter((node) =>
          node.selectionBounds && canvasGroupAllows(current.groupScope, node.id) && containsRect(box, node.selectionBounds)).map(selectNode);
        state.set({ ...current, selection, marquee: undefined, revision: current.revision + 1 });
        return;
      }
      if (gesture?.kind === 'affine') {
        const current = state.get();
        if (!current.layout) return;
        const pose = camera.get();
        const { matrix, pivot } = resolveSelectionTransform(gesture.gesture, worldAt([event.x, event.y], pose),
          current.layout.bounds, pose.zoom, gesture.snap, gesture.base);
        commitAffine(current, affineLabels[gesture.gesture.kind], matrix, pivot);
        return;
      }
      if (gesture?.kind === 'reconnect') {
        const current = state.get();
        if (!current.reconnect) return;
        const reconnect = moveReconnect(current.reconnect, current.scene, camera.get(), [event.x, event.y]);
        if (!reconnect.valid || !reconnect.candidate) {
          state.set({ ...current, reconnect: null, revision: current.revision + 1 });
          scheduleOnRN(setStatus, 'Reconnect cancelled');
          return;
        }
        if (sameEndpoint(reconnect.previous, reconnect.candidate.endpoint)) {
          state.set({ ...current, reconnect: null, revision: current.revision + 1 });
          scheduleOnRN(setStatus, 'Connector unchanged');
          return;
        }
        const sequence = current.reconnectSequence + 1;
        state.set({ ...current, locked: true, reconnectSequence: sequence,
          reconnect: { ...reconnect, sequence }, revision: current.revision + 1 });
        scheduleOnRN(onAuthorRequest, { kind: 'reconnect', command: {
          originId: 'pointer-reconnect', sequence, base: reconnect.base, connectorId: reconnect.connectorId,
          elementGeneration: reconnect.elementGeneration, side: reconnect.side, next: reconnect.candidate.endpoint,
        } });
        return;
      }
      if (gesture?.kind !== 'drag') return;
      const current = state.get();
      const drag = finishDrag(current.drag, false);
      dispatch({ ...current, drag, moved: drag.guard ? current.moved : noMovedNodes, revision: current.revision + 1 });
    },
    onFinalize: () => {
      'worklet';
      panStart.set(null);
    },
  });

  const pinchGesture = usePinchGesture({
    onActivate: ({ focalX, focalY }) => {
      'worklet';
      const current = state.get();
      if (current.locked && !current.cameraWhileLocked) return;
      stopCamera('pinch');
      cancelGesture();
      pinch.set({ scale: 1, focus: [focalX, focalY] });
    },
    onUpdate: (event) => {
      'worklet';
      const previous = pinch.get();
      if (!previous || !Number.isFinite(event.scale) || event.scale <= 0
        || !Number.isFinite(event.focalX) || !Number.isFinite(event.focalY)) return;
      const focus: Point = [event.focalX, event.focalY];
      pinchBy(previous.focus, focus, event.scale / previous.scale);
      pinch.set({ scale: event.scale, focus });
    },
    onFinalize: () => {
      'worklet';
      if (pinch.get() === null) return;
      pinch.set(null);
      settleCamera();
    },
  });
  const changeSelection = (current: InteractionState, selection: readonly SelectionTarget[], groupScope = current.groupScope) => {
    'worklet';
    if (groupScope === current.groupScope && sameSelection(current.selection, selection)) return;
    const layout = usesSelectionLayout(current.tool) ? selectionLayout(current.scene, selection.map(({ id }) => id)) : null;
    const controlIndex = selectedControlIndex(current.scene, selection, current.tool);
    state.set({ ...interruptTransition(current, 'selection changed'), selection, groupScope, layout, controlIndex, revision: current.revision + 1 });
  };

  const runAction = (action: Action | 'edit', elementId?: string, source: EditSource = 'canvas') => {
    'worklet';
    const current = state.get();
    const cameraWhileLocked = action === 'b10-effect';
    const gesture = active.get();
    if (transportStalled.get() || current.locked || current.halted || current.drag.items.length
      || (gesture && (!cameraWhileLocked || gesture.kind !== 'pan')) || (pinch.get() !== null && !cameraWhileLocked)) return;
    if (action === 'edit' && (!elementId || !canvasGroupAllows(current.groupScope, elementId))) return;
    if (current.groupScope && action !== 'edit' && action !== 'undo' && action !== 'redo' && action !== 'reload') return;
    state.set({ ...interruptTransition(current, action), locked: true, cameraWhileLocked });
    if (action === 'edit' && elementId) {
      stopCamera('edit');
      scheduleOnRN(onAuthorRequest, { kind: 'edit', elementId, pose: camera.get(), stamp: current.scene.stamp, source });
    } else if (action !== 'edit') {
      scheduleOnRN(onAuthorRequest, { kind: 'action', action });
    }
  };

  const tap = useTapGesture({
    maxDistance: dragDistance,
    mouseButton: MouseButton.LEFT,
    onTouchesDown: ({ numberOfTouches, allTouches }) => {
      'worklet';
      clearHover();
      visualTap.set(null);
      if (numberOfTouches > 1) {
        multiTouchTap.set(true);
        return;
      }
      const current = state.get();
      const contact = allTouches[0];
      if (!contact || !current.scene.hasVisualRegions || current.locked || current.halted || current.tool === 'pen') return;
      const pose = camera.get();
      const point = worldAt([contact.x, contact.y], pose);
      const frame = renderFrame(current, pose.zoom);
      const node = hitSdkScene(frame, point, undefined, current.groupScope);
      const region = node && hitSdkVisualRegion(frame, node, point);
      if (node && region) visualTap.set({ stamp: current.scene.stamp, elementId: node.id,
        elementGeneration: node.elementGeneration, visualKey: region.visualKey });
    },
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || multiTouchTap.get()) return;
      const current = state.get();
      if (current.locked || current.halted || current.drag.items.length || active.get() || pinch.get() !== null || current.tool === 'pen') return;
      stopCamera('touch');
      const pose = camera.get();
      const point = worldAt([x, y], pose);
      const frame = renderFrame(current, pose.zoom);
      const node = hitSdkScene(frame, point, undefined, current.groupScope);
      const region = node && hitSdkVisualRegion(frame, node, point);
      const captured = visualTap.get();
      if ((captured || region) && (!captured || !region || !node || captured.elementId !== node.id
        || captured.elementGeneration !== node.elementGeneration || captured.visualKey !== region.visualKey
        || captured.stamp.documentGeneration !== current.scene.stamp.documentGeneration
        || captured.stamp.sceneRevision !== current.scene.stamp.sceneRevision)) return;
      let selection: readonly SelectionTarget[] = node ? [selectNode(node)] : [];
      if (node && multiSelect.get()) {
        selection = current.selection.some(({ id }) => id === node.id)
          ? current.selection.filter(({ id }) => id !== node.id)
          : [...current.selection, ...selection];
      }
      changeSelection(current, selection);
      if (node?.textEditable && current.tool === 'point' && !multiSelect.get() && (!node.visualHits || region?.action === 'edit')) {
        runAction('edit', node.id);
      }
    },
    onFinalize: () => {
      'worklet';
      multiTouchTap.set(false);
      visualTap.set(null);
    },
  });
  const updateHover = (x: number, y: number, pointerType: PointerType) => {
    'worklet';
    const current = state.get();
    if ((pointerType !== PointerType.MOUSE && pointerType !== PointerType.STYLUS) || current.tool !== 'point'
      || current.locked || current.halted || current.drag.items.length || active.get() || pinch.get()) {
      clearHover();
      return;
    }
    const pose = camera.get();
    const node = hitSdkScene(renderFrame(current, pose.zoom), worldAt([x, y], pose), undefined, current.groupScope);
    if (!node?.worldBounds) {
      clearHover();
      return;
    }
    const { scene } = current;
    const previous = current.hover;
    if (previous && scene.nodes[previous.index] === node && sameCanvasSceneStamp(scene.stamp, previous.stamp)) return;
    const index = scene.nodes.indexOf(node);
    if (index >= 0) state.set({ ...current, hover: { index, stamp: scene.stamp }, revision: current.revision + 1 });
  };
  const hoverGesture = useHoverGesture({
    onBegin: ({ x, y, pointerType }) => {
      'worklet';
      updateHover(x, y, pointerType);
    },
    onUpdate: ({ x, y, pointerType }) => {
      'worklet';
      updateHover(x, y, pointerType);
    },
    onFinalize: () => {
      'worklet';
      clearHover();
    },
  });
  const manipulation = useSimultaneousGestures(pan, pinchGesture);
  const touchGestures = useCompetingGestures(manipulation, tap);
  const gesture = useSimultaneousGestures(touchGestures, hoverGesture);

  const frame = useDerivedValue<Frame>(() => {
    const { x, y, zoom } = camera.get();
    const level = grid.get();
    const content = renderFrame(state.get(), zoom);
    const viewport: Rect | undefined = indexViewport || content.snapGuides
      ? [(-x - 2) / zoom, (-y - 2) / zoom, (width + 4) / zoom, (fit * WORLD_HEIGHT + 4) / zoom] : undefined;
    return {
      x, y, scale: zoom, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
      grid: level ? { worldSpacing: level.worldSpacing, pixelRatio } : undefined,
      sdkContent: { ...content, imageAtlas: atlas.get(), viewport, imageDensityScale: indexViewport ? zoom * pixelRatio : undefined },
    };
  });

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const previous = grid.get();
    if (!previous || active.get()?.kind === 'affine') return;
    const next = gridLevel(previous, camera.get().zoom, timestamp);
    if (next !== previous) grid.set(next);
  });

  const canRunCommand = (viewOnly = false) => {
    'worklet';
    const current = state.get();
    return (viewOnly || !transportStalled.get()) && !current.locked && !current.halted && !current.drag.items.length && !active.get() && pinch.get() === null;
  };

  const applyCamera = (pose: CameraPose, stamp: SceneStamp, selectionIds?: readonly string[]) => {
    'worklet';
    if (!canRunCommand(true)) return;
    const current = state.get();
    if (current.scene.stamp.documentGeneration !== stamp.documentGeneration || current.scene.stamp.sceneRevision !== stamp.sceneRevision
      || (selectionIds && (current.selection.length !== selectionIds.length
        || !current.selection.every(({ id }, index) => id === selectionIds[index])))) return;
    fitTo(pose);
  };

  const requestCamera = (command: CameraCommand, elementId?: string) => {
    const ids = command === 'fit-all' ? undefined : command === 'fit-selection' ? selectedIds : elementId ? [elementId] : [];
    if (ids?.length === 0) return;
    const scene = engine.scene;
    const bounds = getSceneBounds(scene, ids);
    if (!bounds) {
      setStatus('No visible content to fit');
      return;
    }
    const height = fit * WORLD_HEIGHT;
    const padding = Math.min(width / 4, height / 4, command === 'zoom-to-element' ? 12 : 24);
    const pose = fitCameraToBounds(bounds, [width, height], padding);
    scheduleOnUI(applyCamera, pose, scene.stamp, command === 'fit-selection' ? ids : undefined);
  };

  const widgetStamp = engine.scene.stamp;
  const navigateCamera = (center: CameraCenter) => {
    'worklet';
    if (!canRunCommand(true)) return;
    if (!sameCanvasSceneStamp(state.get().scene.stamp, widgetStamp)) return;
    navigate(center);
  };

  const requestCameraPlayback = (action: CameraPlaybackAction, timeline: PreparedCameraTimeline, elapsedMs?: number) => {
    scheduleOnUI((action: CameraPlaybackAction, timeline: PreparedCameraTimeline, elapsedMs?: number) => {
      'worklet';
      if (canRunCommand(true)) controlPlayback(action, timeline, elapsedMs);
    }, action, timeline, elapsedMs);
  };

  const toggleMultiSelect = () => scheduleOnUI(() => {
    'worklet';
    if (!canRunCommand()) return;
    const enabled = !multiSelect.get();
    multiSelect.set(enabled);
    const current = state.get();
    if (!enabled && current.selection.length > 1) {
      const selection = current.selection.slice(-1);
      const layout = usesSelectionLayout(current.tool) ? selectionLayout(current.scene, selection.map(({ id }) => id)) : null;
      const controlIndex = selectedControlIndex(current.scene, selection, current.tool);
      state.set({ ...interruptTransition(current, 'selection changed'), selection, layout, controlIndex, revision: current.revision + 1 });
    }
    scheduleOnRN(setMultiSelectEnabled, enabled);
  });

  const selectParentGroup = () => scheduleOnUI(() => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    if (current.selection.length !== 1) return;
    const node = current.scene.nodes.find(({ id }) => id === current.selection[0].id);
    let index = node?.parentIndex ?? -1;
    while (index >= 0) {
      const parent = current.scene.nodes[index];
      if (!canvasGroupAllows(current.groupScope, parent.id)) return;
      if (parent.group) {
        changeSelection(current, [selectNode(parent)]);
        return;
      }
      index = parent.parentIndex;
    }
  });

  const requestGroupEditing = (direction: 'enter' | 'exit') => scheduleOnUI((direction: 'enter' | 'exit') => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    const { scene, groupScope, selection } = current;
    if (direction === 'enter') {
      if (selection.length !== 1 || current.tool === 'pen') return;
      const next = enterCanvasGroupScope(scene, groupScope, selection[0]);
      if (next) changeSelection(current, [], next);
    } else if (groupScope) {
      const { groups, documentGeneration } = groupScope;
      const exiting = groups[groups.length - 1];
      const next = resolveCanvasGroupScope(scene, { documentGeneration, groups: groups.slice(0, -1) });
      const node = scene.nodes.find(({ id, elementGeneration }) => id === exiting.id && elementGeneration === exiting.elementGeneration);
      changeSelection(current, node && canvasGroupAllows(next, node.id) ? [selectNode(node)] : [], next);
    }
  }, direction);

  const requestSelectionEdit = (command: SelectionCommand) => scheduleOnUI((command: SelectionCommand) => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    const ids = current.selection.map(({ id }) => id);
    if (!ids.length || (command === 'group' && ids.length < 2) || (command === 'ungroup' && ids.length !== 1)) return;
    state.set({ ...interruptTransition(current, command), locked: true });
    scheduleOnRN(onAuthorRequest, { kind: 'selection-edit', command, ids, stamp: current.scene.stamp });
  }, command);

  const requestArrangement = (operation: SelectionArrangement) => scheduleOnUI((operation: SelectionArrangement) => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    const ids = current.selection.map(({ id }) => id);
    if (ids.length < 2) return;
    state.set({ ...interruptTransition(current, operation), locked: true });
    scheduleOnRN(onAuthorRequest, { kind: 'arrange', operation, ids, stamp: current.scene.stamp });
  }, operation);

  const toggleEditorTool = (next: Exclude<EditingTool, 'point'>) => scheduleOnUI((requested: EditingTool) => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    if (requested === 'pen' && current.groupScope) return;
    const tool = requested === current.tool ? 'point' : requested;
    const layout = usesSelectionLayout(tool) ? selectionLayout(current.scene, current.selection.map(({ id }) => id)) : null;
    const controlIndex = selectedControlIndex(current.scene, current.selection, tool);
    state.set({ ...interruptTransition(current, 'tool changed'), tool, layout, controlIndex, revision: current.revision + 1 });
    scheduleOnRN(setTool, tool);
  }, next);

  const flipSelection = (axis: 'x' | 'y') => scheduleOnUI((axis: 'x' | 'y') => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    if (current.tool !== 'transform' || !current.layout) return;
    const { center } = selectionControls(current.layout.bounds, camera.get().zoom);
    commitAffine(interruptTransition(current, 'flip'), axis === 'x' ? 'Flip selection horizontally' : 'Flip selection vertically',
      [axis === 'x' ? -1 : 1, 0, 0, axis === 'y' ? -1 : 1, 0, 0], center);
  }, axis);

  const startSelectionTransition = (target: TransformTransition, durationMs: number) => scheduleOnUI(
    (target: TransformTransition, durationMs: number) => {
      'worklet';
      const current = state.get();
      if (current.transition || !canRunCommand() || !foreground.get() || current.tool !== 'transform' || !current.layout
        || !Number.isFinite(durationMs) || durationMs <= 0) return;
      const pivot = selectionControls(current.layout.bounds, camera.get().zoom).center;
      const endpoint = sampleTransformTransition(target, 1);
      if (!endpoint || !canPreviewSelection(current.scene, current.layout.moved, previewAffine(endpoint, pivot).matrix)) {
        scheduleOnRN(setStatus, 'Selection exceeds the coordinate range');
        return;
      }
      const now = performance.now();
      const motion = { target, pivot, startedAt: now, durationMs, frames: 0 };
      if (reducedMotion.get()) {
        if (commitAffine(current, 'Animate selection', endpoint, pivot)) {
          scheduleOnRN(reportTransition, 'submitted', motion, previewAffine(endpoint, pivot).matrix, now, Date.now(), 'reduced motion');
        }
        return;
      }
      const initial = previewAffine([1, 0, 0, 1, 0, 0], pivot);
      state.set({ ...current, transition: motion, affine: initial, revision: current.revision + 1 });
      scheduleOnRN(reportTransition, 'started', motion, initial.matrix, now, Date.now());
    }, target, durationMs,
  );

  const cancelSelectionTransition = () => scheduleOnUI(() => {
    'worklet';
    const current = state.get();
    if (!current.transition) return;
    state.set(interruptTransition(current, 'cancelled by user'));
    scheduleOnRN(setStatus, 'Selection animation cancelled');
  });

  const controlTimeline = (elementId: string, program: PreparedTransformTimeline | undefined,
    action: 'play' | 'pause' | 'seek', positionMs = 0, appearance?: CanvasAppearanceProgram) => scheduleOnUI((elementId: string,
    program: PreparedTransformTimeline | undefined, action: 'play' | 'pause' | 'seek', positionMs: number, base: SceneStamp,
    appearance?: CanvasAppearanceProgram) => {
    'worklet';
    const current = state.get();
    if (!canRunCommand() || !foreground.get() || !sameCanvasSceneStamp(current.scene.stamp, base)) return;
    const transition = current.transition;
    const existing = transition && 'timeline' in transition && transition.elementId === elementId ? transition : undefined;
    if ((transition && !existing) || (action === 'pause' && !existing) || (action === 'play' && existing && existing.pausedAt === undefined)) return;
    const node = current.scene.nodes.find(({ id }) => id === elementId);
    if (!node || node.locked || node.hasLockedDescendant || node.connection || !canvasGroupAllows(current.groupScope, node.id)) return;
    const painted = existing?.appearance ?? appearance;
    if (painted && (painted.id !== elementId || painted.elementGeneration !== node.elementGeneration
      || !sameCanvasSceneStamp(painted.stamp, current.scene.stamp))) return;
    const layout = existing ? current.layout : selectionLayout(current.scene, [elementId]);
    if (!layout) return;
    const pivot = existing?.pivot ?? selectionControls(layout.bounds, camera.get().zoom).center;
    const timeline = existing?.timeline ?? program;
    const durationMs = Math.max(timeline?.durationMs ?? 0, painted?.durationMs ?? 0);
    if (!durationMs) return;
    if (action === 'seek' && !Number.isFinite(positionMs)) return;
    const now = performance.now();
    const elapsed = action === 'seek' ? Math.min(durationMs, Math.max(0, positionMs))
      : action === 'pause' && existing ? Math.min(durationMs, Math.max(0, now - existing.startedAt)) : existing?.pausedAt ?? 0;
    const advancing = action === 'play';
    const at = advancing && reducedMotion.get() ? durationMs : elapsed;
    const paint = painted ? previewCanvasAppearance(painted, at) ?? undefined : undefined;
    const motion = { timeline, appearance: painted, paint, elementId, durationMs, pivot, frames: existing?.frames ?? 0, startedAt: now - elapsed,
      ...(advancing ? {} : { pausedAt: elapsed }) };
    const matrix = timeline ? sampleTransformTimeline(timeline, at) : noAffine;
    const endpoint = timeline ? sampleTransformTimeline(timeline, durationMs) : noAffine;
    if (!matrix || !endpoint || !canPreviewSelection(current.scene, layout.moved, previewAffine(matrix, pivot).matrix)
      || !canPreviewSelection(current.scene, layout.moved, previewAffine(endpoint, pivot).matrix)) {
      scheduleOnRN(setStatus, 'Timeline exceeds the coordinate range');
      return;
    }
    const affine = previewAffine(matrix, pivot);
    const next: InteractionState = { ...current, selection: [selectNode(node)], tool: 'transform', layout, affine,
      transition: motion, revision: current.revision + 1 };
    if (current.tool !== 'transform') scheduleOnRN(setTool, 'transform');
    if (advancing && reducedMotion.get()) {
      if (commitAffine({ ...next, transition: undefined }, 'Play transform timeline', matrix, pivot, paint)) {
        scheduleOnRN(reportTransition, 'submitted', { ...motion, pausedAt: durationMs }, affine.matrix, now, Date.now(), 'reduced motion');
      }
      return;
    }
    state.set(next);
    const event = action === 'seek' ? 'seeked' : action === 'pause' ? 'paused' : existing ? 'resumed' : 'started';
    scheduleOnRN(reportTransition, event, motion, affine.matrix, now, Date.now());
  }, elementId, program, action, positionMs, engine.scene.stamp, appearance);

  const toggleGrid = () => scheduleOnUI(() => {
    'worklet';
    if (!canRunCommand(true)) return;
    const enabled = grid.get() === null;
    grid.set(enabled ? gridLevel(null, camera.get().zoom, 0) : null);
    scheduleOnRN(setGridEnabled, enabled);
  });

  const toggleSnap = () => scheduleOnUI(() => {
    'worklet';
    if (!canRunCommand()) return;
    const enabled = !snap.get();
    snap.set(enabled);
    scheduleOnRN(setSnapEnabled, enabled);
  });

  const reportLodStep = useCallback((step: number, ratio: number | null) => {
    console.info('[Canvexa B03 LOD]', JSON.stringify({ event: 'camera', step, ratio }));
  }, []);

  useFrameCallback(() => {
    'worklet';
    const run = lodRun.get();
    if (!run) return;
    const elapsed = performance.now() - run.start;
    let next = run.step;
    while (next + 1 < lodReplay.length && lodReplay[next + 1].at <= elapsed) next += 1;
    if (next === run.step) return;
    const ratio = lodReplay[next].ratio;
    if (ratio === null) {
      setCameraPose({ x: 0, y: 0, zoom: fit });
      lodRun.set(null);
      state.set({ ...state.get(), locked: pausePublication.get() || pressureTarget.get() !== null });
    } else {
      const zoom = ratio * B03_THUMBNAIL_WIDTH / (B03_IMAGE_WIDTH * pixelRatio);
      setCameraPose({ x: (fit - zoom) * WORLD_WIDTH / 2, y: (fit - zoom) * WORLD_HEIGHT / 2, zoom });
      lodRun.set({ ...run, step: next });
    }
    settleCamera();
    scheduleOnRN(reportLodStep, next, ratio);
  }, indexViewport);

  const runLod = () => scheduleOnUI(() => {
    'worklet';
    const current = state.get();
    if (current.locked || current.halted || current.drag.items.length || active.get() || pinch.get() !== null) return;
    stopCamera('LOD replay');
    state.set({ ...current, locked: true });
    lodRun.set({ start: performance.now(), step: -1 });
  });

  const requestProjectionBurst = (probe: ProjectionProbe = 'normal') => scheduleOnUI((mode: ProjectionProbe) => {
    'worklet';
    if (!canRunCommand() || !foreground.get() || lodRun.get() !== null) return;
    const current = state.get();
    stopCamera('Projection pressure');
    state.set({ ...current, locked: true });
    pausePublication.set(true);
    dropNextAcknowledgement.set(mode === 'missing-ack');
    lodRun.set({ start: performance.now(), step: -1 });
    scheduleOnRN(runProjectionBurst, mode);
  }, probe);

  const requestAction = (action: Action) => scheduleOnUI(runAction, action);
  const requestEdit = (elementId: string) => scheduleOnUI(runAction, 'edit', elementId);
  const requestInspector = () => scheduleOnUI(() => {
    'worklet';
    if (!canRunCommand() || !foreground.get()) return;
    const current = state.get();
    const target = current.selection[0];
    if (current.selection.length !== 1 || target.connection || !canvasGroupAllows(current.groupScope, target.id)) return;
    stopCamera('inspector');
    state.set({ ...interruptTransition(current, 'inspector'), locked: true });
    scheduleOnRN(onAuthorRequest, { kind: 'inspect', target, stamp: current.scene.stamp });
  });

  const requestDefinitionUpdate = (rejectAbi: boolean) => scheduleOnUI((rejectAbi: boolean) => {
    'worklet';
    if (!canRunCommand() || !foreground.get()) return;
    const current = state.get();
    const requestId = definitionRequest.get() + 1;
    definitionRequest.set(requestId);
    stopCamera('definition update');
    state.set({ ...interruptTransition(current, 'definition update'), locked: true });
    scheduleOnRN(beginDefinitionUpdate, requestId, rejectAbi);
  }, rejectAbi);

  const dispatchSemanticAction = (identity: CanvasSemanticIdentity, stamp: SceneStamp, action: CanvasSemanticAction) => {
    'worklet';
    if (!canRunCommand()) return;
    const current = state.get();
    if (stamp.sceneRevision !== current.scene.stamp.sceneRevision || identity.documentGeneration !== current.scene.stamp.documentGeneration) return;
    const node = current.scene.nodes.find(({ id }) => id === identity.elementId);
    if (!node || node.elementGeneration !== identity.elementGeneration || !canvasGroupAllows(current.groupScope, node.id)) return;
    stopCamera('semantics');
    if (action === 'select') changeSelection(current, [selectNode(node)]);
    else if (node.textEditable) runAction('edit', node.id, 'semantics');
  };

  const requestSemanticAction = (identity: CanvasSemanticIdentity, action: CanvasSemanticAction) => {
    const scene = engine.scene;
    const node = getCanvasSemanticNode(scene, engine.document.elements, identity.elementId);
    if (!node || node.documentGeneration !== identity.documentGeneration || node.elementGeneration !== identity.elementGeneration
      || !node.actions.includes(action)) return;
    const { elementId, documentGeneration, elementGeneration } = node;
    scheduleOnUI(dispatchSemanticAction, { elementId, documentGeneration, elementGeneration }, scene.stamp, action);
  };

  return {
    frame, gesture, camera, navigateCamera, requestCameraPlayback, document, status, transferBusy, imageStatus, prepareMs, zoom, motionLabel, editor, selectedIds, gridEnabled,
    requestCamera, toggleGrid, toggleSnap, snapEnabled, toggleMultiSelect, multiSelectEnabled, selectParentGroup, requestSelectionEdit, requestArrangement,
    groupPath, requestGroupEditing,
    tool, toggleEditorTool, flipSelection, transitioning, startSelectionTransition, cancelSelectionTransition, controlTimeline, timelineState,
    runLod, requestOriginals, pinImages, requestAction, requestEdit, requestSemanticAction, requestDefinitionUpdate,
    requestProjectionBurst, projectionPressure, producerHoldUntil, observeProjection,
    commitEdit, cancelEdit, inspector, requestInspector, applyInspector, cancelInspector,
    onEditorActivationFailure, onEditorSceneObserved,
  };
}
