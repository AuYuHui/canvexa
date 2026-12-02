import assert from 'node:assert/strict';
import test from 'node:test';

import { CanvasEngine, CanvasError } from '@canvexa/core';

const matrix = (tx = 0, ty = 0) => ({ matrix: [1, 0, 0, 1, tx, ty] });
const error = (code) => (failure) => failure instanceof CanvasError && failure.code === code;

test('failed candidates, duplicate sibling orders, nested writes and escaped transactions are atomic', () => {
  const engine = new CanvasEngine('drawing');
  const original = engine.document;
  const scene = engine.scene;
  assert.throws(() => engine.transaction('broken batch', (tx) => {
    tx.create({ id: 'fine', type: 'rect' });
    tx.create({ id: 'bad', type: 'rect', parentId: 'missing' });
  }), error('INVALID_TREE'));
  assert.throws(() => engine.transaction('order collision', (tx) => {
    tx.create({ id: 'a', type: 'rect', order: '1' });
    tx.create({ id: 'b', type: 'rect', order: '1' });
  }), error('INVALID_ORDER'));
  assert.throws(() => engine.transaction('nested', () => engine.undo()), error('ENGINE_BUSY'));
  assert.throws(() => engine.transaction('async', async (tx) => {
    tx.create({ id: 'premature', type: 'group' });
    await Promise.resolve();
    tx.create({ id: 'too-late', type: 'group' });
  }), error('ASYNC_TRANSACTION'));
  assert.equal(engine.document, original);
  assert.equal(engine.scene, scene);
  assert.equal(engine.canUndo, false);
  let commands;
  assert.equal(engine.transaction('no-op', (tx) => { commands = tx; }), null);
  assert.throws(() => commands.remove('fine'), error('TRANSACTION_CLOSED'));
});

test('nested affine reparent is lossless and failed transforms leave revision and history untouched', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('make nested scene', (tx) => {
    tx.create({ id: 'outer', type: 'group', transform: { matrix: [-1, 0.5, 0.25, 2, 300, 40] } });
    tx.create({ id: 'inner', type: 'group', parentId: 'outer', transform: matrix(7, 9) });
    tx.create({ id: 'rect', type: 'rect', parentId: 'inner', transform: { matrix: [2, 0, 0.5, 1, 9, 7] } });
  });
  const original = engine.scene.elements.rect.worldMatrix;
  assert.throws(() => engine.transaction('cycle', (tx) => tx.reparent('outer', 'inner')), error('INVALID_TREE'));
  assert.throws(() => engine.transaction('ill-conditioned', (tx) => tx.setTransform('rect', {
    matrix: [1, 0, 0, 1e-7, 0, 0],
  })), error('INVALID_TRANSFORM'));
  assert.throws(() => engine.transaction('geometry outside numeric domain', (tx) => tx.setTransform('rect', matrix(-1_000_000, 0))),
    error('INVALID_GEOMETRY'));
  engine.transaction('reparent', (tx) => tx.reparent('rect', null));
  assert.deepEqual(engine.scene.elements.rect.worldMatrix, original);
  assert.equal(engine.document.documentRevision, 2);
  assert.equal(engine.undo().stamp.documentRevision, 3);
  assert.equal(engine.document.elements.rect.parentId, 'inner');
  assert.deepEqual(engine.scene.elements.rect.worldMatrix, original);
  assert.equal(engine.redo().stamp.documentRevision, 4);
  assert.equal(engine.document.elements.rect.parentId, null);
});

test('only the dispatcher writes immutable author data and JSON round-trips through a new document generation', () => {
  const engine = new CanvasEngine('drawing');
  const props = { width: 123, height: 40, fill: '#123456', info: ['safe'] };
  engine.transaction('add rect', (tx) => tx.create({ id: '__proto__', type: 'rect', props }));
  props.info.push('changed');
  assert.deepEqual(engine.document.elements.__proto__.props.info, ['safe']);
  assert.throws(() => engine.document.elements.__proto__.props.info.push('write'), TypeError);
  const guard = engine.captureTransform('__proto__');
  const encoded = engine.save();
  const oldScene = engine.scene;
  const malformed = JSON.parse(encoded);
  malformed.elements.__proto__.parentId = '__proto__';
  assert.throws(() => engine.replaceDocument(JSON.stringify(malformed)), error('INVALID_TREE'));
  assert.equal(engine.scene, oldScene);
  engine.replaceDocument(encoded);
  assert.equal(engine.save(), encoded);
  assert.equal(engine.scene.stamp.documentGeneration, oldScene.stamp.documentGeneration + 1);
  assert.equal(engine.canUndo, false);
  assert.throws(() => engine.commitTransform({ originId: 'touch', sequence: 1, guard, delta: [1, 0] }), error('STALE_DOCUMENT'));
});

test('asset references are validated in the same transaction and undo restores the pair', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('make image', (tx) => {
    tx.create({ id: 'photo', type: 'image', props: { assetId: 'asset', width: 96, height: 48 } });
    tx.putAsset({ id: 'asset', contentId: 'local-photo', uri: 'asset:local-photo', version: 1 });
  });
  assert.throws(() => engine.transaction('orphan image', (tx) => tx.removeAsset('asset')), error('UNKNOWN_ASSET'));
  const removed = engine.transaction('delete image and asset', (tx) => {
    tx.remove('photo');
    tx.removeAsset('asset');
  });
  assert.deepEqual(removed.changed, ['photo']);
  assert.deepEqual(removed.assetsChanged, ['asset']);
  engine.undo();
  assert.equal(engine.scene.elements.photo.draw[0].assetId, 'asset');
  assert.equal(engine.document.assets.asset.version, 1);
});

