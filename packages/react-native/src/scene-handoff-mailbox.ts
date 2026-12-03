import { useCallback } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import type { SceneHandoffEnvelope } from './scene-handoff.js';

function deliver<T>(slot: SharedValue<SceneHandoffEnvelope<T> | null>, closed: SharedValue<boolean>,
  envelope: SceneHandoffEnvelope<T>): void {
  'worklet';
  if (!closed.get()) slot.set(envelope);
}

function retire<T>(slot: SharedValue<SceneHandoffEnvelope<T> | null>, closed: SharedValue<boolean>): void {
  'worklet';
  closed.set(true);
  slot.set(null);
}

/** The queue owns delivery and retry. This slot owns a transient UI candidate until its consumer clears it. */
export function useSceneHandoffMailbox<T>() {
  const slot = useSharedValue<SceneHandoffEnvelope<T> | null>(null);
  const closed = useSharedValue(false);
  const send = useCallback((envelope: SceneHandoffEnvelope<T>) => {
    scheduleOnUI(deliver<T>, slot, closed, envelope);
  }, [closed, slot]);
  const close = useCallback(() => scheduleOnUI(retire<T>, slot, closed), [closed, slot]);
  return { slot, send, close };
}
