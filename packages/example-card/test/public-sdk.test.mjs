import { expect, test } from 'vitest';

import { CanvasEngine, CanvasError, hitTest, TransformSessions } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

const type = exampleCard.type;
const at = (x, y) => ({ matrix: [1, 0, 0, 1, x, y] });
const error = (code) => expect.objectContaining({ constructor: CanvasError, code });
const source = { elementId: 'left', portId: 'out' };
const target = { elementId: 'right', portId: 'in' };

function makeExample() {
  const engine = new CanvasEngine('external-package');
  engine.register(exampleCard);
  engine.transaction('Create scene', (tx) => {
    tx.putAsset({ id: 'image-asset', contentId: 'example-image', uri: 'asset:example-image', version: 1 });
    tx.create({ id: 'frame', type: 'group', transform: at(20, 30) });
    tx.create({ id: 'row', type: 'group', parentId: 'frame', transform: at(5, 10) });
    tx.create({ id: 'left', type, parentId: 'row', props: { label: 'First card', allowOutput: true } });
    tx.create({ id: 'right', type, parentId: 'row', transform: at(300, 0) });
    tx.create({ id: 'photo', type: 'image', parentId: 'frame', transform: at(0, 90),
      props: { assetId: 'image-asset', width: 64, height: 48 } });
    tx.create({ id: 'background', type: 'rect', order: '0-background' });
    tx.connect('wire', source, target);
  });
  return engine;
}

test('external card, nested group, image, port, connector, edit, history and JSON share the SDK entry point', () => {
  const engine = makeExample();
  const sceneBefore = engine.scene;
  expect(sceneBefore.elements.wire.draw[0].from).toStrictEqual([153, 67]);
  expect(sceneBefore.elements.wire.draw[0].to).toStrictEqual([325, 67]);
  const receipt = engine.commitTransform({
    originId: 'pointer', sequence: 1, guard: engine.captureTransform('left'), delta: [24, 8],
  });
  expect(receipt.status).toBe('accepted');
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual([177, 75]);
  engine.acknowledgeTransform(receipt);
  const session = engine.beginTextEdit('left');
  const text = 'A longer label that expands the external card';
  session.receive({ routeEpoch: session.snapshot.routeEpoch, sequence: 1, text,
    selection: [text.length, text.length], composing: 'inactive' });
  session.commit();
  const { bounds, ports, semantics } = engine.scene.elements.left;
  const out = ports.find((port) => port.id === 'out');
  expect(bounds[2] > sceneBefore.elements.left.bounds[2]).toBeTruthy();
  expect(semantics.label).toBe('A longer label that expands the external card');
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual(out.position);
  engine.undo();
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual([177, 75]);
  engine.redo();
  const serialized = engine.save();
  const consumer = new CanvasEngine('other-instance');
  consumer.register(exampleCard);
  consumer.replaceDocument(serialized);
  expect(consumer.save()).toBe(serialized);
  expect(consumer.scene.order).toStrictEqual(engine.scene.order);
  expect(consumer.scene.elements.wire.draw).toStrictEqual(engine.scene.elements.wire.draw);
  expect(consumer.scene.elements.left.worldBounds).toStrictEqual(engine.scene.elements.left.worldBounds);
});

test('losing a port or ancestor retires edges atomically and undo uses new generations', () => {
  const engine = makeExample();
  expect(() => engine.transaction('bad direction', (tx) => tx.connect('bad-direction', target, source)))
    .toThrow(error('INVALID_CONNECTION'));
  const priorWire = engine.scene.elements.wire.elementGeneration;
  const update = engine.transaction('Remove output port', (tx) => tx.setProps('left', {
    label: 'First card', allowOutput: false,
  }));
  expect(update.changed).toStrictEqual(['left', 'wire']);
  expect(update.revoked).toStrictEqual([{ id: 'wire', elementGeneration: priorWire }]);
  expect(engine.document.elements.wire).toBe(undefined);
  engine.undo();
  expect(engine.scene.elements.wire.elementGeneration).not.toBe(priorWire);
  engine.transaction('Delete parent group', (tx) => tx.remove('frame'));
  expect(engine.scene.order).toStrictEqual(['background']);
  engine.undo();
  expect(engine.scene.elements.wire.status).toBe('ready');
});

test('unknown and future definitions preserve raw author data; v1 migration runs inside load', () => {
  const engine = makeExample();
  const serialized = engine.save();
  engine.unregister(type);
  expect(engine.document.documentRevision).toBe(1);
  expect(engine.scene.elements.left.status).toBe('unknown');
  expect(engine.scene.elements.wire.status).toBe('waiting-for-port');
  expect(engine.save()).toBe(serialized);
  engine.register(exampleCard);
  expect(engine.scene.elements.wire.status).toBe('ready');
  const future = JSON.parse(serialized);
  future.elements.left.version = 99;
  future.elements.left.props = { future: ['open', { format: 'unknown' }] };
  engine.replaceDocument(JSON.stringify(future));
  expect(JSON.parse(engine.save())).toStrictEqual(future);
  expect(engine.scene.elements.left.status).toBe('unknown');
  const v1 = JSON.parse(serialized);
  v1.elements.left = { ...v1.elements.left, version: 1, props: { title: 'Old card', custom: 'kept' } };
  engine.replaceDocument(JSON.stringify(v1));
  const migrated = engine.document.elements.left;
  expect(migrated.version).toBe(2);
  expect(migrated.props.label).toBe('Old card');
  expect(migrated.props.custom).toBe('kept');
  const candidate = engine.document;
  v1.elements.left.props = { title: 77 };
  expect(() => engine.replaceDocument(JSON.stringify(v1))).toThrow(error('MIGRATION_FAILED'));
  expect(engine.document).toBe(candidate);
});

