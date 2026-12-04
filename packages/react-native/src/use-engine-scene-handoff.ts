import type { CanvasEngine, SceneStamp } from '@canvexa/core';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { CanvasResourceLedger } from './resource-ledger.js';
import { applyCanvasSceneDelta, canActivateCanvasScene, CANVAS_SCENE_DELTA_LIMITS, canvasSceneDeltaExpired,
  prepareCanvasSceneDelta, sameCanvasSceneStamp, type CanvasSceneDelta } from './scene-delta.js';
import { SceneHandoff } from './scene-handoff.js';
import { useSceneHandoffMailbox } from './scene-handoff-mailbox.js';
import { decodeCanvasSceneSnapshot, encodeCanvasSceneSnapshot, type CanvasSceneSnapshotTransfer } from './scene-snapshot-transfer.js';
import { SceneResourceLifecycle } from './scene-resource-lifecycle.js';
import { disposePreparationCache, prepareCanvasScene } from './sdk-scene-prepare.js';
import type { CanvasSceneOptions, SdkPreparationCache, SdkScene } from './sdk-scene-types.js';

type Projection = { readonly snapshot: CanvasSceneSnapshotTransfer } | { readonly delta: CanvasSceneDelta; readonly sentAt: number };
type Receipt = { readonly serial: number; readonly stamp: SceneStamp; readonly applied: boolean };

function collectCachedHandles(cache: SdkPreparationCache): Set<object> {
  const handles = new Set<object>();
  for (const picture of cache.pictures.values()) handles.add(picture);
  for (const stroke of cache.strokes.values()) handles.add(stroke);
  if (cache.policyPictures) {
    for (const picture of cache.policyPictures.values()) handles.add(picture);
  }
  return handles;
}

