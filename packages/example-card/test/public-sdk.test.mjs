import assert from 'node:assert/strict';
import test from 'node:test';

import { CanvasEngine, CanvasError, TransformSessions } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

const type = exampleCard.type;
const at = (x, y) => ({ matrix: [1, 0, 0, 1, x, y] });
const error = (code) => (failure) => failure instanceof CanvasError && failure.code === code;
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
  assert.deepEqual(sceneBefore.elements.wire.draw[0].from, [153, 67]);
  assert.deepEqual(sceneBefore.elements.wire.draw[0].to, [325, 67]);
  const receipt = engine.commitTransform({
    originId: 'pointer', sequence: 1, guard: engine.captureTransform('left'), delta: [24, 8],
  });
  assert.equal(receipt.status, 'accepted');
  assert.deepEqual(engine.scene.elements.wire.draw[0].from, [177, 75]);
  engine.acknowledgeTransform(receipt);
  const session = engine.beginTextEdit('left');
  const text = 'A longer label that expands the external card';
  session.receive({ routeEpoch: session.snapshot.routeEpoch, sequence: 1, text,
    selection: [text.length, text.length], composing: 'inactive' });
  session.commit();
  const { bounds, ports, semantics } = engine.scene.elements.left;
  const out = ports.find((port) => port.id === 'out');
  assert.ok(bounds[2] > sceneBefore.elements.left.bounds[2]);
  assert.equal(semantics.label, 'A longer label that expands the external card');
  assert.deepEqual(engine.scene.elements.wire.draw[0].from, out.position);
  engine.undo();
  assert.deepEqual(engine.scene.elements.wire.draw[0].from, [177, 75]);
  engine.redo();
  const serialized = engine.save();
  const consumer = new CanvasEngine('other-instance');
  consumer.register(exampleCard);
  consumer.replaceDocument(serialized);
  assert.equal(consumer.save(), serialized);
  assert.deepEqual(consumer.scene.order, engine.scene.order);
  assert.deepEqual(consumer.scene.elements.wire.draw, engine.scene.elements.wire.draw);
  assert.deepEqual(consumer.scene.elements.left.worldBounds, engine.scene.elements.left.worldBounds);
});

test('losing a port or ancestor retires edges atomically and undo uses new generations', () => {
  const engine = makeExample();
  assert.throws(() => engine.transaction('bad direction', (tx) => tx.connect('bad-direction', target, source)),
    error('INVALID_CONNECTION'));
  const priorWire = engine.scene.elements.wire.elementGeneration;
  const update = engine.transaction('Remove output port', (tx) => tx.setProps('left', {
    label: 'First card', allowOutput: false,
  }));
  assert.deepEqual(update.changed, ['left', 'wire']);
  assert.deepEqual(update.revoked, [{ id: 'wire', elementGeneration: priorWire }]);
  assert.equal(engine.document.elements.wire, undefined);
  engine.undo();
  assert.notEqual(engine.scene.elements.wire.elementGeneration, priorWire);
  engine.transaction('Delete parent group', (tx) => tx.remove('frame'));
  assert.deepEqual(engine.scene.order, ['background']);
  engine.undo();
  assert.equal(engine.scene.elements.wire.status, 'ready');
});

