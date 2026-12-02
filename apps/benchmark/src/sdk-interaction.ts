import {
  isJsonObject, sameEndpoint, type CameraPose, type CanvasEngine, type CommandIdentity, type ConnectorRoute, type Endpoint, type Point,
  type ReconnectCommand, type ReconnectReceipt, type SceneStamp, type TextEditSession, type TransformCommand,
} from '@canvexa/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  useCompetingGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useAnimatedReaction, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import type { SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import type { Frame } from './probes/camera';
import { EMPTY_INK } from './probes/ink';
import {
  consumeDelivery, dragOffset, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
  type Delivery, type DragQueue,
} from './sdk-drag';
import {
  acceptsReconnect, closestHandle, nearestReconnectPort, reconnectAutoPan, type ReconnectPreview,
} from './sdk-reconnect';
import { canPreview, hitSdkScene, movedNodes, noMovedNodes, prepareSdkScene, type MovedNodes, type SdkRenderFrame, type SdkScene } from './sdk-scene';
import { editorPlacement, type EditorPlacement } from './sdk-text-editor';

const dragDistance = 4;
const connectorRoutes: readonly ConnectorRoute[] = ['straight', 'bezier', 'step', 'smoothstep'];

type Active = { kind: 'pan'; initial: CameraPose } | { kind: 'drag'; zoom: number } | { kind: 'reconnect' };
type Action = 'undo' | 'redo' | 'reload' | 'cycle-connector-route';
type AuthorRequest = { kind: 'drag'; command: TransformCommand }
  | { kind: 'reconnect'; command: ReconnectCommand }
  | { kind: 'action'; action: Action }
  | { kind: 'edit'; elementId: string; pose: CameraPose; stamp: SceneStamp };
type AuthorUpdate =
  | { kind: 'drag'; scene: SdkScene; delivery: Delivery }
  | { kind: 'reconnect'; scene: SdkScene; receipt: ReconnectReceipt }
  | { kind: 'replace'; scene: SdkScene; retainEditor: boolean }
  | { kind: 'fault'; scene: SdkScene };

interface EditorRoute {
  readonly session: TextEditSession;
  readonly placement: EditorPlacement;
  readonly retiringTo: SceneStamp | null;
}

interface InteractionState {
  readonly scene: SdkScene;
  readonly drag: DragQueue;
  readonly moved: MovedNodes;
  readonly selectedConnection: { readonly id: string; readonly elementGeneration: number } | null;
  readonly reconnect: ReconnectGesture | null;
  readonly reconnectSequence: number;
  readonly revision: number;
  readonly locked: boolean;
  readonly halted: boolean;
  readonly topologyTiming?: Omit<NonNullable<SdkRenderFrame['topology']>, 'movedNodes' | 'affectedRoutes'>;
}

interface ReconnectGesture extends ReconnectPreview {
  readonly base: SceneStamp;
  readonly elementGeneration: number;
  readonly pointer: Point;
  readonly previous: Endpoint;
  readonly sequence?: number;
}