export function useEngineSceneHandoff(engine: CanvasEngine, options: Omit<CanvasSceneOptions, 'cache'> | undefined,
  onFault: ((stage: string, message: string) => void) | undefined, ledger?: CanvasResourceLedger) {
  const active = useSharedValue<SdkScene | null>(null);
  const { slot, send, close } = useSceneHandoffMailbox<Projection>();
  const query = useSharedValue(0);
  const lastReceipt = useSharedValue<Receipt | null>(null);
  const requestedSnapshot = useSharedValue(0);
  const [reporter] = useState(() => {
    let handler = onFault;
    return { update(next: typeof onFault) { handler = next; }, report(stage: string, message: string) { handler?.(stage, message); } };
  });
  useEffect(() => { reporter.update(onFault); }, [onFault, reporter]);
  const optionsRef = useRef(options);
  useEffect(() => { optionsRef.current = options; }, [options]);
  const cache = useRef<SdkPreparationCache>({ pictures: new Map(), strokes: new Map() });
  const [transport] = useState(() => {
    let protectedHandles = (): Set<object> => new Set();
    const resources = new SceneResourceLifecycle(ledger, {
      isProtected: (handle) => protectedHandles().has(handle),
    });
    let base: SdkScene | null = null;
    let awaiting: { serial: number; scene: SdkScene; delta: boolean } | null = null;
    let retireTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFlushRetired = () => {
      if (retireTimer !== null || resources.retiredHandleCount === 0) return;
      retireTimer = setTimeout(() => {
        retireTimer = null;
        if (resources.retiredHandleCount > 0) {
          resources.flushRetired(protectedHandles());
        }
      }, 150);
    };
    const dispatch = (serial: number, scene: SdkScene, delta: CanvasSceneDelta | null) => {
      const snapshot = delta ? undefined : encodeCanvasSceneSnapshot(scene);
      if (delta) resources.publishDelta(serial, scene, base);
      else resources.publish(serial, scene, snapshot);
      if (delta) send({ serial, value: { delta, sentAt: Date.now() } });
      else if (snapshot) send({ serial, value: { snapshot } });
    };
    const handoff = new SceneHandoff<SdkScene>(({ serial, value }) => {
      const delta = base && prepareCanvasSceneDelta(base, value);
      awaiting = { serial, scene: value, delta: !!delta };
      dispatch(serial, value, delta);
    }, undefined, {
      acknowledgeMs: 700, recoveryMs: 1500,
      query: (serial) => query.set(serial),
      retry: ({ serial, value }) => {
        if (awaiting?.serial !== serial) return;
        awaiting.delta = false;
        dispatch(serial, value, null);
      },
      stalled: () => reporter.report('sceneHandoff', 'Scene installation acknowledgement timed out'),
      failed: (_serial, stage, error) => reporter.report(`sceneHandoff:${stage}`, String(error)),
      preparationFailed: (error) => reporter.report('prepareScene', String(error)),
    });
    return {
      handoff,
      setProtectedHandles(getter: () => Set<object>) {
        protectedHandles = getter;
      },
      confirm(receipt: Receipt) {
        if (awaiting?.serial !== receipt.serial || !sameCanvasSceneStamp(awaiting.scene.stamp, receipt.stamp)) return;
        base = receipt.applied ? awaiting.scene : null;
        resources.complete(receipt.serial, receipt.applied);
        awaiting = null;
        handoff.consume(receipt.serial);
        if (receipt.applied) scheduleFlushRetired();
      },
      recover(serial: number) {
        if (awaiting?.serial !== serial || !awaiting.delta) return;
        awaiting.delta = false;
        try {
          if (!handoff.replaceWithLatest(serial, (latest) => {
            if (awaiting?.serial !== serial) return;
            awaiting.scene = latest;
            dispatch(serial, latest, null);
          })) {
            dispatch(serial, awaiting.scene, null);
          }
        } catch (error) {
          reporter.report('sceneHandoff:recovery', String(error));
        }
      },
      retire() {
        if (retireTimer !== null) {
          clearTimeout(retireTimer);
          retireTimer = null;
        }
        handoff.close();
        resources.close();
        awaiting = null;
        base = null;
      },
    };
  });
  const { handoff, confirm, recover, retire, setProtectedHandles } = transport;
  useEffect(() => {
    setProtectedHandles(() => collectCachedHandles(cache.current));
  }, [setProtectedHandles]);

  useAnimatedReaction(() => slot.get(), (next) => {
    'worklet';
    if (!next) return;
    const previous = lastReceipt.get();
    const { serial, value } = next;
    slot.set(null);
    if (previous && serial <= previous.serial) {
      if (serial === previous.serial) scheduleOnRN(confirm, previous);
      return;
    }
    const current = active.get();
    if ('snapshot' in value && current && !canActivateCanvasScene(current.stamp, value.snapshot.stamp)) {
      const receipt = { serial, stamp: value.snapshot.stamp, applied: false };
      lastReceipt.set(receipt);
      scheduleOnRN(confirm, receipt);
      return;
    }
    let scene: SdkScene | null;
    try {
      scene = 'snapshot' in value ? decodeCanvasSceneSnapshot(value.snapshot)
        : current && !canvasSceneDeltaExpired(value.sentAt, Date.now(), CANVAS_SCENE_DELTA_LIMITS.ageMs)
          ? applyCanvasSceneDelta(current, value.delta) : null;
    } catch {
      return;
    }
    if (!scene) {
      if (requestedSnapshot.get() !== serial) {
        requestedSnapshot.set(serial);
        scheduleOnRN(recover, serial);
      }
      return;
    }
    const applied = !current || canActivateCanvasScene(current.stamp, scene.stamp);
    if (applied) active.set(scene);
    const receipt = { serial, stamp: scene.stamp, applied };
    lastReceipt.set(receipt);
    scheduleOnRN(confirm, receipt);
  });

  useAnimatedReaction(() => query.get(), (serial) => {
    'worklet';
    const receipt = lastReceipt.get();
    if (receipt?.serial === serial) scheduleOnRN(confirm, receipt);
  });

  useEffect(() => {
    let request: number | undefined;
    const refresh = () => {
      if (request !== undefined) return;
      request = requestAnimationFrame(() => {
        request = undefined;
        handoff.publishLatest(() => prepareCanvasScene(engine, { indexViewport: true, selectionTools: true, ...optionsRef.current, cache: cache.current }));
      });
    };
    const unsubscribe = engine.subscribeScene(refresh);
    refresh();
    return () => {
      unsubscribe();
      if (request !== undefined) cancelAnimationFrame(request);
    };
  }, [cache, engine, handoff, options?.bootstrapImage, options?.paragraphFonts, options?.prepareLod, options?.prepareRaster]);

  const lifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = lifetime.current;
    const epoch = ++scope.epoch;
    const subscription = AppState.addEventListener('change', (state) => handoff.setRecoveryPaused(state !== 'active'));
    return () => {
      subscription.remove();
      queueMicrotask(() => {
        if (scope.epoch !== epoch) return;
        const retiredCache = cache.current;
        cache.current = { pictures: new Map(), strokes: new Map() };
        close();
        active.set(null);
        lastReceipt.set(null);
        const finishDispose = () => {
          retire();
          disposePreparationCache(retiredCache);
        };
        if (typeof scheduleOnUI === 'function' && typeof scheduleOnRN === 'function') {
          scheduleOnUI(() => {
            'worklet';
            active.set(null);
            lastReceipt.set(null);
            scheduleOnRN(finishDispose);
          });
        } else {
          finishDispose();
        }
      });
    };
  }, [active, cache, close, handoff, lastReceipt, retire]);
  return active;
}
