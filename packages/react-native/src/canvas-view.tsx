import {
  boundCamera, centerCameraAt, screenToWorld,
  type CameraCenter, type CameraConstraints, type CameraPose, type CanvasEngine, type ConnectorControlCommand,
  type ConnectorControlPreview, type ImageCropCommand, type ImageCropPreview, type Matrix2D,
  type PenDraft, type Point, type Rect, type SceneStamp, type ShapeContour, type SnapGuideSegment,
  type SnapOptions, type TransformCommand,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, type LayoutChangeEvent } from 'react-native';
import {
  useAnimatedReaction, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { projectGrid } from './canvas-background.js';
import {
  EMPTY_GESTURE_MODIFIERS, isSelectionLocked, resolveContextMenuEvent, resolveParentGroupBounds,
  type CanvasContextMenuEvent, type CanvasExternalDropEvent, type CanvasGestureModifiers,
  type CanvasSnapFeedbackKind,
} from './canvas-gesture-helpers.js';
import type { CanvasCursorKind, CanvasHoverFeedback } from './canvas-hover-cursor.js';
import { CanvasProvider, useCanvasContext, useOptionalCanvasContext } from './canvas-provider.js';
import type { CanvasRuntimeTool } from './canvas-runtime.js';
import {
  applyConnectionPreviewToRuntime, buildEngineGraphiteFrame, commitConnectorControlEdit,
  commitDragCommand, commitImageCropEdit, commitReconnectEdit, emptyResetFrame,
  resolveInPlaceEditorAppearance, sceneStampReached, stepConnectPreview, stepReconnectPreview,
  type CanvasDragMode, type CanvasPortsVisibility, type ConnectionPreviewUpdate,
  type LastTapState, type PendingDragDelivery,
} from './canvas-view-edit-tools.js';
import { useCanvasViewGestures } from './canvas-view-gestures.js';
import {
  computeEdgeAutoPanDelta, cornerRadiusKnobPosition, type CanvasConnectBlankSource,
  type CanvasCornerRadiusInfo, type CanvasMarqueeMode, type CanvasParametricHandleDescriptor,
  type CanvasPenStrokeMeta, type CanvasTransformPreview,
} from './canvas-view-special-handles.js';
import {
  commitPathContoursToEngine, type PathEditFrameState, type PathVertexAddress,
} from './sdk-path-edit.js';
import {
  CanvasSurface, CanvasViewOverlays, mergeCanvasImageDemand, useCanvasRuntimeSnapshots,
  type CanvasSurfaceDropPayload, type CanvasViewFrameProps, type CanvasViewSurfaceProps,
} from './canvas-view-surface.js';
import {
  collectPenElementIds, commitErasePenIds, commitPenDraft, commitPixelErasePath,
  createCameraTransitionMotion, DEFAULT_PEN_STYLE, stepCameraMotion,
  type CanvasCameraMotion, type CanvasPenStyle,
} from './canvas-view-tools.js';
import type { CanvasEraserMode, CanvasRulerState } from './canvas-straightedge.js';
import type { CanvasGraphiteFrame, GraphiteCanvasProps } from './graphite-canvas.js';
import type { InPlaceEditorActions, InPlaceFallbackDescriptor } from './native-inplace-editor.js';
import { emptyCanvasScene } from './scene-delta.js';
import {
  consumeDelivery, emptyDragQueue, nextDragCommand, updateDrag, type DragQueue,
} from './sdk-drag.js';
import { resolveCanvasGroupScope, type CanvasGroupPath } from './sdk-group-editing.js';
import type { ConnectPreview, ReconnectPreview } from './sdk-reconnect.js';
import type {
  CanvasElementHandleMode, CanvasSceneOptions, CanvasSelectionStyle,
} from './sdk-scene.js';
import { selectionRect, type SelectionAffine, type SnapGuides } from './sdk-selection-transform.js';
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
  readonly snapOptions?: SnapOptions;
  readonly cameraConstraints?: Partial<CameraConstraints>;
  readonly enableInertia?: boolean;
  readonly animateCamera?: boolean;
  readonly multiSelectMode?: boolean;
  readonly penStyle?: CanvasPenStyle;
  readonly stylusOnlyDraw?: boolean;
  readonly eraserMode?: CanvasEraserMode;
  readonly eraserRadius?: number;
  readonly rulerState?: CanvasRulerState | null;
  readonly onRulerChange?: (next: CanvasRulerState) => void;
  readonly onSnapFeedback?: (kind: CanvasSnapFeedbackKind) => void;
  readonly onInPlaceSelectionChange?: (selection: { readonly elementId: string; readonly start: number; readonly end: number } | null) => void;
  readonly cropElementId?: string | null;
  readonly enableConnectorControls?: boolean;
  readonly showPorts?: CanvasPortsVisibility;
  readonly selectionStyle?: CanvasSelectionStyle;
  readonly showRotationHandle?: boolean;
  readonly constrainProportions?: boolean;
  readonly marqueeMode?: CanvasMarqueeMode;
  readonly elementHandleModes?: Readonly<Record<string, CanvasElementHandleMode>>;
  readonly cornerRadiusInfo?: CanvasCornerRadiusInfo | null;
  readonly parametricHandles?: readonly CanvasParametricHandleDescriptor[];
  readonly pathEditElementId?: string | null;
  readonly showSemantics?: boolean;
  readonly onSelectionChange?: (elementId: string | undefined) => void;
  readonly onConnectorDoubleTap?: (connectorId: string) => void;
  readonly onTransformPreview?: (preview: CanvasTransformPreview | null) => void;
  readonly onCornerRadiusChange?: (elementId: string, nextRadius: number) => void;
  readonly onParametricHandlePreview?: (id: string, worldPoint: Point, elementLocalPoint: Point) => void;
  readonly onParametricHandleCommit?: (id: string, worldPoint: Point, elementLocalPoint: Point) => void;
  readonly onPathEditExit?: () => void;
  readonly onPathVertexChange?: (elementId: string, contours: readonly ShapeContour[], commit: boolean) => void;
  readonly onTextBoxScaleCommit?: (elementId: string, scale: number) => void;
  readonly onConnectToBlank?: (source: CanvasConnectBlankSource, worldPoint: Point, screenPoint: Point) => void;
  readonly onPortTap?: (source: CanvasConnectBlankSource) => void;
  readonly onContextMenu?: (event: CanvasContextMenuEvent) => void;
  readonly onElementDoubleTap?: (elementId: string) => void;
  readonly onExternalDrop?: (event: CanvasExternalDropEvent) => void;
  readonly gestureModifiers?: CanvasGestureModifiers;
  readonly onOptionDragDuplicate?: (selectedIds: readonly string[], deltaWorld: Point) => void;
  readonly onPenStrokeCommitted?: (elementId: string, points: readonly Point[], meta: CanvasPenStrokeMeta) => void;
  readonly onCursorChange?: (cursor: CanvasCursorKind) => void;
  readonly renderCustomHoverCursor?: boolean;
  readonly onInteractionChange?: (active: boolean) => void;
  readonly onTextEditFallback?: (elementId: string, reason: string) => void;
  readonly onImageStatusChange?: (status: CanvasImageStatus) => void;
  readonly onExportRecovery?: (serializedDocument: string) => void;
}

