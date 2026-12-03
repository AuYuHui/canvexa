import type { SkCanvas, SkGraphiteContext, SkGraphiteRecording } from 'react-native-skia';

export const GRAPHITE_PENDING_LIMIT = 2;
export type RecordingStage = 'beginRecording' | 'draw' | 'finishRecording' | 'submit';
export interface RecordingTimings {
  readonly beginMs: number;
  readonly drawMs: number;
  readonly finishMs: number;
  readonly submitMs: number;
}

type Result<T> = { readonly ok: true; readonly value: T; readonly timings?: RecordingTimings } | {
  readonly ok: false;
  readonly stage: RecordingStage;
  readonly message: string;
  readonly unsettledRecording: SkGraphiteRecording | null;
};

function checkpoint(stage: RecordingStage, injection: RecordingStage | null | undefined) {
  'worklet';
  if (stage === injection) throw new Error('Injected after ' + stage);
}

export function recordGraphiteFrame<T>(context: SkGraphiteContext, draw: (canvas: SkCanvas) => T, injection?: RecordingStage | null,
  measure?: boolean): Result<T> {
  'worklet';
  let stage: RecordingStage = 'beginRecording';
  let recording: SkGraphiteRecording | null = null;
  try {
    const start = measure ? performance.now() : 0;
    const canvas = context.beginRecording();
    const began = measure ? performance.now() : 0;
    checkpoint(stage, injection);
    stage = 'draw';
    checkpoint(stage, injection);
    const value = draw(canvas);
    const drew = measure ? performance.now() : 0;
    stage = 'finishRecording';
    recording = context.finishRecording();
    const finished = measure ? performance.now() : 0;
    checkpoint(stage, injection);
    stage = 'submit';
    context.submit(recording);
    const submitted = measure ? performance.now() : 0;
    checkpoint(stage, injection);
    recording.dispose();
    return measure ? { ok: true, value, timings: { beginMs: began - start, drawMs: drew - began,
      finishMs: finished - drew, submitMs: submitted - finished } } : { ok: true, value };
  } catch (error) {
    // After a submit failure, ownership is not known until the host is remounted.
    if (stage !== 'submit') recording?.dispose();
    return { ok: false, stage, message: String(error), unsettledRecording: stage === 'submit' ? recording : null };
  }
}