test('sequenced commits deduplicate, rebase unrelated changes and reject a recreated identity', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('seed', (tx) => {
    tx.create({ id: 'group', type: 'group', transform: { matrix: [2, 0, 0, 2, 0, 0] } });
    tx.create({ id: 'item', type: 'rect', parentId: 'group' });
  });
  const guard = engine.captureTransform('item');
  const request = { originId: 'touch', sequence: 1, guard, delta: [120, 40] };
  assert.throws(() => engine.commitTransform({ ...request, sequence: 2 }), error('SEQUENCE_GAP'));
  engine.transaction('add unrelated', (tx) => tx.create({ id: 'other', type: 'text' }));
  const accepted = engine.commitTransform(request);
  assert.equal(accepted.status, 'rebased');
  assert.equal(accepted.stamp.documentRevision, 3);
  assert.equal(engine.commitTransform(request), accepted);
  assert.deepEqual(engine.document.elements.item.transform.matrix.slice(4), [60, 20]);
  assert.deepEqual(engine.scene.elements.item.worldMatrix.slice(4), [120, 40]);
  assert.deepEqual(engine.getPublication().coverage, [{ receipt: accepted, disposition: 'incorporated' }]);

  const previous = engine.captureTransform('item');
  const recreated = engine.transaction('replace item using same ID', (tx) => {
    tx.remove('item');
    tx.create({ id: 'item', type: 'rect', parentId: 'group', transform: matrix(60, 20) });
  });
  assert.deepEqual(recreated.revoked, [{ id: 'item', elementGeneration: previous.chain[0].elementGeneration }]);
  assert.equal(engine.getPublication().coverage[0].disposition, 'superseded');
  const rejected = engine.commitTransform({ ...request, sequence: 2, guard: previous });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reason, 'TRANSFORM_CONFLICT');
  assert.equal(engine.acknowledgeTransform(accepted), true);
  assert.equal(engine.acknowledgeTransform(accepted), false);
  assert.throws(() => engine.commitTransform(request), error('STALE_SEQUENCE'));
  assert.equal(engine.undo().stamp.documentRevision, 5);
  assert.notEqual(engine.scene.elements.item.elementGeneration, previous.chain[0].elementGeneration);
});

test('receipt and history capacity are bounded without discarding pending accepted commands', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('seed', (tx) => tx.create({ id: 'item', type: 'rect' }));
  const start = engine.captureTransform('item');
  for (let sequence = 1; sequence <= 64; sequence += 1) {
    assert.equal(engine.commitTransform({
      originId: 'touch', sequence, guard: engine.captureTransform('item'), delta: [1, 0],
    }).status, 'accepted');
  }
  const request = { originId: 'touch', sequence: 65, guard: engine.captureTransform('item'), delta: [1, 0] };
  assert.throws(() => engine.commitTransform(request), error('ENGINE_BUSY'));
  assert.equal(engine.getPublication().coverage.length, 64);
  const receipt = engine.commitTransform({ ...request, sequence: 1, guard: start });
  assert.equal(receipt.stamp.documentRevision, 2);
  engine.acknowledgeTransform(receipt);
  assert.equal(engine.commitTransform(request).status, 'accepted');
  assert.equal(engine.document.elements.item.transform.matrix[4], 65);
  for (let i = 0; i < 64; i += 1) assert.ok(engine.undo());
  assert.equal(engine.undo(), null);
  assert.equal(engine.document.elements.item.transform.matrix[4], 1);
});

test('seeded affine edits and reparent operations reconstruct the same scene from author JSON', () => {
  const engine = new CanvasEngine('rebuild');
  const reloaded = new CanvasEngine('clean');
  let seed = 20261202;
  const random = (limit) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  engine.transaction('seed tree', (tx) => {
    for (let i = 0; i < 5; i += 1) {
      tx.create({ id: 'group-' + i, type: 'group', parentId: i ? 'group-0' : null,
        transform: { matrix: [i % 2 ? -1 : 1, 0.25, 0.5, 2, i * 20, i * 10] } });
    }
    for (let i = 0; i < 20; i += 1) {
      tx.create({ id: 'rect-' + i, type: 'rect', parentId: 'group-' + random(5), transform: matrix(random(100), random(100)) });
    }
  });

  const projection = ({ order, elements }) => order.map((key) => {
    const { worldMatrix, worldBounds, draw } = elements[key];
    return [key, worldMatrix, worldBounds, draw];
  });
  for (let i = 0; i < 80; i += 1) {
    const target = 'rect-' + random(20);
    if (i % 2) {
      const before = engine.scene.elements[target].worldMatrix;
      engine.transaction('reparent', (tx) => tx.reparent(target, 'group-' + random(5)));
      const after = engine.scene.elements[target].worldMatrix;
      assert.ok(after.every((value, index) => Math.abs(value - before[index]) < 1e-8));
    } else {
      engine.transaction('transform', (tx) => tx.setTransform(target, matrix(random(300) - 150, random(300) - 150)));
    }
    reloaded.replaceDocument(engine.save());
    assert.deepEqual(projection(reloaded.scene), projection(engine.scene));
  }
});
