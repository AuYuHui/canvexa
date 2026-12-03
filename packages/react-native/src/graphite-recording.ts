import type { SkCanvas, SkGraphiteContext, SkGraphiteRecording } from 'react-native-skia';

export const GRAPHITE_PENDING_LIMIT = 2;
export type RecordingStage = 'beginRecording' | 'draw' | 'finishRecording' | 'submit';

type Result<T> = { readonly ok: true; readonly value: T } | {
  readonly ok: false;
  readonly stage: RecordingStage;
  readonly message: string;
  readonly unsettledRecording: SkGraphiteRecording | null;
};

function checkpoint(stage: RecordingStage, injection: RecordingStage | null | undefined) {
  'worklet';
  if (stage === injection) throw new Error('Injected after ' + stage);
}

export function recordGraphiteFrame<T>(context: SkGraphiteContext, draw: (canvas: SkCanvas) => T, injection?: RecordingStage | null): Result<T> {
  'worklet';
  let stage: RecordingStage = 'beginRecording';
  let recording: SkGraphiteRecording | null = null;
  try {
    const canvas = context.beginRecording();
    checkpoint(stage, injection);
    stage = 'draw';
    checkpoint(stage, injection);
    const value = draw(canvas);
    stage = 'finishRecording';
    recording = context.finishRecording();
    checkpoint(stage, injection);
    stage = 'submit';
    context.submit(recording);
    checkpoint(stage, injection);
    recording.dispose();
    return { ok: true, value };
  } catch (error) {
    // After a submit failure, ownership is not known until the host is remounted.
    if (stage !== 'submit') recording?.dispose();
    return { ok: false, stage, message: String(error), unsettledRecording: stage === 'submit' ? recording : null };
  }
}
