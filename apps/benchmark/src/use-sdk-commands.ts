import {
  fitCameraToBounds, getCanvasSemanticNode, getSceneBounds, sampleTransformTimeline,
  sampleTransformTransition, type CameraCenter, type CameraPose, type CanvasSemanticAction,
  type CanvasSemanticIdentity, type PreparedCameraTimeline, type PreparedTransformTimeline,
  type Point, type SceneStamp, type SelectionArrangement, type TransformTransition,
} from '@canvexa/core';
import { previewCanvasAppearance, type CanvasAppearanceProgram } from '@canvexa/react-native';
import { useCallback } from 'react';
import { useFrameCallback } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import { B03_IMAGE_WIDTH, B03_THUMBNAIL_WIDTH } from './fixtures/b03';
import { type CameraPlaybackAction } from './sdk-camera';
import { sameCanvasSceneStamp } from '@canvexa/react-native/interaction';
import { gridLevel } from './sdk-grid';
import { canPreviewSelection, selectionLayout } from './sdk-scene';
import { previewAffine, selectionControls } from '@canvexa/react-native/interaction';
import { canvasGroupAllows, enterCanvasGroupScope, resolveCanvasGroupScope } from '@canvexa/react-native/interaction';
import { type Action, type CameraCommand, type EditingTool, type InteractionState, type ProjectionProbe, type SelectionCommand, lodReplay, noAffine, selectNode, selectedControlIndex, usesSelectionLayout } from './sdk-interaction-state';
import type { CanvasEngine } from '@canvexa/core';
import type { SharedValue } from 'react-native-reanimated';
import type { Active, AuthorRequest, SdkMotionCallbacks } from './sdk-interaction-state';
import type { useSdkCamera } from './sdk-camera';
import type { useSdkGestures } from './use-sdk-gestures';

interface SdkCommandOptions extends SdkMotionCallbacks,
  Pick<ReturnType<typeof useSdkGestures>, 'commitAffine' | 'changeSelection' | 'runAction'>,
  Pick<ReturnType<typeof useSdkCamera>, 'camera' | 'fitTo' | 'navigate' | 'controlPlayback' | 'foreground' | 'reducedMotion'> {
  readonly engine: CanvasEngine;
  readonly width: number;
  readonly fit: number;
  readonly pixelRatio: number;
  readonly indexViewport: boolean;
  readonly selectedIds: readonly string[];
  readonly setCameraPose: ReturnType<typeof useSdkCamera>['setPose'];
  readonly settleCamera: ReturnType<typeof useSdkCamera>['settle'];
  readonly stopCamera: ReturnType<typeof useSdkCamera>['stop'];
  readonly state: SharedValue<InteractionState>;
  readonly grid: SharedValue<ReturnType<typeof gridLevel> | null>;
  readonly snap: SharedValue<boolean>;
  readonly multiSelect: SharedValue<boolean>;
  readonly active: SharedValue<Active | null>;
  readonly pinch: SharedValue<{ readonly scale: number; readonly focus: Point } | null>;
  readonly lodRun: SharedValue<{ readonly start: number; readonly step: number } | null>;
  readonly transportStalled: SharedValue<boolean>;
  readonly dropNextAcknowledgement: SharedValue<boolean>;
  readonly pausePublication: SharedValue<boolean>;
  readonly pressureTarget: SharedValue<{ readonly documentRevision: number; readonly releasedAt: number;
    readonly producerHolds: number; readonly maxNativePending: number } | null>;
  readonly definitionRequest: SharedValue<number>;
  readonly setStatus: (status: string) => void;
  readonly setMultiSelectEnabled: (active: boolean) => void;
  readonly setTool: (tool: EditingTool) => void;
  readonly setGridEnabled: (enabled: boolean) => void;
  readonly setSnapEnabled: (enabled: boolean) => void;
  readonly onAuthorRequest: (request: AuthorRequest) => void;
  readonly runProjectionBurst: (probe: ProjectionProbe) => void;
  readonly beginDefinitionUpdate: (requestId: number, rejectAbi: boolean) => void;
}
export function useSdkCommands({
  engine, width, fit, pixelRatio, indexViewport, selectedIds,
  camera, setCameraPose, fitTo, settleCamera, stopCamera, navigate, controlPlayback, foreground, reducedMotion,
  state, grid, snap, multiSelect, active, pinch, lodRun, transportStalled, dropNextAcknowledgement, pausePublication, pressureTarget, definitionRequest,
  setStatus, setMultiSelectEnabled, setTool, setGridEnabled, setSnapEnabled, onAuthorRequest, reportTransition, interruptTransition,
  commitAffine, changeSelection, runAction, runProjectionBurst, beginDefinitionUpdate,
}: SdkCommandOptions) {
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

  const requestCameraPose = (pose: CameraPose) => {
    scheduleOnUI(applyCamera, pose, engine.scene.stamp);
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

  return { navigateCamera, requestCameraPlayback, requestCamera, requestCameraPose, toggleGrid, toggleSnap, toggleMultiSelect, selectParentGroup, requestSelectionEdit, requestArrangement, requestGroupEditing, toggleEditorTool, flipSelection, startSelectionTransition, cancelSelectionTransition, controlTimeline, runLod, requestAction, requestEdit, requestSemanticAction, requestDefinitionUpdate, requestProjectionBurst, requestInspector };
}
