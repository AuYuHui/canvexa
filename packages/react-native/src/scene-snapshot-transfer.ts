import type { SceneStamp } from '@canvexa/core';
import { sameCanvasSceneStamp } from './scene-delta.js';
import type { SdkScene } from './sdk-scene-types.js';

// Projection admission budget. Native storage behind a handle has its own owner and budget.
export const CANVAS_SNAPSHOT_TRANSFER_LIMITS = Object.freeze({ estimatedBytes: 64 * 1024 * 1024, handles: 50_000 });

export interface CanvasSceneSnapshotTransfer {
  readonly stamp: SceneStamp;
  readonly nodeCount: number;
  readonly json: string;
  readonly handles: readonly unknown[];
  readonly estimatedBytes: number;
  readonly encodeMs: number;
}

const marker = '\u0000';

function requiresHandle(value: unknown): boolean {
  if (typeof value === 'function' || typeof value === 'bigint') return true;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  // Match the pinned Worklets JSI detection as well as typed arrays and other serialized built-ins.
  return 'REANIMATED_MAGIC_KEY' in value || (prototype !== Object.prototype && prototype !== null);
}

/** Keep the portable projection in one string and transfer each opaque reference once by identity. */
export function encodeCanvasSceneSnapshot(scene: SdkScene): CanvasSceneSnapshotTransfer {
  const start = performance.now();
  const indices = new Map<unknown, number>();
  const handles: unknown[] = [];
  let handleBytes = 0;
  const json = JSON.stringify(scene, function (this: Record<string, unknown>, key, value: unknown) {
    const original = this[key];
    if (requiresHandle(original)) {
      let index = indices.get(original);
      if (index === undefined) {
        index = handles.length;
        if (index >= CANVAS_SNAPSHOT_TRANSFER_LIMITS.handles) throw new RangeError('Prepared scene exceeds transfer handle budget');
        indices.set(original, index);
        handles.push(original);
        handleBytes += 8 + (ArrayBuffer.isView(original) || original instanceof ArrayBuffer ? original.byteLength : 0);
      }
      return `${marker}${index}`;
    }
    if (typeof value === 'string' && value.startsWith(marker)) return marker + value;
    if (value === undefined) return `${marker}u`;
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return `${marker}-0`;
      if (!Number.isFinite(value)) return `${marker}${value}`;
    }
    return value;
  });
  const estimatedBytes = json.length * 2 + handleBytes;
  if (estimatedBytes > CANVAS_SNAPSHOT_TRANSFER_LIMITS.estimatedBytes) throw new RangeError('Prepared scene exceeds transfer byte budget');
  return { stamp: scene.stamp, nodeCount: scene.nodes.length, json, handles, estimatedBytes, encodeMs: performance.now() - start };
}

function resolveReferences(value: unknown, handles: readonly unknown[]): unknown {
  'worklet';
  if (typeof value === 'string' && value.startsWith(marker)) {
    const code = value.slice(1);
    if (code.startsWith(marker)) return code;
    if (code === 'u') return undefined;
    if (code === '-0') return -0;
    if (code === 'NaN') return NaN;
    if (code === 'Infinity') return Infinity;
    if (code === '-Infinity') return -Infinity;
    const index = Number(code);
    if (!Number.isSafeInteger(index) || index < 0 || index >= handles.length || String(index) !== code || handles[index] === undefined) {
      throw new Error('Invalid prepared scene handle');
    }
    return handles[index];
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = resolveReferences(value[i], handles);
  } else if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    for (const key of Object.keys(fields)) fields[key] = resolveReferences(fields[key], handles);
  }
  return value;
}

/** Materialize and validate the whole candidate before handing it to the active scene installer. */
export function decodeCanvasSceneSnapshot(packet: CanvasSceneSnapshotTransfer): SdkScene {
  'worklet';
  const { json, handles, stamp, nodeCount, estimatedBytes } = packet;
  if (json.length * 2 > estimatedBytes || estimatedBytes > CANVAS_SNAPSHOT_TRANSFER_LIMITS.estimatedBytes
    || handles.length > CANVAS_SNAPSHOT_TRANSFER_LIMITS.handles) throw new RangeError('Invalid prepared scene transfer budget');
  const scene = resolveReferences(JSON.parse(json), handles) as SdkScene;
  if (!scene || !scene.stamp || !sameCanvasSceneStamp(scene.stamp, stamp) || !Array.isArray(scene.nodes)
    || scene.nodes.length !== nodeCount || !Array.isArray(scene.reconnectPorts)) throw new Error('Invalid prepared scene snapshot');
  return scene;
}
