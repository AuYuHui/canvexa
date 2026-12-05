import {
  cameraPinch,
  type CameraConstraints, type CameraPose, type Matrix2D, type Point, type Rect, type ShapeContour,
  type SnapGuideSegment,
} from '@canvexa/core';
import * as RNGH from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  hitSelectedPortForTap, resolveContextMenuEvent,
  type CanvasContextMenuEvent, type CanvasGestureModifiers,
} from './canvas-gesture-helpers.js';
import type { CanvasCursorKind, CanvasHoverFeedback } from './canvas-hover-cursor.js';
import {
  hitStraightedgeRuler, snapRulerAngleDeg, type CanvasEraserMode, type CanvasRulerState,
} from './canvas-straightedge.js';
import { isDoubleTapHit, type CanvasDragMode, type LastTapState } from './canvas-view-edit-tools.js';
import {
  LONG_PRESS_MARQUEE_MS, resolveGroupSelectionTarget, snapRotationRadians,
  type CanvasConnectBlankSource, type CanvasTransformPreview,
} from './canvas-view-special-handles.js';
import type { CanvasGraphiteFrame } from './graphite-canvas.js';
import {
  enterCanvasGroupScope, resolveCanvasGroupScope, type CanvasGroupPath,
} from './sdk-group-editing.js';
import {
  collectPathEditVertices, hitPathEditEdge, hitPathEditVertex, insertPathEditVertex,
  togglePathEditVertexSmooth, type PathVertexAddress,
} from './sdk-path-edit.js';
import { hitSdkScene } from './sdk-scene.js';
import { previewAffine, type SelectionAffine, type SnapGuides } from './sdk-selection-transform.js';

function readRngExport<K extends keyof typeof RNGH>(key: K): (typeof RNGH)[K] | undefined {
  try {
    return RNGH[key];
  } catch {
    return undefined;
  }
}

const resolvedRotationGesture = readRngExport('useRotationGesture');
const useOptionalRotationGesture: typeof RNGH.useRotationGesture =
  typeof resolvedRotationGesture === 'function'
    ? resolvedRotationGesture
    : (() => null as never);
const resolvedHoverGesture = readRngExport('useHoverGesture');
const useOptionalHoverGesture: typeof RNGH.useHoverGesture =
  typeof resolvedHoverGesture === 'function'
    ? resolvedHoverGesture
    : (() => null as never);
const resolvedLongPressGesture = readRngExport('useLongPressGesture');
const useOptionalLongPressGesture: typeof RNGH.useLongPressGesture =
  typeof resolvedLongPressGesture === 'function'
    ? resolvedLongPressGesture
    : (() => null as never);

export type TwistState =
  | {
    readonly kind: 'selection';
    readonly ids: readonly string[];
    readonly bounds: Rect;
    readonly pivot: Point;
    readonly started: boolean;
  }
  | {
    readonly kind: 'ruler';
    readonly center: Point;
    readonly startAngleDeg: number;
    readonly started: boolean;
  };

