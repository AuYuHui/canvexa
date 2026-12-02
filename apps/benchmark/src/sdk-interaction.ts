import type { CameraPose, CanvasEngine, CommandIdentity, Point, TransformCommand } from '@canvexa/core';
import { useCallback, useState } from 'react';
import { usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useAnimatedReaction, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import type { SkFont, SkImage } from 'react-native-skia';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { WORLD_WIDTH } from './fixtures/scene';
import type { Frame } from './probes/camera';
import { EMPTY_INK } from './probes/ink';
import {
  consumeDelivery, dragOffset, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
  type Delivery, type DragQueue,
} from './sdk-drag';
import { canPreview, hitSdkScene, movedNodes, prepareSdkScene, type SdkRenderFrame, type SdkScene } from './sdk-scene';

type Active = { kind: 'pan'; initial: CameraPose } | { kind: 'drag'; zoom: number };
type HistoryDirection = 'undo' | 'redo';
type AuthorRequest = { kind: 'drag'; command: TransformCommand } | { kind: 'history'; direction: HistoryDirection };
type AuthorUpdate =
  | { kind: 'drag'; scene: SdkScene; delivery: Delivery }
  | { kind: 'history' | 'fault'; scene: SdkScene };

interface InteractionState {
  readonly scene: SdkScene;
  readonly drag: DragQueue;
  readonly moved: readonly boolean[];
  readonly revision: number;
  readonly historyPending: boolean;
  readonly halted: boolean;
}

function renderFrame({ scene, drag, moved, revision }: InteractionState): SdkRenderFrame {
  'worklet';
  const last = drag.items[drag.items.length - 1];
  return { scene, moved, delta: dragOffset(drag), dragActive: !!last && !last.ended, revision };
}

export function useSdkInteraction(engine: CanvasEngine, width: number, font: SkFont, tile: SkImage) {
  const [initial] = useState(() => prepareSdkScene(engine, font, tile));
  const [document, setDocument] = useState(engine.document);
  const [status, setStatus] = useState('');
  const [zoom, setZoom] = useState(1);
  const fit = width / WORLD_WIDTH;
  const camera = useSharedValue<CameraPose>({ x: 0, y: 0, zoom: fit });
  const active = useSharedValue<Active | null>(null);
  const pinchScale = useSharedValue<number | null>(null);
  const state = useSharedValue<InteractionState>({
    scene: initial, drag: emptyDragQueue, moved: [], revision: 0, historyPending: false, halted: false,
  });
  const publication = useSharedValue<AuthorUpdate | null>(null);

  const acknowledge = useCallback((identity: CommandIdentity) => {
    engine.acknowledgeTransform(identity);
  }, [engine]);

  const onAuthorRequest = useCallback((request: AuthorRequest) => {
    try {
      if (request.kind === 'history') {
        engine[request.direction]();
        publication.set({ kind: 'history', scene: prepareSdkScene(engine, font, tile) });
      } else {
        const receipt = engine.commitTransform(request.command);
        const { coverage } = engine.getPublication();
        const incorporated = coverage.some((entry) => entry.receipt.commandId === receipt.commandId &&
          entry.disposition === 'incorporated');
        publication.set({ kind: 'drag', scene: prepareSdkScene(engine, font, tile), delivery: { receipt, incorporated } });
        console.info('[Canvexa M1]', JSON.stringify({
          event: 'drag-receipt', timestamp: Date.now(), sequence: receipt.sequence,
          status: receipt.status, documentRevision: engine.document.documentRevision,
        }));
        if (receipt.status === 'rejected') setStatus(receipt.reason);
      }
      setDocument(engine.document);
    } catch (error) {
      publication.set({ kind: 'fault', scene: prepareSdkScene(engine, font, tile) });
      setStatus(String(error));
    }
  }, [engine, font, publication, tile]);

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
    (update) => {
      'worklet';
      if (!update) return;
      const current = state.get();
      if (update.scene.stamp.sceneRevision < current.scene.stamp.sceneRevision) return;
      if (update.kind !== 'drag') {
        state.set({
          scene: update.scene, drag: { ...emptyDragQueue, sequence: current.drag.sequence }, moved: [],
          revision: current.revision + 1, historyPending: false, halted: update.kind === 'fault',
        });
        if (active.get()?.kind === 'drag') active.set(null);
        return;
      }
      let drag = consumeDelivery(current.drag, update.delivery);
      if (drag === current.drag) return;
      let moved = movedNodes(update.scene, drag.guard?.chain[0].id);
      if (!canPreview(update.scene, moved, dragOffset(drag))) {
        drag = { ...emptyDragQueue, sequence: drag.sequence };
        moved = [];
      }
      if (!drag.guard && active.get()?.kind === 'drag') active.set(null);
      scheduleOnRN(acknowledge, update.delivery.receipt);
      dispatch({ ...current, scene: update.scene, drag, moved, revision: current.revision + 1 });
    },
  );

  const cancelGesture = () => {
    'worklet';
    const gesture = active.get();
    active.set(null);
    if (gesture?.kind !== 'drag') return;
    const current = state.get();
    const drag = finishDrag(current.drag, true);
    dispatch({ ...current, drag, moved: drag.guard ? current.moved : [], revision: current.revision + 1 });
  };

  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: 4,
    onActivate: (event) => {
      'worklet';
      if (pinchScale.get() !== null) return;
      const pose = camera.get();
      const start: Point = [
        (event.x - event.translationX - pose.x) / pose.zoom, (event.y - event.translationY - pose.y) / pose.zoom,
      ];
      const current = state.get();
      const node = hitSdkScene(renderFrame(current), start);
      if (!node?.guard) {
        active.set({ kind: 'pan', initial: pose });
      } else if (!current.historyPending && !current.halted) {
        const drag = startDrag(current.drag, node.guard);
        if (drag === current.drag) return;
        const moved = current.drag.guard ? current.moved : movedNodes(current.scene, node.id);
        state.set({ ...current, drag, moved });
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
      const drag = updateDrag(current.drag, [x / gesture.zoom, y / gesture.zoom]);
      if (drag !== current.drag && canPreview(current.scene, current.moved, dragOffset(drag))) {
        state.set({ ...current, drag, revision: current.revision + 1 });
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
      if (gesture?.kind !== 'drag') return;
      const current = state.get();
      const drag = finishDrag(current.drag, false);
      dispatch({ ...current, drag, moved: drag.guard ? current.moved : [], revision: current.revision + 1 });
    },
  });

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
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
  const gesture = useSimultaneousGestures(pan, pinch);

  const frame = useDerivedValue<Frame>(() => {
    const { x, y, zoom } = camera.get();
    return {
      x, y, scale: zoom, connector: 0, measuring: false, ink: EMPTY_INK, inkRevision: 0,
      sdkContent: renderFrame(state.get()),
    };
  });

  const changeHistory = (direction: HistoryDirection) => {
    scheduleOnUI((direction: HistoryDirection) => {
      'worklet';
      const current = state.get();
      if (current.historyPending || current.halted || current.drag.items.length) return;
      state.set({ ...current, historyPending: true });
      scheduleOnRN(onAuthorRequest, { kind: 'history', direction });
    }, direction);
  };

  return { frame, gesture, document, status, zoom, changeHistory };
}
