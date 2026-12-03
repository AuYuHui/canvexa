import { useCallback, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { SdkFrameSample } from '../hosts/graphite-host';
import type { SdkRenderFrame } from '../sdk-scene';

interface TopologySample {
  readonly submitted: number;
  readonly backpressureSkips: number;
  readonly maxPendingBeforeSubmit: number;
  readonly movedNodes: number;
  readonly affectedRoutes: number;
  readonly maxCandidateNodes: number;
  readonly maxPaintedNodes: number;
  readonly rebuiltRoutes: number;
  readonly reusedRoutes: number;
  readonly mismatchedSubmissions: number;
  readonly dependencyMs: number;
  readonly maxValidationMs: number;
  readonly maxRecordAndSubmitMs: number;
  readonly maxInputToSubmitMs: number;
  readonly maxSubmissionGapMs: number;
  readonly lastSubmissionAt: number | null;
}

export function useTopologyProbe(profile: string | undefined, fixture: 'B04' | 'B09') {
  const samples = useSharedValue<TopologySample | null>(null);
  const [summary, setSummary] = useState('');
  const report = useCallback((result: TopologySample) => {
    const { lastSubmissionAt: _, ...metrics } = result;
    console.info(`[Canvexa ${fixture}]`, JSON.stringify({ event: 'gesture', profile, ...metrics }));
    setSummary(`${result.submitted} submissions · ${result.rebuiltRoutes} rebuilt · ${result.reusedRoutes} reused · ${result.backpressureSkips} backpressure skips`);
  }, [fixture, profile]);

  const onFrame = useCallback((frame: SdkRenderFrame, sample: SdkFrameSample) => {
    'worklet';
    const previous = samples.get();
    const topology = frame.topology;
    if (!topology?.active) {
      if (previous && sample.draw) {
        samples.set(null);
        scheduleOnRN(report, previous);
      }
      return;
    }
    if (topology.inputAt === null) return;
    const current: TopologySample = previous ?? {
      submitted: 0, backpressureSkips: 0, maxPendingBeforeSubmit: 0,
      movedNodes: topology.movedNodes, affectedRoutes: topology.affectedRoutes, rebuiltRoutes: 0, reusedRoutes: 0,
      maxCandidateNodes: 0, maxPaintedNodes: 0,
      mismatchedSubmissions: 0, dependencyMs: topology.dependencyMs, maxValidationMs: 0,
      maxRecordAndSubmitMs: 0, maxInputToSubmitMs: 0, maxSubmissionGapMs: 0, lastSubmissionAt: null,
    };
    const maxPendingBeforeSubmit = Math.max(current.maxPendingBeforeSubmit, sample.pending);
    if (!sample.draw) {
      samples.set({ ...current, maxPendingBeforeSubmit, backpressureSkips: current.backpressureSkips + 1 });
      return;
    }
    const { rebuiltRoutes, reusedRoutes } = sample.draw;
    const mismatch = rebuiltRoutes !== topology.affectedRoutes || (current.submitted > 0 && (
      current.rebuiltRoutes !== rebuiltRoutes || current.reusedRoutes !== reusedRoutes
    ));
    samples.set({
      ...current, maxPendingBeforeSubmit, submitted: current.submitted + 1, rebuiltRoutes, reusedRoutes,
      maxCandidateNodes: Math.max(current.maxCandidateNodes, sample.draw.candidateNodes),
      maxPaintedNodes: Math.max(current.maxPaintedNodes, sample.draw.paintedNodes),
      mismatchedSubmissions: current.mismatchedSubmissions + Number(mismatch),
      maxValidationMs: Math.max(current.maxValidationMs, topology.validationMs),
      maxRecordAndSubmitMs: Math.max(current.maxRecordAndSubmitMs, sample.recordAndSubmitMs),
      maxInputToSubmitMs: Math.max(current.maxInputToSubmitMs, sample.submittedAt - topology.inputAt),
      maxSubmissionGapMs: Math.max(current.maxSubmissionGapMs,
        current.lastSubmissionAt === null ? 0 : sample.submittedAt - current.lastSubmissionAt),
      lastSubmissionAt: sample.submittedAt,
    });
  }, [report, samples]);

  return { summary, onFrame };
}
