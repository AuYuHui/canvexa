import {
  boundCamera, cameraPinch, centerCameraAt, createSmartSnap,
  type CameraCenter, type CameraPose, type CanvasEngine, type CanvasSnap, type Matrix2D,
  type Point, type Rect, type SnapGuideSegment, type TransformCommand,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import {
  GestureDetector, useCompetingGestures, useManualGesture, usePanGesture,
  usePinchGesture, useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useAnimatedReaction, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { projectGrid } from './canvas-background.js';
import { CanvasProvider, useCanvasContext, useOptionalCanvasContext } from './canvas-provider.js';
import type { CanvasRuntimeTool } from './canvas-runtime.js';
import { CanvasSemantics } from './canvas-semantics.js';
import { GraphiteCanvas, type CanvasGraphiteFrame, type GraphiteCanvasProps } from './graphite-canvas.js';
import { NativeInPlaceTextEditor } from './native-inplace-editor.js';
import { emptyCanvasScene } from './scene-delta.js';
import {
  consumeDelivery, dragOffset, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
  type Delivery, type DragQueue,
} from './sdk-drag.js';
import {
  acceptsNewConnection, acceptsReconnect, closestHandle, nearestReconnectPort, previewCanvasConnection,
  type ConnectPreview, type ReconnectPreview,
} from './sdk-reconnect.js';
import {
  hitSdkScene, movedNodes, noMovedNodes, selectionLayout,
  type CanvasSceneOptions, type SdkScene,
} from './sdk-scene.js';
import {
  beginSelectionTransform, containsRect, previewAffine, resolveSelectionTransform, selectionRect,
  type SelectionAffine, type SelectionGesture, type SnapGuides,
} from './sdk-selection-transform.js';
import { useCanvasImages, type CanvasImageStatus, type UseCanvasImagesOptions } from './use-canvas-images.js';
import { useEngineSceneHandoff } from './use-engine-scene-handoff.js';

interface CanvasViewSurfaceProps extends Omit<GraphiteCanvasProps, 'frame' | 'onFault'> {
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly onFault?: GraphiteCanvasProps['onFault'];
}

export interface CanvasViewEngineProps extends CanvasViewSurfaceProps {
  readonly engine: CanvasEngine;
  readonly initialCamera?: CameraPose;
  readonly initialTool?: CanvasRuntimeTool;
  readonly sceneOptions?: Omit<CanvasSceneOptions, 'cache'>;
  readonly imageOptions?: UseCanvasImagesOptions;
  readonly enableInPlaceEditing?: boolean;
  readonly enableSnap?: boolean;
  readonly showSemantics?: boolean;
  readonly onSelectionChange?: (elementId: string | undefined) => void;
  readonly onImageStatusChange?: (status: CanvasImageStatus) => void;
  readonly onExportRecovery?: (serializedDocument: string) => void;
}

interface CanvasViewFrameProps extends CanvasViewSurfaceProps {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly gesture?: ReturnType<typeof useCompetingGestures> | ReturnType<typeof useManualGesture>;
}

export type CanvasViewProps = CanvasViewEngineProps | CanvasViewFrameProps;

const engineIds = new WeakMap<CanvasEngine, number>();
let nextEngineId = 0;

const defaultCamera: CameraPose = { x: 0, y: 0, zoom: 1 };
const ignoreFault: GraphiteCanvasProps['onFault'] = () => {};

type DragMode =
  | { readonly kind: 'pan' }
  | { readonly kind: 'marquee'; readonly start: Point }
  | { readonly kind: 'drag'; readonly elementId: string }
  | { readonly kind: 'transform'; readonly gesture: SelectionGesture; readonly bounds: Rect; readonly ids: readonly string[] }
  | { readonly kind: 'connect'; readonly preview: ConnectPreview }
  | { readonly kind: 'reconnect'; readonly preview: ReconnectPreview; readonly connectorIndex: number };

function buildSnap(scene: SdkScene, excluded: Readonly<Record<string, true>>, gridSpacing?: number): CanvasSnap {
  'worklet';
  const rects: Rect[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.snapTarget && !excluded[node.id] && node.worldBounds) rects.push(node.worldBounds);
  }
  return createSmartSnap(rects, gridSpacing);
}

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

function CanvasSurface({
  style, children, testID, gesture, onLayout, onFault = ignoreFault, ...graphite
}: CanvasViewFrameProps & { onLayout?: (event: LayoutChangeEvent) => void }) {
  const surface = <GraphiteCanvas {...graphite} onFault={onFault} />;
  const gestureTarget = <View collapsable={false} style={StyleSheet.absoluteFill}>{surface}</View>;
  const canvas = !gesture ? surface : <GestureDetector gesture={gesture}>{gestureTarget}</GestureDetector>;
  return (
    <View style={[styles.viewport, style]} testID={testID} onLayout={onLayout}>
      {canvas}
      {children}
    </View>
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
  enableSnap = true,
  showSemantics = false,
  onSelectionChange,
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
  const scene = useEngineSceneHandoff(engine, sceneOptions, onFault);
  const {
    atlas: imageAtlas, adaptive: adaptiveImages, enabled: imagesEnabled,
    requestViewportImages, status: imageStatus,
  } = useCanvasImages(engine, { adaptive: true, ledger: runtime.resourceLedger, ...imageOptions });
  const onImageStatusChangeRef = useRef(onImageStatusChange);
  useEffect(() => { onImageStatusChangeRef.current = onImageStatusChange; }, [onImageStatusChange]);
  useEffect(() => { onImageStatusChangeRef.current?.(imageStatus); }, [imageStatus]);

  const selectionSnap = useSyncExternalStore(
    useCallback((cb) => runtime.subscribeSelection(cb), [runtime]),
    useCallback(() => runtime.getSelection(), [runtime]),
  );
  const editingSnap = useSyncExternalStore(
    useCallback((cb) => runtime.subscribeEditing(cb), [runtime]),
    useCallback(() => runtime.getEditing(), [runtime]),
  );
  const toolSnap = useSyncExternalStore(
    useCallback((cb) => runtime.subscribeTool(cb), [runtime]),
    useCallback(() => runtime.getTool(), [runtime]),
  );
  const backgroundSnap = useSyncExternalStore(
    useCallback((cb) => runtime.subscribeBackground(cb), [runtime]),
    useCallback(() => runtime.getBackground(), [runtime]),
  );

  const viewport = useSharedValue<Point>(runtime.getViewport().viewport);
  const camera = useSharedValue<CameraPose>(boundCamera(runtime.getCamera() ?? initialCamera, viewport.get()));
  const selectedIds = useSharedValue<readonly string[]>(selectionSnap.ids);
  const activeTool = useSharedValue<string>(toolSnap.activeTool);
  const editingActive = useSharedValue(editingSnap.active);
  const gridSpacingRef = useSharedValue<number | undefined>(undefined);

  const dragQueue = useSharedValue<DragQueue>(emptyDragQueue);
  const dragMode = useSharedValue<DragMode | null>(null);
  const marquee = useSharedValue<Rect | undefined>(undefined);
  const affine = useSharedValue<SelectionAffine | undefined>(undefined);
  const snapGuides = useSharedValue<SnapGuides | undefined>(undefined);
  const snapGuideSegments = useSharedValue<readonly SnapGuideSegment[] | undefined>(undefined);
  const connecting = useSharedValue<ConnectPreview | undefined>(undefined);
  const reconnect = useSharedValue<ReconnectPreview | null>(null);
  const pinch = useSharedValue<{ readonly focus: Point; readonly scale: number } | null>(null);
  const revision = useSharedValue(0);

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
  }, [editingActive, editingSnap.active]);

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
    const next = runtime.getCamera();
    const cur = camera.get();
    if (cur.x !== next.x || cur.y !== next.y || cur.zoom !== next.zoom) camera.set(next);
  }), [camera, runtime]);

  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    viewport.set([width, height]);
    runtime.setViewport([width, height]);
  }, [runtime, viewport]);

  const syncCameraToRuntime = useCallback((pose: CameraPose) => {
    runtime.setCamera(pose, { fromGesture: true });
  }, [runtime]);

  const requestCameraNavWhileEditing = useCallback((kind: 'pan' | 'pinch') => {
    runtime.inPlaceHost.requestNavigation(kind);
  }, [runtime]);

  const applySelectionFromUi = useCallback((ids: readonly string[]) => {
    runtime.select(ids);
  }, [runtime]);

  const beginEditFromUi = useCallback((elementId: string) => {
    if (!enableInPlaceEditing) return;
    runtime.beginTextEdit(elementId);
  }, [enableInPlaceEditing, runtime]);

  const commitDragFromUi = useCallback((command: TransformCommand) => {
    const receipt = engine.commitTransform(command);
    const pub = engine.getPublication();
    const incorporated = pub.coverage.some(
      (entry) => entry.receipt.sequence === receipt.sequence && entry.disposition === 'incorporated',
    ) || receipt.status !== 'rejected';
    const delivery: Delivery = { receipt, incorporated };
    dragQueue.set(consumeDelivery(dragQueue.get(), delivery));
    revision.set(revision.get() + 1);
  }, [dragQueue, engine, revision]);

  const commitTransformFromUi = useCallback((ids: readonly string[], matrix: Matrix2D, pivot: Point) => {
    engine.transaction('Transform selection', (tx) => tx.transformSelection(ids, matrix, pivot));
  }, [engine]);

  const commitConnectFromUi = useCallback((source: ConnectPreview['source']['endpoint'], target: ConnectPreview['source']['endpoint']) => {
    engine.transaction('Connect ports', (tx) => tx.connect({ source, target }));
    runtime.clearConnectionState();
  }, [engine, runtime]);

  const commitReconnectFromUi = useCallback((connectorId: string, side: ReconnectPreview['side'], endpoint: ReconnectPreview['candidate']) => {
    if (!endpoint) {
      runtime.clearConnectionState();
      return;
    }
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
    runtime.clearConnectionState();
  }, [engine, runtime]);

  const syncConnectionPreview = useCallback((next: {
    readonly status: 'idle' | 'connecting' | 'reconnecting';
    readonly sourceElementId?: string | null;
    readonly sourcePortId?: string | null;
    readonly connectorId?: string | null;
    readonly side?: ReconnectPreview['side'] | null;
    readonly anchor?: ConnectPreview['anchor'] | null;
    readonly candidateElementId?: string | null;
    readonly candidatePortId?: string | null;
    readonly valid?: boolean;
  }) => {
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
  }, [runtime]);

  useAnimatedReaction(() => nextDragCommand(dragQueue.get()), (cmd) => {
    'worklet';
    if (!cmd) return;
    dragQueue.set({ ...dragQueue.get(), sequence: cmd.sequence, sent: true });
    scheduleOnRN(commitDragFromUi, cmd);
  });

  const frame = useDerivedValue<CanvasGraphiteFrame>(() => {
    const pose = camera.get();
    const current = scene.get();
    const ids = selectedIds.get();
    const [width, height] = viewport.get();
    const dq = dragQueue.get();
    const mode = dragMode.get();
    const selectedMap: Record<string, true> = {};
    for (let i = 0; i < ids.length; i += 1) selectedMap[ids[i]] = true;

    const activeScene = current ?? bootstrap;
    const layout = ids.length ? selectionLayout(activeScene, ids) : null;
    const moving = mode?.kind === 'drag'
      ? movedNodes(activeScene, mode.elementId)
      : mode?.kind === 'transform' && layout
        ? layout.moved
        : noMovedNodes;
    const delta = mode?.kind === 'drag' ? dragOffset(dq) : ([0, 0] as const);
    const primary = ids.length === 1 ? activeScene.nodes.find((n) => n.id === ids[0]) : undefined;

    return {
      camera: pose,
      ...(!current ? { ready: false as const } : {}),
      content: {
        scene: activeScene,
        moved: moving.mask,
        movedIndices: moving.indices,
        delta,
        dragActive: mode?.kind === 'drag' || mode?.kind === 'transform',
        selectedConnection: primary?.connection ? primary.id : null,
        showPorts: ids.length > 0 || activeTool.get() === 'connect' || !!connecting.get() || !!reconnect.get(),
        selectedElements: ids.length ? selectedMap : undefined,
        marquee: marquee.get(),
        transformBox: layout && !primary?.connection ? layout.bounds : undefined,
        affine: affine.get(),
        snapGuides: snapGuides.get(),
        snapGuideSegments: snapGuideSegments.get(),
        reconnect: reconnect.get(),
        connecting: connecting.get(),
        zoom: pose.zoom,
        revision: revision.get(),
        imageAtlas: imageAtlas.get(),
        viewport: [-pose.x / pose.zoom, -pose.y / pose.zoom, width / pose.zoom, height / pose.zoom],
      },
    };
  });

  const navigateFromWorklet = useCallback((center: CameraCenter) => {
    'worklet';
    const pose = centerCameraAt(camera.get(), viewport.get(), center);
    camera.set(pose);
    scheduleOnRN(syncCameraToRuntime, pose);
  }, [camera, syncCameraToRuntime, viewport]);

  useEffect(() => {
    registerUiBridge({ camera, frame, onNavigate: navigateFromWorklet });
    return () => { registerUiBridge(null); };
  }, [camera, frame, navigateFromWorklet, registerUiBridge]);

  const pan = usePanGesture({
    minDistance: 4,
    maxPointers: 1,
    onActivate: ({ x, y }) => {
      'worklet';
      if (pinch.get()) return;
      if (editingActive.get()) {
        scheduleOnRN(requestCameraNavWhileEditing, 'pan');
        return;
      }
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) { dragMode.set({ kind: 'pan' }); return; }
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      const tool = activeTool.get();

      if (tool === 'pan') { dragMode.set({ kind: 'pan' }); return; }
      if (tool === 'marquee') {
        dragMode.set({ kind: 'marquee', start: world });
        marquee.set([world[0], world[1], 0, 0]);
        revision.set(revision.get() + 1);
        return;
      }

      // 1. Selected connector handle reconnect.
      if (content.selectedConnection) {
        const idx = content.scene.nodes.findIndex((n) => n.id === content.selectedConnection);
        const connNode = idx >= 0 ? content.scene.nodes[idx] : undefined;
        if (connNode?.connection) {
          const side = closestHandle(connNode.connection.anchors, world, 16 / pose.zoom, connNode.connection.visibleHandles);
          if (side) {
            const preview: ReconnectPreview = { connectorId: connNode.id, side, anchor: { position: world }, candidate: null, valid: false };
            reconnect.set(preview);
            dragMode.set({ kind: 'reconnect', preview, connectorIndex: idx });
            revision.set(revision.get() + 1);
            scheduleOnRN(syncConnectionPreview, { status: 'reconnecting', connectorId: connNode.id, side, anchor: preview.anchor, valid: false });
            return;
          }
        }
      }

      // 2. Port drag to start a new connection.
      const port = nearestReconnectPort(content.scene.reconnectPorts, world, 14 / pose.zoom, content.viewport);
      if (port && acceptsNewConnection(port, 'source')) {
        const preview = previewCanvasConnection(port, world, null);
        connecting.set(preview);
        dragMode.set({ kind: 'connect', preview });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, {
          status: 'connecting', sourceElementId: port.endpoint.elementId, sourcePortId: port.endpoint.portId,
          anchor: preview.anchor, valid: false,
        });
        return;
      }

      // 3. Resize / rotate handles on current selection box.
      if (content.transformBox && selectedIds.get().length > 0) {
        const gesture = beginSelectionTransform(content.transformBox, world, pose.zoom);
        if (gesture && (gesture.kind === 'resize' || gesture.kind === 'rotate')) {
          dragMode.set({ kind: 'transform', gesture, bounds: content.transformBox, ids: selectedIds.get() });
          return;
        }
      }

      // 4. Hit element to drag via TransformSessions / DragQueue.
      const hit = hitSdkScene(content, world);
      if (hit && !hit.locked && !hit.connection && hit.guard) {
        if (!content.selectedElements?.[hit.id]) scheduleOnRN(applySelectionFromUi, [hit.id]);
        dragQueue.set(startDrag(dragQueue.get(), hit.guard));
        dragMode.set({ kind: 'drag', elementId: hit.id });
        revision.set(revision.get() + 1);
        return;
      }

      // 5. Fallback: background pan.
      dragMode.set({ kind: 'pan' });
    },
    onUpdate: ({ x, y, changeX, changeY, translationX, translationY }) => {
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
      if (mode.kind === 'marquee') {
        marquee.set(selectionRect(mode.start, world));
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'drag') {
        dragQueue.set(updateDrag(dragQueue.get(), [translationX / pose.zoom, translationY / pose.zoom]));
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'transform') {
        const current = scene.get();
        const excluded: Record<string, true> = {};
        for (let i = 0; i < mode.ids.length; i += 1) excluded[mode.ids[i]] = true;
        const snap = enableSnap && current ? buildSnap(current, excluded, gridSpacingRef.get()) : undefined;
        const solved = resolveSelectionTransform(mode.gesture, world, mode.bounds, pose.zoom, snap);
        affine.set(previewAffine(solved.matrix, solved.pivot));
        snapGuides.set(solved.guides);
        snapGuideSegments.set(solved.guideSegments);
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'connect') {
        const current = scene.get();
        const candidate = current ? nearestReconnectPort(current.reconnectPorts, world, 18 / pose.zoom) : null;
        const next = previewCanvasConnection(mode.preview.source, world, candidate);
        connecting.set(next);
        dragMode.set({ kind: 'connect', preview: next });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, {
          status: 'connecting', sourceElementId: next.source.endpoint.elementId, sourcePortId: next.source.endpoint.portId,
          anchor: next.anchor, candidateElementId: next.candidate?.endpoint.elementId ?? null,
          candidatePortId: next.candidate?.endpoint.portId ?? null, valid: next.valid,
        });
      } else if (mode.kind === 'reconnect') {
        const current = scene.get();
        const candidate = current ? nearestReconnectPort(current.reconnectPorts, world, 18 / pose.zoom) : null;
        const connNode = current?.nodes[mode.connectorIndex];
        const prev = connNode?.connection ? (mode.preview.side === 'source' ? connNode.connection.source : connNode.connection.target) : undefined;
        const valid = !!candidate && acceptsReconnect(candidate, mode.preview.side, prev);
        const next: ReconnectPreview = { ...mode.preview, candidate, anchor: valid && candidate ? candidate.anchor : { position: world }, valid };
        reconnect.set(next);
        dragMode.set({ ...mode, preview: next });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, {
          status: 'reconnecting', connectorId: next.connectorId, side: next.side, anchor: next.anchor,
          candidateElementId: candidate?.endpoint.elementId ?? null, candidatePortId: candidate?.endpoint.portId ?? null, valid,
        });
      }
    },
    onFinalize: ({ canceled }) => {
      'worklet';
      const success = !canceled;
      const mode = dragMode.get();
      dragMode.set(null);
      if (!mode) return;
      if (mode.kind === 'marquee') {
        const box = marquee.get();
        marquee.set(undefined);
        const current = scene.get();
        if (success && box && current) {
          const hits: string[] = [];
          for (let i = 0; i < current.nodes.length; i += 1) {
            const node = current.nodes[i];
            if (node.worldBounds && node.opacity > 0 && containsRect(box, node.worldBounds)) hits.push(node.id);
          }
          scheduleOnRN(applySelectionFromUi, hits);
        }
      } else if (mode.kind === 'drag') {
        dragQueue.set(finishDrag(dragQueue.get(), !success));
      } else if (mode.kind === 'transform') {
        const preview = affine.get();
        affine.set(undefined);
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        if (success && preview) scheduleOnRN(commitTransformFromUi, mode.ids, preview.matrix, [0, 0]);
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
  });

  const zoom = usePinchGesture({
    onUpdate: ({ focalX, focalY, scale }) => {
      'worklet';
      if (editingActive.get()) {
        scheduleOnRN(requestCameraNavWhileEditing, 'pinch');
        return;
      }
      const focus: Point = [focalX, focalY];
      const previous = pinch.get();
      const next = cameraPinch(camera.get(), previous?.focus ?? focus, focus, scale / (previous?.scale ?? 1), viewport.get());
      camera.set(next);
      pinch.set({ focus, scale });
      scheduleOnRN(syncCameraToRuntime, next);
    },
    onFinalize: () => {
      'worklet';
      pinch.set(null);
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || pinch.get()) return;
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) return;
      const node = hitSdkScene(content, [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
      if (node?.textEditable && !node.locked) scheduleOnRN(beginEditFromUi, node.id);
    },
  });

  const tap = useTapGesture({
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || pinch.get()) return;
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) return;
      const node = hitSdkScene(content, [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
      scheduleOnRN(applySelectionFromUi, node ? [node.id] : []);
    },
  });

  const navigation = useSimultaneousGestures(pan, zoom);
  const taps = useCompetingGestures(doubleTap, tap);
  const gesture = useCompetingGestures(navigation, taps);

  const handleQualityChange = useCallback((next: Parameters<NonNullable<GraphiteCanvasProps['onQualityChange']>>[0]) => {
    runtime.setQuality(next);
    onQualityChange?.(next);
  }, [onQualityChange, runtime]);

  const handleExportRecovery = useCallback(() => {
    if (onExportDocument) onExportDocument();
    else onExportRecovery?.(engine.save());
  }, [engine, onExportDocument, onExportRecovery]);

  const resolvedImageDemand = useMemo(() => {
    if (!imagesEnabled || !adaptiveImages) return imageDemand;
    if (!imageDemand) return { onDemand: requestViewportImages };
    return {
      onDemand: (next: Parameters<typeof requestViewportImages>[0]) => {
        requestViewportImages(next);
        imageDemand.onDemand(next);
      },
      onDrawTier: imageDemand.onDrawTier,
    };
  }, [adaptiveImages, imageDemand, imagesEnabled, requestViewportImages]);

  const activeElement = editingSnap.elementId ? engine.scene.elements[editingSnap.elementId] : undefined;
  const currentViewport = runtime.getViewport().viewport;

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
      {enableInPlaceEditing && editingSnap.active && editingSnap.session && (
        <NativeInPlaceTextEditor
          key={editingSnap.session.snapshot.routeEpoch}
          controller={runtime.inPlaceHost}
          session={editingSnap.session}
          multiline={editingSnap.multiline}
          viewport={{ width: currentViewport[0], height: currentViewport[1] }}
          element={activeElement}
          scene={engine.scene}
          camera={runtime.getCamera()}
          onCommit={(session) => runtime.commitTextEdit(session)}
          onCancel={(session) => runtime.cancelTextEdit(session)}
        />
      )}
      {showSemantics && (
        <View pointerEvents="box-none" style={styles.semanticsAnchor}>
          <CanvasSemantics
            scene={engine.scene}
            elements={engine.document.elements}
            selectedIds={selectionSnap.ids}
            ownerController={runtime.semanticOwner}
            inPlaceEditing={{
              state: editingSnap.hostSnapshot.state,
              identity: editingSnap.hostSnapshot.identity
                ? {
                  elementId: editingSnap.hostSnapshot.identity.elementId,
                  elementGeneration: editingSnap.hostSnapshot.identity.elementGeneration,
                  documentGeneration: editingSnap.hostSnapshot.identity.documentGeneration,
                }
                : null,
            }}
            onAction={(target, action) => {
              if (action === 'select') runtime.select([target.elementId]);
              else if (action === 'edit') runtime.beginTextEdit(target.elementId);
            }}
          />
        </View>
      )}
    </CanvasSurface>
  );
}

const styles = StyleSheet.create({
  viewport: { overflow: 'hidden' },
  semanticsAnchor: { position: 'absolute', bottom: 12, left: 12 },
});
