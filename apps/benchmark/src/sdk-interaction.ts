import {
  type CanvasEngine, type CanvasInspectorModel, type DefinitionInstallReceipt, type Matrix2D,
  type Point, type PreparedDefinitionUpdate,
} from '@canvexa/core';
import { exampleCardVariants } from '@canvexa/example-card';
import { useSceneHandoffMailbox, type RecordingTimings } from '@canvexa/react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PixelRatio } from 'react-native';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { Skia, type SkImage, type SkTypefaceFontProvider } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import type { PreparedB10Effect } from './probes/b10';
import { B07_ORIGIN, B07_PRODUCER_HOLD_MS, B07_WRITES, performB07Write } from './probes/b07';
import type { SdkFrameSample } from './hosts/graphite-host';
import { useSdkCamera } from './sdk-camera';
import {
  acknowledgeDefinitionInstallation, consumeDelivery, dragOffset, emptyDragQueue, nextDragCommand,
  applyCanvasSceneDelta, CANVAS_SCENE_DELTA_LIMITS, canActivateCanvasScene, canvasSceneDeltaExpired, decodeCanvasSceneSnapshot, emptyCanvasScene,
  sameCanvasSceneStamp, SceneResourceLifecycle, type ImageCacheLimits,
} from '@canvexa/react-native/interaction';
import { gridLevel } from './sdk-grid';
import {
  canPreview, clearImplicitPolicyPictures, disposePreparationCache, movedNodes, noMovedNodes, prepareSdkScene, selectionLayout,
  type SdkPreparationCache, type SdkRenderFrame, type SdkScene,
} from './sdk-scene';
import { canvasGroupAllows, resolveCanvasGroupScope, sameCanvasGroupPath, type CanvasGroupPath } from '@canvexa/react-native/interaction';
import { useSdkImages } from './sdk-images';
import { type Active, type AuthorMessage, type AuthorUpdate, type AuthorWireMessage, type DefinitionInstallation, type EditingTool, type EditorRoute, type InteractionState, type PendingDefinition, type ProjectionProbe, type RunningTransition, type SceneAcknowledgement, sameSelection, sceneStalledStatus, selectedControlIndex, selectionAfterPublication, usesSelectionLayout } from './sdk-interaction-state';
import { createAuthorHandoff } from './sdk-author-handoff';
import { useSdkAuthorActions } from './use-sdk-author-actions';
import { useSdkGestures } from './use-sdk-gestures';
import { useSdkCommands } from './use-sdk-commands';

