import { expect, test } from 'vitest';

import { CanvasEngine, CanvasError, hitTest, panCamera, screenToWorld, zoomCameraAt } from '@canvexa/core';

const matrix = (tx = 0, ty = 0) => ({ matrix: [1, 0, 0, 1, tx, ty] });
const error = (code) => expect.objectContaining({ constructor: CanvasError, code });

test('focal zoom preserves the hit point and hit testing uses local affine geometry', () => {
  const engine = new CanvasEngine('camera');
  engine.transaction('rotated rectangle', (tx) => tx.create({
    id: 'item', type: 'rect', transform: { matrix: [0, 1, -1, 1, 100, 0] },
  }));
  const pose = panCamera({ x: 0, y: 0, zoom: 2 }, [11, -17]);
  const anchor = [171, 83];
  const world = screenToWorld(pose, anchor);
  expect(world).toStrictEqual([80, 50]);
  expect(hitTest(engine.scene, world)).toBe('item');
  const closer = zoomCameraAt(pose, anchor, 4);
  expect(screenToWorld(closer, anchor)).toStrictEqual(world);
  expect(zoomCameraAt(closer, anchor, 8).zoom).toBe(32);
  expect(hitTest(engine.scene, [43, 30])).toBeNull();
});

test('failed candidates, duplicate sibling orders, nested writes and escaped transactions are atomic', () => {
  const engine = new CanvasEngine('drawing');
  const original = engine.document;
  const scene = engine.scene;
  expect(() => engine.transaction('broken batch', (tx) => {
    tx.create({ id: 'fine', type: 'rect' });
    tx.create({ id: 'bad', type: 'rect', parentId: 'missing' });
  })).toThrow(error('INVALID_TREE'));
  expect(() => engine.transaction('order collision', (tx) => {
    tx.create({ id: 'a', type: 'rect', order: '1' });
    tx.create({ id: 'b', type: 'rect', order: '1' });
  })).toThrow(error('INVALID_ORDER'));
  expect(() => engine.transaction('nested', () => engine.undo())).toThrow(error('ENGINE_BUSY'));
  expect(() => engine.transaction('async', async (tx) => {
    tx.create({ id: 'premature', type: 'group' });
    await Promise.resolve();
    tx.create({ id: 'too-late', type: 'group' });
  })).toThrow(error('ASYNC_TRANSACTION'));
  expect(engine.document).toBe(original);
  expect(engine.scene).toBe(scene);
  expect(engine.canUndo).toBe(false);
  let commands;
  expect(engine.transaction('no-op', (tx) => { commands = tx; })).toBe(null);
  expect(() => commands.remove('fine')).toThrow(error('TRANSACTION_CLOSED'));
});

test('nested affine reparent is lossless and failed transforms leave revision and history untouched', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('make nested scene', (tx) => {
    tx.create({ id: 'outer', type: 'group', transform: { matrix: [-1, 0.5, 0.25, 2, 300, 40] } });
    tx.create({ id: 'inner', type: 'group', parentId: 'outer', transform: matrix(7, 9) });
    tx.create({ id: 'rect', type: 'rect', parentId: 'inner', transform: { matrix: [2, 0, 0.5, 1, 9, 7] } });
  });
  const original = engine.scene.elements.rect.worldMatrix;
  expect(() => engine.transaction('cycle', (tx) => tx.reparent('outer', 'inner'))).toThrow(error('INVALID_TREE'));
  expect(() => engine.transaction('ill-conditioned', (tx) => tx.setTransform('rect', {
    matrix: [1, 0, 0, 1e-7, 0, 0],
  }))).toThrow(error('INVALID_TRANSFORM'));
  expect(() => engine.transaction('geometry outside numeric domain', (tx) => {
    tx.setTransform('rect', matrix(-1_000_000, 0));
  })).toThrow(error('INVALID_GEOMETRY'));
  engine.transaction('reparent', (tx) => tx.reparent('rect', null));
  expect(engine.scene.elements.rect.worldMatrix).toStrictEqual(original);
  expect(engine.document.documentRevision).toBe(2);
  expect(engine.undo().stamp.documentRevision).toBe(3);
  expect(engine.document.elements.rect.parentId).toBe('inner');
  expect(engine.scene.elements.rect.worldMatrix).toStrictEqual(original);
  expect(engine.redo().stamp.documentRevision).toBe(4);
  expect(engine.document.elements.rect.parentId).toBe(null);
});

test('only the dispatcher writes immutable author data and JSON round-trips through a new document generation', () => {
  const engine = new CanvasEngine('drawing');
  const props = { width: 123, height: 40, fill: '#123456', info: ['safe'] };
  engine.transaction('add rect', (tx) => tx.create({ id: '__proto__', type: 'rect', props }));
  props.info.push('changed');
  expect(engine.document.elements.__proto__.props.info).toStrictEqual(['safe']);
  expect(() => engine.document.elements.__proto__.props.info.push('write')).toThrow(TypeError);
  const guard = engine.captureTransform('__proto__');
  const encoded = engine.save();
  const oldScene = engine.scene;
  const malformed = JSON.parse(encoded);
  malformed.elements.__proto__.parentId = '__proto__';
  expect(() => engine.replaceDocument(JSON.stringify(malformed))).toThrow(error('INVALID_TREE'));
  expect(engine.scene).toBe(oldScene);
  engine.replaceDocument(encoded);
  expect(engine.save()).toBe(encoded);
  expect(engine.scene.stamp.documentGeneration).toBe(oldScene.stamp.documentGeneration + 1);
  expect(engine.canUndo).toBe(false);
  expect(() => engine.commitTransform({ originId: 'touch', sequence: 1, guard, delta: [1, 0] }))
    .toThrow(error('STALE_DOCUMENT'));
});