export interface CanvasSecondaryGesturesInput {
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly viewport: SharedValue<Point>;
  readonly camera: SharedValue<CameraPose>;
  readonly cameraConstraintsRef: SharedValue<Partial<CameraConstraints> | undefined>;
  readonly selectedIds: SharedValue<readonly string[]>;
  readonly activeTool: SharedValue<string>;
  readonly editingActive: SharedValue<boolean>;
  readonly multiSelectRef: SharedValue<boolean>;
  readonly penIdsRef: SharedValue<Readonly<Record<string, true>>>;
  readonly eraserModeRef: SharedValue<CanvasEraserMode>;
  readonly eraserRadiusRef: SharedValue<number>;
  readonly rulerStateRef: SharedValue<CanvasRulerState | null>;
  readonly rulerLiveState: SharedValue<CanvasRulerState | null>;
  readonly gestureModifiersRef: SharedValue<CanvasGestureModifiers>;
  readonly groupPath: SharedValue<CanvasGroupPath | null>;
  readonly dragMode: SharedValue<CanvasDragMode | null>;
  readonly selectedPathVertex: SharedValue<PathVertexAddress | null>;
  readonly hoverFeedback: SharedValue<CanvasHoverFeedback | undefined>;
  readonly affine: SharedValue<SelectionAffine | undefined>;
  readonly pinch: SharedValue<{ readonly focus: Point; readonly scale: number } | null>;
  readonly twistState: SharedValue<TwistState | null>;
  readonly lastTap: SharedValue<LastTapState | null>;
  readonly longPressMenuAt: SharedValue<number>;
  readonly revision: SharedValue<number>;
  readonly emitCursor: (next: CanvasCursorKind) => void;
  readonly applyHoverAt: (x: number, y: number) => void;
  readonly stopCameraMotion: () => void;
  readonly syncCameraToRuntime: (pose: CameraPose) => void;
  readonly notifyInteractionFromUi: (active: boolean) => void;
  readonly requestCameraNavWhileEditing: (kind: 'pan' | 'pinch') => void;
  readonly applySelectionFromUi: (ids: readonly string[]) => void;
  readonly toggleSelectionFromUi: (id: string) => void;
  readonly commitEraseFromUi: (ids: readonly string[]) => void;
  readonly commitPixelEraseFromUi: (worldPath: readonly Point[], radiusWorld: number) => void;
  readonly notifyRulerChangeFromUi: (next: CanvasRulerState) => void;
  readonly emitSnapFeedback: (guides: SnapGuides | undefined, segments: readonly SnapGuideSegment[] | undefined, angleSnapped?: boolean) => void;
  readonly lastSnapMask: SharedValue<number>;
  readonly beginEditFromUi: (elementId: string) => void;
  readonly commitEditFromUi: () => void;
  readonly commitTransformFromUi: (ids: readonly string[], matrix: Matrix2D, pivot: Point) => void;
  readonly notifyConnectorDoubleTapFromUi: (connectorId: string) => void;
  readonly notifyElementDoubleTapFromUi: (elementId: string) => void;
  readonly notifyPortTapFromUi: (source: CanvasConnectBlankSource) => void;
  readonly notifyContextMenuFromUi: (event: CanvasContextMenuEvent) => void;
  readonly notifyTransformPreviewFromUi: (preview: CanvasTransformPreview | null) => void;
  readonly notifyPathEditExitFromUi: () => void;
  readonly notifyPathVertexChangeFromUi: (elementId: string, contours: readonly ShapeContour[], commit: boolean) => void;
}

