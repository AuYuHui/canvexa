import {
  boundCamera, cameraPinch, localPoint, solveConnectorControl, type CanvasEngine, type CameraPose, type CanvasToolGesture, type ConnectCommand, type ConnectorControlCommand, type ReconnectCommand,
  type ConnectorControlHandle, type Point,
} from '@canvexa/core';
import {
  canPreview, hitCanvasConnectorControl, hitCanvasTextCaret, hitCanvasTextHandle, movedNodes, type hitSdkScene,
  noMovedNodes,
} from '@canvexa/react-native';
import {
  acceptsNewConnection, advanceCanvasTouch, closestHandle, dragOffset, finishDrag, nearestReconnectPort,
  sameCanvasSceneStamp, selectCanvasTextRange, startDrag, updateDrag, type CanvasContact,
  type CanvasTouchPacket, type CanvasTouchSession, type ConnectPreview, type SceneConnectionPort,
} from '@canvexa/react-native/interaction';
import { useCallback } from 'react';
import { GestureStateManager, PointerType, useManualGesture, type GestureTouchEvent } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { content, worldPoint, type ActiveReconnect, type CapturedCanvasTouch, type FrameState } from './consumer-frame';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

interface ConsumerGestureOptions {
  readonly engine: CanvasEngine;
  readonly viewport: Point;
  readonly camera: SharedValue<CameraPose>;
  readonly state: SharedValue<FrameState>;
  readonly capturedTouch: SharedValue<CapturedCanvasTouch | null>;
  readonly touchSession: SharedValue<CanvasTouchSession | null>;
  readonly setStatus: (status: string) => void;
  readonly setSelected: (id: string | undefined) => void;
  readonly runToolGesture: (request: CanvasToolGesture) => void;
  readonly hit: (current: FrameState, point: Point) => ReturnType<typeof hitSdkScene>;
  readonly commitReconnect: (command: ReconnectCommand) => void;
  readonly commitConnect: (command: Omit<ConnectCommand, 'connectorId'>) => void;
  readonly commitRouteControl: (command: ConnectorControlCommand) => void;
  readonly updateReconnect: (current: FrameState, reconnect: ActiveReconnect, point: Point) => ActiveReconnect;
  readonly updateConnection: (current: FrameState, source: SceneConnectionPort, pose: CameraPose, point: Point) => ConnectPreview;
  readonly dispatch: (next: FrameState) => void;
}
export function useConsumerGestures({
    engine, viewport, camera, state, capturedTouch, touchSession, setStatus, setSelected,
    runToolGesture, hit, commitReconnect, commitConnect, commitRouteControl, updateReconnect, updateConnection, dispatch,
}: ConsumerGestureOptions) {
  const touchSequence = useSharedValue(0);
  const pointerType = useSharedValue<PointerType | null>(null);
  const reportTextSelection = useCallback((start: number, end: number) => {
    setStatus(start === end ? 'Caret ' + start : 'Text selected ' + start + '–' + end);
    console.info('[Canvexa text selection]', JSON.stringify({ event: 'range', start, end, at: Date.now(),
      documentRevision: engine.document.documentRevision }));
  }, [engine, setStatus]);

  const reportTouch = useCallback((event: string, sessionId: number, attributes: Readonly<Record<string, unknown>>) => {
    console.info('[Canvexa touch]', JSON.stringify({ event, sessionId, documentRevision: engine.document.documentRevision, ...attributes }));
  }, [engine]);

  const captureTouch = (contact: CanvasContact, sessionId: number, timestamp: number) => {
    'worklet';
    const current = state.get();
    const pose = camera.get();
    const point = worldPoint(pose, contact.x, contact.y);
    const node = hit(current, point);
    let textPick: CapturedCanvasTouch['textPick'];
    const layout = current.textLayout;
    if (layout && node?.id === layout.elementId) {
      const frame = content(current, pose.zoom);
      const prior = current.textRange;
      const handle = prior && hitCanvasTextHandle(frame, layout, prior, point);
      const anchor = handle && prior ? prior[handle === 'anchor' ? 'focus' : 'anchor'] : hitCanvasTextCaret(frame, layout, point);
      if (anchor) textPick = { anchor, prior, handle: !!handle };
    }
    const selected = current.selectedConnection && current.scene.nodes.find(({ id }) => id === current.selectedConnection);
    let reconnect: ActiveReconnect | null = null;
    let routeHandle: ConnectorControlHandle | null = null;
    if (!textPick && !current.drag.items.length && selected && selected.connection && !selected.locked) {
      const { connection } = selected;
      if (current.editingRoute === selected.id) routeHandle = hitCanvasConnectorControl(selected, point, pose.zoom);
      const side = current.editingRoute === selected.id ? null : closestHandle(connection.anchors, point, 14 / pose.zoom, connection.visibleHandles);
      if (side) {
        reconnect = { base: current.scene.stamp, elementGeneration: selected.elementGeneration, previous: connection[side],
          preview: { connectorId: selected.id, side, anchor: connection.anchors[side === 'source' ? 0 : 1], candidate: null, valid: false } };
      }
    }
    const [left, top] = worldPoint(pose, 0, 0);
    const port = !textPick && !current.tool && !current.drag.items.length && !reconnect && !routeHandle
      ? nearestReconnectPort(current.scene.reconnectPorts, point, 14 / pose.zoom,
        [left, top, viewport[0] / pose.zoom, viewport[1] / pose.zoom]) : null;
    const connectionSource = port && acceptsNewConnection(port, 'source') ? port : null;
    const target = reconnect || routeHandle ? selected || null : node;
    const path: string[] = [];
    for (let index = target ? current.scene.nodes.indexOf(target) : -1; index >= 0; index = current.scene.nodes[index].parentIndex) {
      path.unshift(current.scene.nodes[index].id);
    }
    capturedTouch.set({ base: current.scene.stamp, pose, tool: current.tool, extensionRevision: current.extensionRevision, reconnect, routeHandle, textPick,
      connectionSource, target: target ? { id: target.id, generation: target.elementGeneration, connection: !!target.connection } : null });
    scheduleOnRN(reportTouch, 'capture', sessionId, {
      pointerId: contact.id, timestamp, viewport: [contact.x, contact.y], screen: [contact.absoluteX, contact.absoluteY], world: point,
      local: target ? localPoint(target.matrix, ...point) : null, path,
    });
  };

  const finishMotion = (canceled: boolean, contact?: CanvasContact, capture?: CapturedCanvasTouch | null) => {
    'worklet';
    const current = state.get();
    if (current.locked) return;
    if (capture?.textPick) {
      if (!current.textLayout || !sameCanvasSceneStamp(current.scene.stamp, capture.base)) return;
      if (canceled) {
        state.set({ ...current, textRange: capture.textPick.prior, revision: current.revision + 1 });
      } else if (current.textRange) {
        scheduleOnRN(reportTextSelection, current.textRange.start, current.textRange.end);
      }
      return;
    }
    if (current.connecting) {
      const { base, preview: { source, candidate, valid } } = current.connecting;
      if (canceled || !valid || !candidate) {
        state.set({ ...current, connecting: undefined, revision: current.revision + 1 });
        scheduleOnRN(setStatus, 'Connection cancelled');
        return;
      }
      const sequence = current.connectSequence + 1;
      state.set({ ...current, locked: true, connectSequence: sequence, revision: current.revision + 1 });
      scheduleOnRN(commitConnect, {
        originId: 'consumer-connect', sequence, base,
        source: { endpoint: source.endpoint, elementGeneration: source.elementGeneration },
        target: { endpoint: candidate.endpoint, elementGeneration: candidate.elementGeneration },
      });
      return;
    }
    const routeDrag = current.routeDrag;
    if (routeDrag) {
      const commit = !canceled && !!routeDrag.preview?.offset;
      state.set({ ...current, locked: commit, routeDrag: commit ? routeDrag : undefined, revision: current.revision + 1 });
      if (commit) scheduleOnRN(commitRouteControl, routeDrag.command);
      else scheduleOnRN(setStatus, canceled ? 'Route control cancelled' : 'Route control unchanged');
      return;
    }
    const reconnect = current.reconnect;
    if (reconnect) {
      const finished = !canceled && contact
        ? updateReconnect(current, reconnect, worldPoint(camera.get(), contact.x, contact.y)) : null;
      if (!finished?.preview.valid || !finished.preview.candidate) {
        state.set({ ...current, reconnect: null, revision: current.revision + 1 });
        scheduleOnRN(setStatus, 'Reconnect cancelled');
        return;
      }
      const { preview, base, elementGeneration } = finished;
      const sequence = current.reconnectSequence + 1;
      state.set({ ...current, locked: true, reconnectSequence: sequence, reconnect: finished, revision: current.revision + 1 });
      scheduleOnRN(commitReconnect, { originId: 'consumer-reconnect', sequence, base, elementGeneration,
        connectorId: preview.connectorId, side: preview.side, next: finished.preview.candidate.endpoint });
      return;
    }
    const drag = finishDrag(current.drag, canceled);
    if (drag !== current.drag) dispatch({ ...current, drag, moved: drag.guard ? current.moved : noMovedNodes, revision: current.revision + 1 });
  };

  const motion = (capture: CapturedCanvasTouch, contact: CanvasContact, [dx, dy]: Point, beginning: boolean) => {
    'worklet';
    let current = state.get();
    const { stamp } = current.scene;
    if (current.locked || stamp.documentGeneration !== capture.base.documentGeneration || stamp.registryRevision !== capture.base.registryRevision) return;
    if (capture.textPick) {
      const layout = current.textLayout;
      if (!layout || !sameCanvasSceneStamp(stamp, capture.base)) return;
      const pose = camera.get();
      const focus = hitCanvasTextCaret(content(current, pose.zoom), layout, worldPoint(pose, contact.x, contact.y), true);
      const anchor = capture.textPick.anchor;
      if (focus) state.set({ ...current, textRange: selectCanvasTextRange(layout, anchor, focus), revision: current.revision + 1 });
      return;
    }
    if (capture.connectionSource) {
      if (!sameCanvasSceneStamp(stamp, capture.base) || (!beginning && !current.connecting)) return;
      const pointer: Point = [contact.x, contact.y];
      const preview = updateConnection(current, capture.connectionSource, camera.get(), pointer);
      state.set({ ...current, connecting: { base: capture.base, preview, pointer }, revision: current.revision + 1 });
      return;
    }
    if (!capture.target) {
      const pose = capture.pose;
      camera.set(boundCamera({ ...pose, x: pose.x + dx, y: pose.y + dy }, viewport));
      return;
    }
    if (capture.routeHandle) {
      const { id, generation } = capture.target;
      if (current.editingRoute !== id || !sameCanvasSceneStamp(stamp, capture.base)) return;
      const node = current.scene.nodes.find((item) => item.id === id && item.elementGeneration === generation);
      if (!node?.connection || node.locked || !node.opacity) return;
      const { index, world: [x, y] } = capture.routeHandle;
      const world: Point = [x + dx / capture.pose.zoom, y + dy / capture.pose.zoom];
      const preview = solveConnectorControl(node.connection, index, world);
      state.set({ ...current, routeDrag: { preview, command: { id, index, world, base: capture.base, elementGeneration: generation } },
        revision: current.revision + 1 });
      return;
    }
    if (capture.reconnect) {
      const reconnect = beginning && stamp.sceneRevision === capture.base.sceneRevision
        && current.selectedConnection === capture.reconnect.preview.connectorId ? capture.reconnect : current.reconnect;
      if (!reconnect) return;
      state.set({ ...current, reconnect: updateReconnect(current, reconnect, worldPoint(camera.get(), contact.x, contact.y)),
        revision: current.revision + 1 });
      return;
    }
    const { id, generation } = capture.target;
    if (beginning) {
      const node = current.scene.nodes.find((candidate) => candidate.id === id && candidate.elementGeneration === generation);
      if (!node?.guard) return;
      const drag = startDrag(current.drag, node.guard);
      if (drag === current.drag) return;
      current = { ...current, drag, moved: movedNodes(current.scene, node.id), selected: node.id, selectedConnection: null, editingRoute: null };
      state.set({ ...current, revision: current.revision + 1 });
      scheduleOnRN(setSelected, node.id);
    }
    if (current.drag.guard?.chain[0].id !== id || current.drag.guard.chain[0].elementGeneration !== generation) return;
    const zoom = capture.pose.zoom;
    const drag = updateDrag(current.drag, [dx / zoom, dy / zoom]);
    if (canPreview(current.scene, current.moved, dragOffset(drag)) && drag !== current.drag) {
      state.set({ ...current, drag, revision: state.get().revision + 1 });
    }
  };

  const pressTarget = (capture: CapturedCanvasTouch, gesture: CanvasToolGesture['gesture'], contact: CanvasContact) => {
    'worklet';
    const current = state.get();
    const { stamp } = current.scene;
    if (capture.routeHandle || current.locked || current.drag.items.length || stamp.documentGeneration !== capture.base.documentGeneration
      || stamp.sceneRevision !== capture.base.sceneRevision || current.tool?.epoch !== capture.tool?.epoch) return;
    if (capture.textPick && current.textLayout) {
      if (capture.textPick.handle) return;
      const { anchor } = capture.textPick;
      state.set({ ...current, textRange: selectCanvasTextRange(current.textLayout, anchor, anchor), revision: current.revision + 1 });
      scheduleOnRN(reportTextSelection, anchor.offset, anchor.offset);
      return;
    }
    const point = worldPoint(camera.get(), contact.x, contact.y);
    const node = hit(current, point);
    if (!capture.reconnect && (node?.id !== capture.target?.id || node?.elementGeneration !== capture.target?.generation)) return;
    if (capture.tool) {
      if (capture.reconnect || !node || capture.tool.gesture !== gesture || current.extensionRevision !== capture.extensionRevision) return;
      const hold = gesture === 'long-press';
      const sequence = (hold ? current.holdSequence : current.toolSequence) + 1;
      state.set(hold ? { ...current, locked: true, holdSequence: sequence } : { ...current, locked: true, toolSequence: sequence });
      scheduleOnRN(runToolGesture, { originId: hold ? 'consumer-hold' : 'consumer-tap', sequence,
        base: capture.base, extensionRevision: capture.extensionRevision, tool: capture.tool, elementId: node.id,
        elementGeneration: node.elementGeneration, point, gesture });
      return;
    }
    const target = capture.target;
    state.set({ ...current, selected: target?.id, selectedConnection: target?.connection ? target.id : null, textLayout: undefined, textRange: undefined,
      editingRoute: current.editingRoute === target?.id ? current.editingRoute : null, revision: current.revision + 1 });
    scheduleOnRN(setSelected, target?.id);
    if (gesture === 'long-press' && target) scheduleOnRN(setStatus, 'Long press · ' + target.id);
  };

  const processTouch = (kind: CanvasTouchPacket['kind'], event: GestureTouchEvent) => {
    'worklet';
    const previous = touchSession.get();
    if (!previous && kind !== 'down') return;
    if ((kind === 'move' || kind === 'up') && pointerType.get() !== PointerType.TOUCH) return;
    if (!previous && state.get().locked) {
      GestureStateManager.fail(event.handlerTag);
      return;
    }
    const timestamp = performance.now();
    const { session, effect } = advanceCanvasTouch(previous, { kind, timestamp, allTouches: event.allTouches, changedTouches: event.changedTouches });
    touchSession.set(session);
    if (!previous && session) {
      touchSequence.set(touchSequence.get() + 1);
      if (pointerType.get() === PointerType.TOUCH) GestureStateManager.activate(event.handlerTag);
    }
    const sessionId = touchSequence.get();
    const capture = capturedTouch.get();
    if (effect) {
      switch (effect.kind) {
        case 'capture':
          captureTouch(effect.contact, sessionId, timestamp);
          break;
        case 'motion':
        case 'release':
          if (!capture) break;
          motion(capture, effect.contact, effect.delta, previous?.owner === 'pending');
          if (effect.kind === 'release') {
            finishMotion(false, effect.contact, capture);
            scheduleOnRN(reportTouch, 'release', sessionId, { pointerId: effect.contact.id, timestamp, pose: camera.get() });
          }
          break;
        case 'tap':
        case 'long-press':
          if (capture) pressTarget(capture, effect.kind, effect.contact);
          scheduleOnRN(reportTouch, effect.kind, sessionId, { pointerId: effect.contact.id, timestamp, duration: effect.duration });
          break;
        case 'pinch-start':
          if (effect.interrupted === 'motion') finishMotion(true, undefined, capture);
          capturedTouch.set(null);
          scheduleOnRN(reportTouch, 'pinch-start', sessionId, { ids: effect.ids, interrupted: effect.interrupted, timestamp });
          break;
        case 'pinch':
          camera.set(cameraPinch(camera.get(), effect.previous, effect.focus, effect.ratio, viewport));
          break;
        case 'pinch-end':
          scheduleOnRN(reportTouch, 'pinch-end', sessionId, { timestamp, pose: camera.get() });
          break;
        case 'cancel':
          if (effect.owner === 'motion') finishMotion(true, undefined, capture);
          capturedTouch.set(null);
          scheduleOnRN(reportTouch, 'cancel', sessionId, { reason: effect.reason, timestamp });
          break;
      }
    }
    if (previous && !session) {
      capturedTouch.set(null);
      if (kind === 'cancel') GestureStateManager.fail(event.handlerTag);
      else GestureStateManager.deactivate(event.handlerTag);
    }
  };

  const gesture = useManualGesture({
    shouldCancelWhenOutside: false,
    onBegin: ({ handlerTag, pointerType: detected }) => {
      'worklet';
      // Android delivers the first raw down before it classifies that pointer.
      pointerType.set(detected);
      if (detected !== PointerType.TOUCH) GestureStateManager.fail(handlerTag);
      else if (touchSession.get()) GestureStateManager.activate(handlerTag);
    },
    onTouchesDown: (event) => { 'worklet'; processTouch('down', event); },
    onTouchesMove: (event) => { 'worklet'; processTouch('move', event); },
    onTouchesUp: (event) => { 'worklet'; processTouch('up', event); },
    onTouchesCancel: (event) => { 'worklet'; processTouch('cancel', event); },
    onFinalize: () => {
      'worklet';
      pointerType.set(null);
      const pending = touchSession.get();
      if (!pending) return;
      const capture = capturedTouch.get();
      touchSession.set(null);
      capturedTouch.set(null);
      if (pending.owner === 'motion') finishMotion(true, undefined, capture);
      scheduleOnRN(reportTouch, 'cancel', touchSequence.get(), { reason: 'recognizer-finalized', timestamp: performance.now() });
    },
  });

  return { gesture };
}