test('an extension cannot publish malformed geometry or embed executable objects in its prepared descriptors', () => {
  const engine = makeExample();
  const saved = engine.save();
  engine.register({
    ...exampleCard,
    type: 'example.invalid',
    prepare: () => ({ bounds: [0, 0, 16, 16], draw: [{ kind: 'rect', fill: () => 'bad', rect: [0, 0, 16, 16] }] }),
  });
  const scene = engine.scene;
  expect(() => engine.transaction('failed external geometry', (tx) => {
    tx.create({ id: 'good', type });
    tx.create({ id: 'bad', type: 'example.invalid' });
  })).toThrow(error('PREPARE_FAILED'));
  expect(engine.scene).toBe(scene);
  expect(engine.save()).toBe(saved);
});

test('late measurement updates card geometry, visual, port and connector in one publication without a history entry', () => {
  const engine = makeExample();
  const baseline = engine.scene.stamp;
  const saved = engine.document;
  const oldGuard = engine.captureTransform('left');
  expect(engine.applyMeasurements(baseline, { left: [176, 40] })).toBe(true);
  const { left, wire } = engine.scene.elements;
  expect(left.bounds).toStrictEqual([0, 0, 204, 60]);
  expect(left.draw[0].rect).toStrictEqual(left.bounds);
  expect(left.ports[1].position).toStrictEqual([229, 70]);
  expect(wire.draw[0].from).toStrictEqual([229, 70]);
  expect(engine.scene.stamp.metricsRevision).toBe(baseline.metricsRevision + 1);
  expect(engine.document).toBe(saved);
  expect(engine.applyMeasurements(baseline, { left: [230, 40] })).toBe(false);
  expect(engine.commitTransform({ originId: 'pointer', sequence: 1, guard: oldGuard, delta: [10, 0] }).status).toBe('rejected');
  expect(engine.undo().label).toBe('Undo Create scene');
  expect(engine.scene.elements.left).toBe(undefined);
});

for (const order of ['receipt-first', 'scene-first']) {
  test('two public-SDK translation sessions consume only their own preview, ' + order, async () => {
    const engine = makeExample();
    const chain = new TransformSessions('pointer', engine.scene);
    const visibleX = () => {
      const { elements } = chain.preview.effectiveScene;
      expect(elements.wire.draw[0].from).toStrictEqual(elements.left.ports.find(({ id }) => id === 'out').position);
      return elements.left.worldMatrix[4];
    };
    const initial = visibleX();
    const first = chain.start(engine.captureTransform('left'));
    chain.update(first, [12, 0]);
    chain.end(first);
    const firstCommand = chain.nextCommand();
    await Promise.resolve();
    const second = chain.start(engine.captureTransform('left'));
    chain.update(second, [8, 0]);
    chain.end(second);
    expect(chain.nextCommand()).toBe(null);
    expect(visibleX()).toBe(initial + 20);

    const receipt = engine.commitTransform(firstCommand);
    if (order === 'receipt-first') {
      expect(chain.receiveReceipt(receipt)).toBe(null);
      expect(chain.preview.scene.stamp.documentRevision).toBe(receipt.stamp.documentRevision - 1);
    }
    expect(chain.receivePublication({ scene: engine.scene, coverage: [] })).toBe(null);
    expect(visibleX()).toBe(initial + 20);
    const settled = chain.receivePublication(engine.getPublication());
    expect(settled).toBe(receipt);
    if (order === 'scene-first') expect(chain.receiveReceipt(receipt)).toBe(null);
    expect(engine.acknowledgeTransform(settled)).toBe(true);
    expect(visibleX()).toBe(initial + 20);
    expect(chain.preview.worldOffset).toStrictEqual([8, 0]);

    const secondReceipt = engine.commitTransform(chain.nextCommand());
    expect(secondReceipt.sequence).toBe(2);
    expect(chain.receivePublication(engine.getPublication())).toBe(secondReceipt);
    expect(engine.acknowledgeTransform(secondReceipt)).toBe(true);
    expect(chain.preview.pending).toBe(0);
    expect(visibleX()).toBe(initial + 20);
    expect(engine.undo().label).toBe('Undo Translate left');
    expect(engine.scene.elements.left.worldMatrix[4]).toBe(initial + 12);
    expect(engine.undo().label).toBe('Undo Translate left');
    expect(engine.scene.elements.left.worldMatrix[4]).toBe(initial);
  });
}