export function useCanvasSecondaryGestures(input: CanvasSecondaryGesturesInput) {
  const {
    frame, viewport, camera, cameraConstraintsRef, selectedIds, activeTool, editingActive,
    multiSelectRef, penIdsRef, eraserModeRef, eraserRadiusRef, rulerStateRef, rulerLiveState,
    gestureModifiersRef, groupPath, dragMode, selectedPathVertex,
    hoverFeedback, affine,
    pinch, twistState, lastTap, longPressMenuAt, revision, emitCursor, applyHoverAt,
    stopCameraMotion, syncCameraToRuntime, notifyInteractionFromUi, requestCameraNavWhileEditing,
    applySelectionFromUi, toggleSelectionFromUi, commitEraseFromUi, commitPixelEraseFromUi,
    notifyRulerChangeFromUi, emitSnapFeedback, lastSnapMask, beginEditFromUi,
    commitEditFromUi, commitTransformFromUi, notifyConnectorDoubleTapFromUi,
    notifyElementDoubleTapFromUi, notifyPortTapFromUi, notifyContextMenuFromUi,
    notifyTransformPreviewFromUi, notifyPathEditExitFromUi, notifyPathVertexChangeFromUi,
  } = input;

  const zoom = RNGH.usePinchGesture({
    onActivate: ({ focalX, focalY }) => {
      'worklet';
      if (twistState.get()?.started) return;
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
      if (twistState.get()?.started) return;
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
      const next = cameraPinch(
        camera.get(), previous?.focus ?? focus, focus, scale / (previous?.scale ?? 1),
        viewport.get(), cameraConstraintsRef.get(),
      );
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

  const rotate = useOptionalRotationGesture({
    onActivate: ({ anchorX, anchorY }) => {
      'worklet';
      if (editingActive.get() || dragMode.get()) return;
      const activeRuler = rulerLiveState.get() ?? rulerStateRef.get();
      const tool = activeTool.get();
      if (activeRuler?.visible && (hitStraightedgeRuler(activeRuler, [anchorX, anchorY]) || tool === 'pen' || tool === 'eraser')) {
        twistState.set({
          kind: 'ruler',
          center: activeRuler.center,
          startAngleDeg: activeRuler.angleDeg,
          started: false,
        });
        return;
      }
      if (tool !== 'select') return;
      const ids = selectedIds.get();
      const { content, ready } = frame.get();
      if (ready === false || ids.length === 0 || !content.transformBox || content.selectionLocked) return;
      const tb = content.transformBox;
      twistState.set({ kind: 'selection', ids, bounds: tb, pivot: [tb[0] + tb[2] * 0.5, tb[1] + tb[3] * 0.5], started: false });
    },
    onUpdate: ({ rotation }) => {
      'worklet';
      const twist = twistState.get();
      if (!twist || !Number.isFinite(rotation)) return;
      const threshold = twist.kind === 'ruler' ? 0.04 : 0.1;
      if (!twist.started) {
        if (Math.abs(rotation) < threshold) return;
        twistState.set({ ...twist, started: true });
        if (pinch.get()) pinch.set(null);
        else scheduleOnRN(notifyInteractionFromUi, true);
        stopCameraMotion();
      }
      if (twist.kind === 'ruler') {
        const nextAngle = snapRulerAngleDeg(twist.startAngleDeg + (rotation * 180) / Math.PI);
        const nextRuler: CanvasRulerState = { visible: true, center: twist.center, angleDeg: nextAngle };
        rulerLiveState.set(nextRuler);
        scheduleOnRN(notifyRulerChangeFromUi, nextRuler);
        emitSnapFeedback(undefined, undefined, Math.abs(nextAngle % 45) < 0.01);
        revision.set(revision.get() + 1);
        return;
      }
      const snapped = snapRotationRadians(rotation);
      const sin = Math.sin(snapped.radians);
      const cos = Math.cos(snapped.radians);
      affine.set(previewAffine([cos, sin, -sin, cos, 0, 0], twist.pivot));
      emitCursor('rotate');
      scheduleOnRN(notifyTransformPreviewFromUi, { kind: 'rotate', degrees: snapped.degrees });
      emitSnapFeedback(undefined, undefined, Math.abs(snapped.degrees % 15) < 0.01);
      revision.set(revision.get() + 1);
    },
    onDeactivate: ({ canceled }) => {
      'worklet';
      const twist = twistState.get();
      if (!twist) return;
      twistState.set(null);
      lastSnapMask.set(0);
      if (!twist.started) return;
      if (twist.kind === 'ruler') {
        const live = rulerLiveState.get();
        rulerLiveState.set(null);
        scheduleOnRN(notifyInteractionFromUi, false);
        if (!canceled && live) scheduleOnRN(notifyRulerChangeFromUi, live);
        revision.set(revision.get() + 1);
        return;
      }
      emitCursor('default');
      scheduleOnRN(notifyInteractionFromUi, false);
      scheduleOnRN(notifyTransformPreviewFromUi, null);
      const preview = affine.get();
      if (!canceled && preview) {
        scheduleOnRN(commitTransformFromUi, twist.ids, preview.matrix, [0, 0]);
      } else {
        affine.set(undefined);
      }
      revision.set(revision.get() + 1);
    },
    onFinalize: () => {
      'worklet';
      const twist = twistState.get();
      if (!twist) return;
      twistState.set(null);
      if (!twist.started) return;
      if (twist.kind === 'ruler') {
        rulerLiveState.set(null);
        scheduleOnRN(notifyInteractionFromUi, false);
        revision.set(revision.get() + 1);
        return;
      }
      emitCursor('default');
      scheduleOnRN(notifyInteractionFromUi, false);
      scheduleOnRN(notifyTransformPreviewFromUi, null);
      affine.set(undefined);
      revision.set(revision.get() + 1);
    },
  });

  const longPress = useOptionalLongPressGesture({
    minDuration: LONG_PRESS_MARQUEE_MS,
    maxDistance: 10,
    onActivate: ({ x, y }) => {
      'worklet';
      if (editingActive.get() || pinch.get() || twistState.get()?.started || dragMode.get()) return;
      const tool = activeTool.get();
      if (tool === 'pen' || tool === 'eraser' || tool === 'lasso') return;
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) return;
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      const activeScope = resolveCanvasGroupScope(content.scene, groupPath.get());
      const event = resolveContextMenuEvent(content, selectedIds.get(), [x, y], world, 'long-press', activeScope);
      // Keep blank-canvas long-press strictly for marquee selection!
      if (event.target === 'blank') return;
      longPressMenuAt.set(Date.now());
      lastTap.set(null);
      if (event.elementId && !content.selectedElements?.[event.elementId]) {
        scheduleOnRN(applySelectionFromUi, [event.elementId]);
      }
      scheduleOnRN(notifyContextMenuFromUi, event);
    },
  });

  const tap = RNGH.useTapGesture({
    maxDeltaX: 28,
    maxDeltaY: 28,
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || pinch.get() || twistState.get()?.started) return;
      const sinceMenu = Date.now() - longPressMenuAt.get();
      if (sinceMenu >= 0 && sinceMenu < 500) return;
      const { camera: pose, content, ready } = frame.get();
      if (ready === false) return;
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      const tool = activeTool.get();

      if (editingActive.get()) {
        const activeScope = resolveCanvasGroupScope(content.scene, groupPath.get());
        const node = resolveGroupSelectionTarget(content.scene, hitSdkScene(content, world, undefined, activeScope), activeScope);
        lastTap.set(null);
        scheduleOnRN(commitEditFromUi);
        scheduleOnRN(applySelectionFromUi, node ? [node.id] : []);
        return;
      }
      if (tool === 'pen' || tool === 'lasso') { lastTap.set(null); return; }

      // Active Freeform Make Editable Bezier path editing tap handling.
      if (content.freeformPathEdit && tool !== 'eraser') {
        const pe = content.freeformPathEdit;
        const peNode = content.scene.nodes[pe.index];
        if (peNode) {
          const verts = collectPathEditVertices(pe.contours, peNode.matrix);
          const vHit = hitPathEditVertex(verts, world, pose.zoom);
          if (vHit) {
            const addr: PathVertexAddress = { contour: vHit.contour, vertex: vHit.vertex };
            const tapId = `path-v:${pe.elementId}:${addr.contour}:${addr.vertex}`;
            const now = Date.now();
            selectedPathVertex.set(addr);
            if (isDoubleTapHit(lastTap.get(), tapId, x, y, now)) {
              lastTap.set(null);
              const toggled = togglePathEditVertexSmooth(pe.contours, addr);
              scheduleOnRN(notifyPathVertexChangeFromUi, pe.elementId, toggled, true);
            } else {
              lastTap.set({ id: tapId, x, y, at: now });
            }
            revision.set(revision.get() + 1);
            return;
          }
          const edgeHit = hitPathEditEdge(pe.contours, peNode.matrix, world, pose.zoom);
          if (edgeHit) {
            lastTap.set(null);
            const inserted = insertPathEditVertex(pe.contours, edgeHit);
            if (inserted) {
              selectedPathVertex.set(inserted.inserted);
              scheduleOnRN(notifyPathVertexChangeFromUi, pe.elementId, inserted.contours, true);
              revision.set(revision.get() + 1);
            }
            return;
          }
          lastTap.set(null);
          selectedPathVertex.set(null);
          revision.set(revision.get() + 1);
          scheduleOnRN(notifyPathEditExitFromUi);
          return;
        }
      }

      // Hit-test selected connector arrow badges BEFORE clearing selection so single-tap spawns a nearby sibling!
      if (tool !== 'eraser') {
        const portHit = hitSelectedPortForTap(content, world, pose.zoom);
        if (portHit) {
          lastTap.set(null);
          scheduleOnRN(notifyPortTapFromUi, portHit);
          return;
        }
      }

      let activeScope = resolveCanvasGroupScope(content.scene, groupPath.get());
      let rawNode = hitSdkScene(content, world, undefined, activeScope);
      if (activeScope && !rawNode) {
        groupPath.set(null);
        activeScope = null;
        rawNode = hitSdkScene(content, world);
      }
      const node = resolveGroupSelectionTarget(content.scene, rawNode, activeScope);
      if (tool === 'eraser') {
        lastTap.set(null);
        if (eraserModeRef.get() === 'pixel') {
          scheduleOnRN(commitPixelEraseFromUi, [world], eraserRadiusRef.get() / pose.zoom);
        } else if (node && penIdsRef.get()[node.id]) {
          scheduleOnRN(commitEraseFromUi, [node.id]);
        }
        return;
      }
      if (node && (multiSelectRef.get() || gestureModifiersRef.get().shift === true)) {
        lastTap.set(null);
        scheduleOnRN(toggleSelectionFromUi, node.id);
        return;
      }
      if (node) {
        const now = Date.now();
        if (isDoubleTapHit(lastTap.get(), node.id, x, y, now)) {
          lastTap.set(null);
          if (node.group && !node.locked) {
            const entered = enterCanvasGroupScope(content.scene, activeScope, node);
            if (entered) {
              groupPath.set({ documentGeneration: entered.documentGeneration, groups: entered.groups });
              const childHit = resolveGroupSelectionTarget(
                content.scene, hitSdkScene(content, world, undefined, entered), entered,
              );
              scheduleOnRN(applySelectionFromUi, childHit ? [childHit.id] : []);
              return;
            }
          }
          scheduleOnRN(applySelectionFromUi, [node.id]);
          if (node.connection && !node.locked) scheduleOnRN(notifyConnectorDoubleTapFromUi, node.id);
          else if (node.textEditable && !node.locked) scheduleOnRN(beginEditFromUi, node.id);
          else if (!node.group && !node.connection && !node.textEditable) {
            scheduleOnRN(notifyElementDoubleTapFromUi, node.id);
          }
          return;
        }
        lastTap.set({ id: node.id, x, y, at: now });
      } else {
        lastTap.set(null);
      }
      scheduleOnRN(applySelectionFromUi, node ? [node.id] : []);
    },
  });

  const clearHover = () => {
    'worklet';
    if (hoverFeedback.get() !== undefined) { hoverFeedback.set(undefined); revision.set(revision.get() + 1); }
    if (!dragMode.get()) emitCursor('default');
  };
  const hover = useOptionalHoverGesture({
    onBegin: ({ x, y }) => { 'worklet'; applyHoverAt(x, y); },
    onActivate: ({ x, y }) => { 'worklet'; applyHoverAt(x, y); },
    onUpdate: ({ x, y }) => { 'worklet'; applyHoverAt(x, y); },
    onDeactivate: clearHover,
    onFinalize: clearHover,
  });

  return { zoom, rotate, longPress, tap, hover };
}
