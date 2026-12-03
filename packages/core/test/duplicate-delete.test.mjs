import { expect, test } from 'vitest';
import { CanvasEngine } from '@canvexa/core';

function fixture() {
  const engine = new CanvasEngine('duplicate-delete');
  engine.register({
    type: 'terminal', version: 1, defaults: {}, schema: () => true,
    prepare: (props) => ({
      bounds: [0, 0, 30, 20], draw: [{ kind: 'rect', rect: [0, 0, 30, 20], fill: '#556677' }],
      ports: props.output
        ? [{ id: 'port', direction: 'output', position: [30, 10] }]
        : [{ id: 'port', direction: 'input', position: [0, 10], maxConnections: 1 }],
    }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'host', type: 'group', transform: { matrix: [-1, 0.25, 0.5, 1, 200, 110] } });
    tx.create({ id: 'set', type: 'group', parentId: 'host', order: 'a',
      transform: { matrix: [1, 0.125, 0.25, 1, 25, 22], pivot: [2, 3] } });
    tx.create({ id: 'adjacent', type: 'rect', parentId: 'host', order: 'a-' });
    tx.create({ id: 'source', type: 'terminal', parentId: 'set', props: { output: true } });
    tx.create({ id: 'target', type: 'terminal', parentId: 'set', transform: { matrix: [1, 0, 0, 1, 120, 40] } });
    tx.create({ id: 'outside', type: 'terminal', transform: { matrix: [1, 0, 0, 1, 400, 210] } });
    tx.putAsset({ id: 'photo', contentId: 'photo-content', uri: 'asset:photo', version: 1 });
    tx.create({ id: 'image', type: 'image', parentId: 'set', props: { assetId: 'photo', width: 64, height: 48 } });
    tx.connect('internal', { elementId: 'source', portId: 'port' }, { elementId: 'target', portId: 'port' }, undefined,
      { route: 'bezier', label: 'Internal link' });
    tx.connect('external', { elementId: 'source', portId: 'port' }, { elementId: 'outside', portId: 'port' });
    tx.connect('free', { elementId: 'source', portId: 'port' }, { point: [300, 240] });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

test('duplicates an affine subtree with new identities and internal links, sharing authored assets', () => {
  const engine = fixture();
  const before = engine.document;
  const original = engine.scene;
  let duplicate;
  const commit = engine.transaction('Duplicate', (tx) => { duplicate = tx.duplicate(['source', 'set', 'source'], [42, -16]); });
  const { ids, roots } = duplicate;
  expect(Object.keys(ids).sort()).toStrictEqual(['image', 'internal', 'set', 'source', 'target']);
  expect(roots).toStrictEqual([ids.set]);
  expect(commit.stamp.documentRevision).toBe(2);
  expect(commit.revoked).toStrictEqual([]);
  expect(engine.document.assets.photo).toBe(before.assets.photo);
  expect(engine.document.elements[ids.image].props.assetId).toBe('photo');
  expect(engine.document.elements[ids.source].parentId).toBe(ids.set);
  expect(engine.document.elements[ids.source].transform).toBe(before.elements.source.transform);
  expect(engine.document.elements[ids.set].transform.pivot).toStrictEqual([2, 3]);
  const hostChildren = engine.scene.order.filter((key) => engine.scene.elements[key].parentId === 'host');
  expect(hostChildren).toStrictEqual(['set', ids.set, 'adjacent']);
  const matrix = engine.scene.elements[ids.target].worldMatrix;
  for (let i = 0; i < 4; i += 1) expect(matrix[i]).toBeCloseTo(original.elements.target.worldMatrix[i]);
  expect(matrix[4]).toBeCloseTo(original.elements.target.worldMatrix[4] + 42);
  expect(matrix[5]).toBeCloseTo(original.elements.target.worldMatrix[5] - 16);
  const wire = engine.scene.elements[ids.internal].connection;
  expect(wire.source).toStrictEqual({ elementId: ids.source, portId: 'port' });
  expect(wire.target).toStrictEqual({ elementId: ids.target, portId: 'port' });
  expect(wire.label).toBe('Internal link');
  expect(engine.getConnections(ids.source)).toStrictEqual([ids.internal]);
  expect(engine.getConnections('outside')).toStrictEqual(['external']);
  const after = engine.document;
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
  engine.redo();
  expect(engine.document.elements).toStrictEqual(after.elements);
  engine.replaceDocument(engine.save());
  expect(engine.getConnections(ids.source)).toStrictEqual([ids.internal]);
});

test('copies explicit free endpoints and rejects any clone that oversubscribes a live port', () => {
  const engine = fixture();
  const before = engine.document;
  expect(() => engine.transaction('Over capacity', (tx) => { tx.duplicate(['external']); })).toThrow('Port is at capacity');
  expect(engine.document).toBe(before);
  expect(engine.canUndo).toBe(false);
  let duplicate;
  engine.transaction('Copy free wire and source', (tx) => { duplicate = tx.duplicate(['free', 'source'], [-10, 20]); });
  const { ids } = duplicate;
  const wire = engine.scene.elements[ids.free].connection;
  expect(wire.source).toStrictEqual({ elementId: ids.source, portId: 'port' });
  expect(wire.target).toStrictEqual({ point: [290, 260] });
  expect(engine.getConnections('source').toSorted()).toStrictEqual(['external', 'free', 'internal']);
});

test('duplicate preserves unknown authored records and rejects all copies when an offset is out of domain', () => {
  const engine = fixture();
  engine.unregister('terminal');
  const before = engine.document;
  expect(() => engine.transaction('Invalid clone', (tx) => { tx.duplicate(['set', 'outside'], [1_000_000, 0]); }))
    .toThrow('Invalid matrix coordinate');
  expect(engine.document).toBe(before);
  let copied;
  engine.transaction('Duplicate placeholder', (tx) => { copied = tx.duplicate(['source']).roots[0]; });
  expect(engine.scene.elements[copied].status).toBe('unknown');
  const original = before.elements.source;
  const record = engine.document.elements[copied];
  expect(record.type).toBe(original.type);
  expect(record.version).toBe(original.version);
  expect(record.props).toStrictEqual(original.props);
  expect(record.transform).toStrictEqual(original.transform);
});

test('multi-delete validates all inputs, revokes the subtree and a crossing connector, and restores in one undo', () => {
  const engine = fixture();
  const before = engine.document;
  expect(() => engine.transaction('Reject missing ID', (tx) => tx.removeMany(['source', 'missing']))).toThrow('Unknown element missing');
  expect(engine.document).toBe(before);
  const commit = engine.transaction('Delete', (tx) => tx.removeMany(['source', 'set', 'external']));
  expect(commit.stamp.documentRevision).toBe(2);
  expect(commit.revoked.map(({ id }) => id).sort()).toStrictEqual(['external', 'free', 'image', 'internal', 'set', 'source', 'target']);
  expect(engine.document.elements.outside).toBe(before.elements.outside);
  expect(engine.document.assets.photo).toBe(before.assets.photo);
  expect(engine.getConnections('outside')).toStrictEqual([]);
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
  expect(engine.getConnections('outside')).toStrictEqual(['external']);
  engine.redo();
  expect(engine.document.elements.set).toBeUndefined();
  expect(engine.getConnections('outside')).toStrictEqual([]);
});
