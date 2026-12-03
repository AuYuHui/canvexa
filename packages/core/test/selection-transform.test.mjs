import { expect, test } from 'vitest';
import { CanvasEngine, aroundPoint, multiplyMatrix2D } from '@canvexa/core';

test('mixed-parent selection transforms each root once and keeps attached and free connector endpoints coherent', () => {
  const engine = new CanvasEngine('world-affine');
  engine.register({
    type: 'terminal', version: 1, defaults: {}, schema: () => true,
    prepare: () => ({
      bounds: [0, 0, 40, 30], draw: [{ kind: 'rect', rect: [0, 0, 40, 30], fill: '#116688' }],
      ports: [{ id: 'end', position: [20, 15], normal: [1, 0], direction: 'both' }],
    }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'parent', type: 'group', transform: { matrix: [-1, 0.25, 0.5, 1, 220, 54] } });
    tx.create({ id: 'nested', type: 'group', parentId: 'parent',
      transform: { matrix: [1, 0.125, -0.25, 1, 20, 12], pivot: [6, 5] } });
    tx.create({ id: 'child', type: 'terminal', parentId: 'nested' });
    tx.create({ id: 'outside', type: 'terminal', transform: { matrix: [1, 0, 0, 1, 400, 100] } });
    tx.connect('wire', { elementId: 'child', portId: 'end' }, { point: [340, 150] }, undefined, { route: 'bezier' });
  });
  engine.replaceDocument(engine.save());
  const before = engine.document;
  const initial = engine.scene;
  const matrix = [0, -1.5, -0.5, 0, 0, 0];
  const pivot = [240, 180];
  const change = aroundPoint(matrix, pivot);
  const commit = engine.transaction('Multi affine', (tx) => tx.transformSelection(['wire', 'outside', 'child', 'nested'], matrix, pivot));
  expect(commit.changed.toSorted()).toStrictEqual(['nested', 'outside', 'wire']);
  expect(commit.stamp.documentRevision).toBe(before.documentRevision + 1);
  expect(engine.document.elements.child.transform).toBe(before.elements.child.transform);
  expect(engine.document.elements.nested.transform.pivot).toStrictEqual([6, 5]);
  for (const id of ['nested', 'child', 'outside']) {
    const expected = multiplyMatrix2D(change, initial.elements[id].worldMatrix);
    for (const [i, value] of expected.entries()) expect(engine.scene.elements[id].worldMatrix[i]).toBeCloseTo(value, 9);
  }
  const connection = engine.scene.elements.wire.connection;
  expect(connection.anchors[0].position).toStrictEqual(engine.scene.elements.child.ports[0].position);
  expect(connection.target).toStrictEqual({ point: [255, 30] });
  const result = engine.document;
  engine.undo();
  expect(engine.document.elements).toStrictEqual(before.elements);
  engine.redo();
  expect(engine.document.elements).toStrictEqual(result.elements);
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.wire.connection).toStrictEqual(connection);
});

test('affine failures preserve the entire selection, and a large world pivot can still produce in-domain geometry', () => {
  const engine = new CanvasEngine('affine-boundary');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'near', type: 'rect' });
    tx.create({ id: 'far', type: 'rect', transform: { matrix: [1, 0, 0, 1, 999_500, 40] } });
    tx.create({ id: 'locked', type: 'rect', locked: true });
  });
  const before = engine.document;
  const commit = engine.transaction('Probe invalid affine', (tx) => {
    expect(() => tx.transformSelection(['near', 'far'], [1, 0, 0, 1, 800, 0])).toThrow('Invalid matrix coordinate');
    expect(() => tx.transformSelection(['near', 'locked'], [1, 0, 0, 1, 20, 0])).toThrow('Locked subtree locked');
    expect(() => tx.transformSelection(['near', 'far'], [1, 0, 0, 0, 0, 0])).toThrow(/ill-conditioned/);
  });
  expect(commit).toBeNull();
  expect(engine.document).toBe(before);
  engine.transaction('Flip far', (tx) => tx.transformSelection(['far'], [-1, 0, 0, 1, 0, 0], [999_540, 50]));
  expect(engine.document.elements.far.transform.matrix).toStrictEqual([-1, 0, 0, 1, 999_580, 40]);
});

test('alignment uses world bounds across parent transforms, moves selected roots once, and guards the scene', () => {
  const engine = new CanvasEngine('alignment');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'parent', type: 'group', transform: { matrix: [0, 1, -1, 0, 300, 10] } });
    tx.create({ id: 'middle', type: 'group', parentId: 'parent' });
    tx.create({ id: 'child', type: 'rect', parentId: 'middle', transform: { matrix: [1, 0, 0, 1, 15, 30] },
      props: { width: 20, height: 40, fill: '#112233' } });
    tx.create({ id: 'left', type: 'rect', transform: { matrix: [1, 0, 0, 1, 40, 60] },
      props: { width: 24, height: 50, fill: '#112233' } });
  });
  const baseline = engine.scene.stamp;
  const initial = engine.document;
  const commit = engine.arrangeSelection(['child', 'middle', 'left'], 'align-left', baseline);
  expect(commit.changed).toStrictEqual(['middle']);
  expect(engine.scene.elements.child.worldBounds).toStrictEqual([40, 25, 40, 20]);
  expect(engine.document.elements.child).toBe(initial.elements.child);
  expect(engine.arrangeSelection(['middle', 'left'], 'align-left')).toBeNull();
  expect(() => engine.arrangeSelection(['middle', 'left'], 'align-top', baseline)).toThrow(/Scene changed/);
  engine.undo();
  expect(engine.document.elements).toEqual(initial.elements);
  engine.redo();
  expect(engine.scene.elements.child.worldBounds).toStrictEqual([40, 25, 40, 20]);
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.child.worldBounds).toStrictEqual([40, 25, 40, 20]);
});

test('equal edge gaps preserve first and last elements, item sizes and the other axis', () => {
  const engine = new CanvasEngine('distribution');
  engine.transaction('Seed', (tx) => {
    for (const [id, x, y, width] of [['a', 10, 15, 30], ['b', 75, 28, 70], ['c', 310, 62, 22]]) {
      tx.create({ id, type: 'rect', transform: { matrix: [1, 0, 0, 1, x, y] }, props: { width, height: 40, fill: '#112233' } });
    }
  });
  const initial = engine.document;
  const commit = engine.arrangeSelection(['c', 'b', 'a'], 'distribute-x');
  expect(commit.changed).toEqual(['b']);
  expect(engine.scene.elements.b.worldBounds).toStrictEqual([140, 28, 70, 40]);
  expect(engine.document.elements.a).toBe(initial.elements.a);
  expect(engine.document.elements.c).toBe(initial.elements.c);
  const arranged = engine.document;
  expect(() => engine.arrangeSelection(['a', 'b', 'c'], 'distribute-y')).toThrow(/too crowded/);
  expect(engine.document).toBe(arranged);
  engine.transaction('Lock B', (tx) => tx.setLocked('b', true));
  const locked = engine.document;
  expect(() => engine.arrangeSelection(['b', 'c'], 'align-bottom')).toThrow(/locked or fixed/);
  expect(engine.document).toBe(locked);
});
