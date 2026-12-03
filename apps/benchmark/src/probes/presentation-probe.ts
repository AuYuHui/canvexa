import type { SceneStamp } from '@canvexa/core';
import { requireOptionalNativeModule } from 'expo';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AppState, findNodeHandle, Platform, type View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { drawableWasPresented, matchesMarker, type DrawableSample, type MarkerSample } from './drawable-presentation';

const nativeProbe = (Platform.OS === 'android' || Platform.OS === 'ios') ? requireOptionalNativeModule<{
  sampleTexture?: (parentTag: number) => Promise<MarkerSample | null>;
  sampleWindow: (parentTag: number) => Promise<MarkerSample | null>;
  armDrawable?: (parentTag: number, requestId: number) => Promise<string>;
  sampleDrawable?: (parentTag: number, requestId: number) => Promise<DrawableSample | null>;
  supportsDrawablePresentation?: () => boolean;
  probeDrawableAtLaunch?: () => boolean;
  probeEditorHandoffAtLaunch?: () => boolean;
  reportDrawableProbe?: (report: string) => void;
}>('CanvexaPresentationProbe') : null;

export const drawableProbeAtLaunch = nativeProbe?.probeDrawableAtLaunch?.() === true;
export const editorHandoffProbeAtLaunch = nativeProbe?.probeEditorHandoffAtLaunch?.() === true;
const drawableHandoff = nativeProbe?.supportsDrawablePresentation?.() === true;
const sampleTimeoutMs = 750;
const startupArmTimeoutMs = 2500;
const maxDrawableResubmissions = 2;

export interface ProbeTarget {
  readonly id: number;
  readonly stamp?: SceneStamp;
  readonly resubmission?: number;
}

interface Handoff {
  readonly stamp: SceneStamp;
  readonly routeEpoch: number;
  readonly onObserved: (stamp: SceneStamp, routeEpoch: number) => boolean;
}

interface Request {
  id: number;
  parentTag: number;
  started: number;
  timeout: ReturnType<typeof setTimeout>;
  source: 'window' | 'drawable';
  handoff?: Handoff;
}

