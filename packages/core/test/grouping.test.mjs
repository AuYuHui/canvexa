import { expect, test } from 'vitest';
import { CanvasEngine } from '@canvexa/core';

const rect = { width: 20, height: 16, fill: '#123456' };
const affine = { matrix: [-1, 0.25, 0.5, 1, 76, 8], pivot: [7, 5] };

function fixture() {
  const engine = new CanvasEngine('grouping');
  engine.register({
    type: 'terminal', version: 1, defaults: {}, schema: () => true,
    prepare: () => ({ bounds: [0, 0, 20, 16], draw: [{ kind: 'rect', rect: [0, 0, 20, 16], fill: '#123456' }],
      ports: [{ id: 'out', position: [20, 8], direction: 'output' }] }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'parent', type: 'frame', props: { width: 300, height: 180 },
      transform: { matrix: [1, 0.125, -0.25, 1, 150, 88] } });
    tx.create({ id: 'a', type: 'terminal', parentId: 'parent', order: '20', transform: affine });
    tx.create({ id: 'bystander', type: 'rect', parentId: 'parent', order: '30', props: rect });
    tx.create({ id: 'b', type: 'rect', parentId: 'parent', order: '40', props: rect });
    tx.create({ id: 'adjacent', type: 'rect', parentId: 'parent', order: '40-', props: rect });
    tx.create({ id: 'elsewhere', type: 'rect', props: rect });
    tx.connect('link', { elementId: 'a', portId: 'out' }, { point: [450, 150] });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

test('grouping retains child affine, clipping and anchor identities in one history entry', () => {
  const engine = fixture();
  const before = engine.document;
  const projected = engine.scene.elements.a;
  const anchors = engine.scene.elements.link.connection.anchors;
  const grouped = engine.transaction('Group selection', (tx) => tx.group('pair', ['b', 'a']));
  expect(grouped.stamp.documentRevision).toBe(2);
  expect(grouped.revoked).toStrictEqual([]);
  expect(grouped.changed.toSorted()).toStrictEqual(['a', 'b', 'pair']);
  expect(engine.document.elements.a.transform).toBe(before.elements.a.transform);
  expect(engine.scene.elements.a.worldMatrix).toStrictEqual(projected.worldMatrix);
  expect(engine.scene.elements.a.clipChain).toStrictEqual(['parent']);
  expect(engine.scene.elements.link.connection.anchors).toStrictEqual(anchors);
  expect(engine.scene.order).toStrictEqual(['elsewhere', 'link', 'parent', 'bystander', 'pair', 'a', 'b', 'adjacent']);
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
  engine.redo();
  expect(engine.document.elements.a.parentId).toBe('pair');
});

test('ungroup collapses mirrored, skewed matrices and inserts children without disturbing visual order', () => {
  const engine = fixture();
  engine.transaction('Group selection', (tx) => tx.group('pair', ['a', 'b']));
  engine.transaction('Transform Group', (tx) => tx.setTransform('pair', { matrix: [-1, 0.25, 0.5, 1, 125, 28] }));
  const before = engine.document;
  const scene = engine.scene;
  const commit = engine.transaction('Ungroup', (tx) => { expect(tx.ungroup('pair')).toStrictEqual(['a', 'b']); });
  const after = engine.document;
  expect(commit.stamp.documentRevision).toBe(before.documentRevision + 1);
  expect(commit.revoked.map(({ id }) => id)).toStrictEqual(['pair']);
  expect(engine.scene.order).toStrictEqual(scene.order.filter((id) => id !== 'pair'));
  expect(engine.scene.elements.a.worldMatrix).toStrictEqual(scene.elements.a.worldMatrix);
  expect(engine.scene.elements.link.connection.anchors).toStrictEqual(scene.elements.link.connection.anchors);
  expect(after.elements.a.transform.pivot).toStrictEqual(affine.pivot);
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
  engine.redo();
  expect(engine.document.elements).toStrictEqual(after.elements);
  engine.replaceDocument(engine.save());
  expect(engine.scene.order).toStrictEqual(scene.order.filter((id) => id !== 'pair'));
  expect(engine.scene.elements.a.worldMatrix).toStrictEqual(scene.elements.a.worldMatrix);
});

test('rejected group operations preserve prior document and history', () => {
  const engine = fixture();
  const before = engine.document;
  expect(() => engine.transaction('Mixed parents', (tx) => tx.group('bad', ['elsewhere', 'a']))).toThrow('same parent');
  expect(() => engine.transaction('Group a connector', (tx) => tx.group('bad', ['link', 'elsewhere']))).toThrow('non-connector');
  expect(() => engine.transaction('Duplicates', (tx) => tx.group('bad', ['a', 'a']))).toThrow('distinct');
  expect(() => engine.transaction('Ungroup a frame', (tx) => tx.ungroup('parent'))).toThrow('requires a Group');
  expect(engine.document).toBe(before);
  expect(engine.canUndo).toBe(false);
  engine.transaction('Transparent Group', (tx) => {
    tx.group('pair', ['a', 'b']);
    tx.setProps('pair', { opacity: 0.5 });
  });
  const transparent = engine.document;
  expect(() => engine.transaction('Ungroup opacity', (tx) => tx.ungroup('pair'))).toThrow('without inherited opacity');
  expect(engine.document).toBe(transparent);
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
});

test('flattening rejects an out-of-domain local matrix before modifying siblings', () => {
  const engine = new CanvasEngine('flatten-limit');
  engine.transaction('Seed scaled parent', (tx) => {
    tx.create({ id: 'parent', type: 'group', transform: { matrix: [0.5, 0, 0, 0.5, 0, 0] } });
    tx.create({ id: 'pair', type: 'group', parentId: 'parent', transform: { matrix: [1, 0, 0, 1, 700_000, 0] } });
    tx.create({ id: 'a', type: 'rect', parentId: 'pair', props: rect });
    tx.create({ id: 'b', type: 'rect', parentId: 'pair', props: rect,
      transform: { matrix: [1, 0, 0, 1, 600_000, 0] } });
  });
  const before = engine.document;
  const commit = engine.transaction('Probe invalid ungroup', (tx) => {
    expect(() => tx.ungroup('pair')).toThrow('Invalid matrix coordinate');
  });
  expect(commit).toBeNull();
  expect(engine.document).toBe(before);
});
