import { useCallback, useState } from 'react';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { B03_IMAGE_COUNT } from '../fixtures/b03';
import type { SdkFrameSample } from '../hosts/graphite-host';
import type { SdkRenderFrame } from '../sdk-scene';

const sampleMs = 8_000;

interface CameraSample {
  readonly started: number;
  readonly submissions: number;
  readonly skips: number;
  readonly maxPending: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly minImages: number;
  readonly maxImages: number;
  readonly maxOriginals: number;
  readonly maxPlaceholders: number;
  readonly maxImageFailures: number;
  readonly peakRasterBytes: number;
  readonly maxCandidates: number;
  readonly maxRecordMs: number;
  readonly totalRecordMs: number;
  readonly residentBytes: number;
  readonly firstSceneRevision: number | null;
  readonly lastSceneRevision: number | null;
  readonly sceneChanges: number;
}

export function useB03Probe(enabled: boolean, profile: 'B03' | 'B07 raster') {
  const first = useSharedValue<number | null>(null);
  const reported = useSharedValue(false);
  const sample = useSharedValue<CameraSample | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState('');

  const reportLoad = useCallback((data: object) => console.info(`[Canvexa ${profile}]`, JSON.stringify({ event: 'images-submitted', ...data })), [profile]);
  const finish = useCallback((metrics: CameraSample, elapsedMs: number) => {
    setRunning(false);
    setResult(`${metrics.submissions} submissions · ${metrics.skips} backpressure skips`);
    console.info(`[Canvexa ${profile}]`, JSON.stringify({ event: 'camera-sample', durationMs: elapsedMs, ...metrics }));
  }, [profile]);

  useFrameCallback(() => {
    'worklet';
    if (!enabled) return;
    const current = sample.get();
    const elapsed = current ? performance.now() - current.started : 0;
    if (current && elapsed >= sampleMs) {
      sample.set(null);
      scheduleOnRN(finish, current, elapsed);
    }
  }, enabled);

  const onFrame = useCallback((frame: SdkRenderFrame, observed: SdkFrameSample) => {
    'worklet';
    const atlas = frame.imageAtlas;
    const draw = observed.draw;
    if (draw && !reported.get()) {
      const started = first.get() ?? observed.submittedAt;
      first.set(started);
      if (atlas && draw.imageDraws === B03_IMAGE_COUNT && !atlas.pending && !atlas.failed) {
        reported.set(true);
        scheduleOnRN(reportLoad, { firstToCompleteSubmitMs: observed.submittedAt - started,
          loadMs: atlas.elapsedMs, maxDecodeMs: atlas.maxDecodeMs, peakInFlight: atlas.peakInFlight, residentBytes: atlas.residentBytes,
          peakRasterBytes: atlas.peakRasterBytes, rasterBudgetBytes: atlas.rasterBudgetBytes, encoded: atlas.encoded,
          candidates: draw.candidateNodes, painted: draw.paintedNodes, imageDraws: draw.imageDraws,
          documentRevision: frame.scene.stamp.documentRevision, sceneRevision: frame.scene.stamp.sceneRevision });
      }
    }

    const current = sample.get();
    if (!current) return;
    if (!draw) {
      sample.set({ ...current, skips: current.skips + 1, maxPending: Math.max(current.maxPending, observed.pending) });
      return;
    }
    const { sceneRevision } = frame.scene.stamp;
    sample.set({ ...current, submissions: current.submissions + 1, maxPending: Math.max(current.maxPending, observed.pending + 1),
      minZoom: current.submissions ? Math.min(current.minZoom, frame.zoom) : frame.zoom,
      maxZoom: Math.max(current.maxZoom, frame.zoom),
      minImages: current.submissions ? Math.min(current.minImages, draw.imageDraws) : draw.imageDraws,
      maxImages: Math.max(current.maxImages, draw.imageDraws), maxCandidates: Math.max(current.maxCandidates, draw.candidateNodes),
      maxOriginals: Math.max(current.maxOriginals, draw.originalDraws),
      maxPlaceholders: Math.max(current.maxPlaceholders, draw.placeholderDraws),
      maxImageFailures: Math.max(current.maxImageFailures, atlas?.failed ?? 0),
      peakRasterBytes: Math.max(current.peakRasterBytes, atlas?.peakRasterBytes ?? 0),
      maxRecordMs: Math.max(current.maxRecordMs, observed.recordAndSubmitMs), totalRecordMs: current.totalRecordMs + observed.recordAndSubmitMs,
      residentBytes: Math.max(current.residentBytes, atlas?.residentBytes ?? 0), firstSceneRevision: current.firstSceneRevision ?? sceneRevision,
      lastSceneRevision: sceneRevision, sceneChanges: current.sceneChanges + Number(current.lastSceneRevision !== null && current.lastSceneRevision !== sceneRevision),
    });
  }, [first, reportLoad, reported, sample]);

  const start = () => {
    if (running) return;
    setResult('');
    setRunning(true);
    scheduleOnUI(() => {
      'worklet';
      sample.set({ started: performance.now(), submissions: 0, skips: 0, maxPending: 0, minZoom: 0, maxZoom: 0,
        minImages: 0, maxImages: 0, maxOriginals: 0, maxPlaceholders: 0, maxImageFailures: 0, peakRasterBytes: 0, maxCandidates: 0,
        maxRecordMs: 0, totalRecordMs: 0, residentBytes: 0,
        firstSceneRevision: null, lastSceneRevision: null, sceneChanges: 0 });
    });
  };
  return { start, running, result, onFrame };
}
