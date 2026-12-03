import type { SceneStamp } from '@canvexa/core';

export interface MarkerSample {
  documentGeneration: number;
  sceneRevision: number;
  requestId: number;
  readbackMs: number;
}

export interface DrawableSample extends MarkerSample {
  drawableId: number;
  surfaceGeneration: number;
  gpuGeneration: number;
  acquiredTime: number;
  presentedTime: number;
  presentationCallback: boolean;
}

export function matchesMarker(sample: MarkerSample | null, id: number, stamp: SceneStamp): sample is MarkerSample {
  return sample?.requestId === id && sample.documentGeneration === stamp.documentGeneration
    && sample.sceneRevision === stamp.sceneRevision;
}

export function drawableWasPresented(sample: DrawableSample): boolean {
  return sample.presentationCallback && sample.surfaceGeneration > 0 && sample.gpuGeneration > 0
    && Number.isFinite(sample.acquiredTime) && sample.acquiredTime > 0
    && Number.isFinite(sample.presentedTime) && sample.presentedTime >= sample.acquiredTime;
}