export type {
  CanvasConnectBlankSource, CanvasContextMenuEvent, CanvasCornerRadiusInfo, CanvasCursorKind,
  CanvasElementHandleMode, CanvasEraserMode, CanvasExternalDropEvent, CanvasGestureModifiers,
  CanvasHoverFeedback, CanvasMarqueeMode, CanvasParametricHandleDescriptor, CanvasPenStrokeMeta,
  CanvasPortsVisibility, CanvasRulerState, CanvasSelectionStyle, CanvasSnapFeedbackKind,
  CanvasTransformPreview,
};
export type CanvasViewProps = CanvasViewEngineProps | CanvasViewFrameProps;

const engineIds = new WeakMap<CanvasEngine, number>();
let nextEngineId = 0;

const defaultCamera: CameraPose = { x: 0, y: 0, zoom: 1 };
const emptyHandleModes: Readonly<Record<string, CanvasElementHandleMode>> = {};
const emptyParametricHandles: readonly CanvasParametricHandleDescriptor[] = Object.freeze([]);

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
  snapOptions,
  cameraConstraints,
  enableInertia = true,
  animateCamera = true,
  multiSelectMode = false,
  penStyle = DEFAULT_PEN_STYLE,
  stylusOnlyDraw = false,
  eraserMode = 'object',
  eraserRadius = 14,
  rulerState = null,
  onRulerChange,
  onSnapFeedback,
  onInPlaceSelectionChange,
  cropElementId = null,
  enableConnectorControls = true,
  showPorts = 'connect-only',
  selectionStyle = 'classic',
  showRotationHandle,
  constrainProportions = false,
  marqueeMode,
  elementHandleModes = emptyHandleModes,
  cornerRadiusInfo = null,
  parametricHandles = emptyParametricHandles,
  pathEditElementId = null,
  showSemantics = false,
  onSelectionChange,
  onConnectorDoubleTap,
  onTransformPreview,
  onCornerRadiusChange,
  onParametricHandlePreview,
  onParametricHandleCommit,
  onPathEditExit,
  onPathVertexChange,
  onTextBoxScaleCommit,
  onConnectToBlank,
  onPortTap,
  onContextMenu,
  onElementDoubleTap,
  onExternalDrop,
  gestureModifiers,
  onOptionDragDuplicate,
  onPenStrokeCommitted,
  onCursorChange,
  renderCustomHoverCursor,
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

  const resolvedShowRotationHandle = showRotationHandle ?? (selectionStyle !== 'freeform');
  const resolvedMarqueeMode: CanvasMarqueeMode = marqueeMode ?? (selectionStyle === 'freeform' ? 'intersect' : 'contain');
  const resolvedCustomHoverCursor = renderCustomHoverCursor ?? (Platform.OS === 'ios');

  const viewport = useSharedValue<Point>(runtime.getViewport().viewport);
  const cameraConstraintsRef = useSharedValue<Partial<CameraConstraints> | undefined>(cameraConstraints);
  const snapOptionsRef = useSharedValue<SnapOptions | undefined>(snapOptions);
  const gestureModifiersRef = useSharedValue<CanvasGestureModifiers>(gestureModifiers ?? EMPTY_GESTURE_MODIFIERS);
  const camera = useSharedValue<CameraPose>(boundCamera(runtime.getCamera() ?? initialCamera, viewport.get(), cameraConstraints));
  const selectedIds = useSharedValue<readonly string[]>(selectionSnap.ids);
  const activeTool = useSharedValue<string>(toolSnap.activeTool);
  const editingActive = useSharedValue(editingSnap.active);
  const gridSpacingRef = useSharedValue<number | undefined>(undefined);
  const multiSelectRef = useSharedValue(multiSelectMode);
  const inertiaRef = useSharedValue(enableInertia);
  const reducedMotionRef = useSharedValue(prefersReducedMotion);
  const penStyleRef = useSharedValue<CanvasPenStyle>(penStyle);
  const penIdsRef = useSharedValue<Readonly<Record<string, true>>>(collectPenElementIds(engine));
  const stylusOnlyDrawRef = useSharedValue(stylusOnlyDraw);
  const eraserModeRef = useSharedValue<CanvasEraserMode>(eraserMode);
  const eraserRadiusRef = useSharedValue(eraserRadius);
  const rulerStateRef = useSharedValue<CanvasRulerState | null>(rulerState);
  const rulerLiveState = useSharedValue<CanvasRulerState | null>(null);
  const pixelEraserPath = useSharedValue<readonly Point[]>([]);
  const pixelEraserCursor = useSharedValue<{ readonly center: Point; readonly radius: number } | undefined>(undefined);
  const cropElementIdRef = useSharedValue<string | null>(cropElementId);
  const enableConnectorControlsRef = useSharedValue(enableConnectorControls);
  const showPortsRef = useSharedValue<CanvasPortsVisibility>(showPorts);
  const selectionStyleRef = useSharedValue<CanvasSelectionStyle>(selectionStyle);
  const showRotationHandleRef = useSharedValue(resolvedShowRotationHandle);
  const constrainProportionsRef = useSharedValue(constrainProportions);
  const marqueeModeRef = useSharedValue<CanvasMarqueeMode>(resolvedMarqueeMode);
  const elementHandleModesRef = useSharedValue<Readonly<Record<string, CanvasElementHandleMode>>>(elementHandleModes);
  const cornerRadiusInfoRef = useSharedValue<CanvasCornerRadiusInfo | null>(cornerRadiusInfo);
  const cornerRadiusPreview = useSharedValue<number | null>(null);
  const parametricHandlesRef = useSharedValue<readonly CanvasParametricHandleDescriptor[]>(parametricHandles);
  const pathEditElementIdRef = useSharedValue<string | null>(pathEditElementId);
  const selectedPathVertex = useSharedValue<PathVertexAddress | null>(null);
  const pathEditPreview = useSharedValue<readonly ShapeContour[] | null>(null);
  const lassoPoints = useSharedValue<readonly Point[] | undefined>(undefined);
  const hoverFeedback = useSharedValue<CanvasHoverFeedback | undefined>(undefined);
  const renderCustomHoverCursorRef = useSharedValue(resolvedCustomHoverCursor);
  const groupPath = useSharedValue<CanvasGroupPath | null>(null);
  const activePointerScreen = useSharedValue<Point | null>(null);
  const dragAutoPanOffset = useSharedValue<Point>([0, 0]);
  const lastDragTranslation = useSharedValue<Point>([0, 0]);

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

  useEffect(() => { activeTool.set(toolSnap.activeTool); }, [activeTool, toolSnap.activeTool]);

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
    stylusOnlyDrawRef.set(stylusOnlyDraw);
    eraserModeRef.set(eraserMode);
    eraserRadiusRef.set(Math.max(4, Number.isFinite(eraserRadius) ? eraserRadius : 14));
    rulerStateRef.set(rulerState ?? null);
    constrainProportionsRef.set(constrainProportions);
    marqueeModeRef.set(resolvedMarqueeMode);
    snapOptionsRef.set(snapOptions);
    revision.set(revision.get() + 1);
  }, [
    constrainProportions, constrainProportionsRef, enableInertia, eraserMode, eraserModeRef,
    eraserRadius, eraserRadiusRef, inertiaRef, marqueeModeRef, multiSelectMode, multiSelectRef,
    penStyle, penStyleRef, prefersReducedMotion, reducedMotionRef, resolvedMarqueeMode, revision,
    rulerState, rulerStateRef, snapOptions, snapOptionsRef, stylusOnlyDraw, stylusOnlyDrawRef,
  ]);

  useEffect(() => {
    cameraConstraintsRef.set(cameraConstraints);
    runtime.setCameraConstraints(cameraConstraints);
    const bounded = boundCamera(camera.get(), viewport.get(), cameraConstraints);
    const cur = camera.get();
    if (bounded.x !== cur.x || bounded.y !== cur.y || bounded.zoom !== cur.zoom) {
      camera.set(bounded);
    }
  }, [camera, cameraConstraints, cameraConstraintsRef, runtime, viewport]);

  useEffect(() => {
    if (gestureModifiers !== undefined) {
      gestureModifiersRef.set(gestureModifiers);
      return;
    }
    const target = globalThis as {
      readonly addEventListener?: (type: string, fn: (e: unknown) => void) => void;
      readonly removeEventListener?: (type: string, fn: (e: unknown) => void) => void;
    };
    if (typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') return;
    let spaceDown = false;
    const syncEvent = (event: unknown, isDown: boolean) => {
      const e = event as {
        readonly key?: string; readonly code?: string; readonly shiftKey?: boolean;
        readonly altKey?: boolean; readonly metaKey?: boolean;
        readonly target?: { readonly tagName?: string; readonly isContentEditable?: boolean };
      };
      const tag = e.target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      if (e.code === 'Space' || e.key === ' ') spaceDown = isDown;
      gestureModifiersRef.set({
        shift: Boolean(e.shiftKey),
        alt: Boolean(e.altKey),
        meta: Boolean(e.metaKey),
        space: spaceDown,
      });
    };
    const onDown = (event: unknown) => syncEvent(event, true);
    const onUp = (event: unknown) => syncEvent(event, false);
    const onBlur = () => { spaceDown = false; gestureModifiersRef.set(EMPTY_GESTURE_MODIFIERS); };
    target.addEventListener('keydown', onDown);
    target.addEventListener('keyup', onUp);
    target.addEventListener('blur', onBlur);
    return () => {
      target.removeEventListener?.('keydown', onDown);
      target.removeEventListener?.('keyup', onUp);
      target.removeEventListener?.('blur', onBlur);
    };
  }, [gestureModifiers, gestureModifiersRef]);

  useEffect(() => {
    showPortsRef.set(showPorts);
    selectionStyleRef.set(selectionStyle);
    showRotationHandleRef.set(resolvedShowRotationHandle);
    elementHandleModesRef.set(elementHandleModes);
    cornerRadiusInfoRef.set(cornerRadiusInfo ?? null);
    parametricHandlesRef.set(parametricHandles);
    renderCustomHoverCursorRef.set(resolvedCustomHoverCursor);
    revision.set(revision.get() + 1);
  }, [
    cornerRadiusInfo, cornerRadiusInfoRef, elementHandleModes, elementHandleModesRef,
    parametricHandles, parametricHandlesRef,
    renderCustomHoverCursorRef, resolvedCustomHoverCursor, resolvedShowRotationHandle, revision,
    selectionStyle, selectionStyleRef, showPorts, showPortsRef, showRotationHandleRef,
  ]);

  useEffect(() => {
    pathEditElementIdRef.set(pathEditElementId ?? null);
    selectedPathVertex.set(null);
    pathEditPreview.set(null);
    revision.set(revision.get() + 1);
  }, [pathEditElementId, pathEditElementIdRef, pathEditPreview, revision, selectedPathVertex]);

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
      cameraMotion.set(createCameraTransitionMotion(cur, next, [w, h]));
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
    try { runtime.setCamera(pose, { fromGesture: true }); }
    finally { gestureSyncingRef.current = false; }
  }, [runtime]);

  const callbackRefs = useRef({
    onInteractionChange, onImageStatusChange, onConnectorDoubleTap, onElementDoubleTap,
    onPortTap, onContextMenu, onExternalDrop, onOptionDragDuplicate,
    onTransformPreview, onCornerRadiusChange, onParametricHandlePreview, onParametricHandleCommit,
    onPathEditExit, onPathVertexChange, onTextBoxScaleCommit, onConnectToBlank,
    onPenStrokeCommitted, onCursorChange, onTextEditFallback, onRulerChange, onSnapFeedback,
  });
  const activeInteractionsRef = useRef(0);
  useEffect(() => {
    callbackRefs.current = {
      onInteractionChange, onImageStatusChange, onConnectorDoubleTap, onElementDoubleTap,
      onPortTap, onContextMenu, onExternalDrop, onOptionDragDuplicate,
      onTransformPreview, onCornerRadiusChange, onParametricHandlePreview, onParametricHandleCommit,
      onPathEditExit, onPathVertexChange, onTextBoxScaleCommit, onConnectToBlank,
      onPenStrokeCommitted, onCursorChange, onTextEditFallback, onRulerChange, onSnapFeedback,
    };
  }, [
    onConnectToBlank, onConnectorDoubleTap, onContextMenu, onCornerRadiusChange, onCursorChange,
    onElementDoubleTap, onExternalDrop, onImageStatusChange, onInteractionChange,
    onOptionDragDuplicate, onParametricHandleCommit, onParametricHandlePreview, onPathEditExit,
    onPathVertexChange, onPenStrokeCommitted, onPortTap, onRulerChange, onSnapFeedback,
    onTextBoxScaleCommit, onTextEditFallback, onTransformPreview,
  ]);
  useEffect(() => { callbackRefs.current.onImageStatusChange?.(imageStatus); }, [imageStatus]);

  const notifyInteractionFromUi = useCallback((active: boolean) => {
    const prev = activeInteractionsRef.current;
    const next = active ? prev + 1 : Math.max(0, prev - 1);
    activeInteractionsRef.current = next;
    if ((prev > 0) !== (next > 0)) callbackRefs.current.onInteractionChange?.(next > 0);
  }, []);

  const notifyConnectorDoubleTapFromUi = useCallback((id: string) => { callbackRefs.current.onConnectorDoubleTap?.(id); }, []);
  const notifyElementDoubleTapFromUi = useCallback((id: string) => { callbackRefs.current.onElementDoubleTap?.(id); }, []);
  const notifyPortTapFromUi = useCallback((source: CanvasConnectBlankSource) => { callbackRefs.current.onPortTap?.(source); }, []);
  const notifyContextMenuFromUi = useCallback((event: CanvasContextMenuEvent) => { callbackRefs.current.onContextMenu?.(event); }, []);
  const notifyOptionDragDuplicateFromUi = useCallback((ids: readonly string[], deltaWorld: Point) => {
    callbackRefs.current.onOptionDragDuplicate?.(ids, deltaWorld);
  }, []);
  const notifyTransformPreviewFromUi = useCallback((preview: CanvasTransformPreview | null) => {
    callbackRefs.current.onTransformPreview?.(preview);
  }, []);
  const notifyCornerRadiusChangeFromUi = useCallback((id: string, nextRadius: number) => {
    callbackRefs.current.onCornerRadiusChange?.(id, nextRadius);
  }, []);
  const notifyParametricHandlePreviewFromUi = useCallback((id: string, worldPoint: Point, elementLocalPoint: Point) => {
    callbackRefs.current.onParametricHandlePreview?.(id, worldPoint, elementLocalPoint);
  }, []);
  const notifyParametricHandleCommitFromUi = useCallback((id: string, worldPoint: Point, elementLocalPoint: Point) => {
    callbackRefs.current.onParametricHandleCommit?.(id, worldPoint, elementLocalPoint);
  }, []);
  const notifyPathEditExitFromUi = useCallback(() => {
    callbackRefs.current.onPathEditExit?.();
  }, []);
  const notifyPathVertexChangeFromUi = useCallback(
    (elementId: string, contours: readonly ShapeContour[], commit: boolean) => {
      if (callbackRefs.current.onPathVertexChange) {
        callbackRefs.current.onPathVertexChange(elementId, contours, commit);
      } else if (commit) {
        commitPathContoursToEngine(engine, elementId, contours);
      }
    },
    [engine],
  );
  const notifyTextBoxScaleCommitFromUi = useCallback((id: string, scale: number) => {
    callbackRefs.current.onTextBoxScaleCommit?.(id, scale);
  }, []);
  const notifyConnectToBlankFromUi = useCallback(
    (source: CanvasConnectBlankSource, worldPoint: Point, screenPoint: Point) => {
      callbackRefs.current.onConnectToBlank?.(source, worldPoint, screenPoint);
    },
    [],
  );
  const notifyCursorChangeFromUi = useCallback((cursor: CanvasCursorKind) => {
    callbackRefs.current.onCursorChange?.(cursor);
  }, []);

  const requestCameraNavWhileEditing = useCallback((kind: 'pan' | 'pinch') => runtime.inPlaceHost.requestNavigation(kind), [runtime]);
  const applySelectionFromUi = useCallback((ids: readonly string[]) => runtime.select(ids), [runtime]);
  const toggleSelectionFromUi = useCallback((id: string) => runtime.toggleSelect(id), [runtime]);
  const commitPenFromUi = useCallback((draft: PenDraft, style: CanvasPenStyle, held: boolean) => {
    const id = commitPenDraft(engine, draft, style);
    if (id) callbackRefs.current.onPenStrokeCommitted?.(id, draft.points, { held, origin: draft.origin });
  }, [engine]);
  const commitEraseFromUi = useCallback((ids: readonly string[]) => { commitErasePenIds(engine, ids); }, [engine]);
  const commitPixelEraseFromUi = useCallback((worldPath: readonly Point[], radiusWorld: number) => {
    commitPixelErasePath(engine, worldPath, radiusWorld);
  }, [engine]);
  const notifyRulerChangeFromUi = useCallback((next: CanvasRulerState) => {
    callbackRefs.current.onRulerChange?.(next);
  }, []);
  const notifySnapFeedbackFromUi = useCallback((kind: CanvasSnapFeedbackKind) => {
    callbackRefs.current.onSnapFeedback?.(kind);
  }, []);
  const syncConnectionPreview = useCallback((next: ConnectionPreviewUpdate) => applyConnectionPreviewToRuntime(runtime, next), [runtime]);

  useFrameCallback((info) => {
    'worklet';
    const motion = cameraMotion.get();
    if (motion) {
      const active = motion.startedAt < 0 ? { ...motion, startedAt: info.timestamp } : motion;
      if (motion.startedAt < 0) cameraMotion.set(active);
      const { pose, done } = stepCameraMotion(active, info.timestamp, viewport.get(), cameraConstraintsRef.get());
      camera.set(pose);
      if (done) {
        cameraMotion.set(null);
        if (active.kind === 'inertia') scheduleOnRN(syncCameraToRuntime, pose);
      }
      return;
    }
    if (reducedMotionRef.get()) return;
    const ptr = activePointerScreen.get();
    const mode = dragMode.get();
    if (!ptr || !mode) return;
    if (mode.kind !== 'drag' && mode.kind !== 'marquee' && mode.kind !== 'connect' && mode.kind !== 'reconnect') return;
    const vp = viewport.get();
    const [camDx, camDy] = computeEdgeAutoPanDelta(ptr, vp, info.timeSincePreviousFrame ?? 16);
    if (camDx === 0 && camDy === 0) return;
    const prevPose = camera.get();
    const nextPose = boundCamera(
      { ...prevPose, x: prevPose.x + camDx, y: prevPose.y + camDy }, vp, cameraConstraintsRef.get(),
    );
    const actualDx = nextPose.x - prevPose.x;
    const actualDy = nextPose.y - prevPose.y;
    if (actualDx === 0 && actualDy === 0) return;
    camera.set(nextPose);
    scheduleOnRN(syncCameraToRuntime, nextPose);
    const world: Point = [(ptr[0] - nextPose.x) / nextPose.zoom, (ptr[1] - nextPose.y) / nextPose.zoom];
    if (mode.kind === 'drag') {
      const prevOff = dragAutoPanOffset.get();
      const nextOff: Point = [prevOff[0] - actualDx / nextPose.zoom, prevOff[1] - actualDy / nextPose.zoom];
      dragAutoPanOffset.set(nextOff);
      const lastT = lastDragTranslation.get();
      dragQueue.set(updateDrag(dragQueue.get(), [lastT[0] + nextOff[0], lastT[1] + nextOff[1]]));
      if (mode.origin) {
        scheduleOnRN(notifyTransformPreviewFromUi, {
          kind: 'drag',
          x: Math.round(mode.origin[0] + lastT[0] + nextOff[0]),
          y: Math.round(mode.origin[1] + lastT[1] + nextOff[1]),
        });
      }
    } else if (mode.kind === 'marquee') {
      marquee.set(selectionRect(mode.start, world));
    } else if (mode.kind === 'connect') {
      const stepped = stepConnectPreview(scene.get(), mode.preview.source, world, nextPose.zoom);
      connecting.set(stepped.preview);
      dragMode.set({ kind: 'connect', preview: stepped.preview });
      scheduleOnRN(syncConnectionPreview, stepped.update);
    } else if (mode.kind === 'reconnect') {
      const stepped = stepReconnectPreview(scene.get(), mode.preview, mode.connectorIndex, world, nextPose.zoom);
      reconnect.set(stepped.preview);
      dragMode.set({ ...mode, preview: stepped.preview });
      scheduleOnRN(syncConnectionPreview, stepped.update);
    }
    revision.set(revision.get() + 1);
  });

  const inPlaceActionsRef = useRef<InPlaceEditorActions>(null);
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
    if (result.ok && result.mode === 'screen-fallback' && callbackRefs.current.onTextEditFallback) {
      runtime.cancelTextEdit(result.session);
      callbackRefs.current.onTextEditFallback(elementId, result.reason);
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
    if (!callbackRefs.current.onTextEditFallback) return;
    const elementId = fallback.recoverableDraft.identity.elementId;
    runtime.cancelTextEdit(fallback.session);
    callbackRefs.current.onTextEditFallback(elementId, fallback.reason);
  }, [runtime]);

  const commitDragFromUi = useCallback((command: TransformCommand) => {
    pendingDragDelivery.set(commitDragCommand(engine, command));
    revision.set(revision.get() + 1);
  }, [engine, pendingDragDelivery, revision]);

  const commitTransformFromUi = useCallback((ids: readonly string[], matrix: Matrix2D, pivot: Point) => {
    const commit = engine.transaction('Transform selection', (tx) => tx.transformSelection(ids, matrix, pivot));
    if (commit) pendingTransformStamp.set(engine.scene.stamp);
    else affine.set(undefined);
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

  const frame = useDerivedValue<CanvasGraphiteFrame>(() => {
    const pose = camera.get();
    const ids = selectedIds.get();
    const singleId = ids.length === 1 ? ids[0] : null;
    const handleMode: CanvasElementHandleMode | undefined = singleId
      ? elementHandleModesRef.get()[singleId]
      : undefined;
    const currentScene = scene.get();
    const activeScene = currentScene ?? bootstrap;
    const locked = isSelectionLocked(activeScene, ids);
    const activeScope = resolveCanvasGroupScope(activeScene, groupPath.get());
    const parentGroupBounds = resolveParentGroupBounds(activeScene, activeScope);
    const editPathId = pathEditElementIdRef.get();
    let freeformPathEdit: PathEditFrameState | undefined;
    if (editPathId) {
      for (let i = 0; i < activeScene.nodes.length; i += 1) {
        const node = activeScene.nodes[i];
        if (node.id === editPathId && !node.locked && node.shape && node.shape.contours.length > 0) {
          freeformPathEdit = {
            elementId: editPathId,
            index: i,
            contours: pathEditPreview.get() ?? node.shape.contours,
            selectedVertex: selectedPathVertex.get(),
          };
          break;
        }
      }
    }
    const built = buildEngineGraphiteFrame({
      pose,
      current: currentScene,
      bootstrap,
      ids,
      viewport: viewport.get(),
      dragQueue: dragQueue.get(),
      mode: dragMode.get(),
      activeTool: activeTool.get(),
      showPorts: showPortsRef.get(),
      selectionStyle: selectionStyleRef.get(),
      showRotationHandle: showRotationHandleRef.get(),
      selectionHandleMode: handleMode,
      selectionLocked: locked,
      parentGroupBounds,
      parametricHandles: parametricHandlesRef.get(),
      freeformPathEdit,
      lassoPoints: lassoPoints.get(),
      hoverFeedback: hoverFeedback.get(),
      renderCustomHoverCursor: renderCustomHoverCursorRef.get(),
      marquee: marquee.get(),
      affine: affine.get(),
      snapGuides: snapGuides.get(),
      snapGuideSegments: snapGuideSegments.get(),
      penDraft: penDraft.get(),
      penStyle: penStyleRef.get(),
      ruler: rulerLiveState.get() ?? rulerStateRef.get(),
      pixelEraserCursor: pixelEraserCursor.get(),
      cropElementId: cropElementIdRef.get(),
      cropPreview: cropPreview.get(),
      enableConnectorControls: enableConnectorControlsRef.get(),
      connectorControlPreview: connectorControlPreview.get(),
      reconnect: reconnect.get(),
      connecting: connecting.get(),
      revision: revision.get(),
      imageAtlas: imageAtlas.get(),
    });
    const crInfo = cornerRadiusInfoRef.get();
    if (!locked && handleMode === 'rounded-rect' && singleId && crInfo && crInfo.elementId === singleId && built.content.transformBox) {
      const liveRadius = cornerRadiusPreview.get() ?? crInfo.radius;
      return {
        ...built,
        content: {
          ...built.content,
          cornerRadiusKnob: cornerRadiusKnobPosition(built.content.transformBox, liveRadius, pose.zoom),
        },
      };
    }
    return built;
  });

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
        lassoPoints.set(undefined);
        hoverFeedback.set(undefined);
        groupPath.set(null);
        activePointerScreen.set(null);
        dragAutoPanOffset.set([0, 0]);
        lastDragTranslation.set([0, 0]);
        cornerRadiusPreview.set(null);
        selectedPathVertex.set(null);
        pathEditPreview.set(null);
        penDraft.set(null);
        erasedIds.set([]);
        rulerLiveState.set(null);
        pixelEraserPath.set([]);
        pixelEraserCursor.set(undefined);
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
          callbackRefs.current.onInteractionChange?.(false);
        }
        callbackRefs.current.onCursorChange?.('default');
        if (typeof frame.set === 'function') {
          (frame as SharedValue<CanvasGraphiteFrame>).set(emptyResetFrame(bootstrap));
        }
      });
    };
  }, [
    activePointerScreen, affine, bootstrap, cameraMotion, connecting, connectorControlPreview,
    cornerRadiusPreview, cropPreview, dragAutoPanOffset, dragMode, dragQueue, editingRetiringTo,
    erasedIds, frame, groupPath, hoverFeedback, lassoPoints, lastDragTranslation, lastTap, marquee,
    pathEditPreview, penDraft, pendingDragDelivery, pendingTransformStamp, pinch,
    pixelEraserCursor, pixelEraserPath, reconnect, rulerLiveState,
    selectedIds, selectedPathVertex, snapGuides, snapGuideSegments,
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

  const gesture = useCanvasViewGestures({
    enableSnap, scene, frame, viewport, camera, cameraConstraintsRef, snapOptionsRef,
    gestureModifiersRef, selectedIds, activeTool, editingActive,
    gridSpacingRef, multiSelectRef, inertiaRef, reducedMotionRef, penStyleRef, penIdsRef,
    stylusOnlyDrawRef, eraserModeRef, eraserRadiusRef, rulerStateRef, rulerLiveState,
    pixelEraserPath, pixelEraserCursor,
    cropElementIdRef, enableConnectorControlsRef, selectionStyleRef, showRotationHandleRef,
    constrainProportionsRef, marqueeModeRef, elementHandleModesRef, cornerRadiusInfoRef,
    cornerRadiusPreview, parametricHandlesRef, selectedPathVertex, pathEditPreview,
    lassoPoints, hoverFeedback, renderCustomHoverCursorRef, groupPath,
    activePointerScreen, dragAutoPanOffset, lastDragTranslation, dragQueue, dragMode, marquee,
    penDraft, erasedIds,
    cropPreview, connectorControlPreview, cameraMotion, affine, snapGuides, snapGuideSegments,
    connecting, reconnect, pinch, lastTap, revision, stopCameraMotion, syncCameraToRuntime,
    notifyInteractionFromUi, requestCameraNavWhileEditing, applySelectionFromUi,
    toggleSelectionFromUi, commitPenFromUi, commitEraseFromUi, commitPixelEraseFromUi,
    notifyRulerChangeFromUi, notifySnapFeedbackFromUi, beginEditFromUi, commitEditFromUi,
    commitTransformFromUi, commitConnectFromUi, commitCropFromUi, commitConnectorControlFromUi,
    commitReconnectFromUi, syncConnectionPreview, notifyConnectorDoubleTapFromUi,
    notifyElementDoubleTapFromUi, notifyPortTapFromUi, notifyContextMenuFromUi,
    notifyOptionDragDuplicateFromUi, notifyTransformPreviewFromUi, notifyCornerRadiusChangeFromUi,
    notifyParametricHandlePreviewFromUi, notifyParametricHandleCommitFromUi,
    notifyPathEditExitFromUi, notifyPathVertexChangeFromUi,
    notifyTextBoxScaleCommitFromUi, notifyConnectToBlankFromUi, notifyCursorChangeFromUi,
  });

  const handleSurfaceContextMenu = useCallback((screenPoint: Point) => {
    const current = frame.get();
    if (current.ready === false) return;
    const worldPoint = screenToWorld(current.camera, screenPoint);
    const activeScope = resolveCanvasGroupScope(current.content.scene, groupPath.get());
    const event = resolveContextMenuEvent(
      current.content, selectedIds.get(), screenPoint, worldPoint, 'right-click', activeScope,
    );
    callbackRefs.current.onContextMenu?.(event);
  }, [frame, groupPath, selectedIds]);

  const handleSurfaceExternalDrop = useCallback((payload: CanvasSurfaceDropPayload) => {
    const pose = camera.get();
    const worldPoint = screenToWorld(pose, payload.screenPoint);
    callbackRefs.current.onExternalDrop?.({
      screenPoint: payload.screenPoint,
      worldPoint,
      uris: payload.uris,
      ...(payload.text !== undefined ? { text: payload.text } : {}),
    });
  }, [camera]);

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
      backgroundGrid={surface.backgroundGrid ?? backgroundSnap.config}
      frame={frame}
      gesture={gesture}
      onLayout={onLayout}
      onSurfaceContextMenu={onContextMenu ? handleSurfaceContextMenu : undefined}
      onSurfaceExternalDrop={onExternalDrop ? handleSurfaceExternalDrop : undefined}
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
        onInPlaceSelectionChange={onInPlaceSelectionChange}
      />
    </CanvasSurface>
  );
}
