import type { CanvasDocument, SceneSnapshot, SceneStamp, TransformGuard } from './types.js';
import { check, id, isObject } from './validation.js';

export const PREPARED_DEFINITION_ABI = 1;

export interface RuntimeHitDescriptor {
  readonly id: string;
  readonly artifactHash: string;
  readonly domain: 'ui';
  readonly inputAbi: 'local-hit.v1';
  readonly outputAbi: 'boolean.v1';
  readonly resources: readonly [];
  readonly maxDurationMs: number;
}

export function normalizeRuntimeHit(input: unknown): RuntimeHitDescriptor {
  check(isObject(input), 'INVALID_RUNTIME_PROGRAM', 'Expected a runtime hit descriptor');
  id(input.id, 'runtime program ID');
  check(typeof input.artifactHash === 'string' && /^[a-f0-9]{64}$/.test(input.artifactHash)
    && input.domain === 'ui' && input.inputAbi === 'local-hit.v1' && input.outputAbi === 'boolean.v1'
    && Array.isArray(input.resources) && input.resources.length === 0
    && typeof input.maxDurationMs === 'number' && input.maxDurationMs >= 0.1 && input.maxDurationMs <= 4,
  'INVALID_RUNTIME_PROGRAM', 'Unsupported UI hit ABI, resource list or time budget');
  return Object.freeze({ id: input.id, artifactHash: input.artifactHash, domain: input.domain,
    inputAbi: input.inputAbi, outputAbi: input.outputAbi, resources: Object.freeze([] as const), maxDurationMs: input.maxDurationMs });
}

export function sameRuntimeHit(left?: RuntimeHitDescriptor, right?: RuntimeHitDescriptor): boolean {
  'worklet';
  if (!left || !right) return left === right;
  return left.id === right.id && left.artifactHash === right.artifactHash && left.domain === right.domain
    && left.inputAbi === right.inputAbi && left.outputAbi === right.outputAbi
    && left.maxDurationMs === right.maxDurationMs && left.resources?.length === 0 && right.resources?.length === 0;
}

export interface DefinitionInstallManifest {
  readonly installId: number;
  readonly type: string;
  readonly schemaVersion: number;
  readonly definitionHash: string;
  readonly abiVersion: number;
  readonly registryRevision: number;
  readonly runtimeHit?: RuntimeHitDescriptor;
}

export interface DefinitionInstallReceipt extends DefinitionInstallManifest {
  readonly runtime: 'ui';
}

/** Author-runtime candidate. Only its manifest and prepared runtime data cross to the host. */
export interface PreparedDefinitionUpdate {
  readonly manifest: DefinitionInstallManifest;
  readonly base: SceneStamp;
  readonly document: CanvasDocument;
  readonly scene: SceneSnapshot;
  getConnections(elementId: string, portId?: string): readonly string[];
  captureTransform(elementId: string): TransformGuard;
}
