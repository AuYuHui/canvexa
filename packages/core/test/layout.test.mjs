import { expect, test } from 'vitest';
import { CanvasEngine, hitTest, multiplyMatrix2D } from '../dist/index.js';

const anchor = { x: { anchor: 'end', offset: -20 }, y: { anchor: 'center' } };
const frame = (width = 300, height = 220) => ({ width, height, fill: '#253451' });
const card = {
  type: 'test.layout-card', version: 1, defaults: { width: 60, height: 40 },
  schema: (props) => typeof props.width === 'number' && typeof props.height === 'number',
  prepare: ({ width, height }, { measurement }) => {
    const [w, h] = measurement ?? [width, height];
    const bounds = [10, 8, w, h];
    return { bounds, draw: [{ kind: 'rect', rect: bounds, fill: '#556698' }],
      ports: [{ id: 'out', direction: 'output', position: [10 + w, 8 + h / 2] }] };
  },
};

test('anchored geometry feeds ports and keeps author offsets through both transform entry points', () => {
  const engine = new CanvasEngine('layout');
  engine.register(card);
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: frame(), transform: { matrix: [0, 2, -1, 0, 400, 60] } });
    tx.create({ id: 'source', type: card.type, parentId: 'frame', layout: anchor });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { point: [90, 210] });
  });
  expect(engine.scene.elements.source.layoutMatrix).toStrictEqual([1, 0, 0, 1, 210, 82]);
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual([0, 2, -1, 0, 318, 480]);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toStrictEqual([290, 620]);
  const before = engine.document.elements.source;

  const moved = engine.commitTransform({ originId: 'layout-pan', sequence: 1, guard: engine.captureTransform('source'), delta: [16, 24] });
  expect(moved.status).toBe('accepted');
  expect(engine.document.elements.source.transform.matrix).toStrictEqual([1, 0, 0, 1, 12, -16]);
  expect(engine.document.elements.source.layout).toBe(before.layout);
  expect(engine.document.elements.source.order).toBe(before.order);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toStrictEqual([306, 644]);
  const offset = engine.scene.elements.source.worldMatrix;

  const affine = [1, 0, 0.25, 1, -15, 5];
  engine.transaction('Affine selection', (tx) => tx.transformSelection(['source'], affine));
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(multiplyMatrix2D(affine, offset));
  expect(engine.document.elements.source.layout).toBe(before.layout);
  engine.undo();
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(offset);
  engine.undo();
  expect(engine.document.elements.source).toBe(before);
});

test('late metrics reproject anchors without a history entry and invalidate the old geometry guard', () => {
  const engine = new CanvasEngine('layout-metrics');
  engine.register(card);
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: frame() });
    tx.create({ id: 'source', type: card.type, parentId: 'frame', layout: anchor });
  });
  const before = engine.save();
  const stamp = engine.scene.stamp;
  const guard = engine.captureTransform('source');
  expect(hitTest(engine.scene, [200, 110])).toBe('frame');
  expect(engine.applyMeasurements(stamp, { source: [100, 60] })).toBe(true);
  expect(engine.applyMeasurements(stamp, { source: [40, 20] })).toBe(false);
  expect(engine.scene.elements.source.layoutMatrix.slice(4)).toStrictEqual([170, 72]);
  expect(hitTest(engine.scene, [200, 110])).toBe('source');
  expect(engine.scene.stamp.metricsRevision).toBe(stamp.metricsRevision + 1);
  expect(engine.save()).toBe(before);
  const stale = engine.commitTransform({ originId: 'layout-pan', sequence: 1, guard, delta: [4, 8] });
  expect(stale.status).toBe('rejected');
  expect(engine.save()).toBe(before);
  engine.undo();
  expect(engine.document.elements.source).toBeUndefined();
});