test('asset references are validated in the same transaction and undo restores the pair', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('make image', (tx) => {
    tx.create({ id: 'photo', type: 'image', props: { assetId: 'asset', width: 96, height: 48 } });
    tx.putAsset({ id: 'asset', contentId: 'local-photo', uri: 'asset:local-photo', version: 1 });
  });
  expect(() => engine.transaction('orphan image', (tx) => tx.removeAsset('asset'))).toThrow(error('UNKNOWN_ASSET'));
  const removed = engine.transaction('delete image and asset', (tx) => {
    tx.remove('photo');
    tx.removeAsset('asset');
  });
  expect(removed.changed).toStrictEqual(['photo']);
  expect(removed.assetsChanged).toStrictEqual(['asset']);
  engine.undo();
  expect(engine.scene.elements.photo.draw[0].assetId).toBe('asset');
  expect(engine.document.assets.asset.version).toBe(1);
});

test('sequenced commits deduplicate, rebase unrelated changes and reject a recreated identity', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('seed', (tx) => {
    tx.create({ id: 'group', type: 'group', transform: { matrix: [2, 0, 0, 2, 0, 0] } });
    tx.create({ id: 'item', type: 'rect', parentId: 'group' });
  });
  const guard = engine.captureTransform('item');
  const request = { originId: 'touch', sequence: 1, guard, delta: [120, 40] };
  expect(() => engine.commitTransform({ ...request, sequence: 2 })).toThrow(error('SEQUENCE_GAP'));
  engine.transaction('add unrelated', (tx) => tx.create({ id: 'other', type: 'text' }));
  const accepted = engine.commitTransform(request);
  expect(accepted.status).toBe('rebased');
  expect(accepted.stamp.documentRevision).toBe(3);
  expect(engine.commitTransform(request)).toBe(accepted);
  expect(engine.document.elements.item.transform.matrix.slice(4)).toStrictEqual([60, 20]);
  expect(engine.scene.elements.item.worldMatrix.slice(4)).toStrictEqual([120, 40]);
  expect(engine.getPublication().coverage).toStrictEqual([{ receipt: accepted, disposition: 'incorporated' }]);

  const previous = engine.captureTransform('item');
  const recreated = engine.transaction('replace item using same ID', (tx) => {
    tx.remove('item');
    tx.create({ id: 'item', type: 'rect', parentId: 'group', transform: matrix(60, 20) });
  });
  expect(recreated.revoked).toStrictEqual([{ id: 'item', elementGeneration: previous.chain[0].elementGeneration }]);
  expect(engine.getPublication().coverage[0].disposition).toBe('superseded');
  const rejected = engine.commitTransform({ ...request, sequence: 2, guard: previous });
  expect(rejected.status).toBe('rejected');
  expect(rejected.reason).toBe('TRANSFORM_CONFLICT');
  expect(engine.acknowledgeTransform(accepted)).toBe(true);
  expect(engine.acknowledgeTransform(accepted)).toBe(false);
  expect(() => engine.commitTransform(request)).toThrow(error('STALE_SEQUENCE'));
  expect(engine.undo().stamp.documentRevision).toBe(5);
  expect(engine.scene.elements.item.elementGeneration).not.toBe(previous.chain[0].elementGeneration);
});

test('receipt and history capacity are bounded without discarding pending accepted commands', () => {
  const engine = new CanvasEngine('drawing');
  engine.transaction('seed', (tx) => tx.create({ id: 'item', type: 'rect' }));
  const start = engine.captureTransform('item');
  for (let sequence = 1; sequence <= 64; sequence += 1) {
    expect(engine.commitTransform({
      originId: 'touch', sequence, guard: engine.captureTransform('item'), delta: [1, 0],
    }).status).toBe('accepted');
  }
  const request = { originId: 'touch', sequence: 65, guard: engine.captureTransform('item'), delta: [1, 0] };
  expect(() => engine.commitTransform(request)).toThrow(error('ENGINE_BUSY'));
  expect(engine.getPublication().coverage.length).toBe(64);
  const receipt = engine.commitTransform({ ...request, sequence: 1, guard: start });
  expect(receipt.stamp.documentRevision).toBe(2);
  engine.acknowledgeTransform(receipt);
  expect(engine.commitTransform(request).status).toBe('accepted');
  expect(engine.document.elements.item.transform.matrix[4]).toBe(65);
  for (let i = 0; i < 64; i += 1) expect(engine.undo()).toBeTruthy();
  expect(engine.undo()).toBe(null);
  expect(engine.document.elements.item.transform.matrix[4]).toBe(1);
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
      expect(after.every((value, index) => Math.abs(value - before[index]) < 1e-8)).toBeTruthy();
    } else {
      engine.transaction('transform', (tx) => tx.setTransform(target, matrix(random(300) - 150, random(300) - 150)));
    }
    reloaded.replaceDocument(engine.save());
    expect(projection(reloaded.scene)).toStrictEqual(projection(engine.scene));
  }
});
