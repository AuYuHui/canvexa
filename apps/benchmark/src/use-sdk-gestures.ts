import {
  appendPenSample, beginPenDraft, createSmartSnap, createSnapEdges, penStroke, sameEndpoint,
  sampleTransformTimeline, sampleTransformTransition, type CanvasSnap, type Matrix2D, type Point,
  type Rect,
} from '@canvexa/core';
import { previewCanvasAppearance, type CanvasAppearancePreview } from '@canvexa/react-native';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  MouseButton, PointerType, useCompetingGestures, useHoverGesture, usePanGesture, usePinchGesture,
  useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useDerivedValue, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { WORLD_HEIGHT } from './fixtures/scene';
import type { Frame } from './probes/camera';
import { EMPTY_INK } from './probes/ink';
import { dragOffset, finishDrag, startDrag, updateDrag, canvasNodeTransformGuard, sameCanvasSceneStamp } from '@canvexa/react-native/interaction';
import { gridLevel, projectGrid } from './sdk-grid';
import { closestHandle, reconnectAutoPan } from '@canvexa/react-native/interaction';
import {
  canPreview, canPreviewSelection, hitCanvasImageCrop, hitCanvasPathControl, hitSdkScene,
  hitSdkVisualRegion, movedNodes, noMovedNodes, selectionLayout,
} from './sdk-scene';
import { beginSelectionTransform, containsRect, previewAffine, resolveSelectionTransform, selectionRect } from '@canvexa/react-native/interaction';
import { canvasGroupAllows } from '@canvexa/react-native/interaction';
import { overlapsView } from '@canvexa/react-native/interaction';
import { type Action, type EditSource, type InteractionState, type SelectionTarget, affineLabels, dragDistance, moveReconnect, noAffine, renderFrame, sameSelection, sampleImageCrop, samplePathControl, selectNode, selectedControlIndex, selectionEasing, usesSelectionLayout, worldAt } from './sdk-interaction-state';
import type { RefObject } from 'react';
import type { SkImage } from 'react-native-skia';
import type { ImageSnapshot, SceneHandoff } from '@canvexa/react-native/interaction';
import type { Active, AuthorMessage, AuthorRequest, SdkMotionCallbacks, VisualTap } from './sdk-interaction-state';
import type { useSdkCamera } from './sdk-camera';

interface SdkGestureOptions extends SdkMotionCallbacks, Pick<ReturnType<typeof useSdkCamera>, 'camera' | 'coast' | 'pinchBy' | 'foreground' | 'reducedMotion'> {
  readonly width: number;
  readonly fit: number;
  readonly pixelRatio: number;
  readonly selectionTools: boolean;
  readonly indexViewport: boolean;
  readonly smartGuides: boolean;
  readonly measureTopology: boolean;
  readonly setCameraPose: ReturnType<typeof useSdkCamera>['setPose'];
  readonly settleCamera: ReturnType<typeof useSdkCamera>['settle'];
  readonly stopCamera: ReturnType<typeof useSdkCamera>['stop'];
  readonly state: SharedValue<InteractionState>;
  readonly grid: SharedValue<ReturnType<typeof gridLevel> | null>;
  readonly snap: SharedValue<boolean>;
  readonly multiSelect: SharedValue<boolean>;
  readonly active: SharedValue<Active | null>;
  readonly pinch: SharedValue<{ readonly scale: number; readonly focus: Point } | null>;
  readonly atlas: SharedValue<ImageSnapshot<SkImage>>;
  readonly transportStalled: SharedValue<boolean>;
  readonly handoff: SceneHandoff<AuthorMessage>;
  readonly pressureRecoveryPaused: RefObject<boolean>;
  readonly setStatus: (status: string) => void;
  readonly onAuthorRequest: (request: AuthorRequest) => void;
  readonly dispatch: (current: InteractionState) => void;
}
export function useSdkGestures({
  width, fit, pixelRatio, selectionTools, indexViewport, smartGuides, measureTopology,
  camera, setCameraPose, coast, pinchBy, settleCamera, stopCamera, foreground, reducedMotion,
  state, grid, snap, multiSelect, active, pinch, atlas, transportStalled, handoff, pressureRecoveryPaused,
  setStatus, onAuthorRequest, dispatch, reportTransition, interruptTransition,
}: SdkGestureOptions) {
  const panStart = useSharedValue<Point | null>(null);
  const multiTouchTap = useSharedValue(false);
  const visualTap = useSharedValue<VisualTap | null>(null);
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
  }, [active, handoff, interruptTransition, pinch, pressureRecoveryPaused, settleCamera, state]);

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
    const current = state.get();
    const content = renderFrame(current, zoom);
    const viewport: Rect | undefined = indexViewport || content.snapGuides
      ? [(-x - 2) / zoom, (-y - 2) / zoom, (width + 4) / zoom, (fit * WORLD_HEIGHT + 4) / zoom] : undefined;
    return {
      x, y, scale: zoom, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
      sdkBootstrapping: current.bootstrapping,
      grid: level ? { worldSpacing: level.worldSpacing, pixelRatio } : undefined,
      sdkContent: { ...content, imageAtlas: atlas.get(), viewport, imageDensityScale: indexViewport ? zoom * pixelRatio : undefined },
    };
  });

  const gestureLifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = gestureLifetime.current;
    const epoch = ++scope.epoch;
    return () => {
      queueMicrotask(() => {
        if (epoch !== scope.epoch) return;
        const emptyFrame: Frame = {
          x: 0, y: 0, scale: 1, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
          sdkBootstrapping: true,
        };
        if (typeof frame.set === 'function') (frame as SharedValue<Frame>).set(emptyFrame);
        panStart.set(null);
        multiTouchTap.set(false);
        visualTap.set(null);
      });
    };
  }, [frame, multiTouchTap, panStart, visualTap]);

  useFrameCallback(({ timestamp }) => {
    'worklet';
    const previous = grid.get();
    if (!previous || active.get()?.kind === 'affine') return;
    const next = gridLevel(previous, camera.get().zoom, timestamp);
    if (next !== previous) grid.set(next);
  });

  return { gesture, frame, commitAffine, changeSelection, runAction };
}