test('unknown and future definitions preserve raw author data; v1 migration runs inside load', () => {
  const engine = makeExample();
  const serialized = engine.save();
  engine.unregister(type);
  assert.equal(engine.document.documentRevision, 1);
  assert.equal(engine.scene.elements.left.status, 'unknown');
  assert.equal(engine.scene.elements.wire.status, 'waiting-for-port');
  assert.equal(engine.save(), serialized);
  engine.register(exampleCard);
  assert.equal(engine.scene.elements.wire.status, 'ready');
  const future = JSON.parse(serialized);
  future.elements.left.version = 99;
  future.elements.left.props = { future: ['open', { format: 'unknown' }] };
  engine.replaceDocument(JSON.stringify(future));
  assert.deepEqual(JSON.parse(engine.save()), future);
  assert.equal(engine.scene.elements.left.status, 'unknown');
  const v1 = JSON.parse(serialized);
  v1.elements.left = { ...v1.elements.left, version: 1, props: { title: 'Old card', custom: 'kept' } };
  engine.replaceDocument(JSON.stringify(v1));
  const migrated = engine.document.elements.left;
  assert.equal(migrated.version, 2);
  assert.equal(migrated.props.label, 'Old card');
  assert.equal(migrated.props.custom, 'kept');
  const candidate = engine.document;
  v1.elements.left.props = { title: 77 };
  assert.throws(() => engine.replaceDocument(JSON.stringify(v1)), error('MIGRATION_FAILED'));
  assert.equal(engine.document, candidate);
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
  assert.throws(() => engine.transaction('failed external geometry', (tx) => {
    tx.create({ id: 'good', type });
    tx.create({ id: 'bad', type: 'example.invalid' });
  }), error('PREPARE_FAILED'));
  assert.equal(engine.scene, scene);
  assert.equal(engine.save(), saved);
});

test('late measurement updates card geometry, visual, port and connector in one publication without a history entry', () => {
  const engine = makeExample();
  const baseline = engine.scene.stamp;
  const saved = engine.document;
  const oldGuard = engine.captureTransform('left');
  assert.equal(engine.applyMeasurements(baseline, { left: [176, 40] }), true);
  const { left, wire } = engine.scene.elements;
  assert.deepEqual(left.bounds, [0, 0, 204, 60]);
  assert.deepEqual(left.draw[0].rect, left.bounds);
  assert.deepEqual(left.ports[1].position, [229, 70]);
  assert.deepEqual(wire.draw[0].from, [229, 70]);
  assert.equal(engine.scene.stamp.metricsRevision, baseline.metricsRevision + 1);
  assert.equal(engine.document, saved);
  assert.equal(engine.applyMeasurements(baseline, { left: [230, 40] }), false);
  assert.equal(engine.commitTransform({ originId: 'pointer', sequence: 1, guard: oldGuard, delta: [10, 0] }).status,
    'rejected');
  assert.equal(engine.undo().label, 'Undo Create scene');
  assert.equal(engine.scene.elements.left, undefined);
});