function renderFrame({ scene, drag, moved, revision, selectedConnection, reconnect, topologyTiming }: InteractionState, zoom: number): SdkRenderFrame {
  'worklet';
  const last = drag.items[drag.items.length - 1];
  return { scene, moved: moved.mask, delta: dragOffset(drag), dragActive: !!last && !last.ended, revision,
    selectedConnection: selectedConnection?.id ?? null, reconnect, zoom,
    topology: topologyTiming && { ...topologyTiming, movedNodes: moved.indices.length, affectedRoutes: moved.connections.length } };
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

export function useSdkInteraction(
  engine: CanvasEngine, width: number, tile: SkImage, canObservePresentation: boolean, measureTopology: boolean,
) {
  const [initial] = useState(() => prepareSdkScene(engine, tile));
  const [document, setDocument] = useState(engine.document);
  const [status, setStatus] = useState('');
  const [zoom, setZoom] = useState(1);
  const [editor, setEditor] = useState<EditorRoute | null>(null);
  const route = useRef<EditorRoute | null>(null);
  const fit = width / WORLD_WIDTH;
  const camera = useSharedValue<CameraPose>({ x: 0, y: 0, zoom: fit });
  const active = useSharedValue<Active | null>(null);
  const panStart = useSharedValue<Point | null>(null);
  const pinchScale = useSharedValue<number | null>(null);
  const multiTouchTap = useSharedValue(false);
  const state = useSharedValue<InteractionState>({
    scene: initial, drag: emptyDragQueue, moved: noMovedNodes, selectedConnection: null,
    reconnect: null, reconnectSequence: 0, revision: 0, locked: false, halted: false,
  });
  const publication = useSharedValue<(AuthorUpdate & { serial: number }) | null>(null);
  const publicationSerial = useRef(0);

  const publish = useCallback((update: AuthorUpdate) => {
    publication.set({ ...update, serial: ++publicationSerial.current });
  }, [publication]);

  const acknowledge = useCallback((identity: CommandIdentity) => {
    engine.acknowledgeTransform(identity);
  }, [engine]);

  const acknowledgeReconnect = useCallback((identity: CommandIdentity) => {
    engine.acknowledgeReconnect(identity);
  }, [engine]);

  const release = useCallback(() => {
    scheduleOnUI(() => {
      'worklet';
      state.set({ ...state.get(), locked: false });
    });
  }, [state]);

  const closeEditor = useCallback(() => {
    route.current = null;
    setEditor(null);
    release();
  }, [release]);

  const onAuthorRequest = useCallback((request: AuthorRequest) => {
    try {
      if (request.kind === 'edit') {
        if (!canObservePresentation) {
          setStatus('The native window probe is required for in-place editing.');
          release();
          return;
        }
        const { elementId, pose, stamp } = request;
        const scene = engine.scene;
        const target = scene.elements[elementId];
        const placement = target?.textEditable && editorPlacement(target, pose, width, fit * WORLD_HEIGHT);
        if (!placement || stamp.documentGeneration !== scene.stamp.documentGeneration
          || stamp.sceneRevision !== scene.stamp.sceneRevision) {
          setStatus('Bring the card fully into view before editing its label.');
          release();
          return;
        }
        const session = engine.beginTextEdit(elementId);
        const opened = { session, placement, retiringTo: null };
        route.current = opened;
        setEditor(opened);
        setStatus('Use Done to commit the label.');
        return;
      }
      if (request.kind === 'reconnect') {
        const receipt = engine.commitReconnect(request.command);
        const publication = engine.getPublication();
        const incorporated = publication.reconnectCoverage?.some((entry) =>
          entry.receipt.commandId === receipt.commandId && entry.disposition === 'incorporated');
        publish({ kind: 'reconnect', scene: prepareSdkScene(engine, tile), receipt });
        setStatus(receipt.status === 'rejected' ? 'Reconnect rejected · ' + receipt.reason
          : incorporated ? 'Connector reconnected' : 'Reconnect superseded');
      } else if (request.kind === 'action') {
        const { action } = request;
        if (action === 'reload') {
          engine.replaceDocument(engine.save());
          setStatus('JSON saved and reloaded');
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
        } else {
          engine[action]();
          setStatus('');
        }
        publish({ kind: 'replace', scene: prepareSdkScene(engine, tile), retainEditor: false });
      } else {
        const receipt = engine.commitTransform(request.command);
        const { coverage } = engine.getPublication();
        const incorporated = coverage.some((entry) => entry.receipt.commandId === receipt.commandId &&
          entry.disposition === 'incorporated');
        publish({ kind: 'drag', scene: prepareSdkScene(engine, tile), delivery: { receipt, incorporated } });
        console.info('[Canvexa M1]', JSON.stringify({
          event: 'drag-receipt', timestamp: Date.now(), sequence: receipt.sequence,
          status: receipt.status, documentRevision: engine.document.documentRevision,
        }));
        if (receipt.status === 'rejected') setStatus(receipt.reason);
      }
      setDocument(engine.document);
    } catch (error) {
      if (request.kind === 'edit') release();
      else publish({ kind: 'fault', scene: prepareSdkScene(engine, tile) });
      setStatus(String(error));
    }
  }, [canObservePresentation, engine, fit, publish, release, tile, width]);

  const commitEdit = (session: TextEditSession) => {
    const current = route.current;
    if (current?.session !== session || current.retiringTo) return;
    try {
      const commit = session.commit();
      if (!commit) {
        setStatus('Label unchanged');
        closeEditor();
        return;
      }
      const retiring = { ...current, retiringTo: engine.scene.stamp };
      route.current = retiring;
      setEditor(retiring);
      setDocument(engine.document);
      publish({ kind: 'replace', scene: prepareSdkScene(engine, tile), retainEditor: true });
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
    if (!current || !expected || expected.documentGeneration !== stamp.documentGeneration
      || expected.sceneRevision !== stamp.sceneRevision
      || routeEpoch !== current.session.snapshot.routeEpoch) return;
    setStatus('Label committed');
    closeEditor();
  }, [closeEditor]);

  const dispatch = (current: InteractionState) => {
    'worklet';
    const command = nextDragCommand(current.drag);
    state.set(command ? {
      ...current, drag: { ...current.drag, sent: true, sequence: command.sequence },
    } : current);
    if (command) scheduleOnRN(onAuthorRequest, { kind: 'drag', command });
  };

  useAnimatedReaction(
    () => publication.get(),
    (update, previous) => {
      'worklet';
      // React may recreate the mapper while the last publication is still in the mailbox.
      if (!update || update.serial === previous?.serial) return;
      const current = state.get();
      const { documentGeneration, sceneRevision } = update.scene.stamp;
      const currentStamp = current.scene.stamp;
      if (documentGeneration < currentStamp.documentGeneration
        || (documentGeneration === currentStamp.documentGeneration && sceneRevision < currentStamp.sceneRevision)) return;
      if (update.kind === 'reconnect' && (current.reconnect?.sequence !== update.receipt.sequence
        || update.receipt.documentGeneration !== currentStamp.documentGeneration)) return;
      const selected = current.selectedConnection;
      const selectedConnection = selected && update.kind !== 'fault' && documentGeneration === currentStamp.documentGeneration
        && update.scene.nodes.some((node) => node.id === selected.id
          && node.elementGeneration === selected.elementGeneration && node.connection) ? selected : null;
      if (update.kind !== 'drag') {
        const retainEditor = update.kind === 'replace' && update.retainEditor;
        state.set({
          scene: update.scene,
          drag: { ...emptyDragQueue, sequence: documentGeneration === currentStamp.documentGeneration ? current.drag.sequence : 0 },
          moved: noMovedNodes, selectedConnection, reconnect: null,
          reconnectSequence: documentGeneration === currentStamp.documentGeneration ? current.reconnectSequence : 0,
          revision: current.revision + 1, locked: retainEditor,
          halted: update.kind === 'fault',
        });
        if (active.get()?.kind === 'drag' || active.get()?.kind === 'reconnect') active.set(null);
        if (update.kind === 'reconnect') scheduleOnRN(acknowledgeReconnect, update.receipt);
        return;
      }
      let drag = consumeDelivery(current.drag, update.delivery);
      if (drag === current.drag) return;
      let moved = movedNodes(update.scene, drag.guard?.chain[0].id);
      if (!canPreview(update.scene, moved, dragOffset(drag))) {
        drag = { ...emptyDragQueue, sequence: drag.sequence };
        moved = noMovedNodes;
      }
      if (!drag.guard && active.get()?.kind === 'drag') active.set(null);
      scheduleOnRN(acknowledge, update.delivery.receipt);
      dispatch({ ...current, scene: update.scene, drag, moved, selectedConnection, revision: current.revision + 1 });
    },
  );

  const cancelGesture = () => {
    'worklet';
    const gesture = active.get();
    active.set(null);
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
      if (stateName === 'active') return;
      scheduleOnUI(() => {
        'worklet';
        if (active.get()?.kind !== 'reconnect') return;
        active.set(null);
        const current = state.get();
        state.set({ ...current, reconnect: null, revision: current.revision + 1 });
      });
    });
    return () => subscription.remove();
  }, [active, state]);

  useFrameCallback(({ timeSincePreviousFrame }) => {
    'worklet';
    if (active.get()?.kind !== 'reconnect' || timeSincePreviousFrame === null) return;
    const current = state.get();
    if (!current.reconnect) return;
    const pose = camera.get();
    const [dx, dy] = reconnectAutoPan(current.reconnect.pointer, width, fit * WORLD_HEIGHT, timeSincePreviousFrame);
    if (!dx && !dy) return;
    const next = { ...pose, x: pose.x + dx, y: pose.y + dy };
    camera.set(next);
    state.set({ ...current, reconnect: moveReconnect(current.reconnect, current.scene, next, current.reconnect.pointer),
      revision: current.revision + 1 });
  });

  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: dragDistance,
    onTouchesDown: ({ numberOfTouches, allTouches }) => {
      'worklet';
      if (numberOfTouches === 1 && allTouches[0]) panStart.set([allTouches[0].x, allTouches[0].y]);
      if (numberOfTouches > 1 && active.get()?.kind === 'reconnect') cancelGesture();
    },
    onActivate: (event) => {
      'worklet';
      const current = state.get();
      if (pinchScale.get() !== null || current.locked) return;
      const pose = camera.get();
      const start = worldAt(panStart.get() ?? [event.x - event.translationX, event.y - event.translationY], pose);
      const selected = current.selectedConnection;
      const link = selected && !current.halted && !current.drag.items.length
        ? current.scene.nodes.find((node) => node.id === selected.id && node.elementGeneration === selected.elementGeneration) : undefined;
      const side = link?.connection && closestHandle(link.connection.anchors, start, 14 / pose.zoom);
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
      const node = hitSdkScene(renderFrame(current, pose.zoom), start);
      if (!node?.guard) {
        active.set({ kind: 'pan', initial: pose });
      } else if (!current.halted) {
        const drag = startDrag(current.drag, node.guard);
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
        camera.set({ x: pose.x + x, y: pose.y + y, zoom: pose.zoom });
        return;
      }
      const current = state.get();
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

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      if (state.get().locked) return;
      cancelGesture();
      pinchScale.set(1);
    },
    onUpdate: (event) => {
      'worklet';
      const previous = pinchScale.get();
      if (previous === null || !Number.isFinite(event.scale) || event.scale <= 0) return;
      const pose = camera.get();
      const zoom = Math.min(32, Math.max(1 / 64, pose.zoom * event.scale / previous));
      const ratio = zoom / pose.zoom;
      camera.set({
        x: event.focalX - (event.focalX - pose.x) * ratio,
        y: event.focalY - (event.focalY - pose.y) * ratio,
        zoom,
      });
      pinchScale.set(event.scale);
    },
    onFinalize: () => {
      'worklet';
      if (pinchScale.get() === null) return;
      pinchScale.set(null);
      scheduleOnRN(setZoom, camera.get().zoom / fit);
    },
  });
  const runAction = (action: Action | 'edit', elementId?: string) => {
    'worklet';
    const current = state.get();
    if (current.locked || current.halted || current.drag.items.length || active.get() || pinchScale.get() !== null) return;
    if (action === 'edit' && !elementId) return;
    state.set({ ...current, locked: true });
    if (action === 'edit' && elementId) {
      scheduleOnRN(onAuthorRequest, { kind: 'edit', elementId, pose: camera.get(), stamp: current.scene.stamp });
    } else if (action !== 'edit') {
      scheduleOnRN(onAuthorRequest, { kind: 'action', action });
    }
  };

  const tap = useTapGesture({
    maxDistance: dragDistance,
    onTouchesDown: ({ numberOfTouches }) => {
      'worklet';
      if (numberOfTouches > 1) multiTouchTap.set(true);
    },
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || multiTouchTap.get()) return;
      const current = state.get();
      if (current.locked || current.halted || current.drag.items.length || active.get() || pinchScale.get() !== null) return;
      const pose = camera.get();
      const node = hitSdkScene(renderFrame(current, pose.zoom), worldAt([x, y], pose));
      const selectedConnection = node?.connection ? { id: node.id, elementGeneration: node.elementGeneration } : null;
      if (current.selectedConnection?.id !== selectedConnection?.id) {
        state.set({ ...current, selectedConnection, revision: current.revision + 1 });
      }
      if (node?.textEditable) runAction('edit', node.id);
    },
    onFinalize: () => {
      'worklet';
      multiTouchTap.set(false);
    },
  });
  const manipulation = useSimultaneousGestures(pan, pinch);
  const gesture = useCompetingGestures(manipulation, tap);

  const frame = useDerivedValue<Frame>(() => {
    const { x, y, zoom } = camera.get();
    return {
      x, y, scale: zoom, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
      sdkContent: renderFrame(state.get(), zoom),
    };
  });

  const requestAction = (action: Action) => scheduleOnUI(runAction, action);
  const requestEdit = (elementId: string) => scheduleOnUI(runAction, 'edit', elementId);

  return {
    frame, gesture, document, status, zoom, editor, requestAction, requestEdit, commitEdit, cancelEdit,
    onEditorActivationFailure, onEditorSceneObserved,
  };
}
