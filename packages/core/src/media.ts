import type { CanvasEngine } from './engine.js';
import type { AssetRecord, PreparedElement } from './types.js';

export interface CanvasMediaTarget {
  readonly key: string;
  readonly elementId: string;
  readonly label: string;
  readonly asset: AssetRecord;
}

export type CanvasVideoTarget = CanvasMediaTarget;
export type CanvasAudioTarget = CanvasMediaTarget;
type CanvasMediaSource = Pick<CanvasEngine, 'document' | 'scene'>;

function resolveMediaTarget({ document, scene }: CanvasMediaSource, elementId: string,
  kind: NonNullable<PreparedElement['media']>['kind'],
): CanvasMediaTarget | null {
  const element = scene.elements[elementId];
  if (element?.status !== 'ready' || element.effectiveOpacity === 0 || element.media?.kind !== kind) return null;
  const asset = document.assets[element.media.assetId];
  if (!asset) return null;
  const { documentId, documentGeneration } = scene.stamp;
  const key = JSON.stringify([documentId, documentGeneration, elementId, element.elementGeneration,
    asset.id, asset.contentId, asset.version, asset.uri]);
  return Object.freeze({ key, elementId, label: element.semantics?.label ?? (kind === 'audio' ? 'Audio' : 'Video'), asset });
}

/** Resolves the playback source without binding its lifetime to unrelated document edits. */
export function getCanvasVideoTarget(source: CanvasMediaSource, elementId: string): CanvasVideoTarget | null {
  return resolveMediaTarget(source, elementId, 'video');
}

export function getCanvasAudioTarget(source: CanvasMediaSource, elementId: string): CanvasAudioTarget | null {
  return resolveMediaTarget(source, elementId, 'audio');
}
