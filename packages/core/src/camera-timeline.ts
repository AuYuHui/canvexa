import { interpolateCamera } from './camera-motion.js';
import { point } from './math.js';
import { easeTimelineProgress, type TimelineEasing } from './transform-timeline.js';
import type { CameraPose, Point } from './types.js';
import { check, isObject } from './validation.js';
import { CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM } from './view.js';

export interface CameraCue {
  readonly center: Point;
  readonly zoom: number;
  readonly durationMs: number;
  readonly holdMs?: number;
  readonly easing?: TimelineEasing;
}

interface PreparedCameraCue extends Omit<CameraCue, 'holdMs' | 'easing'> {
  readonly startMs: number;
  readonly finishMs: number;
  readonly easing: TimelineEasing;
}

export interface PreparedCameraTimeline {
  readonly cues: readonly PreparedCameraCue[];
  readonly durationMs: number;
}

export function prepareCameraTimeline(cues: readonly CameraCue[]): PreparedCameraTimeline {
  check(Array.isArray(cues) && cues.length > 0 && cues.length <= 64, 'INVALID_CAMERA_TIMELINE', 'Expected 1–64 camera cues');
  let cursor = 0;
  const prepared = Array.from(cues, (cue: CameraCue) => {
    check(isObject(cue), 'INVALID_CAMERA_TIMELINE', 'Invalid camera cue');
    const { center, zoom, durationMs, holdMs = 0, easing = 'ease-in-out' } = cue;
    check(Number.isFinite(zoom) && zoom >= CAMERA_MIN_ZOOM && zoom <= CAMERA_MAX_ZOOM,
      'INVALID_CAMERA_TIMELINE', 'Camera cue zoom exceeds the supported range');
    check(Number.isFinite(durationMs) && durationMs > 0 && Number.isFinite(holdMs) && holdMs >= 0
      && cursor + durationMs + holdMs <= 60_000, 'INVALID_CAMERA_TIMELINE', 'Camera timeline duration exceeds 60 seconds');
    check(easing === 'linear' || easing === 'ease-in-out', 'INVALID_CAMERA_TIMELINE', 'Unsupported camera easing');
    const startMs = cursor;
    const finishMs = startMs + durationMs;
    cursor = finishMs + holdMs;
    return Object.freeze({ center: point(center, 'camera cue center'), zoom, durationMs, startMs, finishMs, easing });
  });
  return Object.freeze({ cues: Object.freeze(prepared), durationMs: cursor });
}

function cameraAtCue(cue: PreparedCameraCue, [width, height]: Point): CameraPose {
  'worklet';
  return { x: width / 2 - cue.center[0] * cue.zoom, y: height / 2 - cue.center[1] * cue.zoom, zoom: cue.zoom };
}

/** Samples one timeline against the live pose captured at playback start. */
export function sampleCameraTimeline(timeline: PreparedCameraTimeline, from: CameraPose, elapsedMs: number, viewport: Point): CameraPose {
  'worklet';
  if (!Number.isFinite(elapsedMs) || !viewport.every((size) => Number.isFinite(size) && size > 0)) {
    throw new Error('Invalid camera timeline sample time or viewport');
  }
  if (elapsedMs <= 0) return from;
  const { cues } = timeline;
  let index = cues.length - 1;
  while (index > 0 && elapsedMs < cues[index].startMs) index -= 1;
  const cue = cues[index];
  const next = cameraAtCue(cue, viewport);
  if (elapsedMs >= cue.finishMs) return next;
  const previous = index > 0 ? cameraAtCue(cues[index - 1], viewport) : from;
  return interpolateCamera(previous, next, easeTimelineProgress((elapsedMs - cue.startMs) / cue.durationMs, cue.easing), viewport);
}