test('reparent uses the resized destination in the same draft and baking is explicit', () => {
  const engine = new CanvasEngine('layout-reparent');
  engine.register(card);
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'old', type: 'box', props: frame(), transform: { matrix: [1, 0, 0, 1, 30, 40] } });
    tx.create({ id: 'next', type: 'box', props: frame(240), transform: { matrix: [1, 0, 0, 1, 350, 55] } });
    tx.create({ id: 'source', type: card.type, parentId: 'old', layout: anchor });
    tx.create({ id: 'peer', type: 'rect', parentId: 'old' });
  });
  expect(() => engine.transaction('Group anchored', (tx) => tx.group('bad', ['source', 'peer'])))
    .toThrow('Apply parent anchors');
  expect(engine.document.elements.bad).toBeUndefined();
  const world = engine.scene.elements.source.worldMatrix;
  engine.transaction('Reparent', (tx) => {
    tx.setProps('next', frame(280));
    tx.reparent('source', 'next');
  });
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(world);
  expect(engine.document.elements.source.layout).toStrictEqual({ x: { anchor: 'end', offset: -20 }, y: { anchor: 'center', offset: 0 } });
  engine.transaction('Resize', (tx) => tx.setProps('next', frame(312)));
  expect(engine.scene.elements.source.worldMatrix.slice(4)).toStrictEqual([world[4] + 32, world[5]]);
  const resized = engine.scene.elements.source.worldMatrix;
  expect(() => engine.transaction('Unbounded anchor', (tx) => tx.reparent('source', null))).toThrow('Anchors require');
  engine.transaction('Bake and reparent', (tx) => {
    tx.applyLayout('source');
    tx.reparent('source', null);
  });
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(resized);
  expect(engine.document.elements.source.layout).toBeUndefined();
  engine.undo();
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(resized);
  expect(engine.document.elements.source.parentId).toBe('next');
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(resized);
});

test('absolute constraints compose with affine group transforms during duplication and ungroup', () => {
  const engine = new CanvasEngine('layout-absolute');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'group', type: 'group', layout: { x: { anchor: 'absolute', offset: 100 } },
      transform: { matrix: [2, 0.5, 0, 1, 4, 7] } });
    tx.create({ id: 'child', type: 'rect', parentId: 'group', layout: { y: { anchor: 'absolute', offset: 18 } } });
  });
  const child = engine.scene.elements.child.worldMatrix;
  let copy;
  engine.transaction('Copy', (tx) => { copy = tx.duplicate(['child'], [12, 14]).roots[0]; });
  expect(engine.scene.elements[copy].worldMatrix).toStrictEqual([...child.slice(0, 4), child[4] + 12, child[5] + 14]);
  engine.transaction('Ungroup', (tx) => tx.ungroup('group'));
  expect(engine.scene.elements.child.worldMatrix).toStrictEqual(child);
  expect(engine.scene.elements[copy].worldMatrix).toStrictEqual([...child.slice(0, 4), child[4] + 12, child[5] + 14]);
  expect(engine.document.elements.child.layout.y.anchor).toBe('absolute');
});

test('layout rules can be edited explicitly while a stale transform and invalid rule leave the document intact', () => {
  const engine = new CanvasEngine('layout-rules');
  engine.transaction('Seed a free element', (tx) => tx.create({ id: 'source', type: 'rect' }));
  engine.replaceDocument(engine.save());
  const guard = engine.captureTransform('source');
  const world = engine.scene.elements.source.worldMatrix;
  engine.transaction('Set absolute rule', (tx) => tx.setLayout('source', { x: { anchor: 'absolute' } }));
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(world);
  const current = engine.save();
  expect(engine.commitTransform({ originId: 'layout-pan', sequence: 1, guard, delta: [4, 8] }).status).toBe('rejected');
  expect(() => engine.transaction('Invalid rule', (tx) => tx.setLayout('source', { y: { anchor: 'center' } })))
    .toThrow('Anchors require');
  expect(engine.save()).toBe(current);
  expect(engine.transaction('Equivalent rule', (tx) => tx.setLayout('source', { x: { anchor: 'absolute', offset: 0 } }))).toBeNull();
  engine.undo();
  expect(engine.document.elements.source.layout).toBeUndefined();
});
