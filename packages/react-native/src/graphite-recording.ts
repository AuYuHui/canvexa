import type { SkCanvas, SkGraphiteContext, SkGraphiteRecording } from 'react-native-skia';
import type { CanvasResourceLedger, CanvasResourceLease } from './resource-ledger.js';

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
    // After a submit failure, ownership is not known until the host is remounted or GPU generation changes.
    if (stage !== 'submit') recording?.dispose();
    return { ok: false, stage, message: String(error), unsettledRecording: stage === 'submit' ? recording : null };
  }
}

/**
 * Safely settles an unsettled submit-stage recording.
 * Never disposes a recording while the owning GPU device generation is still live;
 * only disposes after the owning GPU device has been lost/replaced.
 */
export function settleUnsettledRecording(
  recording: SkGraphiteRecording | null,
  gpuDeviceReplaced: boolean,
): boolean {
  if (!recording) return false;
  if (!gpuDeviceReplaced) return false;
  try {
    recording.dispose();
  } catch {
    // Device already gone; ignore driver teardown error.
  }
  return true;
}

export interface RecordingGenerationScope {
  readonly documentGeneration: number;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

/** Tracks unsettled or active recording claims in CanvasResourceLedger without premature disposal. */
export class GraphiteRecordingTracker {
  readonly #leases = new Map<object, { readonly lease: CanvasResourceLease; readonly recording: SkGraphiteRecording | null }>();
  readonly #pendingSlots: { readonly token: object; readonly lease: CanvasResourceLease }[] = [];

  constructor(private readonly ledger?: CanvasResourceLedger) {}

  syncPending(pendingCount: number, scope: RecordingGenerationScope): void {
    if (!this.ledger) return;
    const target = Math.max(0, Math.min(GRAPHITE_PENDING_LIMIT, Math.floor(pendingCount)));
    while (this.#pendingSlots.length > target) {
      const slot = this.#pendingSlots.pop()!;
      slot.lease.release('graphite pending frame drained');
    }
    while (this.#pendingSlots.length < target) {
      const token = {};
      const lease = this.ledger.retain(
        token,
        {
          kind: 'recording',
          bucket: 'recording',
          owner: 'ui',
          size: null,
          documentGeneration: scope.documentGeneration,
          surfaceGeneration: scope.surfaceGeneration,
          gpuGeneration: scope.gpuGeneration,
        },
        {
          runtime: 'ui',
          stage: 'in-flight',
          purpose: 'in-flight graphite recording',
          documentGeneration: scope.documentGeneration,
          surfaceGeneration: scope.surfaceGeneration,
          gpuGeneration: scope.gpuGeneration,
        },
      );
      this.#pendingSlots.push({ token, lease });
    }
  }

  trackUnsettled(recording: SkGraphiteRecording, scope: RecordingGenerationScope, purpose = 'unsettled submit recording'): void {
    if (this.#leases.has(recording)) return;
    if (!this.ledger) return;
    const lease = this.ledger.retain(
      recording,
      {
        kind: 'recording',
        bucket: 'recording',
        owner: 'ui',
        size: null,
        documentGeneration: scope.documentGeneration,
        surfaceGeneration: scope.surfaceGeneration,
        gpuGeneration: scope.gpuGeneration,
      },
      {
        runtime: 'ui',
        stage: 'in-flight',
        purpose,
        documentGeneration: scope.documentGeneration,
        surfaceGeneration: scope.surfaceGeneration,
        gpuGeneration: scope.gpuGeneration,
      },
    );
    this.#leases.set(recording, { lease, recording });
  }

  retireAll(reason: string, gpuDeviceReplaced: boolean): number {
    while (this.#pendingSlots.length) {
      this.#pendingSlots.pop()!.lease.release(reason);
    }
    let settled = 0;
    for (const [identity, entry] of this.#leases) {
      this.#leases.delete(identity);
      if (settleUnsettledRecording(entry.recording, gpuDeviceReplaced)) settled += 1;
      entry.lease.release(reason);
    }
    return settled;
  }

  get activeCount(): number {
    return this.#leases.size + this.#pendingSlots.length;
  }
}