function initialInteractionState(stamp: SdkScene['stamp']): InteractionState {
  return {
    scene: emptyCanvasScene(stamp), bootstrapping: true, drag: emptyDragQueue, moved: noMovedNodes,
    selection: [], groupScope: null, tool: 'point', layout: null,
    reconnect: null, reconnectSequence: 0, revision: 0, locked: true, halted: false,
  };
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
  const [initialStamp] = useState(() => engine.scene.stamp);
  const [prepareMs, setPrepareMs] = useState(0);
  const preparationCache = useRef<SdkPreparationCache>({ pictures: new Map(), strokes: new Map() });
  const prepare = useCallback(() => prepareWithCache(preparationCache.current), [prepareWithCache]);
  const [document, setDocument] = useState(engine.document);
  const [resources] = useState(() => new SceneResourceLifecycle());
  const { atlas, status: imageStatus, requestOriginals, pinImages } = useSdkImages(engine, document, tile, imageBudgets, false, resources.ledger);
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

  const pinch = useSharedValue<{ readonly scale: number; readonly focus: Point } | null>(null);

  const state = useSharedValue(() => initialInteractionState(initialStamp));
  const { slot: publication, send: sendPublication, close: closeMailbox } = useSceneHandoffMailbox<AuthorWireMessage>();
  const acknowledgementProbe = useSharedValue(0);
  const transportStalled = useSharedValue(false);
  const [{ handoff, consume: consumePublication, recover: recoverPublication, close: closePublications }] = useState(() =>
    createAuthorHandoff(null, engine, sendPublication, (serial) => acknowledgementProbe.set(serial), (stalled) => {
      transportStalled.set(stalled);
      setStatus((previous) => stalled ? sceneStalledStatus : previous === sceneStalledStatus ? '' : previous);
    }, resources));
  const consumedPublication = useSharedValue<SceneAcknowledgement | null>(null);
  const dropNextAcknowledgement = useSharedValue(false);
  const requestedRecovery = useSharedValue<{ serial: number; attempt: 0 | 1 } | null>(null);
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

  const lifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = lifetime.current;
    const epoch = ++scope.epoch;
    if (!handoff.stats.sent) handoff.publishLatest(() => {
      const start = performance.now();
      const scene = prepare();
      setPrepareMs(performance.now() - start);
      return { kind: 'replace', scene, retainEditor: false };
    });
    return () => {
      // A development remount can reuse the same React state and transport.
      queueMicrotask(() => {
        if (epoch !== scope.epoch) return;
        if (pressureTimer.current !== undefined) clearTimeout(pressureTimer.current);
        if (pendingDefinition.current !== null) {
          clearTimeout(pendingDefinition.current.timeout);
          pendingDefinition.current = null;
        }
        closeMailbox();
        consumedPublication.set(null);
        installedDefinition.set(null);
        active.set(null);
        pinch.set(null);
        lodRun.set(null);
        pressureTarget.set(null);
        requestedRecovery.set(null);
        grid.set(null);
        const retiredCache = preparationCache.current;
        preparationCache.current = { pictures: new Map(), strokes: new Map() };
        const resetState = initialInteractionState(initialStamp);
        state.set(resetState);
        const finishDispose = () => {
          closePublications();
          disposePreparationCache(retiredCache);
          clearImplicitPolicyPictures(engine, true);
          if (typeof scheduleOnUI === 'function') {
            scheduleOnUI(() => {
              'worklet';
              try {
                if (typeof Skia.purgeGpuResources === 'function') Skia.purgeGpuResources();
              } catch {
                // Ignore when GPU is unavailable.
              }
              try {
                const collectGarbage = (globalThis as { __workletsCollectGarbage?: () => void }).__workletsCollectGarbage;
                if (typeof collectGarbage === 'function') collectGarbage();
              } catch {
                // Ignore when GC hook is unavailable.
              }
            });
          }
        };
        if (typeof scheduleOnUI === 'function' && typeof scheduleOnRN === 'function') {
          scheduleOnUI(() => {
            'worklet';
            state.set(resetState);
            scheduleOnRN(finishDispose);
          });
        } else {
          finishDispose();
        }
      });
    };
  }, [
    active, closeMailbox, closePublications, consumedPublication, engine, grid, handoff, initialStamp,
    installedDefinition, lodRun, pinch, prepare, pressureTarget, requestedRecovery, state,
  ]);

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
        preparedAt: Date.now(), testSnapshotRecovery: expireDelta,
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

  const reportProjectionSubmission = useCallback((documentRevision: number, delayMs: number, producerHolds: number,
    maxNativePending: number, phases?: RecordingTimings) => {
    console.info('[Canvexa B07 projection]', JSON.stringify({ event: 'submitted', documentRevision, afterReleaseMs: delayMs,
      producerHolds, maxNativePending, phases }));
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
        target.producerHolds, maxNativePending, sample.timings);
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

  const { onAuthorRequest, cancelInspector, applyInspector, commitEdit, cancelEdit, onEditorActivationFailure, onEditorSceneObserved } = useSdkAuthorActions({
    engine, width, fit, canObservePresentation, observeColdEffect, prepare, publish, handoff, release,
    setDocument, setStatus, setTransferBusy, setEditor, setInspector, routeRef: route, inspectorRouteRef: inspectorRoute,
    inspectorOriginRef: inspectorOrigin, nextGroupIdRef: nextGroupId, nextPenIdRef: nextPenId,
  });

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
      const measure = 'pressure' in received && !!received.pressure;
      let decodeMs = 0;
      let validateMs = 0;
      let message: AuthorMessage;
      if (received.kind === 'delta') {
        const started = measure ? performance.now() : 0;
        const now = Date.now();
        const expired = canvasSceneDeltaExpired(received.enqueuedAt, now, CANVAS_SCENE_DELTA_LIMITS.ageMs);
        const activeScene = state.get().scene;
        const scene = expired ? null : applyCanvasSceneDelta(activeScene, received.delta);
        if (!scene) {
          const requested = requestedRecovery.get();
          if (requested?.serial !== envelope.serial || requested.attempt !== received.attempt) {
            requestedRecovery.set({ serial: envelope.serial, attempt: received.attempt });
            const reason = expired && sameCanvasSceneStamp(activeScene.stamp, received.delta.base) ? 'expired-delta' : 'missed-baseline';
            scheduleOnRN(recoverPublication, envelope.serial, received.attempt, reason, now - received.enqueuedAt);
          }
          return;
        }
        if (measure) decodeMs = performance.now() - started;
        message = { kind: 'replace', scene, retainEditor: received.retainEditor, select: received.select, pressure: received.pressure };
      } else if ('snapshot' in received) {
        const { snapshot, ...update } = received;
        const started = measure ? performance.now() : 0;
        if (!canActivateCanvasScene(state.get().scene.stamp, snapshot.stamp)) {
          publication.set(null);
          const acknowledgement = { serial: envelope.serial, stamp: state.get().scene.stamp, appliedAt: Date.now(), applied: false };
          consumedPublication.set(acknowledgement);
          scheduleOnRN(consumePublication, acknowledgement, 'direct');
          return;
        }
        if (measure) validateMs = performance.now() - started;
        try {
          message = { ...update, scene: decodeCanvasSceneSnapshot(snapshot) };
          if (measure) decodeMs = performance.now() - started - validateMs;
        } catch {
          publication.set(null);
          // Keep the active content and let the same-serial recovery path request one fresh delivery.
          return;
        }
      } else {
        message = received;
      }
      let applied = false;
      const installStarted = measure ? performance.now() : 0;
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
        if (!canActivateCanvasScene(currentStamp, update.scene.stamp)) return;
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
        const acknowledgement: SceneAcknowledgement = { serial: envelope.serial, stamp: state.get().scene.stamp, appliedAt: Date.now(), applied,
          ...(measure ? { phases: { serializeMs: envelope.serializeMs, transportAndMaterializeMs: envelope.transportAndMaterializeMs,
            decodeMs, validateMs, installAndActivateMs: performance.now() - installStarted } } : {}) };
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

  const { gesture, frame, commitAffine, changeSelection, runAction } = useSdkGestures({
    width, fit, pixelRatio, selectionTools, indexViewport, smartGuides, measureTopology,
    camera, setCameraPose, coast, pinchBy, settleCamera, stopCamera, foreground, reducedMotion,
    state, grid, snap, multiSelect, active, pinch, atlas, transportStalled, handoff, pressureRecoveryPaused,
    setStatus, onAuthorRequest, dispatch, reportTransition, interruptTransition,
  });

  const { navigateCamera, requestCameraPlayback, requestCamera, requestCameraPose, toggleGrid, toggleSnap, toggleMultiSelect, selectParentGroup, requestSelectionEdit, requestArrangement, requestGroupEditing, toggleEditorTool, flipSelection, startSelectionTransition, cancelSelectionTransition, controlTimeline, runLod, requestAction, requestEdit, requestSemanticAction, requestDefinitionUpdate, requestProjectionBurst, requestInspector } = useSdkCommands({
    engine, width, fit, pixelRatio, indexViewport, selectedIds,
    camera, setCameraPose, fitTo, settleCamera, stopCamera, navigate, controlPlayback, foreground, reducedMotion,
    state, grid, snap, multiSelect, active, pinch, lodRun, transportStalled, dropNextAcknowledgement, pausePublication, pressureTarget, definitionRequest,
    setStatus, setMultiSelectEnabled, setTool, setGridEnabled, setSnapEnabled, onAuthorRequest, reportTransition, interruptTransition,
    commitAffine, changeSelection, runAction, runProjectionBurst, beginDefinitionUpdate,
  });

  return {
    resourceLedger: resources.ledger,
    frame, gesture, camera, navigateCamera, requestCameraPlayback, document, status, transferBusy, imageStatus, prepareMs, zoom, motionLabel, editor, selectedIds, gridEnabled,
    requestCamera, requestCameraPose, toggleGrid, toggleSnap, snapEnabled, toggleMultiSelect, multiSelectEnabled, selectParentGroup, requestSelectionEdit, requestArrangement,
    groupPath, requestGroupEditing,
    tool, toggleEditorTool, flipSelection, transitioning, startSelectionTransition, cancelSelectionTransition, controlTimeline, timelineState,
    runLod, requestOriginals, pinImages, requestAction, requestEdit, requestSemanticAction, requestDefinitionUpdate,
    requestProjectionBurst, projectionPressure, producerHoldUntil, observeProjection,
    commitEdit, cancelEdit, inspector, requestInspector, applyInspector, cancelInspector,
    onEditorActivationFailure, onEditorSceneObserved,
  };
}
