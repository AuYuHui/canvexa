import {
  appendPenSample, beginCameraInertia, beginPenDraft, boundCamera, MAX_PEN_DRAFT_POINTS, solveSmartSnap,
  type Point, type SnapGuideSegment,
} from '@canvexa/core';
import * as RNGH from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  applyResizeSizeSnap, computeSnapFeedbackMask, constrainAxisDelta, firstRisingSnapFeedback,
  type CanvasViewGesturesInput,
} from './canvas-gesture-helpers.js';
import {
  cursorForDragMode, isCustomSkiaCursor, resolveCanvasHoverFeedback, resolveStoredHoverFeedback,
  type CanvasCursorKind,
} from './canvas-hover-cursor.js';
import {
  hitStraightedgeRuler, snapPointToStraightedge, type CanvasRulerState,
} from './canvas-straightedge.js';
import {
  buildSceneSnap, collectMarqueeHits, sampleCanvasConnectorControl, sampleCanvasImageCrop,
  stepConnectPreview, stepReconnectPreview, tryBeginConnect, tryBeginConnectorControl,
  tryBeginImageCrop, tryBeginReconnect,
} from './canvas-view-edit-tools.js';
import {
  useCanvasSecondaryGestures, type TwistState,
} from './canvas-view-secondary-gestures.js';
import {
  appendLassoPoint, collectLassoHits, hitParametricHandle, LONG_PRESS_MARQUEE_MS,
  PEN_HOLD_MAX_DRIFT_DP, PEN_HOLD_SNAP_MS, resolveGroupSelectionTarget, rotationDegreesFromGesture,
  stepCornerRadiusDrag, stepTextBoxScale, tryBeginCornerRadiusDrag, tryBeginTextBoxScale,
} from './canvas-view-special-handles.js';
import {
  collectPathEditVertices, hitPathEditTangent, hitPathEditVertex, movePathEditTangent,
  movePathEditVertex, worldToNodeLocal,
} from './sdk-path-edit.js';
import { resolvePenPressure } from './canvas-view-tools.js';
import { canvasNodeTransformGuard } from './scene-delta.js';
import { dragOffset, finishDrag, startDrag, updateDrag } from './sdk-drag.js';
import { resolveCanvasGroupScope } from './sdk-group-editing.js';
import { hitSdkScene } from './sdk-scene.js';
import {
  beginSelectionTransform, previewAffine, resolveSelectionTransform, selectionRect, type SnapGuides,
} from './sdk-selection-transform.js';

export type { CanvasViewGesturesInput };

function readRngExport<K extends keyof typeof RNGH>(key: K): (typeof RNGH)[K] | undefined {
  try {
    return RNGH[key];
  } catch {
    return undefined;
  }
}

const TOUCH_POINTER_TYPE = readRngExport('PointerType')?.TOUCH ?? 0;
const STYLUS_POINTER_TYPE = readRngExport('PointerType')?.STYLUS ?? 1;