export function usePresentationProbe() {
  const parent = useRef<ComponentRef<typeof View>>(null);
  const request = useRef<Request | null>(null);
  const serial = useRef(0);
  const target = useSharedValue<ProbeTarget | null>(null);
  const [sampling, setSampling] = useState(false);
  const [result, setResult] = useState('');

  useEffect(() => () => {
    const current = request.current;
    if (current) clearTimeout(current.timeout);
    request.current = null;
  }, []);

  const finish = useCallback((current: Request, message: string) => {
    if (request.current !== current) return;
    clearTimeout(current.timeout);
    request.current = null;
    target.set(null);
    setSampling(false);
    setResult(message);
  }, [target]);

  const sample = useCallback((handoff?: Handoff, source: Request['source'] = handoff && drawableHandoff ? 'drawable' : 'window') => {
    if (!nativeProbe) return;
    const previous = request.current;
    if (previous) {
      if (!handoff || previous.handoff) return;
      finish(previous, '');
    }
    const parentTag = findNodeHandle(parent.current);
    if (parentTag === null || parentTag === undefined) {
      setResult('Graphite view unavailable');
      return;
    }
    if (serial.current === 0xffff) {
      setResult('Reopen the benchmark to start a new probe session');
      return;
    }
    const id = ++serial.current;
    const startupArm = source === 'drawable' && drawableProbeAtLaunch && !handoff;
    let armFailure: string | undefined;
    const onTimeout = () => {
      const pending = request.current;
      if (pending?.id !== id) return;
      if (pending.source === 'drawable') {
        nativeProbe.reportDrawableProbe?.(JSON.stringify({ event: 'drawable-probe-timeout', id, stage: armFailure ? 'arm' : 'readback', reason: armFailure }));
      }
      finish(pending, armFailure ? 'Metal drawable probe unavailable · ' + armFailure : 'Displayed scene sample timed out');
    };
    const timeout = setTimeout(onTimeout, startupArm ? startupArmTimeoutMs : sampleTimeoutMs);
    const current = { id, parentTag, started: performance.now(), timeout, source, handoff };
    request.current = current;
    setSampling(true);
    setResult('');
    if (source === 'window') {
      target.set({ id, stamp: handoff?.stamp });
      return;
    }
    if (!nativeProbe.armDrawable || !nativeProbe.sampleDrawable) {
      finish(current, 'Metal drawable probe unavailable');
      return;
    }
    const armDrawable = nativeProbe.armDrawable.bind(nativeProbe);
    void (async () => {
      armFailure = 'arm-pending';
      while (request.current === current) {
        const reason = await armDrawable(parentTag, id);
        if (request.current !== current) return;
        if (reason === 'armed') {
          armFailure = undefined;
          if (startupArm) {
            clearTimeout(current.timeout);
            current.timeout = setTimeout(onTimeout, sampleTimeoutMs);
          }
          target.set({ id, stamp: handoff?.stamp });
          return;
        }
        armFailure = reason;
        if (!startupArm || reason === 'invalid-request') {
          nativeProbe.reportDrawableProbe?.(JSON.stringify({ event: 'drawable-arm-failed', id, reason }));
          finish(current, 'Metal drawable probe unavailable · ' + reason);
          return;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      }
    })().catch((error) => finish(current, String(error)));
  }, [finish, target]);

  const onSubmitted = useCallback(async (id: number, stamp: SceneStamp) => {
    const current = request.current;
    if (!nativeProbe || current?.id !== id) return;
    const handoff = current.handoff;
    if (handoff && (handoff.stamp.documentGeneration !== stamp.documentGeneration
      || handoff.stamp.sceneRevision !== stamp.sceneRevision)) return;
    if (stamp.documentGeneration > 0xffff || stamp.sceneRevision > 0xffff) {
      finish(current, 'Scene exceeds the marker range');
      return;
    }
    try {
      if (current.source === 'drawable' && nativeProbe.sampleDrawable) {
        let evidence: DrawableSample | undefined;
        let droppedAt: number | undefined;
        let resubmissions = 0;
        for (let attempt = 1; attempt <= 20 && request.current === current; attempt += 1) {
          const observed = await nativeProbe.sampleDrawable(current.parentTag, id);
          if (request.current !== current) return;
          if (observed && matchesMarker(observed, id, stamp)) {
            evidence = observed;
            if (drawableWasPresented(observed)) break;
            if (observed.presentationCallback && observed.presentedTime === 0 && observed.acquiredTime !== droppedAt
              && resubmissions < maxDrawableResubmissions) {
              droppedAt = observed.acquiredTime;
              resubmissions += 1;
              target.set({ id, stamp, resubmission: resubmissions });
            }
          }
          if (attempt < 20) await new Promise<void>((resolve) => setTimeout(resolve, 20));
        }
        if (request.current !== current) return;
        const presented = evidence !== undefined && drawableWasPresented(evidence);
        const retired = handoff && presented && AppState.currentState === 'active'
          ? handoff.onObserved(stamp, handoff.routeEpoch) : false;
        const report = JSON.stringify({
          event: presented ? 'drawable-scene-presented' : 'drawable-scene-unconfirmed',
          stamp, id, evidence, resubmissions, requestMs: performance.now() - current.started,
          routeEpoch: handoff?.routeEpoch, editorRetired: handoff ? retired : undefined,
        });
        console.info('[Canvexa presentation]', report);
        nativeProbe.reportDrawableProbe?.(report);
        finish(current, presented ? 'Metal scene ' + stamp.documentGeneration + ':' + stamp.sceneRevision + ' presented'
          : (evidence ? 'Metal marker read, presentation unconfirmed' : 'Metal marker not observed'));
        return;
      }
      let textureReadbackMs: number | undefined;
      for (let attempt = 1; attempt <= 6 && request.current === current; attempt += 1) {
        if (nativeProbe.sampleTexture && textureReadbackMs === undefined) {
          const texture = await nativeProbe.sampleTexture(current.parentTag);
          if (request.current !== current) return;
          if (matchesMarker(texture, id, stamp)) textureReadbackMs = texture.readbackMs;
        }
        if (!nativeProbe.sampleTexture || textureReadbackMs !== undefined) {
          const window = await nativeProbe.sampleWindow(current.parentTag);
          if (request.current !== current) return;
          if (matchesMarker(window, id, stamp)) {
            console.info('[Canvexa presentation]', JSON.stringify({
              event: 'window-scene-observed', ...stamp, id, routeEpoch: handoff?.routeEpoch, attempt, textureReadbackMs,
              windowCopyMs: window.readbackMs, requestMs: performance.now() - current.started,
            }));
            finish(current, 'Window scene ' + stamp.documentGeneration + ':' + stamp.sceneRevision + ' sampled');
            handoff?.onObserved(stamp, handoff.routeEpoch);
            return;
          }
        }
        if (attempt < 6) await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
      finish(current, 'The requested scene was not observed in the window');
    } catch (error) {
      finish(current, String(error));
    }
  }, [finish, target]);

  const drawableAvailable = !!nativeProbe?.armDrawable && !!nativeProbe.sampleDrawable;
  return { available: nativeProbe !== null, drawableAvailable, parent, target, sample, sampling, result, onSubmitted };
}

export function reportEditorHandoffProbe(event: string, fields: Record<string, unknown>) {
  if (editorHandoffProbeAtLaunch) nativeProbe?.reportDrawableProbe?.(JSON.stringify({ event, ...fields }));
}
