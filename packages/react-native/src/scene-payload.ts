import type { SdkScene } from './sdk-scene.js';
import type { CanvasSceneDelta } from './scene-delta.js';

const opaqueFields = new Set(['picture', 'preparedPath', 'labelPicture', 'bootstrap', 'previewShader']);

/** Estimate portable payload bytes and count native/worklet handles separately.
 * This accounting excludes the resources behind handles, JSI overhead and GPU allocations. */
export function measureCanvasScenePayload(payload: SdkScene | CanvasSceneDelta, stopAfter = Infinity) {
  let estimatedBytes = 0, handles = 0;
  const visit = (value: unknown, opaque = false) => {
    if (estimatedBytes > stopAfter) return;
    if (value === null || value === undefined || typeof value === 'boolean') { estimatedBytes += 1; return; }
    if (typeof value === 'number') { estimatedBytes += 8; return; }
    if (typeof value === 'string') { estimatedBytes += 4 + value.length * 2; return; }
    if (opaque || typeof value === 'function') { estimatedBytes += 8; handles++; return; }
    if (ArrayBuffer.isView(value)) { estimatedBytes += 4 + value.byteLength; return; }
    if (Array.isArray(value)) {
      estimatedBytes += 4;
      for (const item of value) {
        visit(item);
        if (estimatedBytes > stopAfter) break;
      }
      return;
    }
    if (typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    estimatedBytes += 4;
    for (const key of Object.keys(record)) {
      estimatedBytes += 4 + 2 * key.length;
      const resource = opaqueFields.has(key) || (key === 'path' && 'worldBounds' in record)
        || (key === 'clip' && record.kind === 'image');
      visit(record[key], resource);
      if (estimatedBytes > stopAfter) break;
    }
  };
  visit(payload);
  return { estimatedBytes, handles, complete: estimatedBytes <= stopAfter };
}
