import { useCallback } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { createSerializable, isSerializableRef, scheduleOnUI, type SerializableRef } from 'react-native-worklets';
import type { SceneHandoffEnvelope } from './scene-handoff.js';

export interface SceneHandoffArrival<T> extends SceneHandoffEnvelope<T> {
  readonly serializeMs: number;
  readonly transportAndMaterializeMs: number | null;
}

function deliver<T>(slot: SharedValue<SceneHandoffArrival<T> | null>, closed: SharedValue<boolean>,
  envelope: SceneHandoffEnvelope<T> | SerializableRef<SceneHandoffEnvelope<T>>, serializeMs: number, dispatchedAt: number): void {
  'worklet';
  // Worklets materializes SerializableRef arguments before entering the worklet.
  if (closed.get() || isSerializableRef(envelope)) return;
  const elapsed = Date.now() - dispatchedAt;
  slot.set({ ...envelope, serializeMs, transportAndMaterializeMs: elapsed >= 0 ? elapsed : null });
}

function retire<T>(slot: SharedValue<SceneHandoffArrival<T> | null>, closed: SharedValue<boolean>): void {
  'worklet';
  closed.set(true);
  slot.set(null);
}

/** The queue owns delivery and retry. This slot owns a transient UI candidate until its consumer clears it. */
export function useSceneHandoffMailbox<T>() {
  const slot = useSharedValue<SceneHandoffArrival<T> | null>(null);
  const closed = useSharedValue(false);
  const send = useCallback((envelope: SceneHandoffEnvelope<T>) => {
    const started = performance.now();
    const payload = createSerializable(envelope);
    scheduleOnUI(deliver<T>, slot, closed, payload, performance.now() - started, Date.now());
  }, [closed, slot]);
  const close = useCallback(() => scheduleOnUI(retire<T>, slot, closed), [closed, slot]);
  return { slot, send, close };
}