for (const order of ['receipt-first', 'scene-first']) {
  test('two public-SDK translation sessions consume only their own preview, ' + order, async () => {
    const engine = makeExample();
    const chain = new TransformSessions('pointer', engine.scene);
    const visibleX = () => {
      const { scene, worldOffset } = chain.preview;
      return scene.elements.left.worldMatrix[4] + worldOffset[0];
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
    assert.equal(chain.nextCommand(), null);
    assert.equal(visibleX(), initial + 20);

    const receipt = engine.commitTransform(firstCommand);
    if (order === 'receipt-first') {
      assert.equal(chain.receiveReceipt(receipt), null);
      assert.equal(chain.preview.scene.stamp.documentRevision, receipt.stamp.documentRevision - 1);
    }
    assert.equal(chain.receivePublication({ scene: engine.scene, coverage: [] }), null);
    assert.equal(visibleX(), initial + 20);
    const settled = chain.receivePublication(engine.getPublication());
    assert.equal(settled, receipt);
    if (order === 'scene-first') assert.equal(chain.receiveReceipt(receipt), null);
    assert.equal(engine.acknowledgeTransform(settled), true);
    assert.equal(visibleX(), initial + 20);
    assert.deepEqual(chain.preview.worldOffset, [8, 0]);

    const secondReceipt = engine.commitTransform(chain.nextCommand());
    assert.equal(secondReceipt.sequence, 2);
    assert.equal(chain.receivePublication(engine.getPublication()), secondReceipt);
    assert.equal(engine.acknowledgeTransform(secondReceipt), true);
    assert.equal(chain.preview.pending, 0);
    assert.equal(visibleX(), initial + 20);
    assert.equal(engine.undo().label, 'Undo Translate left');
    assert.equal(engine.scene.elements.left.worldMatrix[4], initial + 12);
    assert.equal(engine.undo().label, 'Undo Translate left');
    assert.equal(engine.scene.elements.left.worldMatrix[4], initial);
  });
}

test('document replacement rejects stale publications and a busy chain preserves its eight ended sessions', () => {
  const engine = makeExample();
  const chain = new TransformSessions('pointer', engine.scene);
  const guard = engine.captureTransform('left');
  for (let i = 0; i < 8; i += 1) chain.end(chain.start(guard));
  assert.throws(() => chain.start(guard), error('ENGINE_BUSY'));
  const receipt = engine.commitTransform(chain.nextCommand());
  const publication = engine.getPublication();
  engine.replaceDocument(engine.save());
  assert.equal(chain.receivePublication(engine.getPublication()), null);
  assert.equal(chain.preview.pending, 0);
  assert.equal(chain.receiveReceipt(receipt), null);
  assert.equal(chain.receivePublication(publication), null);
  assert.equal(chain.preview.scene.stamp.documentGeneration, engine.scene.stamp.documentGeneration);
});

test('text edits preserve composing drafts, reject stale routes and commit one author transaction', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const routeEpoch = edit.snapshot.routeEpoch;
  assert.throws(() => engine.beginTextEdit('right'), error('ENGINE_BUSY'));
  assert.equal(edit.receive({ routeEpoch, sequence: 1, text: '拼', selection: [1, 1], composing: 'active' }), true);
  assert.throws(() => edit.commit(), error('EDIT_COMPOSING'));
  assert.equal(engine.document.elements.left.props.label, 'First card');
  assert.equal(edit.receive({ routeEpoch, sequence: 1, text: 'older', selection: [5, 5], composing: 'inactive' }), false);
  engine.transaction('other element during composition', (tx) => tx.setProps('right', {
    label: 'Changed elsewhere', allowOutput: true,
  }));
  assert.equal(edit.snapshot.draft, '拼');
  edit.receive({ routeEpoch, sequence: 2, text: '拼音', selection: [2, 2], composing: 'inactive' });
  const commit = edit.commit();
  assert.equal(commit.stamp.documentRevision, 3);
  assert.equal(engine.document.elements.left.props.label, '拼音');

  const reopened = engine.beginTextEdit('left');
  assert.equal(reopened.receive({ routeEpoch, sequence: 3, text: 'outdated mount', selection: [0, 0], composing: 'inactive' }), false);
  reopened.cancel();
  assert.throws(() => reopened.commit(), error('EDIT_NOT_ACTIVE'));
  assert.equal(engine.undo().label, 'Undo Edit text');
  assert.equal(engine.document.elements.left.props.label, 'First card');
});

test('changing the same text elsewhere or recreating an edited element preserves the unresolved draft', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const change = { sequence: 1, text: 'my draft', selection: [3, 3], composing: 'active' };
  edit.receive({ ...change, routeEpoch: edit.snapshot.routeEpoch });
  engine.transaction('external update', (tx) => tx.setProps('left', { label: 'External', allowOutput: true }));
  assert.equal(edit.snapshot.state, 'conflicted');
  assert.equal(edit.snapshot.draft, 'my draft');
  assert.throws(() => edit.commit(), error('EDIT_NOT_ACTIVE'));
  const newEdit = engine.beginTextEdit('left');
  newEdit.receive({ ...change, routeEpoch: newEdit.snapshot.routeEpoch });
  engine.transaction('recreate same ID', (tx) => {
    tx.remove('left');
    tx.create({ id: 'left', type, parentId: 'row' });
  });
  assert.equal(newEdit.snapshot.state, 'suspended');
  assert.equal(newEdit.snapshot.draft, 'my draft');
  assert.equal(engine.document.elements.left.props.label, 'Untitled');
});