test('group preview moves the draw geometry, hit bounds and connector endpoints as one snapshot', () => {
  const engine = makeExample();
  const chain = new TransformSessions('pointer', engine.scene);
  const baseline = engine.scene;
  const id = chain.start(engine.captureTransform('row'));
  chain.update(id, [12, 120]);
  const { effectiveScene } = chain.preview;
  const left = effectiveScene.elements.left;
  expect(left.worldMatrix.slice(4)).toStrictEqual([37, 160]);
  expect(hitTest(effectiveScene, [50, 185])).toBe('left');
  expect(hitTest(effectiveScene, [50, 65])).not.toBe('left');
  expect(effectiveScene.elements.wire.draw[0]).toMatchObject({ from: [165, 187], to: [337, 187] });
  expect(hitTest(effectiveScene, [251, 187])).toBe('wire');
  expect(effectiveScene.elements.photo).toBe(baseline.elements.photo);
  expect(engine.scene).toBe(baseline);

  expect(() => chain.update(id, [1_000_000, 0])).toThrow(error('INVALID_GEOMETRY'));
  expect(chain.preview.effectiveScene).toBe(effectiveScene);
  chain.cancel(id);
  expect(chain.preview.effectiveScene).toBe(baseline);
  expect(hitTest(chain.preview.effectiveScene, [50, 65])).toBe('left');
});

test('document replacement rejects stale publications and a busy chain preserves its eight ended sessions', () => {
  const engine = makeExample();
  const chain = new TransformSessions('pointer', engine.scene);
  const guard = engine.captureTransform('left');
  for (let i = 0; i < 8; i += 1) chain.end(chain.start(guard));
  expect(() => chain.start(guard)).toThrow(error('ENGINE_BUSY'));
  const receipt = engine.commitTransform(chain.nextCommand());
  const publication = engine.getPublication();
  engine.replaceDocument(engine.save());
  expect(chain.receivePublication(engine.getPublication())).toBe(null);
  expect(chain.preview.pending).toBe(0);
  expect(chain.receiveReceipt(receipt)).toBe(null);
  expect(chain.receivePublication(publication)).toBe(null);
  expect(chain.preview.scene.stamp.documentGeneration).toBe(engine.scene.stamp.documentGeneration);
});

test('text edits preserve composing drafts, reject stale routes and commit one author transaction', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const routeEpoch = edit.snapshot.routeEpoch;
  expect(() => engine.beginTextEdit('right')).toThrow(error('ENGINE_BUSY'));
  expect(edit.receive({ routeEpoch, sequence: 1, text: '拼', selection: [1, 1], composing: 'active' })).toBe(true);
  expect(() => edit.commit()).toThrow(error('EDIT_COMPOSING'));
  expect(engine.document.elements.left.props.label).toBe('First card');
  expect(edit.receive({ routeEpoch, sequence: 1, text: 'older', selection: [5, 5], composing: 'inactive' })).toBe(false);
  engine.transaction('other element during composition', (tx) => tx.setProps('right', {
    label: 'Changed elsewhere', allowOutput: true,
  }));
  expect(edit.snapshot.draft).toBe('拼');
  edit.receive({ routeEpoch, sequence: 2, text: '拼音', selection: [2, 2], composing: 'inactive' });
  const commit = edit.commit();
  expect(commit.stamp.documentRevision).toBe(3);
  expect(engine.document.elements.left.props.label).toBe('拼音');

  const reopened = engine.beginTextEdit('left');
  expect(reopened.receive({
    routeEpoch, sequence: 3, text: 'outdated mount', selection: [0, 0], composing: 'inactive',
  })).toBe(false);
  reopened.cancel();
  expect(() => reopened.commit()).toThrow(error('EDIT_NOT_ACTIVE'));
  expect(engine.undo().label).toBe('Undo Edit text');
  expect(engine.document.elements.left.props.label).toBe('First card');
});

test('changing the same text elsewhere or recreating an edited element preserves the unresolved draft', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const change = { sequence: 1, text: 'my draft', selection: [3, 3], composing: 'active' };
  edit.receive({ ...change, routeEpoch: edit.snapshot.routeEpoch });
  engine.transaction('external update', (tx) => tx.setProps('left', { label: 'External', allowOutput: true }));
  expect(edit.snapshot.state).toBe('conflicted');
  expect(edit.snapshot.draft).toBe('my draft');
  expect(() => edit.commit()).toThrow(error('EDIT_NOT_ACTIVE'));
  const newEdit = engine.beginTextEdit('left');
  newEdit.receive({ ...change, routeEpoch: newEdit.snapshot.routeEpoch });
  engine.transaction('recreate same ID', (tx) => {
    tx.remove('left');
    tx.create({ id: 'left', type, parentId: 'row' });
  });
  expect(newEdit.snapshot.state).toBe('suspended');
  expect(newEdit.snapshot.draft).toBe('my draft');
  expect(engine.document.elements.left.props.label).toBe('Untitled');
});
