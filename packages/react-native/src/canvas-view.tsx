import {
  appendPenSample, beginCameraInertia, beginPenDraft, boundCamera, CAMERA_TRANSITION_MS, cameraPinch,
  centerCameraAt,
  type CameraCenter, type CameraPose, type CanvasEngine, type ConnectorControlCommand,
  type ConnectorControlPreview, type ImageCropCommand, type ImageCropPreview, type Matrix2D,
  type PenDraft, type Point, type Rect, type SceneStamp, type SnapGuideSegment,
  type TransformCommand,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import {
  PointerType, useCompetingGestures, usePanGesture, usePinchGesture,
  useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import {
  useAnimatedReaction, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { projectGrid } from './canvas-background.js';
import { CanvasProvider, useCanvasContext, useOptionalCanvasContext } from './canvas-provider.js';
import type { CanvasRuntimeTool } from './canvas-runtime.js';
import {
  applyConnectionPreviewToRuntime, buildEngineGraphiteFrame, buildSceneSnap, collectMarqueeHits,
  commitConnectorControlEdit, commitDragCommand, commitImageCropEdit, commitReconnectEdit,
  emptyResetFrame, isDoubleTapHit, resolveInPlaceEditorAppearance, sampleCanvasConnectorControl,
  sampleCanvasImageCrop, sceneStampReached, stepConnectPreview, stepReconnectPreview,
  tryBeginConnect, tryBeginConnectorControl, tryBeginImageCrop, tryBeginReconnect,
  type CanvasDragMode, type CanvasPortsVisibility, type ConnectionPreviewUpdate,
  type LastTapState, type PendingDragDelivery,
} from './canvas-view-edit-tools.js';
import {
  CanvasSurface, CanvasViewOverlays, mergeCanvasImageDemand, useCanvasRuntimeSnapshots,
  type CanvasViewFrameProps, type CanvasViewSurfaceProps,
} from './canvas-view-surface.js';
import {
  collectPenElementIds, commitErasePenIds, commitPenDraft, DEFAULT_PEN_STYLE,
  resolvePenPressure, stepCameraMotion, type CanvasCameraMotion, type CanvasPenStyle,
} from './canvas-view-tools.js';
import type { CanvasGraphiteFrame, GraphiteCanvasProps } from './graphite-canvas.js';
import type { InPlaceEditorActions, InPlaceFallbackDescriptor } from './native-inplace-editor.js';
import { canvasNodeTransformGuard, emptyCanvasScene } from './scene-delta.js';
import {
  consumeDelivery, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
  type DragQueue,
} from './sdk-drag.js';
import type { ConnectPreview, ReconnectPreview } from './sdk-reconnect.js';
import { hitSdkScene, type CanvasSceneOptions, type CanvasSelectionStyle } from './sdk-scene.js';
import {
  beginSelectionTransform, previewAffine, resolveSelectionTransform, selectionRect,
  type SelectionAffine, type SnapGuides,
} from './sdk-selection-transform.js';
import { useCanvasImages, type CanvasImageStatus, type UseCanvasImagesOptions } from './use-canvas-images.js';
import { useEngineSceneHandoff } from './use-engine-scene-handoff.js';

export interface CanvasViewEngineProps extends CanvasViewSurfaceProps {
  readonly engine: CanvasEngine;
  readonly initialCamera?: CameraPose;
  readonly initialTool?: CanvasRuntimeTool;
  readonly sceneOptions?: Omit<CanvasSceneOptions, 'cache'>;
  readonly imageOptions?: UseCanvasImagesOptions;
  readonly enableInPlaceEditing?: boolean;
  readonly allowMultilineInPlace?: boolean;
  readonly enableSnap?: boolean;
  readonly enableInertia?: boolean;
  readonly animateCamera?: boolean;
  readonly multiSelectMode?: boolean;
  readonly penStyle?: CanvasPenStyle;
  readonly cropElementId?: string | null;
  readonly enableConnectorControls?: boolean;
  readonly showPorts?: CanvasPortsVisibility;
  readonly selectionStyle?: CanvasSelectionStyle;
  readonly showRotationHandle?: boolean;
  readonly showSemantics?: boolean;
  readonly onSelectionChange?: (elementId: string | undefined) => void;
  readonly onConnectorDoubleTap?: (connectorId: string) => void;
  readonly onInteractionChange?: (active: boolean) => void;
  readonly onTextEditFallback?: (elementId: string, reason: string) => void;
  readonly onImageStatusChange?: (status: CanvasImageStatus) => void;
  readonly onExportRecovery?: (serializedDocument: string) => void;
}

export type { CanvasPortsVisibility, CanvasSelectionStyle };
export type CanvasViewProps = CanvasViewEngineProps | CanvasViewFrameProps;

const engineIds = new WeakMap<CanvasEngine, number>();
let nextEngineId = 0;

const defaultCamera: CameraPose = { x: 0, y: 0, zoom: 1 };

export function CanvasView(props: CanvasViewProps) {
  if ('frame' in props) return <CanvasSurface {...props} />;
  return <EngineCanvasBoundary {...props} />;
}

function EngineCanvasBoundary(props: CanvasViewEngineProps) {
  const existing = useOptionalCanvasContext();
  if (existing && existing.engine === props.engine) {
    return <EngineCanvas {...props} />;
  }
  let id = engineIds.get(props.engine);
  if (id === undefined) {
    id = ++nextEngineId;
    engineIds.set(props.engine, id);
  }
  return (
    <CanvasProvider
      key={id}
      engine={props.engine}
      initialCamera={props.initialCamera ?? defaultCamera}
      initialTool={props.initialTool}
      resourceLedger={props.resourceLedger}
    >
      <EngineCanvas {...props} />
    </CanvasProvider>
  );
}

function EngineCanvas({
  engine,
  initialCamera = defaultCamera,
  initialTool: _initialTool,
  sceneOptions,
  imageOptions,
  imageDemand,
  enableInPlaceEditing = true,
  allowMultilineInPlace = true,
  enableSnap = true,
  enableInertia = true,
  animateCamera = true,
  multiSelectMode = false,
  penStyle = DEFAULT_PEN_STYLE,
  cropElementId = null,
  enableConnectorControls = true,
  showPorts = 'connect-only',
  selectionStyle = 'classic',
  showRotationHandle,
  showSemantics = false,
  onSelectionChange,
  onConnectorDoubleTap,
  onInteractionChange,
  onTextEditFallback,
  onImageStatusChange,
  onExportRecovery,
  onAccessDocument,
  onExportDocument,
  onQualityChange,
  onFault,
  children,
  ...surface
}: CanvasViewEngineProps) {
  const { runtime, registerUiBridge } = useCanvasContext();
  const [bootstrap] = useState(() => emptyCanvasScene(engine.scene.stamp));
  const scene = useEngineSceneHandoff(engine, sceneOptions, onFault, runtime.resourceLedger);
  const {
    atlas: imageAtlas, adaptive: adaptiveImages, enabled: imagesEnabled,
    requestViewportImages, status: imageStatus,
  } = useCanvasImages(engine, { adaptive: true, ledger: runtime.resourceLedger, ...imageOptions });
  const prefersReducedMotion = useReducedMotion();

  const { selectionSnap, editingSnap, toolSnap, backgroundSnap } = useCanvasRuntimeSnapshots(runtime);

  const viewport = useSharedValue<Point>(runtime.getViewport().viewport);
  const camera = useSharedValue<CameraPose>(boundCamera(runtime.getCamera() ?? initialCamera, viewport.get()));
  const selectedIds = useSharedValue<readonly string[]>(selectionSnap.ids);
  const activeTool = useSharedValue<string>(toolSnap.activeTool);
  const editingActive = useSharedValue(editingSnap.active);
  const gridSpacingRef = useSharedValue<number | undefined>(undefined);
  const multiSelectRef = useSharedValue(multiSelectMode);
  const inertiaRef = useSharedValue(enableInertia);
  const reducedMotionRef = useSharedValue(prefersReducedMotion);
  const penStyleRef = useSharedValue<CanvasPenStyle>(penStyle);
  const penIdsRef = useSharedValue<Readonly<Record<string, true>>>(collectPenElementIds(engine));
  const resolvedShowRotationHandle = showRotationHandle ?? (selectionStyle !== 'freeform');
  const cropElementIdRef = useSharedValue<string | null>(cropElementId);
  const enableConnectorControlsRef = useSharedValue(enableConnectorControls);
  const showPortsRef = useSharedValue<CanvasPortsVisibility>(showPorts);
  const selectionStyleRef = useSharedValue<CanvasSelectionStyle>(selectionStyle);
  const showRotationHandleRef = useSharedValue(resolvedShowRotationHandle);

  const dragQueue = useSharedValue<DragQueue>(emptyDragQueue);
  const pendingDragDelivery = useSharedValue<PendingDragDelivery | null>(null);
  const pendingTransformStamp = useSharedValue<SceneStamp | null>(null);
  const editingRetiringTo = useSharedValue<SceneStamp | null>(null);
  const dragMode = useSharedValue<CanvasDragMode | null>(null);
  const marquee = useSharedValue<Rect | undefined>(undefined);
  const penDraft = useSharedValue<PenDraft | null>(null);
  const erasedIds = useSharedValue<readonly string[]>([]);
  const cropPreview = useSharedValue<ImageCropPreview | undefined>(undefined);
  const connectorControlPreview = useSharedValue<ConnectorControlPreview | undefined>(undefined);
  const cameraMotion = useSharedValue<CanvasCameraMotion | null>(null);
  const affine = useSharedValue<SelectionAffine | undefined>(undefined);
  const snapGuides = useSharedValue<SnapGuides | undefined>(undefined);
  const snapGuideSegments = useSharedValue<readonly SnapGuideSegment[] | undefined>(undefined);
  const connecting = useSharedValue<ConnectPreview | undefined>(undefined);
  const reconnect = useSharedValue<ReconnectPreview | null>(null);
  const pinch = useSharedValue<{ readonly focus: Point; readonly scale: number } | null>(null);
  const lastTap = useSharedValue<LastTapState | null>(null);
  const revision = useSharedValue(0);
  const gestureSyncingRef = useRef(false);

  useEffect(() => {
    selectedIds.set(selectionSnap.ids);
    revision.set(revision.get() + 1);
    onSelectionChange?.(selectionSnap.primaryId ?? undefined);
  }, [onSelectionChange, revision, selectedIds, selectionSnap.ids, selectionSnap.primaryId]);

  useEffect(() => {
    activeTool.set(toolSnap.activeTool);
  }, [activeTool, toolSnap.activeTool]);

  useEffect(() => {
    editingActive.set(editingSnap.active);
    const retiring = editingSnap.hostSnapshot.state === 'RETIRING' ? editingSnap.hostSnapshot.retiringTo : null;
    editingRetiringTo.set(retiring);
    if (editingSnap.hostSnapshot.state === 'RETIRING' && !retiring) {
      runtime.confirmInPlacePresentation(engine.scene.stamp);
    }
  }, [editingActive, editingRetiringTo, editingSnap.active, editingSnap.hostSnapshot.retiringTo, editingSnap.hostSnapshot.state, engine, runtime]);

  useEffect(() => {
    multiSelectRef.set(multiSelectMode);
    inertiaRef.set(enableInertia);
    reducedMotionRef.set(prefersReducedMotion);
    penStyleRef.set(penStyle);
  }, [enableInertia, inertiaRef, multiSelectMode, multiSelectRef, penStyle, penStyleRef, prefersReducedMotion, reducedMotionRef]);
  useEffect(() => {
    showPortsRef.set(showPorts);
    selectionStyleRef.set(selectionStyle);
    showRotationHandleRef.set(resolvedShowRotationHandle);
    revision.set(revision.get() + 1);
  }, [resolvedShowRotationHandle, revision, selectionStyle, selectionStyleRef, showPorts, showPortsRef, showRotationHandleRef]);
  useEffect(() => {
    cropElementIdRef.set(cropElementId ?? null);
    cropPreview.set(undefined);
    revision.set(revision.get() + 1);
  }, [cropElementId, cropElementIdRef, cropPreview, revision]);
  useEffect(() => {
    enableConnectorControlsRef.set(enableConnectorControls);
    if (!enableConnectorControls) connectorControlPreview.set(undefined);
    revision.set(revision.get() + 1);
  }, [connectorControlPreview, enableConnectorControls, enableConnectorControlsRef, revision]);

  useEffect(() => engine.subscribeDocument(() => {
    penIdsRef.set(collectPenElementIds(engine));
  }), [engine, penIdsRef]);

  useEffect(() => {
    const lod = backgroundSnap.lod;
    const pose = runtime.getCamera();
    const [w, h] = runtime.getViewport().viewport;
    if (!lod || !backgroundSnap.config || backgroundSnap.config.variant === 'none') {
      gridSpacingRef.set(undefined);
      return;
    }
    gridSpacingRef.set(projectGrid(pose, lod.worldSpacing, w, h).step / Math.max(1e-6, pose.zoom));
  }, [backgroundSnap, gridSpacingRef, runtime]);

  useEffect(() => runtime.subscribeViewport(() => {
    if (gestureSyncingRef.current) return;
    const next = runtime.getCamera();
    const cur = camera.get();
    if (cur.x === next.x && cur.y === next.y && cur.zoom === next.zoom) return;
    const [w, h] = viewport.get();
    if (animateCamera && !prefersReducedMotion && w > 1 && h > 1) {
      cameraMotion.set({ kind: 'transition', startedAt: -1, durationMs: CAMERA_TRANSITION_MS, from: cur, to: next });
    } else {
      cameraMotion.set(null);
      camera.set(next);
    }
  }), [animateCamera, camera, cameraMotion, prefersReducedMotion, runtime, viewport]);

  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    viewport.set([width, height]);
    runtime.setViewport([width, height]);
  }, [runtime, viewport]);

  const syncCameraToRuntime = useCallback((pose: CameraPose) => {
    gestureSyncingRef.current = true;
    try {
      runtime.setCamera(pose, { fromGesture: true });
    } finally {
      gestureSyncingRef.current = false;
    }
  }, [runtime]);

  const onInteractionChangeRef = useRef(onInteractionChange);
  const activeInteractionsRef = useRef(0);
  const onImageStatusChangeRef = useRef(onImageStatusChange);
  const onConnectorDoubleTapRef = useRef(onConnectorDoubleTap);
  useEffect(() => {
    onInteractionChangeRef.current = onInteractionChange;
    onImageStatusChangeRef.current = onImageStatusChange;
    onConnectorDoubleTapRef.current = onConnectorDoubleTap;
  }, [onConnectorDoubleTap, onImageStatusChange, onInteractionChange]);
  useEffect(() => { onImageStatusChangeRef.current?.(imageStatus); }, [imageStatus]);
  const notifyConnectorDoubleTapFromUi = useCallback((connectorId: string) => {
    onConnectorDoubleTapRef.current?.(connectorId);
  }, []);

  const notifyInteractionFromUi = useCallback((active: boolean) => {
    const prev = activeInteractionsRef.current;
    const next = active ? prev + 1 : Math.max(0, prev - 1);
    activeInteractionsRef.current = next;
    if ((prev > 0) !== (next > 0)) onInteractionChangeRef.current?.(next > 0);
  }, []);

  const requestCameraNavWhileEditing = useCallback((kind: 'pan' | 'pinch') => runtime.inPlaceHost.requestNavigation(kind), [runtime]);
  const applySelectionFromUi = useCallback((ids: readonly string[]) => runtime.select(ids), [runtime]);
  const toggleSelectionFromUi = useCallback((id: string) => runtime.toggleSelect(id), [runtime]);
  const commitPenFromUi = useCallback((draft: PenDraft, style: CanvasPenStyle) => { commitPenDraft(engine, draft, style); }, [engine]);
  const commitEraseFromUi = useCallback((ids: readonly string[]) => { commitErasePenIds(engine, ids); }, [engine]);

  useFrameCallback((info) => {
    'worklet';
    const motion = cameraMotion.get();
    if (!motion) return;
    const active = motion.startedAt < 0 ? { ...motion, startedAt: info.timestamp } : motion;
    if (motion.startedAt < 0) cameraMotion.set(active);
    const { pose, done } = stepCameraMotion(active, info.timestamp, viewport.get());
    camera.set(pose);
    if (done) {
      cameraMotion.set(null);
      if (active.kind === 'inertia') scheduleOnRN(syncCameraToRuntime, pose);
    }
  });

  const inPlaceActionsRef = useRef<InPlaceEditorActions>(null);
  const onTextEditFallbackRef = useRef(onTextEditFallback);
  useEffect(() => { onTextEditFallbackRef.current = onTextEditFallback; }, [onTextEditFallback]);

  const beginEditFromUi = useCallback((elementId: string) => {
    if (!enableInPlaceEditing) return;
    const appearance = resolveInPlaceEditorAppearance(
      engine.scene.elements[elementId],
      engine.document.elements[elementId],
    );
    const result = runtime.beginTextEdit(elementId, {
      allowMultilineInPlace,
      placementOptions: { baseFontSize: appearance.fontSize },
    });
    if (result.ok && result.mode === 'screen-fallback' && onTextEditFallbackRef.current) {
      runtime.cancelTextEdit(result.session);
      onTextEditFallbackRef.current(elementId, result.reason);
    }
  }, [allowMultilineInPlace, enableInPlaceEditing, engine, runtime]);

  const commitEditFromUi = useCallback(() => {
    inPlaceActionsRef.current?.finish();
    if (runtime.getEditing().active) runtime.commitTextEdit();
  }, [runtime]);

  const confirmInPlacePresentationFromUi = useCallback((stamp: SceneStamp) => {
    runtime.confirmInPlacePresentation(stamp);
  }, [runtime]);

  const handleInPlaceFallback = useCallback((fallback: InPlaceFallbackDescriptor) => {
    if (!onTextEditFallbackRef.current) return;
    const elementId = fallback.recoverableDraft.identity.elementId;
    runtime.cancelTextEdit(fallback.session);
    onTextEditFallbackRef.current(elementId, fallback.reason);
  }, [runtime]);

  const commitDragFromUi = useCallback((command: TransformCommand) => {
    pendingDragDelivery.set(commitDragCommand(engine, command));
    revision.set(revision.get() + 1);
  }, [engine, pendingDragDelivery, revision]);

  const commitTransformFromUi = useCallback((ids: readonly string[], matrix: Matrix2D, pivot: Point) => {
    const commit = engine.transaction('Transform selection', (tx) => tx.transformSelection(ids, matrix, pivot));
    if (commit) {
      pendingTransformStamp.set(engine.scene.stamp);
    } else {
      affine.set(undefined);
    }
    revision.set(revision.get() + 1);
  }, [affine, engine, pendingTransformStamp, revision]);

  const commitConnectFromUi = useCallback((source: ConnectPreview['source']['endpoint'], target: ConnectPreview['source']['endpoint']) => {
    engine.transaction('Connect ports', (tx) => tx.connect({ source, target }));
    runtime.clearConnectionState();
  }, [engine, runtime]);
  const commitCropFromUi = useCallback((command: ImageCropCommand) => { commitImageCropEdit(engine, command); }, [engine]);
  const commitConnectorControlFromUi = useCallback((command: ConnectorControlCommand) => { commitConnectorControlEdit(engine, command); }, [engine]);
  const commitReconnectFromUi = useCallback((connectorId: string, side: ReconnectPreview['side'], endpoint: ReconnectPreview['candidate']) => {
    commitReconnectEdit(engine, runtime, connectorId, side, endpoint);
  }, [engine, runtime]);
  const syncConnectionPreview = useCallback((next: ConnectionPreviewUpdate) => applyConnectionPreviewToRuntime(runtime, next), [runtime]);

  useAnimatedReaction(() => nextDragCommand(dragQueue.get()), (cmd) => {
    'worklet';
    if (!cmd) return;
    dragQueue.set({ ...dragQueue.get(), sequence: cmd.sequence, sent: true });
    scheduleOnRN(commitDragFromUi, cmd);
  });

  useAnimatedReaction(
    () => ({
      cur: scene.get(),
      drag: pendingDragDelivery.get(),
      xform: pendingTransformStamp.get(),
      retire: editingRetiringTo.get(),
    }),
    ({ cur, drag, xform, retire }) => {
      'worklet';
      let dirty = false;
      if (drag && (drag.stamp === null || (cur && sceneStampReached(cur.stamp, drag.stamp)))) {
        dragQueue.set(consumeDelivery(dragQueue.get(), drag.delivery));
        pendingDragDelivery.set(null);
        dirty = true;
      }
      if (xform && cur && sceneStampReached(cur.stamp, xform)) {
        affine.set(undefined);
        pendingTransformStamp.set(null);
        dirty = true;
      }
      if (retire && cur && sceneStampReached(cur.stamp, retire)) {
        editingRetiringTo.set(null);
        scheduleOnRN(confirmInPlacePresentationFromUi, cur.stamp);
      }
      if (dirty) revision.set(revision.get() + 1);
    },
  );

  const frame = useDerivedValue<CanvasGraphiteFrame>(() => buildEngineGraphiteFrame({
    pose: camera.get(),
    current: scene.get(),
    bootstrap,
    ids: selectedIds.get(),
    viewport: viewport.get(),
    dragQueue: dragQueue.get(),
    mode: dragMode.get(),
    activeTool: activeTool.get(),
    showPorts: showPortsRef.get(),
    selectionStyle: selectionStyleRef.get(),
    showRotationHandle: showRotationHandleRef.get(),
    marquee: marquee.get(),
    affine: affine.get(),
    snapGuides: snapGuides.get(),
    snapGuideSegments: snapGuideSegments.get(),
    penDraft: penDraft.get(),
    penStyle: penStyleRef.get(),
    cropElementId: cropElementIdRef.get(),
    cropPreview: cropPreview.get(),
    enableConnectorControls: enableConnectorControlsRef.get(),
    connectorControlPreview: connectorControlPreview.get(),
    reconnect: reconnect.get(),
    connecting: connecting.get(),
    revision: revision.get(),
    imageAtlas: imageAtlas.get(),
  }));

  const navigateFromWorklet = useCallback((center: CameraCenter) => {
    'worklet';
    const pose = centerCameraAt(camera.get(), viewport.get(), center);
    camera.set(pose);
    scheduleOnRN(syncCameraToRuntime, pose);
  }, [camera, syncCameraToRuntime, viewport]);

  const viewLifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = viewLifetime.current;
    const epoch = ++scope.epoch;
    return () => {
      queueMicrotask(() => {
        if (epoch !== scope.epoch) return;
        dragQueue.set(emptyDragQueue);
        pendingDragDelivery.set(null);
        pendingTransformStamp.set(null);
        editingRetiringTo.set(null);
        dragMode.set(null);
        marquee.set(undefined);
        penDraft.set(null);
        erasedIds.set([]);
        cropPreview.set(undefined);
        connectorControlPreview.set(undefined);
        cameraMotion.set(null);
        affine.set(undefined);
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        connecting.set(undefined);
        reconnect.set(null);
        pinch.set(null);
        lastTap.set(null);
        selectedIds.set([]);
        if (activeInteractionsRef.current > 0) {
          activeInteractionsRef.current = 0;
          onInteractionChangeRef.current?.(false);
        }
        if (typeof frame.set === 'function') {
          (frame as SharedValue<CanvasGraphiteFrame>).set(emptyResetFrame(bootstrap));
        }
      });
    };
  }, [
    affine, bootstrap, cameraMotion, connecting, connectorControlPreview, cropPreview, dragMode,
    dragQueue, editingRetiringTo, erasedIds, frame, lastTap, marquee, penDraft,
    pendingDragDelivery, pendingTransformStamp, pinch, reconnect, selectedIds, snapGuides,
    snapGuideSegments,
  ]);

  useEffect(() => {
    registerUiBridge({ camera, frame, onNavigate: navigateFromWorklet });
    return () => { registerUiBridge(null); };
  }, [camera, frame, navigateFromWorklet, registerUiBridge]);

  const stopCameraMotion = useCallback(() => {
    'worklet';
    const interrupted = cameraMotion.get();
    if (!interrupted) return;
    cameraMotion.set(null);
    if (interrupted.kind === 'inertia') scheduleOnRN(syncCameraToRuntime, camera.get());
  }, [camera, cameraMotion, syncCameraToRuntime]);

  const pan = usePanGesture({
    minDistance: 6,
    maxPointers: 1,
    onActivate: ({ x, y, translationX, translationY, velocityX, velocityY, pointerType, stylusData }) => {
      'worklet';
      if (pinch.get()) return;
      lastTap.set(null);
      if (editingActive.get()) {
        scheduleOnRN(requestCameraNavWhileEditing, 'pan');
        return;
      }
      stopCameraMotion();
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) {
        dragMode.set({ kind: 'pan' });
        scheduleOnRN(notifyInteractionFromUi, true);
        return;
      }
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      const tool = activeTool.get();

      if (tool === 'pen') {
        const style = penStyleRef.get();
        const pressure = resolvePenPressure(pointerType === PointerType.STYLUS, stylusData?.pressure, velocityX, velocityY, style.pressure);
        const startWorld: Point = [
          (x - (Number.isFinite(translationX) ? translationX : 0) - pose.x) / pose.zoom,
          (y - (Number.isFinite(translationY) ? translationY : 0) - pose.y) / pose.zoom,
        ];
        const initial = beginPenDraft(startWorld, 2 / pose.zoom, pressure);
        if (!initial) return;
        penDraft.set(appendPenSample(initial, world, false, pressure));
        dragMode.set({ kind: 'pen' });
        scheduleOnRN(notifyInteractionFromUi, true);
        revision.set(revision.get() + 1);
        return;
      }

      scheduleOnRN(notifyInteractionFromUi, true);

      if (tool === 'pan') { dragMode.set({ kind: 'pan' }); return; }
      if (tool === 'eraser') {
        const hit = hitSdkScene(content, world);
        const penIds = penIdsRef.get();
        erasedIds.set(hit && penIds[hit.id] ? [hit.id] : []);
        dragMode.set({ kind: 'eraser' });
        revision.set(revision.get() + 1);
        return;
      }
      if (tool === 'marquee') {
        dragMode.set({ kind: 'marquee', start: world });
        marquee.set([world[0], world[1], 0, 0]);
        revision.set(revision.get() + 1);
        return;
      }

      // 0a. Active image crop handles / source window drag.
      const cropDrag = tryBeginImageCrop(content.scene, cropElementIdRef.get(), world, pose.zoom);
      if (cropDrag) {
        cropPreview.set(undefined);
        dragMode.set({ kind: 'crop', crop: cropDrag });
        revision.set(revision.get() + 1);
        return;
      }

      // 0b. Selected connector midpoint control handles.
      const routeDrag = tryBeginConnectorControl(
        content.scene, content.selectedConnection, enableConnectorControlsRef.get(), world, pose.zoom,
      );
      if (routeDrag) {
        connectorControlPreview.set(undefined);
        dragMode.set({ kind: 'connector-control', control: routeDrag });
        revision.set(revision.get() + 1);
        return;
      }

      // 1. Selected connector handle reconnect.
      const reconnectStart = tryBeginReconnect(content, world, pose.zoom);
      if (reconnectStart) {
        reconnect.set(reconnectStart.preview);
        dragMode.set({ kind: 'reconnect', preview: reconnectStart.preview, connectorIndex: reconnectStart.connectorIndex });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, reconnectStart.update);
        return;
      }

      // 2. Port drag to start a new connection.
      const connectStart = tryBeginConnect(content, world, pose.zoom);
      if (connectStart) {
        connecting.set(connectStart.preview);
        dragMode.set({ kind: 'connect', preview: connectStart.preview });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, connectStart.update);
        return;
      }

      // 3. Resize / rotate handles on current selection box.
      const currentSelected = selectedIds.get();
      if (content.transformBox && currentSelected.length > 0) {
        const gesture = beginSelectionTransform(content.transformBox, world, pose.zoom, undefined, 'transform', {
          showRotationHandle: showRotationHandleRef.get(),
          edgeHandles: selectionStyleRef.get() === 'freeform' && currentSelected.length === 1,
        });
        if (gesture && (gesture.kind === 'resize' || gesture.kind === 'rotate')) {
          dragMode.set({ kind: 'transform', gesture, bounds: content.transformBox, ids: currentSelected });
          return;
        }
      }

      // 4. Hit element to drag (multi-selection moves together via transform; single element via DragQueue).
      const hit = hitSdkScene(content, world);
      if (hit && !hit.locked && !hit.connection) {
        const currentIds = selectedIds.get();
        if (currentIds.length > 1 && content.selectedElements?.[hit.id] && content.transformBox) {
          const tb = content.transformBox;
          dragMode.set({
            kind: 'transform',
            gesture: { kind: 'move', start: world, pivot: [tb[0] + tb[2] / 2, tb[1] + tb[3] / 2] },
            bounds: tb,
            ids: currentIds,
          });
          revision.set(revision.get() + 1);
          return;
        }
        const guard = canvasNodeTransformGuard(content.scene, hit);
        if (guard) {
          if (!content.selectedElements?.[hit.id]) {
            selectedIds.set([hit.id]);
            scheduleOnRN(applySelectionFromUi, [hit.id]);
          }
          dragQueue.set(startDrag(dragQueue.get(), guard));
          dragMode.set({ kind: 'drag', elementId: hit.id });
          revision.set(revision.get() + 1);
          return;
        }
      }

      // 5. Fallback: background pan.
      dragMode.set({ kind: 'pan' });
    },
    onUpdate: ({ x, y, changeX, changeY, translationX, translationY, velocityX, velocityY, pointerType, stylusData }) => {
      'worklet';
      if (pinch.get()) return;
      const mode = dragMode.get();
      if (!mode) return;
      const pose = camera.get();
      if (mode.kind === 'pan') {
        const next = boundCamera({ ...pose, x: pose.x + changeX, y: pose.y + changeY }, viewport.get());
        camera.set(next);
        scheduleOnRN(syncCameraToRuntime, next);
        return;
      }
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      if (mode.kind === 'pen') {
        const current = penDraft.get();
        if (current) {
          const pressure = resolvePenPressure(pointerType === PointerType.STYLUS, stylusData?.pressure, velocityX, velocityY, penStyleRef.get().pressure);
          const next = appendPenSample(current, world, false, pressure);
          if (next !== current) {
            penDraft.set(next);
            revision.set(revision.get() + 1);
          }
        }
      } else if (mode.kind === 'eraser') {
        const { content, ready } = frame.get();
        if (ready !== false) {
          const hit = hitSdkScene(content, world);
          const penIds = penIdsRef.get();
          if (hit && penIds[hit.id]) {
            const current = erasedIds.get();
            if (!current.includes(hit.id)) {
              erasedIds.set([...current, hit.id]);
              revision.set(revision.get() + 1);
            }
          }
        }
      } else if (mode.kind === 'crop') {
        const current = scene.get();
        if (current) {
          const preview = sampleCanvasImageCrop(current, mode.crop, world);
          cropPreview.set(preview?.offset ? preview : undefined);
          revision.set(revision.get() + 1);
        }
      } else if (mode.kind === 'connector-control') {
        const current = scene.get();
        if (current) {
          const preview = sampleCanvasConnectorControl(current, mode.control, world);
          connectorControlPreview.set(preview?.offset ? preview : undefined);
          revision.set(revision.get() + 1);
        }
      } else if (mode.kind === 'marquee') {
        marquee.set(selectionRect(mode.start, world));
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'drag') {
        dragQueue.set(updateDrag(dragQueue.get(), [translationX / pose.zoom, translationY / pose.zoom]));
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'transform') {
        const current = scene.get();
        const excluded: Record<string, true> = {};
        for (let i = 0; i < mode.ids.length; i += 1) excluded[mode.ids[i]] = true;
        const snap = enableSnap && current ? buildSceneSnap(current, excluded, gridSpacingRef.get()) : undefined;
        const solved = resolveSelectionTransform(mode.gesture, world, mode.bounds, pose.zoom, snap);
        affine.set(previewAffine(solved.matrix, solved.pivot));
        snapGuides.set(solved.guides);
        snapGuideSegments.set(solved.guideSegments);
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'connect') {
        const stepped = stepConnectPreview(scene.get(), mode.preview.source, world, pose.zoom);
        connecting.set(stepped.preview);
        dragMode.set({ kind: 'connect', preview: stepped.preview });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, stepped.update);
      } else if (mode.kind === 'reconnect') {
        const stepped = stepReconnectPreview(scene.get(), mode.preview, mode.connectorIndex, world, pose.zoom);
        reconnect.set(stepped.preview);
        dragMode.set({ ...mode, preview: stepped.preview });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, stepped.update);
      }
    },
    onDeactivate: ({ canceled, x, y, velocityX, velocityY, pointerType, stylusData }) => {
      'worklet';
      const mode = dragMode.get();
      if (!mode) return;
      dragMode.set(null);
      scheduleOnRN(notifyInteractionFromUi, false);
      const success = !canceled;
      if (mode.kind === 'pan') {
        if (success && inertiaRef.get() && !reducedMotionRef.get()) {
          const motion = beginCameraInertia(camera.get(), [velocityX, velocityY]);
          if (motion) cameraMotion.set({ kind: 'inertia', startedAt: -1, ...motion });
        }
      } else if (mode.kind === 'pen') {
        const current = penDraft.get();
        penDraft.set(null);
        if (success && current) {
          const pose = camera.get();
          const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const style = penStyleRef.get();
          const pressure = resolvePenPressure(pointerType === PointerType.STYLUS, stylusData?.pressure, velocityX, velocityY, style.pressure);
          const finalDraft = appendPenSample(current, world, true, pressure);
          scheduleOnRN(commitPenFromUi, finalDraft, style);
        }
      } else if (mode.kind === 'eraser') {
        const ids = erasedIds.get();
        erasedIds.set([]);
        if (success && ids.length > 0) scheduleOnRN(commitEraseFromUi, ids);
      } else if (mode.kind === 'crop') {
        const current = scene.get();
        cropPreview.set(undefined);
        if (success && current) {
          const pose = camera.get();
          const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const preview = sampleCanvasImageCrop(current, mode.crop, world);
          if (preview?.offset) {
            scheduleOnRN(commitCropFromUi, {
              id: mode.crop.id, elementGeneration: mode.crop.elementGeneration,
              base: mode.crop.stamp, gesture: mode.crop.gesture, world,
            });
          }
        }
      } else if (mode.kind === 'connector-control') {
        const current = scene.get();
        connectorControlPreview.set(undefined);
        if (success && current) {
          const pose = camera.get();
          const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const preview = sampleCanvasConnectorControl(current, mode.control, world);
          if (preview?.offset) {
            scheduleOnRN(commitConnectorControlFromUi, {
              id: mode.control.id, elementGeneration: mode.control.elementGeneration,
              base: mode.control.stamp, index: mode.control.handleIndex, world,
            });
          }
        }
      } else if (mode.kind === 'marquee') {
        const box = marquee.get();
        marquee.set(undefined);
        const current = scene.get();
        if (success && box && current) scheduleOnRN(applySelectionFromUi, collectMarqueeHits(current, box));
      } else if (mode.kind === 'drag') {
        dragQueue.set(finishDrag(dragQueue.get(), !success));
      } else if (mode.kind === 'transform') {
        const preview = affine.get();
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        if (success && preview) {
          scheduleOnRN(commitTransformFromUi, mode.ids, preview.matrix, [0, 0]);
        } else {
          affine.set(undefined);
        }
      } else if (mode.kind === 'connect') {
        connecting.set(undefined);
        if (success && mode.preview.valid && mode.preview.candidate) {
          scheduleOnRN(commitConnectFromUi, mode.preview.source.endpoint, mode.preview.candidate.endpoint);
        } else {
          scheduleOnRN(syncConnectionPreview, { status: 'idle' });
        }
      } else if (mode.kind === 'reconnect') {
        reconnect.set(null);
        if (success && mode.preview.valid && mode.preview.candidate) {
          scheduleOnRN(commitReconnectFromUi, mode.preview.connectorId, mode.preview.side, mode.preview.candidate);
        } else {
          scheduleOnRN(syncConnectionPreview, { status: 'idle' });
        }
      }
      revision.set(revision.get() + 1);
    },
    onFinalize: () => {
      'worklet';
      const mode = dragMode.get();
      if (!mode) return;
      dragMode.set(null);
      scheduleOnRN(notifyInteractionFromUi, false);
      if (mode.kind === 'pen') penDraft.set(null);
      else if (mode.kind === 'eraser') erasedIds.set([]);
      else if (mode.kind === 'crop') cropPreview.set(undefined);
      else if (mode.kind === 'connector-control') connectorControlPreview.set(undefined);
      else if (mode.kind === 'marquee') marquee.set(undefined);
      else if (mode.kind === 'drag') dragQueue.set(finishDrag(dragQueue.get(), true));
      else if (mode.kind === 'transform') {
        affine.set(undefined);
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
      } else if (mode.kind === 'connect') {
        connecting.set(undefined);
        scheduleOnRN(syncConnectionPreview, { status: 'idle' });
      } else if (mode.kind === 'reconnect') {
        reconnect.set(null);
        scheduleOnRN(syncConnectionPreview, { status: 'idle' });
      }
      revision.set(revision.get() + 1);
    },
  });

  const zoom = usePinchGesture({
    onActivate: ({ focalX, focalY }) => {
      'worklet';
      lastTap.set(null);
      if (editingActive.get()) {
        scheduleOnRN(requestCameraNavWhileEditing, 'pinch');
        return;
      }
      stopCameraMotion();
      pinch.set({ focus: [focalX, focalY], scale: 1 });
      scheduleOnRN(notifyInteractionFromUi, true);
    },
    onUpdate: ({ focalX, focalY, scale }) => {
      'worklet';
      if (editingActive.get()) {
        scheduleOnRN(requestCameraNavWhileEditing, 'pinch');
        return;
      }
      if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(focalX) || !Number.isFinite(focalY)) return;
      const focus: Point = [focalX, focalY];
      const previous = pinch.get();
      if (!previous) {
        stopCameraMotion();
        scheduleOnRN(notifyInteractionFromUi, true);
      }
      const next = cameraPinch(camera.get(), previous?.focus ?? focus, focus, scale / (previous?.scale ?? 1), viewport.get());
      camera.set(next);
      pinch.set({ focus, scale });
      scheduleOnRN(syncCameraToRuntime, next);
    },
    onFinalize: () => {
      'worklet';
      if (!pinch.get()) return;
      pinch.set(null);
      scheduleOnRN(notifyInteractionFromUi, false);
    },
  });

  const tap = useTapGesture({
    maxDeltaX: 28,
    maxDeltaY: 28,
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || pinch.get()) return;
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) return;
      const node = hitSdkScene(content, [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
      if (editingActive.get()) {
        lastTap.set(null);
        scheduleOnRN(commitEditFromUi);
        scheduleOnRN(applySelectionFromUi, node ? [node.id] : []);
        return;
      }
      const tool = activeTool.get();
      if (tool === 'pen') { lastTap.set(null); return; }
      if (tool === 'eraser') {
        lastTap.set(null);
        if (node && penIdsRef.get()[node.id]) scheduleOnRN(commitEraseFromUi, [node.id]);
        return;
      }
      if (node && multiSelectRef.get()) {
        lastTap.set(null);
        scheduleOnRN(toggleSelectionFromUi, node.id);
        return;
      }
      if (node && !node.locked && (node.textEditable || node.connection)) {
        const now = Date.now();
        if (isDoubleTapHit(lastTap.get(), node.id, x, y, now)) {
          lastTap.set(null);
          scheduleOnRN(applySelectionFromUi, [node.id]);
          if (node.connection) scheduleOnRN(notifyConnectorDoubleTapFromUi, node.id);
          else scheduleOnRN(beginEditFromUi, node.id);
          return;
        }
        lastTap.set({ id: node.id, x, y, at: now });
      } else {
        lastTap.set(null);
      }
      scheduleOnRN(applySelectionFromUi, node ? [node.id] : []);
    },
  });

  const navigation = useSimultaneousGestures(pan, zoom);
  const gesture = useCompetingGestures(navigation, tap);

  const handleQualityChange = useCallback((next: Parameters<NonNullable<GraphiteCanvasProps['onQualityChange']>>[0]) => {
    runtime.setQuality(next);
    onQualityChange?.(next);
  }, [onQualityChange, runtime]);

  const handleExportRecovery = useCallback(() => {
    if (onExportDocument) onExportDocument();
    else onExportRecovery?.(engine.save());
  }, [engine, onExportDocument, onExportRecovery]);

  const resolvedImageDemand = useMemo(
    () => mergeCanvasImageDemand(imagesEnabled, adaptiveImages, imageDemand, requestViewportImages),
    [adaptiveImages, imageDemand, imagesEnabled, requestViewportImages],
  );

  return (
    <CanvasSurface
      {...surface}
      frame={frame}
      gesture={gesture}
      onLayout={onLayout}
      onFault={onFault}
      imageDemand={resolvedImageDemand}
      resourceLedger={runtime.resourceLedger}
      onQualityChange={handleQualityChange}
      onAccessDocument={onAccessDocument}
      onExportDocument={onExportDocument || onExportRecovery ? handleExportRecovery : undefined}
    >
      {children}
      <CanvasViewOverlays
        engine={engine}
        runtime={runtime}
        editingSnap={editingSnap}
        selectionSnap={selectionSnap}
        enableInPlaceEditing={enableInPlaceEditing}
        borderlessInPlace={allowMultilineInPlace}
        showSemantics={showSemantics}
        inPlaceActionsRef={inPlaceActionsRef}
        suppressBuiltInFallback={Boolean(onTextEditFallback)}
        onFallback={handleInPlaceFallback}
        onSemanticEdit={beginEditFromUi}
      />
    </CanvasSurface>
  );
}
