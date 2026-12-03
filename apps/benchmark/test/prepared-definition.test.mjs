import { PREPARED_DEFINITION_ABI } from '@canvexa/core';
import { acknowledgeDefinitionInstallation, carryUiHitPrograms } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

const base = { documentId: 'consumer', documentGeneration: 2, documentRevision: 8, sceneRevision: 7, registryRevision: 3, metricsRevision: 4 };
const manifest = { installId: 5, type: 'example.card', schemaVersion: 2, definitionHash: 'a'.repeat(64),
  abiVersion: PREPARED_DEFINITION_ABI, registryRevision: 4 };
const next = { ...base, sceneRevision: 8, registryRevision: manifest.registryRevision };
const candidate = { base, manifest, scene: { stamp: next } };

test('the UI acknowledges the exact prepared definition and binds its original address and ABI', () => {
  expect(acknowledgeDefinitionInstallation(base, candidate)).toEqual({ ok: true, receipt: { ...manifest, runtime: 'ui' } });
  expect(acknowledgeDefinitionInstallation(base, { ...candidate, scene: { stamp: { ...next, documentRevision: 9 } } }).ok).toBe(true);
});

test('an unsupported ABI or a stale active scene cannot obtain a receipt', () => {
  expect(acknowledgeDefinitionInstallation(base, { ...candidate, manifest: { ...manifest, abiVersion: manifest.abiVersion + 1 } }))
    .toEqual({ ok: false, reason: 'UI ABI mismatch' });
  for (const active of [{ ...base, documentGeneration: 3 }, { ...base, sceneRevision: 8 }, { ...base, metricsRevision: 5 }]) {
    expect(acknowledgeDefinitionInstallation(active, candidate)).toEqual({ ok: false, reason: 'active scene changed during preparation' });
  }
});

test('the candidate cannot advance document, metrics or Registry versions beyond the prepared transition', () => {
  for (const stamp of [{ ...next, documentRevision: 7 }, { ...next, documentRevision: 10 }, { ...next, metricsRevision: 5 },
    { ...next, registryRevision: 5 }, { ...next, sceneRevision: 9 }]) {
    expect(acknowledgeDefinitionInstallation(base, { ...candidate, scene: { stamp } }))
      .toEqual({ ok: false, reason: 'prepared scene has a mismatched revision' });
  }
});

test('the UI installs the matching hit ABI only after executing its bounded probe', () => {
  const descriptor = { id: 'card.hit', artifactHash: 'c'.repeat(64), domain: 'ui',
    inputAbi: 'local-hit.v1', outputAbi: 'boolean.v1', resources: [], maxDurationMs: 4 };
  const runtime = { ...candidate, manifest: { ...manifest, runtimeHit: descriptor }, scene: { stamp: next, runtimeHits: [descriptor] } };
  expect(acknowledgeDefinitionInstallation(base, runtime)).toEqual({ ok: false, reason: 'UI hit program does not match the prepared manifest' });
  const program = { descriptor, evaluate: () => 1 };
  expect(acknowledgeDefinitionInstallation(base, { ...runtime, uiHitProgram: program }))
    .toEqual({ ok: false, reason: 'UI hit program probe failed · invalid-result' });
  const installed = { descriptor, evaluate: () => false };
  expect(acknowledgeDefinitionInstallation(base, { ...runtime, uiHitProgram: installed }).ok).toBe(true);
  const scene = carryUiHitPrograms(candidate.scene, runtime.scene, installed);
  expect(scene.uiHitPrograms).toEqual([installed]);
  expect(carryUiHitPrograms(scene, runtime.scene).uiHitPrograms).toEqual([installed]);
  expect(carryUiHitPrograms(scene, candidate.scene).uiHitPrograms).toBeUndefined();
});
