import type { Rect, SceneStamp } from '@canvexa/core';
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
  b05EditorHandoffAtLaunch?: () => boolean;
  b10AtLaunch?: () => boolean;
  b10EffectAtLaunch?: () => boolean;
  b10LaunchElapsedMs?: (presentedTime: number | null) => number | null;
  reportB10?: (report: string) => void;
  vectorReplayAtLaunch?: () => 'b02' | 'b06' | null;
  vectorPendingLimit?: () => 1 | 2;
  hostReplayAtLaunch?: () => 'canvas' | 'graphite' | null;
  armHostReplay?: (parentTag: number) => Promise<string>;
  finishHostReplay?: (parentTag: number, completed: boolean, armRoundTripMs: number) => Promise<boolean>;
  reportDrawableProbe?: (report: string) => void;
}>('CanvexaPresentationProbe') : null;

export const drawableProbeAtLaunch = nativeProbe?.probeDrawableAtLaunch?.() === true;
export const editorHandoffProbeAtLaunch = nativeProbe?.probeEditorHandoffAtLaunch?.() === true;
export const b05EditorHandoffAtLaunch = nativeProbe?.b05EditorHandoffAtLaunch?.() === true;
export const b10EffectAtLaunch = nativeProbe?.b10EffectAtLaunch?.() === true;
export const b10AtLaunch = nativeProbe?.b10AtLaunch?.() === true;
export const b10LaunchElapsedMs = (presentedTime?: number) => nativeProbe?.b10LaunchElapsedMs?.(presentedTime ?? null) ?? null;
export const reportB10 = (fields: Record<string, unknown>) => {
  const report = JSON.stringify(fields);
  console.info('[Canvexa B10]', report);
  nativeProbe?.reportB10?.(report);
};
export const vectorReplayAtLaunch = nativeProbe?.vectorReplayAtLaunch?.() ?? null;
export const vectorPendingLimit = vectorReplayAtLaunch ? nativeProbe?.vectorPendingLimit?.() : undefined;
export const hostReplayAtLaunch = nativeProbe?.hostReplayAtLaunch?.() ?? null;
export const armHostReplay = nativeProbe?.armHostReplay?.bind(nativeProbe);
export const finishHostReplay = nativeProbe?.finishHostReplay?.bind(nativeProbe);
const drawableHandoff = nativeProbe?.supportsDrawablePresentation?.() === true;
export const presentationObservationSource = drawableHandoff ? 'drawable' : 'window';
const sampleTimeoutMs = 750;
const startupArmTimeoutMs = 2500;
const maxDrawableResubmissions = 2;

export interface ProbeTarget {
  readonly id: number;
  readonly stamp?: SceneStamp;
  readonly selectedElement?: string;
  readonly visibleBounds?: Rect;
  readonly resubmission?: number;
}

interface Handoff {
  readonly stamp: SceneStamp;
  readonly routeEpoch: number;
  readonly onObserved: (stamp: SceneStamp, routeEpoch: number) => boolean;
}

export interface PresentationObservation {
  readonly source: 'window' | 'drawable';
  readonly stamp: SceneStamp;
  readonly requestMs: number;
  readonly readbackMs: number;
  readonly presentedTime?: number;
}

interface ObservationRequest {
  readonly selectedElement?: string;
  readonly stamp?: SceneStamp;
  readonly visibleBounds?: Rect;
  readonly waitForHost?: boolean;
  readonly timeoutMs?: number;
  readonly onArmed?: () => void;
  readonly onFailed?: (reason: string) => void;
  readonly onObserved: (evidence: PresentationObservation) => void;
}

interface Request {
  id: number;
  parentTag: number;
  started: number;
  timeout: ReturnType<typeof setTimeout>;
  source: 'window' | 'drawable';
  handoff?: Handoff;
  observation?: ObservationRequest;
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

  const finish = useCallback((current: Request, message: string, observed = false) => {
    if (request.current !== current) return;
    clearTimeout(current.timeout);
    request.current = null;
    target.set(null);
    setSampling(false);
    setResult(message);
    if (!observed) current.observation?.onFailed?.(message);
  }, [target]);

