import { PREPARED_DEFINITION_ABI, sameRuntimeHit, type DefinitionInstallManifest, type DefinitionInstallReceipt, type SceneStamp } from '@canvexa/core';
import type { SdkScene } from './sdk-scene.js';
import { evaluateUiHit, type UiHitProgram } from './ui-hit-runtime.js';

export interface PreparedDefinitionInstallation {
  readonly base: SceneStamp;
  readonly scene: SdkScene;
  readonly manifest: DefinitionInstallManifest;
  readonly uiHitProgram?: UiHitProgram;
}

type InstallationAcknowledgement = { readonly ok: true; readonly receipt: DefinitionInstallReceipt }
  | { readonly ok: false; readonly reason: string };

/** Run on the UI Runtime before storing the candidate in its inactive slot. */
export function acknowledgeDefinitionInstallation(
  current: SceneStamp, { base, scene, manifest, uiHitProgram }: PreparedDefinitionInstallation,
): InstallationAcknowledgement {
  'worklet';
  if (manifest.abiVersion !== PREPARED_DEFINITION_ABI) return { ok: false, reason: 'UI ABI mismatch' };
  if (base.documentId !== current.documentId || base.documentGeneration !== current.documentGeneration
    || base.sceneRevision !== current.sceneRevision || base.documentRevision !== current.documentRevision
    || base.registryRevision !== current.registryRevision || base.metricsRevision !== current.metricsRevision) {
    return { ok: false, reason: 'active scene changed during preparation' };
  }
  const next = scene.stamp;
  if (next.documentId !== base.documentId || next.documentGeneration !== base.documentGeneration
    || next.sceneRevision !== base.sceneRevision + 1 || manifest.registryRevision !== base.registryRevision + 1
    || next.registryRevision !== manifest.registryRevision || next.metricsRevision !== base.metricsRevision
    || (next.documentRevision !== base.documentRevision && next.documentRevision !== base.documentRevision + 1)) {
    return { ok: false, reason: 'prepared scene has a mismatched revision' };
  }
  if (!sameRuntimeHit(manifest.runtimeHit, uiHitProgram?.descriptor)
    || (manifest.runtimeHit && !scene.runtimeHits?.some((descriptor) => sameRuntimeHit(descriptor, manifest.runtimeHit)))) {
    return { ok: false, reason: 'UI hit program does not match the prepared manifest' };
  }
  if (uiHitProgram) {
    const probe = evaluateUiHit(uiHitProgram, [0, 0], [0, 0, 1, 1]);
    if (!probe.ok) return { ok: false, reason: 'UI hit program probe failed · ' + probe.reason };
  }
  return { ok: true, receipt: { ...manifest, runtime: 'ui' } };
}
