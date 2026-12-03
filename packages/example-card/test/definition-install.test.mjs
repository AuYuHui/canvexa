import { expect, test } from 'vitest';

import { CanvasEngine, PREPARED_DEFINITION_ABI } from '@canvexa/core';
import { exampleCard, wideExampleCard } from '@canvexa/example-card';

const hash = '3'.repeat(64);
const receipt = (candidate) => ({ ...candidate.manifest, runtime: 'ui' });

function makeEngine() {
  const engine = new CanvasEngine('definition-update');
  engine.register(exampleCard);
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'left', type: exampleCard.type, props: { label: 'Before', allowOutput: true } });
    tx.create({ id: 'right', type: exampleCard.type, transform: { matrix: [1, 0, 0, 1, 320, 20] } });
    tx.connect('wire', { elementId: 'left', portId: 'out' }, { elementId: 'right', portId: 'in' });
  });
  return engine;
}

test('declared hit programs are staged without changing the active scene or drawing serialized code into a document', () => {
  const engine = makeEngine();
  const runtimeHit = { id: 'card.hit', artifactHash: 'a'.repeat(64), domain: 'ui',
    inputAbi: 'local-hit.v1', outputAbi: 'boolean.v1', resources: [], maxDurationMs: 4 };
  const definition = { ...exampleCard, runtimeHit };
  const original = engine.save();
  const first = engine.stageDefinitionUpdate(definition, hash);
  expect(first.scene.elements.left.runtimeHit).toEqual(runtimeHit);
  expect(engine.scene.elements.left.runtimeHit).toBeUndefined();
  expect(() => engine.activateDefinitionUpdate(first, { ...receipt(first), runtimeHit: undefined })).toThrow('UI did not acknowledge');
  const second = engine.stageDefinitionUpdate(definition, hash);
  engine.activateDefinitionUpdate(second, receipt(second));
  expect(engine.scene.runtimeHits).toEqual([runtimeHit]);
  expect(engine.save()).toBe(original);
  engine.unregister(exampleCard.type);
  expect(engine.scene.runtimeHits).toBeUndefined();
  expect(engine.save()).toBe(original);
  engine.register(definition);
  expect(engine.scene.elements.left.status).toBe('ready');
  expect(engine.scene.runtimeHits).toBeUndefined();
  expect(() => engine.stageDefinitionUpdate({ ...definition, runtimeHit: { ...runtimeHit, resources: ['texture'] } }, hash))
    .toThrow('Unsupported UI hit ABI');
});

test('only the matching UI receipt activates the prepared card, ports, connector, and transform guard', () => {
  const engine = makeEngine();
  const { scene: before, document } = engine;
  const edit = engine.beginTextEdit('left');
  const oldGuard = engine.captureTransform('left');
  const rejected = engine.stageDefinitionUpdate(wideExampleCard, hash);
  expect(engine.scene).toBe(before);
  expect(engine.document).toBe(document);
  expect(edit.snapshot.state).toBe('editing');
  expect(rejected.scene.elements.wire.draw[0].from).toEqual([180, 27]);
  expect(() => engine.stageDefinitionUpdate(wideExampleCard, hash)).toThrow('already staged');
  expect(() => engine.activateDefinitionUpdate(rejected, { ...receipt(rejected), abiVersion: PREPARED_DEFINITION_ABI + 1 }))
    .toThrow('UI did not acknowledge');
  expect(engine.scene).toBe(before);
  expect(edit.snapshot.state).toBe('editing');

  const candidate = engine.stageDefinitionUpdate(wideExampleCard, hash);
  expect(() => engine.activateDefinitionUpdate(rejected, receipt(rejected))).toThrow('candidate is unavailable');
  expect(candidate.captureTransform('left').registryRevision).toBe(before.stamp.registryRevision + 1);
  expect(candidate.getConnections('left', 'out')).toEqual(['wire']);
  expect(engine.activateDefinitionUpdate(candidate, receipt(candidate))).toBe(candidate.scene);
  expect(engine.document).toBe(document);
  expect(engine.scene.elements.left.bounds).toEqual([0, 0, 180, 54]);
  expect(engine.scene.elements.left.draw[0].fill).toBe('#1e534a');
  expect(engine.scene.elements.wire.elementGeneration).not.toBe(before.elements.wire.elementGeneration);
  expect(edit.snapshot.state).toBe('suspended');
  expect(edit.receive({ routeEpoch: edit.snapshot.routeEpoch, text: 'Late', sequence: 1, selection: [4, 4], composing: 'inactive' }))
    .toBe(false);
  expect(engine.commitTransform({ originId: 'old-gesture', sequence: 1, guard: oldGuard, delta: [5, 0] }).status).toBe('rejected');
  expect(engine.scene).toBe(candidate.scene);
});

test('late installation receipts preserve newer author revisions and failed hashes leave the previous Scene live', () => {
  const engine = makeEngine();
  const staged = engine.stageDefinitionUpdate(wideExampleCard, hash);
  engine.transaction('Later user edit', (tx) => tx.setProps('left', { label: 'Later', allowOutput: true }));
  const { scene, document } = engine;
  expect(() => engine.activateDefinitionUpdate(staged, receipt(staged))).toThrow('changed during installation');
  expect(engine.scene).toBe(scene);
  expect(engine.document).toBe(document);
  const mismatched = engine.stageDefinitionUpdate(wideExampleCard, hash);
  expect(() => engine.activateDefinitionUpdate(mismatched, { ...receipt(mismatched), definitionHash: '4'.repeat(64) }))
    .toThrow('UI did not acknowledge');
  expect(engine.scene).toBe(scene);
  const cancelled = engine.stageDefinitionUpdate(wideExampleCard, hash);
  expect(engine.discardDefinitionUpdate(cancelled)).toBe(true);
  expect(engine.discardDefinitionUpdate(cancelled)).toBe(false);
});

test('schema upgrades prepare the live document and both history directions before the registry changes', () => {
  const engine = makeEngine();
  engine.transaction('Change label', (tx) => tx.setProps('left', { label: 'After', allowOutput: true }));
  engine.undo();
  const { scene, document } = engine;
  const upgrade = {
    ...wideExampleCard, version: 3,
    migrate: (props, from) => {
      if (from !== 2) throw Error('Expected schema v2');
      return { ...props, migrated: true };
    },
  };
  expect(() => engine.stageDefinitionUpdate({ ...upgrade, migrate: (props) => {
    if (props.label === 'After') throw Error('Invalid history');
    return { ...props, migrated: true };
  } }, hash)).toThrow('Invalid history');
  expect(engine.scene).toBe(scene);
  expect(engine.document).toBe(document);
  expect(engine.canRedo).toBe(true);

  const candidate = engine.stageDefinitionUpdate(upgrade, hash);
  expect(candidate.document.documentRevision).toBe(document.documentRevision + 1);
  expect(candidate.document.elements.left).toMatchObject({ version: 3, props: { label: 'Before', migrated: true } });
  expect(engine.document).toBe(document);
  engine.activateDefinitionUpdate(candidate, receipt(candidate));
  engine.redo();
  expect(engine.document.elements.left).toMatchObject({ version: 3, props: { label: 'After', migrated: true } });
  engine.undo();
  expect(engine.document.elements.left).toMatchObject({ version: 3, props: { label: 'Before', migrated: true } });
  expect(engine.scene.elements.left.status).toBe('ready');
});