  const sample = useCallback((handoff?: Handoff, source: Request['source'] = handoff && drawableHandoff ? 'drawable' : 'window',
    observation?: ObservationRequest) => {
    if (!nativeProbe) return false;
    const previous = request.current;
    if (previous) {
      if (!handoff || previous.handoff) return false;
      finish(previous, '');
    }
    const parentTag = findNodeHandle(parent.current);
    if (parentTag === null || parentTag === undefined) {
      setResult('Graphite view unavailable');
      return false;
    }
    if (serial.current === 0xffff) {
      setResult('Reopen the benchmark to start a new probe session');
      return false;
    }
    const id = ++serial.current;
    const startupArm = source === 'drawable' && ((drawableProbeAtLaunch && !handoff) || observation?.waitForHost);
    const awaitFirstWindow = source === 'window' && Platform.OS === 'ios' && observation?.waitForHost;
    let armFailure: string | undefined;
    const onTimeout = () => {
      const pending = request.current;
      if (pending?.id !== id) return;
      if (pending.source === 'drawable') {
        nativeProbe.reportDrawableProbe?.(JSON.stringify({ event: 'drawable-probe-timeout', id, stage: armFailure ? 'arm' : 'readback', reason: armFailure }));
      }
      finish(pending, armFailure ? 'Metal drawable probe unavailable · ' + armFailure : 'Displayed scene sample timed out');
    };
    const timeout = setTimeout(onTimeout, observation?.timeoutMs ?? (startupArm || awaitFirstWindow ? startupArmTimeoutMs : sampleTimeoutMs));
    const current = { id, parentTag, started: performance.now(), timeout, source, handoff, observation };
    const marker = { id, stamp: handoff?.stamp ?? observation?.stamp, selectedElement: observation?.selectedElement,
      visibleBounds: observation?.visibleBounds };
    request.current = current;
    setSampling(true);
    setResult('');
    if (source === 'window') {
      target.set(marker);
      observation?.onArmed?.();
      return true;
    }
    if (!nativeProbe.armDrawable || !nativeProbe.sampleDrawable) {
      finish(current, 'Metal drawable probe unavailable');
      return true;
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
          target.set(marker);
          observation?.onArmed?.();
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
    return true;
  }, [finish, target]);

  const onSubmitted = useCallback(async (id: number, stamp: SceneStamp) => {
    const current = request.current;
    if (!nativeProbe || current?.id !== id) return;
    const handoff = current.handoff;
    const expected = handoff?.stamp ?? current.observation?.stamp;
    if (expected && (expected.documentGeneration !== stamp.documentGeneration
      || expected.sceneRevision !== stamp.sceneRevision)) return;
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
              target.set({ id, stamp, selectedElement: current.observation?.selectedElement,
                visibleBounds: current.observation?.visibleBounds, resubmission: resubmissions });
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
          : (evidence ? 'Metal marker read, presentation unconfirmed' : 'Metal marker not observed'), presented);
        if (presented && evidence) current.observation?.onObserved({ source: 'drawable', stamp,
          presentedTime: evidence.presentedTime, readbackMs: evidence.readbackMs, requestMs: performance.now() - current.started });
        return;
      }
      let textureReadbackMs: number | undefined;
      // On iOS the launch transition can still cover an already submitted SDK frame.
      const attempts = current.observation?.timeoutMs !== undefined || (Platform.OS === 'ios' && current.observation?.waitForHost) ? 25 : 6;
      for (let attempt = 1; attempt <= attempts && request.current === current; attempt += 1) {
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
            finish(current, 'Window scene ' + stamp.documentGeneration + ':' + stamp.sceneRevision + ' sampled', true);
            handoff?.onObserved(stamp, handoff.routeEpoch);
            current.observation?.onObserved({ source: 'window', stamp, readbackMs: window.readbackMs,
              requestMs: performance.now() - current.started });
            return;
          }
        }
        if (attempt < attempts) await new Promise<void>((resolve) => setTimeout(resolve, 20));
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
  if (editorHandoffProbeAtLaunch || b05EditorHandoffAtLaunch) {
    nativeProbe?.reportDrawableProbe?.(JSON.stringify({ event, ...fields }));
  }
}
