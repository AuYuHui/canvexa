import {
  beginCameraInertia, boundCamera, CAMERA_TRANSITION_MS, cameraPinch, centerCameraAt, interpolateCamera, sampleCameraInertia,
  sampleCameraTimeline, type CameraCenter, type CameraInertia, type CameraPose, type Point, type PreparedCameraTimeline,
} from '@canvexa/core';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { Easing, useFrameCallback, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

const moveEasing = Easing.bezier(0.77, 0, 0.175, 1).factory();

type CameraMotion = ({ readonly kind: 'inertia' } & CameraInertia)
  | { readonly kind: 'fit'; readonly from: CameraPose; readonly to: CameraPose; readonly durationMs: number }
  | { readonly kind: 'tour'; readonly from: CameraPose; readonly timeline: PreparedCameraTimeline; readonly durationMs: number };
type CameraRun = CameraMotion & { readonly startedAt: number; readonly pausedAt?: number };
type Phase = 'started' | 'finished' | 'cancelled' | 'applied' | 'paused' | 'resumed' | 'seeked';
export type CameraPlaybackAction = 'play' | 'pause' | 'resume' | 'seek' | 'cancel';

export function useSdkCamera([width, height]: Point, fit: number) {
  const initialReducedMotion = useReducedMotion();
  const reducedMotion = useSharedValue(initialReducedMotion);
  const foreground = useSharedValue(true);
  const camera = useSharedValue<CameraPose>(boundCamera({ x: 0, y: 0, zoom: fit }, [width, height]));
  const run = useSharedValue<CameraRun | null>(null);
  const samples = useSharedValue(0);
  const [zoom, setZoom] = useState(1);
  const [motionLabel, setMotionLabel] = useState('Idle');

  const report = useCallback((phase: Phase, kind: CameraMotion['kind'], pose: CameraPose,
    startedAt: number, endedAt: number, frames: number, wallTime: number, reason?: string) => {
    setZoom(pose.zoom / fit);
    if (phase === 'paused') setMotionLabel('Tour paused');
    else if (phase === 'started' || phase === 'resumed') setMotionLabel(kind === 'tour' ? 'Tour' : kind === 'inertia' ? 'Inertia' : 'Fitting');
    else if (phase !== 'seeked') setMotionLabel('Idle');
    console.info('[Canvexa camera]', JSON.stringify({ phase, kind, pose, startedAt, endedAt, frames, wallTime, reason }));
  }, [fit]);

  const stop = useCallback((reason: string) => {
    'worklet';
    const motion = run.get();
    if (!motion) return;
    run.set(null);
    scheduleOnRN(report, 'cancelled', motion.kind, camera.get(), motion.startedAt, performance.now(), samples.get(), Date.now(), reason);
  }, [camera, report, run, samples]);

  const setPose = (pose: CameraPose) => {
    'worklet';
    if (![pose.x, pose.y, pose.zoom].every(Number.isFinite) || pose.zoom <= 0) return;
    camera.set(boundCamera(pose, [width, height]));
  };

  const begin = (motion: CameraMotion) => {
    'worklet';
    const startedAt = performance.now();
    samples.set(0);
    run.set({ ...motion, startedAt });
    scheduleOnRN(report, 'started', motion.kind, motion.from, startedAt, startedAt, 0, Date.now());
  };

  const fitTo = (target: CameraPose) => {
    'worklet';
    if (!foreground.get()) return;
    stop('fit replaced');
    const from = camera.get();
    const to = boundCamera(target, [width, height]);
    if (from.x === to.x && from.y === to.y && from.zoom === to.zoom) return;
    if (reducedMotion.get()) {
      const instant = performance.now();
      camera.set(to);
      scheduleOnRN(report, 'applied', 'fit', to, instant, instant, 0, Date.now(), 'reduced motion');
      return;
    }
    begin({ kind: 'fit', from, to, durationMs: CAMERA_TRANSITION_MS });
  };

  const coast = (velocity: Point) => {
    'worklet';
    if (reducedMotion.get() || !foreground.get()) return;
    const motion = beginCameraInertia(camera.get(), velocity);
    if (motion) begin({ kind: 'inertia', ...motion });
  };

  const pinchBy = (previous: Point, current: Point, factor: number) => {
    'worklet';
    if (![...previous, ...current].every(Number.isFinite)) return;
    camera.set(cameraPinch(camera.get(), previous, current, factor, [width, height]));
  };

  const settle = useCallback(() => {
    'worklet';
    scheduleOnRN(setZoom, camera.get().zoom / fit);
  }, [camera, fit]);

  const stopFit = (reason: string) => {
    'worklet';
    if (run.get()?.kind === 'fit') stop(reason);
  };

  const navigate = (center: CameraCenter) => {
    'worklet';
    if (!foreground.get() || !center.every((value) => value === null || Number.isFinite(value))) return;
    stop('widget');
    camera.set(centerCameraAt(camera.get(), [width, height], center));
  };

  const controlPlayback = (action: CameraPlaybackAction, timeline: PreparedCameraTimeline, seekMs?: number) => {
    'worklet';
    if (!foreground.get()) return;
    const viewport: Point = [width, height];
    const prior = run.get();
    const now = performance.now();
    if (action === 'play') {
      stop('tour replaced');
      const from = camera.get();
      if (reducedMotion.get()) {
        const pose = sampleCameraTimeline(timeline, from, timeline.durationMs, viewport);
        camera.set(pose);
        scheduleOnRN(report, 'applied', 'tour', pose, now, now, 0, Date.now(), 'reduced motion');
      } else begin({ kind: 'tour', from, timeline, durationMs: timeline.durationMs });
      return;
    }
    if (prior?.kind !== 'tour') return;
    if (action === 'cancel') {
      stop('tour cancelled');
      return;
    }
    const paused = prior.pausedAt !== undefined;
    const elapsed = Math.min(prior.durationMs, Math.max(0, prior.pausedAt ?? now - prior.startedAt));
    let phase: Phase;
    if (action === 'pause' && !paused) {
      camera.set(sampleCameraTimeline(prior.timeline, prior.from, elapsed, viewport));
      run.set({ ...prior, pausedAt: elapsed });
      phase = 'paused';
    } else if (action === 'resume' && paused) {
      run.set({ ...prior, startedAt: now - elapsed, pausedAt: undefined });
      phase = 'resumed';
    } else if (action === 'seek' && seekMs !== undefined && Number.isFinite(seekMs)) {
      const offset = Math.max(0, Math.min(prior.durationMs, seekMs));
      camera.set(sampleCameraTimeline(prior.timeline, prior.from, offset, viewport));
      run.set({ ...prior, startedAt: now - offset, pausedAt: paused ? offset : undefined });
      phase = 'seeked';
    } else return;
    scheduleOnRN(report, phase, 'tour', camera.get(), prior.startedAt, now, samples.get(), Date.now());
  };

  useFrameCallback(() => {
    'worklet';
    const motion = run.get();
    if (!motion || motion.pausedAt !== undefined || !foreground.get()) return;
    const now = performance.now();
    const elapsed = Math.max(0, now - motion.startedAt);
    const viewport: Point = [width, height];
    const pose = motion.kind === 'inertia' ? sampleCameraInertia(motion, elapsed, viewport)
      : motion.kind === 'tour' ? sampleCameraTimeline(motion.timeline, motion.from, elapsed, viewport)
        : interpolateCamera(motion.from, motion.to, elapsed >= motion.durationMs ? 1 : moveEasing(elapsed / motion.durationMs), viewport);
    camera.set(pose);
    const frames = samples.get() + 1;
    samples.set(frames);
    if (elapsed >= motion.durationMs) {
      run.set(null);
      scheduleOnRN(report, 'finished', motion.kind, pose, motion.startedAt, now, frames, Date.now());
    }
  });

  useEffect(() => {
    let mounted = true;
    const updateReducedMotion = (enabled: boolean) => {
      if (!mounted) return;
      scheduleOnUI((enabled: boolean) => {
        'worklet';
        reducedMotion.set(enabled);
        if (enabled) stop('reduced motion');
      }, enabled);
    };
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', updateReducedMotion);
    void AccessibilityInfo.isReduceMotionEnabled().then(updateReducedMotion, () => {});
    const appState = AppState.addEventListener('change', (state) => {
      scheduleOnUI((visible: boolean) => {
        'worklet';
        foreground.set(visible);
        if (!visible) stop('background');
      }, state === 'active');
    });
    return () => {
      mounted = false;
      preference.remove();
      appState.remove();
    };
  }, [foreground, reducedMotion, stop]);

  return { camera, setPose, fitTo, coast, pinchBy, settle, stop, stopFit, navigate, controlPlayback, zoom, motionLabel, reducedMotion, foreground };
}
