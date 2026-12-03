import type { Rect, SceneStamp } from '@canvexa/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { scheduleOnRN } from 'react-native-worklets';
import { B10_INPUT_TARGET } from '../fixtures/b10';
import type { SdkFrameSample } from '../hosts/graphite-host';
import type { SdkRenderFrame } from '../sdk-scene';
import { b10LaunchElapsedMs, presentationObservationSource, reportB10, type PresentationObservation, type usePresentationProbe } from './presentation-probe';

export interface ColdStart {
  readonly started: number;
  readonly launchElapsedMs: number | null;
}

export interface PreparedB10Effect extends ColdStart {
  readonly stamp: SceneStamp;
  readonly bounds: Rect;
  readonly installMs: number;
  readonly projectionMs: number;
  readonly pictureMs: number;
}

export function useB10EffectProbe(sample: ReturnType<typeof usePresentationProbe>['sample']) {
  const [phase, setPhase] = useState<'idle' | 'pending' | 'visible' | 'unconfirmed'>('idle');
  const observe = useCallback((effect: PreparedB10Effect, publish: () => void) => {
    setPhase('pending');
    let published = false;
    const publishOnce = () => {
      if (published) return;
      published = true;
      publish();
    };
    const unconfirmed = (reason: string) => {
      publishOnce();
      reportB10({ event: 'effect-unconfirmed', stamp: effect.stamp, reason });
      setPhase('unconfirmed');
    };
    const accepted = sample(undefined, presentationObservationSource, {
      stamp: effect.stamp,
      visibleBounds: effect.bounds,
      timeoutMs: 2500,
      onArmed: publishOnce,
      onFailed: unconfirmed,
      onObserved: (evidence) => {
        const elapsed = b10LaunchElapsedMs(evidence.presentedTime);
        const observedByJsMs = performance.now() - effect.started;
        reportB10({ event: 'effect-visible', ...evidence,
          effectMs: elapsed !== null && effect.launchElapsedMs !== null ? elapsed - effect.launchElapsedMs : observedByJsMs,
          observedByJsMs, installMs: effect.installMs, projectionMs: effect.projectionMs, pictureMs: effect.pictureMs });
        setPhase('visible');
      },
    });
    if (!accepted) unconfirmed('Presentation probe unavailable');
  }, [sample]);
  return { effectPhase: phase, observeEffect: observe };
}

function reportColdFrame(stamp: SceneStamp, revision: number, selected: boolean, sample: SdkFrameSample) {
  reportB10({ event: 'sdk-frame', stamp, revision, selected, ...sample });
}

export function observeB10Frame(frame: SdkRenderFrame, sample: SdkFrameSample) {
  'worklet';
  scheduleOnRN(reportColdFrame, frame.scene.stamp, frame.revision, frame.selectedElements?.[B10_INPUT_TARGET] === true, sample);
}

export function useB10Probe(
  start: ColdStart | undefined, sample: ReturnType<typeof usePresentationProbe>['sample'],
  seedMs: number, prepareMs: number, selectedIds: readonly string[],
) {
  const [phase, setPhase] = useState<'loading' | 'normal-quality' | 'interactive'>('loading');
  const initialRequested = useRef(false);
  const inputRequested = useRef(false);
  const onObserved = useCallback((event: 'normal-quality' | 'interactive', evidence: PresentationObservation) => {
    if (!start) return;
    const launchElapsedMs = b10LaunchElapsedMs(evidence.presentedTime);
    const observedByJsMs = performance.now() - start.started;
    reportB10({
      event, ...evidence, launchElapsedMs,
      loadElapsedMs: launchElapsedMs !== null && start.launchElapsedMs !== null
        ? launchElapsedMs - start.launchElapsedMs : observedByJsMs,
      observedByJsMs, launchBoundary: Platform.OS === 'ios' ? 'app-delegate-initialization' : 'process-start',
      seedMs, prepareMs, ...(event === 'interactive' ? { selectedElement: B10_INPUT_TARGET } : {}),
    });
    setPhase(event);
  }, [prepareMs, seedMs, start]);

  useEffect(() => {
    if (!start || initialRequested.current) return;
    initialRequested.current = true;
    sample(undefined, presentationObservationSource, {
      waitForHost: true, onObserved: (evidence) => onObserved('normal-quality', evidence),
    });
  }, [onObserved, sample, start]);

  useEffect(() => {
    if (phase !== 'normal-quality' || inputRequested.current || !selectedIds.includes(B10_INPUT_TARGET)) return;
    inputRequested.current = true;
    sample(undefined, presentationObservationSource, {
      selectedElement: B10_INPUT_TARGET, onObserved: (evidence) => onObserved('interactive', evidence),
    });
  }, [onObserved, phase, sample, selectedIds]);

  return phase;
}