export function useCanvasViewGestures(input: CanvasViewGesturesInput) {
  const {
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
  } = input;

  const panBeginAt = useSharedValue<{ readonly at: number; readonly x: number; readonly y: number } | null>(null);
  const penHoldState = useSharedValue<{ readonly anchor: Point; readonly since: number } | null>(null);
  const twistState = useSharedValue<TwistState | null>(null);
  const longPressMenuAt = useSharedValue(0);
  const lastCursor = useSharedValue<CanvasCursorKind>('default');
  const lastSnapMask = useSharedValue(0);

  const emitSnapFeedback = (
    guides: SnapGuides | undefined,
    segments: readonly SnapGuideSegment[] | undefined,
    angleSnapped?: boolean,
  ) => {
    'worklet';
    const nextMask = computeSnapFeedbackMask(guides, segments, angleSnapped);
    const rising = firstRisingSnapFeedback(lastSnapMask.get(), nextMask);
    lastSnapMask.set(nextMask);
    if (rising) scheduleOnRN(notifySnapFeedbackFromUi, rising);
  };

  const emitCursor = (next: CanvasCursorKind) => {
    'worklet';
    if (lastCursor.get() !== next) {
      lastCursor.set(next);
      scheduleOnRN(notifyCursorChangeFromUi, next);
    }
  };

  const applyHoverAt = (x: number, y: number) => {
    'worklet';
    if (editingActive.get()) {
      if (hoverFeedback.get() !== undefined) {
        hoverFeedback.set(undefined);
        revision.set(revision.get() + 1);
      }
      emitCursor('text');
      return;
    }
    const { camera: pose, content, ready } = frame.get();
    if (ready === false) return;
    const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
    const next = resolveCanvasHoverFeedback({
      content,
      world,
      zoom: pose.zoom,
      activeTool: activeTool.get(),
      dragMode: dragMode.get(),
      selectedIds: selectedIds.get(),
      cropElementId: cropElementIdRef.get(),
      enableConnectorControls: enableConnectorControlsRef.get(),
      selectionStyle: selectionStyleRef.get(),
      showRotationHandle: showRotationHandleRef.get(),
      elementHandleModes: elementHandleModesRef.get(),
      cornerRadiusInfo: cornerRadiusInfoRef.get(),
      cornerRadiusPreview: cornerRadiusPreview.get(),
      parametricHandles: parametricHandlesRef.get(),
      penWidth: penStyleRef.get().width,
      twisting: twistState.get()?.started === true,
      modifiers: gestureModifiersRef.get(),
    });
    const { stored, redraw } = resolveStoredHoverFeedback(hoverFeedback.get(), next, renderCustomHoverCursorRef.get());
    hoverFeedback.set(stored);
    emitCursor(next.cursor);
    if (redraw) revision.set(revision.get() + 1);
  };

  const pan = RNGH.usePanGesture({
    minDistance: 6,
    maxPointers: 1,
    onBegin: ({ x, y }) => {
      'worklet';
      panBeginAt.set({ at: Date.now(), x, y });
    },
    onActivate: ({ x, y, translationX, translationY, velocityX, velocityY, pointerType, stylusData }) => {
      'worklet';
      if (pinch.get() || twistState.get()?.started) return;
      const sinceMenu = Date.now() - longPressMenuAt.get();
      if (sinceMenu >= 0 && sinceMenu < 500) return;
      const begin = panBeginAt.get();
      panBeginAt.set(null);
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
      const mods = gestureModifiersRef.get();
      if (mods.space) {
        scheduleOnRN(notifyInteractionFromUi, true);
        dragMode.set({ kind: 'pan' });
        emitCursor('grabbing');
        return;
      }
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      const startScreenX = begin && Number.isFinite(begin.x)
        ? begin.x
        : x - (Number.isFinite(translationX) ? translationX : 0);
      const startScreenY = begin && Number.isFinite(begin.y)
        ? begin.y
        : y - (Number.isFinite(translationY) ? translationY : 0);
      const startWorld: Point = [
        (startScreenX - pose.x) / pose.zoom,
        (startScreenY - pose.y) / pose.zoom,
      ];
      const tool = activeTool.get();
      const activeRuler = rulerLiveState.get() ?? rulerStateRef.get();

      // Dragging directly on the interior of the visible Straightedge Ruler translates it.
      if (activeRuler?.visible && hitStraightedgeRuler(activeRuler, [startScreenX, startScreenY], true)) {
        const nextRuler: CanvasRulerState = {
          visible: true,
          center: [activeRuler.center[0] + (x - startScreenX), activeRuler.center[1] + (y - startScreenY)],
          angleDeg: activeRuler.angleDeg,
        };
        rulerLiveState.set(nextRuler);
        dragMode.set({ kind: 'ruler', startCenter: activeRuler.center, angleDeg: activeRuler.angleDeg });
        scheduleOnRN(notifyInteractionFromUi, true);
        scheduleOnRN(notifyRulerChangeFromUi, nextRuler);
        revision.set(revision.get() + 1);
        return;
      }

      // Stylus-only drawing mode: finger touch pans the canvas while stylus/mouse draws, erases, or lassos.
      if ((tool === 'pen' || tool === 'eraser' || tool === 'lasso')
        && stylusOnlyDrawRef.get() && pointerType === TOUCH_POINTER_TYPE) {
        dragMode.set({ kind: 'pan' });
        scheduleOnRN(notifyInteractionFromUi, true);
        return;
      }

      if (tool === 'pen') {
        const style = penStyleRef.get();
        const pressure = resolvePenPressure(
          pointerType === STYLUS_POINTER_TYPE, stylusData?.pressure, velocityX, velocityY, style.pressure,
        );
        const snapStart = snapPointToStraightedge(activeRuler, [startScreenX, startScreenY]);
        const snapCurr = snapPointToStraightedge(activeRuler, [x, y], undefined, snapStart.edge);
        const penStartWorld: Point = snapStart.snapped
          ? [(snapStart.point[0] - pose.x) / pose.zoom, (snapStart.point[1] - pose.y) / pose.zoom]
          : startWorld;
        const penCurrWorld: Point = snapCurr.snapped
          ? [(snapCurr.point[0] - pose.x) / pose.zoom, (snapCurr.point[1] - pose.y) / pose.zoom]
          : world;
        const initial = beginPenDraft(penStartWorld, 2 / pose.zoom, pressure, MAX_PEN_DRAFT_POINTS);
        if (!initial) return;
        penDraft.set(appendPenSample(initial, penCurrWorld, false, pressure));
        penHoldState.set({ anchor: [x, y], since: Date.now() });
        dragMode.set({ kind: 'pen', ...(snapStart.edge ? { rulerEdge: snapStart.edge } : {}) });
        scheduleOnRN(notifyInteractionFromUi, true);
        revision.set(revision.get() + 1);
        return;
      }

      scheduleOnRN(notifyInteractionFromUi, true);
      activePointerScreen.set([x, y]);
      dragAutoPanOffset.set([0, 0]);
      lastDragTranslation.set([0, 0]);

      if (tool === 'pan') { dragMode.set({ kind: 'pan' }); return; }
      if (tool === 'eraser') {
        if (eraserModeRef.get() === 'pixel') {
          pixelEraserPath.set([startWorld, world]);
          pixelEraserCursor.set({ center: world, radius: eraserRadiusRef.get() / pose.zoom });
          dragMode.set({ kind: 'pixel-eraser' });
          revision.set(revision.get() + 1);
          return;
        }
        const hit = hitSdkScene(content, world);
        const penIds = penIdsRef.get();
        erasedIds.set(hit && penIds[hit.id] ? [hit.id] : []);
        dragMode.set({ kind: 'eraser' });
        revision.set(revision.get() + 1);
        return;
      }
      if (tool === 'lasso') {
        lassoPoints.set(appendLassoPoint([startWorld], world, pose.zoom));
        dragMode.set({ kind: 'lasso' });
        revision.set(revision.get() + 1);
        return;
      }
      if (tool === 'marquee') {
        dragMode.set({ kind: 'marquee', start: startWorld });
        marquee.set(selectionRect(startWorld, world));
        revision.set(revision.get() + 1);
        return;
      }

      const selectionLocked = content.selectionLocked === true;

      // 0. Freeform Make Editable Bezier vertex & tangent dragging.
      if (content.freeformPathEdit) {
        const pe = content.freeformPathEdit;
        const peNode = content.scene.nodes[pe.index];
        if (peNode) {
          const verts = collectPathEditVertices(pe.contours, peNode.matrix);
          const tangentTarget = hitPathEditTangent(verts, selectedPathVertex.get(), startWorld, pose.zoom);
          const vertexHit = tangentTarget ? null : hitPathEditVertex(verts, startWorld, pose.zoom);
          const dragTarget = tangentTarget ?? (vertexHit
            ? { kind: 'vertex' as const, address: { contour: vertexHit.contour, vertex: vertexHit.vertex } }
            : null);
          if (dragTarget) {
            if (dragTarget.kind === 'vertex') selectedPathVertex.set(dragTarget.address);
            const localPt = worldToNodeLocal(content.scene, pe.elementId, world);
            const nextContours = dragTarget.kind === 'vertex'
              ? movePathEditVertex(pe.contours, dragTarget.address, localPt)
              : movePathEditTangent(pe.contours, dragTarget, localPt);
            pathEditPreview.set(nextContours);
            dragMode.set({ kind: 'path-edit', elementId: pe.elementId, target: dragTarget, baseContours: pe.contours });
            scheduleOnRN(notifyPathVertexChangeFromUi, pe.elementId, nextContours, false);
            revision.set(revision.get() + 1);
            return;
          }
        }
      }

      // 0a. Active image crop handles / source window drag.
      const cropDrag = selectionLocked ? null : tryBeginImageCrop(content.scene, cropElementIdRef.get(), startWorld, pose.zoom);
      if (cropDrag) {
        const preview = sampleCanvasImageCrop(content.scene, cropDrag, world);
        cropPreview.set(preview?.offset ? preview : undefined);
        dragMode.set({ kind: 'crop', crop: cropDrag });
        revision.set(revision.get() + 1);
        return;
      }

      // 0a2. Generalized Freeform green parametric handles (20dp priority BEFORE corners/edges/ports/body).
      if (!selectionLocked && !content.freeformPathEdit) {
        const paramHit = hitParametricHandle(parametricHandlesRef.get(), startWorld, pose.zoom);
        if (paramHit) {
          const localPt = worldToNodeLocal(content.scene, paramHit.elementId, world);
          dragMode.set({ kind: 'parametric-handle', handle: paramHit });
          scheduleOnRN(notifyParametricHandlePreviewFromUi, paramHit.id, world, localPt);
          if (paramHit.label) {
            scheduleOnRN(notifyTransformPreviewFromUi, { kind: 'parametric', label: paramHit.label });
          }
          revision.set(revision.get() + 1);
          return;
        }
      }

      // 0b. Selected connector midpoint control handles.
      const routeDrag = selectionLocked
        ? null
        : tryBeginConnectorControl(
          content.scene, content.selectedConnection, enableConnectorControlsRef.get(), startWorld, pose.zoom,
        );
      if (routeDrag) {
        const preview = sampleCanvasConnectorControl(content.scene, routeDrag, world);
        connectorControlPreview.set(preview?.offset ? preview : undefined);
        dragMode.set({ kind: 'connector-control', control: routeDrag });
        revision.set(revision.get() + 1);
        return;
      }

      // 0c/0d. Single-selection special green knobs (rounded-rect corner radius & textbox proportional scale).
      const currentSelected = selectedIds.get();
      const singleId = currentSelected.length === 1 ? currentSelected[0] : null;
      const singleMode = singleId ? elementHandleModesRef.get()[singleId] : undefined;
      if (!selectionLocked && content.transformBox && singleId && selectionStyleRef.get() === 'freeform') {
        const radiusDrag = tryBeginCornerRadiusDrag(
          content.transformBox, cornerRadiusInfoRef.get(), singleId, singleMode, startWorld, pose.zoom,
        );
        if (radiusDrag) {
          const stepped = stepCornerRadiusDrag(radiusDrag, world);
          cornerRadiusPreview.set(stepped.currentRadius);
          dragMode.set({ kind: 'corner-radius', drag: stepped });
          if (stepped.currentRadius !== radiusDrag.startRadius) {
            scheduleOnRN(notifyCornerRadiusChangeFromUi, stepped.elementId, stepped.currentRadius);
          }
          revision.set(revision.get() + 1);
          return;
        }
        const tbScale = tryBeginTextBoxScale(content.transformBox, singleId, singleMode, startWorld, pose.zoom);
        if (tbScale) {
          const stepped = stepTextBoxScale(tbScale, world);
          dragMode.set({ kind: 'textbox-scale', drag: stepped.state });
          if (world[0] !== startWorld[0] || world[1] !== startWorld[1]) affine.set(stepped.affine);
          revision.set(revision.get() + 1);
          return;
        }
      }

      // 1. Selected connector handle reconnect.
      const reconnectStart = selectionLocked ? null : tryBeginReconnect(content, startWorld, pose.zoom);
      if (reconnectStart) {
        const stepped = world[0] !== startWorld[0] || world[1] !== startWorld[1]
          ? stepReconnectPreview(content.scene, reconnectStart.preview, reconnectStart.connectorIndex, world, pose.zoom)
          : { preview: reconnectStart.preview, update: reconnectStart.update };
        reconnect.set(stepped.preview);
        dragMode.set({ kind: 'reconnect', preview: stepped.preview, connectorIndex: reconnectStart.connectorIndex });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, stepped.update);
        return;
      }

      // 2. Port drag to start a new connection.
      const connectStart = selectionLocked ? null : tryBeginConnect(content, startWorld, pose.zoom);
      if (connectStart) {
        const stepped = world[0] !== startWorld[0] || world[1] !== startWorld[1]
          ? stepConnectPreview(content.scene, connectStart.preview.source, world, pose.zoom)
          : connectStart;
        connecting.set(stepped.preview);
        dragMode.set({ kind: 'connect', preview: stepped.preview });
        revision.set(revision.get() + 1);
        scheduleOnRN(syncConnectionPreview, stepped.update);
        return;
      }

      // 3. Resize / rotate handles on current selection box (hit-tested at true touch-down startWorld).
      if (!selectionLocked && content.transformBox && currentSelected.length > 0) {
        const isFreeform = selectionStyleRef.get() === 'freeform';
        const isFourCorner = isFreeform && singleMode === 'four-corner';
        const gesture = beginSelectionTransform(content.transformBox, startWorld, pose.zoom, undefined, 'transform', {
          showRotationHandle: showRotationHandleRef.get(),
          edgeHandles: isFreeform && currentSelected.length === 1 && !isFourCorner,
          outerCornerRotate: isFreeform,
          constrainProportions: constrainProportionsRef.get() || isFourCorner || mods.shift === true,
          horizontalEdgesOnly: isFreeform && singleMode === 'textbox',
          fourCornerOnly: isFourCorner,
          centerAnchored: mods.alt === true,
          cornerRotate: mods.meta === true,
          handleHitRadiusDp: isFreeform ? 20 : undefined,
        });
        if (gesture && (gesture.kind === 'resize' || gesture.kind === 'rotate')) {
          dragMode.set({ kind: 'transform', gesture, bounds: content.transformBox, ids: currentSelected });
          if (world[0] !== startWorld[0] || world[1] !== startWorld[1]) {
            const excluded: Record<string, true> = {};
            for (let i = 0; i < currentSelected.length; i += 1) excluded[currentSelected[i]] = true;
            const snap = enableSnap ? buildSceneSnap(content.scene, excluded, gridSpacingRef.get()) : undefined;
            const solved = resolveSelectionTransform(
              gesture, world, content.transformBox, pose.zoom, snap, undefined, snapOptionsRef.get(),
            );
            affine.set(previewAffine(solved.matrix, solved.pivot));
            snapGuides.set(solved.guides);
            snapGuideSegments.set(solved.guideSegments);
          }
          if (gesture.kind === 'rotate') {
            scheduleOnRN(notifyTransformPreviewFromUi, {
              kind: 'rotate',
              degrees: rotationDegreesFromGesture(gesture, world),
            });
          }
          revision.set(revision.get() + 1);
          return;
        }
      }

      // 4. Hit element to drag (scoped by active group drill-down; multi-selection via transform; single via DragQueue).
      const activeScope = resolveCanvasGroupScope(content.scene, groupPath.get());
      const rawHit = hitSdkScene(content, startWorld, undefined, activeScope);
      const hit = resolveGroupSelectionTarget(content.scene, rawHit, activeScope);
      if (hit && !hit.locked && !hit.connection) {
        const optionDuplicate = mods.alt === true;
        if (currentSelected.length > 1 && content.selectedElements?.[hit.id] && content.transformBox) {
          const tb = content.transformBox;
          const moveGesture = { kind: 'move' as const, start: startWorld, pivot: [tb[0] + tb[2] / 2, tb[1] + tb[3] / 2] as Point };
          dragMode.set({ kind: 'transform', gesture: moveGesture, bounds: tb, ids: currentSelected, optionDuplicate });
          if (world[0] !== startWorld[0] || world[1] !== startWorld[1]) {
            const excluded: Record<string, true> = {};
            for (let i = 0; i < currentSelected.length; i += 1) excluded[currentSelected[i]] = true;
            const snap = enableSnap ? buildSceneSnap(content.scene, excluded, gridSpacingRef.get()) : undefined;
            let moveTarget: Point = world;
            if (mods.shift) {
              const clamped = constrainAxisDelta(world[0] - startWorld[0], world[1] - startWorld[1]);
              moveTarget = [startWorld[0] + clamped[0], startWorld[1] + clamped[1]];
            }
            const solved = resolveSelectionTransform(
              moveGesture, moveTarget, tb, pose.zoom, snap, undefined, snapOptionsRef.get(),
            );
            affine.set(previewAffine(solved.matrix, solved.pivot));
            snapGuides.set(solved.guides);
            snapGuideSegments.set(solved.guideSegments);
            scheduleOnRN(notifyTransformPreviewFromUi, {
              kind: 'drag',
              x: Math.round(tb[0] + solved.matrix[4]),
              y: Math.round(tb[1] + solved.matrix[5]),
            });
          }
          revision.set(revision.get() + 1);
          return;
        }
        const guard = canvasNodeTransformGuard(content.scene, hit);
        if (guard) {
          if (!content.selectedElements?.[hit.id]) {
            selectedIds.set([hit.id]);
            scheduleOnRN(applySelectionFromUi, [hit.id]);
          }
          let nextQueue = startDrag(dragQueue.get(), guard);
          let dxWorld = Number.isFinite(translationX) ? translationX / pose.zoom : 0;
          let dyWorld = Number.isFinite(translationY) ? translationY / pose.zoom : 0;
          if (mods.shift && (dxWorld !== 0 || dyWorld !== 0)) {
            const clamped = constrainAxisDelta(dxWorld, dyWorld);
            dxWorld = clamped[0];
            dyWorld = clamped[1];
          }
          if (dxWorld !== 0 || dyWorld !== 0) {
            nextQueue = updateDrag(nextQueue, [dxWorld, dyWorld]);
            lastDragTranslation.set([dxWorld, dyWorld]);
          }
          const origin: Point | undefined = hit.worldBounds ? [hit.worldBounds[0], hit.worldBounds[1]] : undefined;
          dragQueue.set(nextQueue);
          dragMode.set({
            kind: 'drag',
            elementId: hit.id,
            ...(origin ? { origin } : {}),
            ...(hit.worldBounds ? { bounds: hit.worldBounds } : {}),
            optionDuplicate,
          });
          if (origin && (dxWorld !== 0 || dyWorld !== 0)) {
            scheduleOnRN(notifyTransformPreviewFromUi, {
              kind: 'drag', x: Math.round(origin[0] + dxWorld), y: Math.round(origin[1] + dyWorld),
            });
          }
          revision.set(revision.get() + 1);
          return;
        }
      }

      // 5. Fallback: long-press on blank canvas enters marquee selection; quick drag pans.
      if (begin && Date.now() - begin.at >= LONG_PRESS_MARQUEE_MS) {
        dragMode.set({ kind: 'marquee', start: startWorld });
        marquee.set(selectionRect(startWorld, world));
        revision.set(revision.get() + 1);
        return;
      }
      dragMode.set({ kind: 'pan' });
    },
    onUpdate: ({ x, y, changeX, changeY, translationX, translationY, velocityX, velocityY, pointerType, stylusData }) => {
      'worklet';
      if (pinch.get() || twistState.get()?.started) return;
      const mode = dragMode.get();
      if (!mode) return;
      const pose = camera.get();
      activePointerScreen.set([x, y]);
      const dragCursor = cursorForDragMode(mode, [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
      if (dragCursor) {
        emitCursor(dragCursor.cursor);
        if (renderCustomHoverCursorRef.get() && isCustomSkiaCursor(dragCursor.cursor)) {
          hoverFeedback.set(dragCursor);
        }
      }
      if (mode.kind === 'pan') {
        const next = boundCamera(
          { ...pose, x: pose.x + changeX, y: pose.y + changeY }, viewport.get(), cameraConstraintsRef.get(),
        );
        camera.set(next);
        scheduleOnRN(syncCameraToRuntime, next);
        return;
      }
      if (mode.kind === 'ruler') {
        const nextRuler: CanvasRulerState = {
          visible: true,
          center: [mode.startCenter[0] + translationX, mode.startCenter[1] + translationY],
          angleDeg: mode.angleDeg,
        };
        rulerLiveState.set(nextRuler);
        scheduleOnRN(notifyRulerChangeFromUi, nextRuler);
        revision.set(revision.get() + 1);
        return;
      }
      const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
      if (mode.kind === 'pen') {
        const hold = penHoldState.get();
        if (!hold || Math.hypot(x - hold.anchor[0], y - hold.anchor[1]) >= PEN_HOLD_MAX_DRIFT_DP) {
          penHoldState.set({ anchor: [x, y], since: Date.now() });
        }
        const current = penDraft.get();
        if (current) {
          const pressure = resolvePenPressure(
            pointerType === STYLUS_POINTER_TYPE, stylusData?.pressure, velocityX, velocityY, penStyleRef.get().pressure,
          );
          const activeRuler = rulerLiveState.get() ?? rulerStateRef.get();
          const snapped = snapPointToStraightedge(activeRuler, [x, y], undefined, mode.rulerEdge);
          const penWorld: Point = snapped.snapped
            ? [(snapped.point[0] - pose.x) / pose.zoom, (snapped.point[1] - pose.y) / pose.zoom]
            : world;
          const next = appendPenSample(current, penWorld, false, pressure);
          if (next !== current) {
            penDraft.set(next);
            revision.set(revision.get() + 1);
          }
        }
      } else if (mode.kind === 'pixel-eraser') {
        const radiusWorld = eraserRadiusRef.get() / pose.zoom;
        const prev = pixelEraserPath.get();
        const last = prev.length > 0 ? prev[prev.length - 1] : null;
        if (!last || Math.hypot(world[0] - last[0], world[1] - last[1]) >= Math.max(1, radiusWorld * 0.25)) {
          pixelEraserPath.set([...prev, world]);
        }
        pixelEraserCursor.set({ center: world, radius: radiusWorld });
        revision.set(revision.get() + 1);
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
      } else if (mode.kind === 'lasso') {
        const prev = lassoPoints.get() ?? [];
        const next = appendLassoPoint(prev, world, pose.zoom);
        if (next !== prev) {
          lassoPoints.set(next);
          revision.set(revision.get() + 1);
        }
      } else if (mode.kind === 'corner-radius') {
        const nextDrag = stepCornerRadiusDrag(mode.drag, world);
        if (nextDrag !== mode.drag) {
          dragMode.set({ kind: 'corner-radius', drag: nextDrag });
          cornerRadiusPreview.set(nextDrag.currentRadius);
          revision.set(revision.get() + 1);
          scheduleOnRN(notifyCornerRadiusChangeFromUi, nextDrag.elementId, nextDrag.currentRadius);
        }
      } else if (mode.kind === 'parametric-handle') {
        const current = scene.get();
        const localPt = current ? worldToNodeLocal(current, mode.handle.elementId, world) : world;
        scheduleOnRN(notifyParametricHandlePreviewFromUi, mode.handle.id, world, localPt);
        const liveHandles = parametricHandlesRef.get();
        let liveLabel = mode.handle.label;
        for (let i = 0; i < liveHandles.length; i += 1) {
          if (liveHandles[i].id === mode.handle.id) { liveLabel = liveHandles[i].label; break; }
        }
        if (liveLabel) {
          scheduleOnRN(notifyTransformPreviewFromUi, { kind: 'parametric', label: liveLabel });
        }
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'path-edit') {
        const current = scene.get();
        if (current) {
          const localPt = worldToNodeLocal(current, mode.elementId, world);
          const nextContours = mode.target.kind === 'vertex'
            ? movePathEditVertex(mode.baseContours, mode.target.address, localPt)
            : movePathEditTangent(mode.baseContours, mode.target, localPt);
          pathEditPreview.set(nextContours);
          scheduleOnRN(notifyPathVertexChangeFromUi, mode.elementId, nextContours, false);
          revision.set(revision.get() + 1);
        }
      } else if (mode.kind === 'textbox-scale') {
        const stepped = stepTextBoxScale(mode.drag, world);
        dragMode.set({ kind: 'textbox-scale', drag: stepped.state });
        affine.set(stepped.affine);
        scheduleOnRN(notifyTransformPreviewFromUi, {
          kind: 'resize',
          width: Math.max(1, Math.round(mode.drag.bounds[2] * stepped.state.currentScale)),
          height: Math.max(1, Math.round(mode.drag.bounds[3] * stepped.state.currentScale)),
        });
        revision.set(revision.get() + 1);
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
        const autoOff = dragAutoPanOffset.get();
        const tx = translationX / pose.zoom;
        const ty = translationY / pose.zoom;
        lastDragTranslation.set([tx, ty]);
        let dx = tx + autoOff[0];
        let dy = ty + autoOff[1];
        if (gestureModifiersRef.get().shift) {
          const clamped = constrainAxisDelta(dx, dy);
          dx = clamped[0];
          dy = clamped[1];
        }
        const current = scene.get();
        if (enableSnap && mode.bounds && current) {
          const excluded: Record<string, true> = { [mode.elementId]: true };
          const snap = buildSceneSnap(current, excluded, gridSpacingRef.get());
          const snapped = solveSmartSnap(
            [mode.bounds[0] + dx, mode.bounds[1] + dy, mode.bounds[2], mode.bounds[3]],
            pose.zoom, snap, snapOptionsRef.get(),
          );
          dx += snapped.correction[0];
          dy += snapped.correction[1];
          snapGuides.set(snapped.guides);
          snapGuideSegments.set(snapped.guideSegments);
          emitSnapFeedback(snapped.guides, snapped.guideSegments, false);
        }
        dragQueue.set(updateDrag(dragQueue.get(), [dx, dy]));
        if (mode.origin) {
          scheduleOnRN(notifyTransformPreviewFromUi, {
            kind: 'drag', x: Math.round(mode.origin[0] + dx), y: Math.round(mode.origin[1] + dy),
          });
        }
        revision.set(revision.get() + 1);
      } else if (mode.kind === 'transform') {
        const current = scene.get();
        const excluded: Record<string, true> = {};
        for (let i = 0; i < mode.ids.length; i += 1) excluded[mode.ids[i]] = true;
        const snap = enableSnap && current ? buildSceneSnap(current, excluded, gridSpacingRef.get()) : undefined;
        let pointerWorld: Point = world;
        if (mode.gesture.kind === 'move' && gestureModifiersRef.get().shift) {
          const clamped = constrainAxisDelta(world[0] - mode.gesture.start[0], world[1] - mode.gesture.start[1]);
          pointerWorld = [mode.gesture.start[0] + clamped[0], mode.gesture.start[1] + clamped[1]];
        }
        const solved = resolveSelectionTransform(
          mode.gesture, pointerWorld, mode.bounds, pose.zoom, snap, undefined, snapOptionsRef.get(),
        );
        const sizeSnap = enableSnap
          ? applyResizeSizeSnap(mode.gesture, mode.bounds, solved.matrix, solved.pivot, current, excluded, pose.zoom, snapOptionsRef.get())
          : { matrix: solved.matrix, guides: [] as readonly SnapGuideSegment[] };
        const mergedSegments = sizeSnap.guides.length > 0
          ? (solved.guideSegments ? [...solved.guideSegments, ...sizeSnap.guides] : sizeSnap.guides)
          : solved.guideSegments;
        affine.set(previewAffine(sizeSnap.matrix, solved.pivot));
        snapGuides.set(solved.guides);
        snapGuideSegments.set(mergedSegments);
        if (mode.gesture.kind === 'rotate') {
          const deg = rotationDegreesFromGesture(mode.gesture, world);
          scheduleOnRN(notifyTransformPreviewFromUi, { kind: 'rotate', degrees: deg });
          emitSnapFeedback(solved.guides, mergedSegments, deg % 15 === 0);
        } else if (mode.gesture.kind === 'resize') {
          scheduleOnRN(notifyTransformPreviewFromUi, {
            kind: 'resize',
            width: Math.max(1, Math.round(mode.bounds[2] * Math.abs(sizeSnap.matrix[0]))),
            height: Math.max(1, Math.round(mode.bounds[3] * Math.abs(sizeSnap.matrix[3]))),
          });
          emitSnapFeedback(solved.guides, mergedSegments, false);
        } else if (mode.gesture.kind === 'move') {
          scheduleOnRN(notifyTransformPreviewFromUi, {
            kind: 'drag',
            x: Math.round(mode.bounds[0] + sizeSnap.matrix[4]),
            y: Math.round(mode.bounds[1] + sizeSnap.matrix[5]),
          });
          emitSnapFeedback(solved.guides, mergedSegments, false);
        }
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
      panBeginAt.set(null);
      activePointerScreen.set(null);
      dragAutoPanOffset.set([0, 0]);
      lastDragTranslation.set([0, 0]);
      const mode = dragMode.get();
      if (!mode) return;
      dragMode.set(null);
      lastSnapMask.set(0);
      hoverFeedback.set(undefined);
      emitCursor('default');
      scheduleOnRN(notifyInteractionFromUi, false);
      const success = !canceled;
      if (mode.kind === 'pan') {
        if (success && inertiaRef.get() && !reducedMotionRef.get()) {
          const motion = beginCameraInertia(camera.get(), [velocityX, velocityY]);
          if (motion) cameraMotion.set({ kind: 'inertia', startedAt: -1, ...motion });
        }
      } else if (mode.kind === 'ruler') {
        const live = rulerLiveState.get();
        rulerLiveState.set(null);
        if (success && live) scheduleOnRN(notifyRulerChangeFromUi, live);
      } else if (mode.kind === 'pen') {
        const current = penDraft.get();
        const hold = penHoldState.get();
        penDraft.set(null);
        penHoldState.set(null);
        if (success && current) {
          const pose = camera.get();
          const activeRuler = rulerLiveState.get() ?? rulerStateRef.get();
          const snapped = snapPointToStraightedge(activeRuler, [x, y], undefined, mode.rulerEdge);
          const world: Point = snapped.snapped
            ? [(snapped.point[0] - pose.x) / pose.zoom, (snapped.point[1] - pose.y) / pose.zoom]
            : [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const style = penStyleRef.get();
          const pressure = resolvePenPressure(
            pointerType === STYLUS_POINTER_TYPE, stylusData?.pressure, velocityX, velocityY, style.pressure,
          );
          const held = !!hold
            && Math.hypot(x - hold.anchor[0], y - hold.anchor[1]) < PEN_HOLD_MAX_DRIFT_DP
            && Date.now() - hold.since >= PEN_HOLD_SNAP_MS;
          const finalDraft = appendPenSample(current, world, true, pressure);
          scheduleOnRN(commitPenFromUi, finalDraft, style, held);
        }
      } else if (mode.kind === 'pixel-eraser') {
        const pts = pixelEraserPath.get();
        pixelEraserPath.set([]);
        pixelEraserCursor.set(undefined);
        if (success) {
          const pose = camera.get();
          const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const finalPath = pts.length > 0 ? [...pts, world] : [world];
          scheduleOnRN(commitPixelEraseFromUi, finalPath, eraserRadiusRef.get() / pose.zoom);
        }
      } else if (mode.kind === 'eraser') {
        const ids = erasedIds.get();
        erasedIds.set([]);
        if (success && ids.length > 0) scheduleOnRN(commitEraseFromUi, ids);
      } else if (mode.kind === 'lasso') {
        const pts = lassoPoints.get();
        lassoPoints.set(undefined);
        const current = scene.get();
        if (success && pts && pts.length >= 3 && current) {
          scheduleOnRN(applySelectionFromUi, collectLassoHits(current, pts, penIdsRef.get()));
        }
      } else if (mode.kind === 'corner-radius') {
        cornerRadiusPreview.set(null);
        if (success && mode.drag.currentRadius !== mode.drag.startRadius) {
          scheduleOnRN(notifyCornerRadiusChangeFromUi, mode.drag.elementId, mode.drag.currentRadius);
        }
      } else if (mode.kind === 'parametric-handle') {
        scheduleOnRN(notifyTransformPreviewFromUi, null);
        if (success) {
          const pose = camera.get();
          const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
          const current = scene.get();
          const localPt = current ? worldToNodeLocal(current, mode.handle.elementId, world) : world;
          scheduleOnRN(notifyParametricHandleCommitFromUi, mode.handle.id, world, localPt);
        }
      } else if (mode.kind === 'path-edit') {
        const finalContours = pathEditPreview.get();
        pathEditPreview.set(null);
        if (success && finalContours) {
          scheduleOnRN(notifyPathVertexChangeFromUi, mode.elementId, finalContours, true);
        }
      } else if (mode.kind === 'textbox-scale') {
        affine.set(undefined);
        scheduleOnRN(notifyTransformPreviewFromUi, null);
        if (success && Math.abs(mode.drag.currentScale - 1) > 0.01) {
          scheduleOnRN(notifyTextBoxScaleCommitFromUi, mode.drag.elementId, mode.drag.currentScale);
        }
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
        if (success && box && current) {
          scheduleOnRN(applySelectionFromUi, collectMarqueeHits(current, box, marqueeModeRef.get()));
        }
      } else if (mode.kind === 'drag') {
        const deltaWorld = dragOffset(dragQueue.get());
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        scheduleOnRN(notifyTransformPreviewFromUi, null);
        const optionDup = success && (mode.optionDuplicate === true || gestureModifiersRef.get().alt === true);
        if (optionDup && (Math.abs(deltaWorld[0]) > 0.5 || Math.abs(deltaWorld[1]) > 0.5)) {
          dragQueue.set(finishDrag(dragQueue.get(), true));
          scheduleOnRN(notifyOptionDragDuplicateFromUi, [mode.elementId], deltaWorld);
        } else {
          dragQueue.set(finishDrag(dragQueue.get(), !success));
        }
      } else if (mode.kind === 'transform') {
        const preview = affine.get();
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        scheduleOnRN(notifyTransformPreviewFromUi, null);
        const optionDup = success && mode.gesture.kind === 'move'
          && (mode.optionDuplicate === true || gestureModifiersRef.get().alt === true);
        if (optionDup && preview && (Math.abs(preview.matrix[4]) > 0.5 || Math.abs(preview.matrix[5]) > 0.5)) {
          affine.set(undefined);
          scheduleOnRN(notifyOptionDragDuplicateFromUi, mode.ids, [preview.matrix[4], preview.matrix[5]]);
        } else if (success && preview) {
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
          if (success && !mode.preview.candidate) {
            const pose = camera.get();
            const world: Point = [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
            const srcPos = mode.preview.source.anchor.position;
            const dragDp = Math.hypot(world[0] - srcPos[0], world[1] - srcPos[1]) * pose.zoom;
            if (dragDp > 16) {
              scheduleOnRN(notifyConnectToBlankFromUi, mode.preview.source.endpoint, world, [x, y]);
            } else {
              scheduleOnRN(notifyPortTapFromUi, mode.preview.source.endpoint);
            }
          }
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
      panBeginAt.set(null);
      penHoldState.set(null);
      activePointerScreen.set(null);
      dragAutoPanOffset.set([0, 0]);
      lastDragTranslation.set([0, 0]);
      const mode = dragMode.get();
      if (!mode) return;
      dragMode.set(null);
      lastSnapMask.set(0);
      hoverFeedback.set(undefined);
      emitCursor('default');
      scheduleOnRN(notifyInteractionFromUi, false);
      if (mode.kind === 'pen') penDraft.set(null);
      else if (mode.kind === 'ruler') rulerLiveState.set(null);
      else if (mode.kind === 'pixel-eraser') { pixelEraserPath.set([]); pixelEraserCursor.set(undefined); }
      else if (mode.kind === 'eraser') erasedIds.set([]);
      else if (mode.kind === 'lasso') lassoPoints.set(undefined);
      else if (mode.kind === 'corner-radius') cornerRadiusPreview.set(null);
      else if (mode.kind === 'parametric-handle') scheduleOnRN(notifyTransformPreviewFromUi, null);
      else if (mode.kind === 'path-edit') pathEditPreview.set(null);
      else if (mode.kind === 'textbox-scale') { affine.set(undefined); scheduleOnRN(notifyTransformPreviewFromUi, null); }
      else if (mode.kind === 'crop') cropPreview.set(undefined);
      else if (mode.kind === 'connector-control') connectorControlPreview.set(undefined);
      else if (mode.kind === 'marquee') marquee.set(undefined);
      else if (mode.kind === 'drag') {
        dragQueue.set(finishDrag(dragQueue.get(), true));
        snapGuides.set(undefined);
        snapGuideSegments.set(undefined);
        scheduleOnRN(notifyTransformPreviewFromUi, null);
      }
      else if (mode.kind === 'transform') {
        scheduleOnRN(notifyTransformPreviewFromUi, null);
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

  const { zoom, rotate, longPress, tap, hover } = useCanvasSecondaryGestures({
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
  });

  const baseNav = rotate ? RNGH.useSimultaneousGestures(pan, zoom, rotate) : RNGH.useSimultaneousGestures(pan, zoom);
  const navigation = longPress ? RNGH.useSimultaneousGestures(baseNav, longPress) : baseNav;
  const main = RNGH.useCompetingGestures(navigation, tap);
  return hover ? RNGH.useSimultaneousGestures(main, hover) : main;
}
