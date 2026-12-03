import { CanvasEngine, hitTest } from '../dist/index.js';
import { expect, test } from 'vitest';

const pose = (x = 0, y = 0) => ({ matrix: [1, 0, 0, 1, x, y] });
const paint = (width, height) => ({ width, height, fill: '#354a73' });
const measuredCard = {
  type: 'test.flow-card', version: 1, defaults: { width: 60, height: 40 },
  schema: ({ width, height }) => typeof width === 'number' && typeof height === 'number',
  prepare: ({ width, height }, { measurement }) => {
    const [w, h] = measurement ?? [width, height];
    const bounds = [10, 8, w, h];
    return { bounds, draw: [{ kind: 'rect', rect: bounds, fill: '#66ab95' }],
      ports: [{ id: 'out', direction: 'output', position: [10 + w, 8 + h / 2] }] };
  },
};
const origin = (engine, id) => engine.scene.elements[id].worldMatrix.slice(4);
const bounds = (engine, id) => engine.scene.elements[id].bounds;

test('nested grid and wrap use untransformed measurements, reflow ports and invalidate the old guard', () => {
  const engine = new CanvasEngine('flow-metrics');
  engine.register(measuredCard);
  engine.transaction('Create wrapping scene', (tx) => {
    tx.create({ id: 'wrap', type: 'frame', transform: pose(20, 30), props: paint(184, 200),
      layout: { flow: { mode: 'wrap', padding: [8, 12, 10, 16], gap: [12, 7], autoSize: 'height' } } });
    tx.create({ id: 'card', type: measuredCard.type, parentId: 'wrap', order: 'a', transform: pose(3, 5) });
    tx.create({ id: 'grid', type: 'box', parentId: 'wrap', order: 'b', props: paint(125, 120),
      layout: { flow: { mode: 'grid', columns: 2, padding: 4, gap: [6, 5], autoSize: 'both' } } });
    tx.create({ id: 'grid-a', type: 'rect', parentId: 'grid', props: paint(30, 20), transform: { matrix: [2, 0, 0, 1, 0, 0] } });
    tx.create({ id: 'grid-b', type: 'rect', parentId: 'grid', props: paint(40, 18) });
    tx.create({ id: 'last', type: 'rect', parentId: 'wrap', order: 'c', props: paint(78, 16) });
    tx.create({ id: 'free', type: 'rect', parentId: 'wrap', order: 'd', props: paint(18, 12),
      layout: { x: { anchor: 'end' }, y: { anchor: 'end' } } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [280, 100] });
  });
  expect(bounds(engine, 'grid')).toEqual([0, 0, 84, 28]);
  expect(bounds(engine, 'wrap')).toEqual([0, 0, 184, 81]);
  expect(origin(engine, 'card')).toEqual([29, 35]);
  expect(origin(engine, 'grid')).toEqual([108, 38]);
  expect(origin(engine, 'grid-b')).toEqual([148, 42]);
  expect(origin(engine, 'last')).toEqual([36, 85]);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([99, 63]);

  const json = engine.save();
  const stamp = engine.scene.stamp;
  const guard = engine.captureTransform('grid');
  expect(engine.applyMeasurements(stamp, { card: [100, 60] })).toBe(true);
  expect(engine.applyMeasurements(stamp, { card: [1, 1] })).toBe(false);
  expect(engine.scene.stamp.metricsRevision).toBe(stamp.metricsRevision + 1);
  expect(engine.save()).toBe(json);
  expect(bounds(engine, 'wrap')).toEqual([0, 0, 184, 136]);
  expect(origin(engine, 'grid')).toEqual([36, 105]);
  expect(origin(engine, 'last')).toEqual([36, 140]);
  expect(origin(engine, 'free')).toEqual([186, 154]);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([139, 73]);
  expect(hitTest(engine.scene, [120, 60])).toBe('card');
  expect(engine.commitTransform({ originId: 'old-geometry', sequence: 1, guard, delta: [12, 0] }).status).toBe('rejected');
  expect(engine.save()).toBe(json);
  engine.undo();
  expect(engine.document.elements.wrap).toBeUndefined();
});

test('flex orders slots, keeps drag in author offsets, and rejects stale and fixed gestures', () => {
  const engine = new CanvasEngine('flex');
  const flow = { mode: 'flex', padding: 10, justify: 'space-between', align: 'center', gap: 8 };
  engine.transaction('Create flex', (tx) => {
    tx.create({ id: 'box', type: 'box', props: paint(200, 100), layout: { flow } });
    tx.create({ id: 'a', type: 'rect', parentId: 'box', props: paint(30, 20) });
    tx.create({ id: 'b', type: 'rect', parentId: 'box', props: paint(40, 50) });
  });
  expect(origin(engine, 'a')).toEqual([10, 40]);
  expect(origin(engine, 'b')).toEqual([150, 25]);
  const first = engine.captureTransform('a');
  expect(engine.commitTransform({ originId: 'flex-pan', sequence: 1, guard: first, delta: [18, 7] }).status).toBe('accepted');
  expect(engine.document.elements.a.transform).toEqual(pose(18, 7));
  expect(engine.document.elements.a.layout).toBeUndefined();
  expect(engine.document.elements.a.order).toBe('a');
  expect(origin(engine, 'b')).toEqual([150, 25]);
  const beforeReorder = engine.captureTransform('a');
  engine.transaction('Move to after b', (tx) => tx.reparent('a', 'box', 'z'));
  expect(origin(engine, 'a')).toEqual([178, 47]);
  expect(engine.commitTransform({ originId: 'flex-pan', sequence: 2, guard: beforeReorder, delta: [8, 0] }).status).toBe('rejected');
  engine.transaction('Fix flow items', (tx) => tx.setLayout('box', { flow: { ...flow, drag: 'fixed' } }));
  expect(engine.scene.elements.a.layoutDragDisabled).toBe(true);
  expect(() => engine.captureTransform('a')).toThrow('disables ordinary dragging');
  engine.transaction('Keep this position', (tx) => tx.applyLayout('a'));
  expect(origin(engine, 'a')).toEqual([178, 47]);
  expect(engine.document.elements.a.layout).toEqual({ placement: 'absolute' });
  expect(engine.scene.elements.a.layoutDragDisabled).toBeUndefined();
});

test('reparent, duplicate, group and ungroup compute the resulting slots before baking author offsets', () => {
  const engine = new CanvasEngine('flow-transactions');
  engine.transaction('Prepare', (tx) => {
    tx.create({ id: 'left', type: 'box', transform: pose(20, 50), props: paint(240, 200),
      layout: { flow: { mode: 'flex', direction: 'column', padding: 10, autoSize: 'both' } } });
    tx.create({ id: 'right', type: 'box', transform: pose(300, 40), props: paint(220, 200),
      layout: { flow: { mode: 'grid', columns: 2, padding: 10, gap: 7 } } });
    tx.create({ id: 'a', type: 'rect', parentId: 'left', props: paint(40, 30) });
    tx.create({ id: 'b', type: 'rect', parentId: 'right', props: paint(50, 60) });
  });
  const world = origin(engine, 'a');
  engine.transaction('Reparent', (tx) => tx.reparent('a', 'right'));
  expect(origin(engine, 'a')).toEqual(world);
  let copy;
  engine.transaction('Duplicate', (tx) => { copy = tx.duplicate(['a'], [15, 10]).roots[0]; });
  const duplicate = origin(engine, copy);
  expect(duplicate).toEqual([world[0] + 15, world[1] + 10]);
  engine.transaction('Group', (tx) => tx.group('together', ['a', copy]));
  expect(engine.document.elements.together.layout).toEqual({ placement: 'absolute' });
  expect(origin(engine, 'a')).toEqual(world);
  expect(origin(engine, copy)).toEqual(duplicate);
  engine.transaction('Ungroup', (tx) => tx.ungroup('together'));
  expect(origin(engine, 'a')).toEqual(world);
  expect(origin(engine, copy)).toEqual(duplicate);
  const scene = engine.scene;
  const json = engine.save();
  expect(() => engine.transaction('Unbounded child', (tx) => tx.create({ id: 'invalid', type: 'group', parentId: 'right' })))
    .toThrow('Flow items require bounded geometry');
  expect(engine.scene).toBe(scene);
  expect(engine.save()).toBe(json);
});

test('applying a flow materializes dimensions and direct placements as one reversible transaction', () => {
  const engine = new CanvasEngine('bake-flow');
  engine.transaction('Prepare', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: paint(250, 160),
      layout: { flow: { mode: 'grid', columns: 2, padding: 12, gap: 8, autoSize: 'both' } } });
    tx.create({ id: 'one', type: 'rect', parentId: 'frame', props: paint(50, 20) });
    tx.create({ id: 'two', type: 'rect', parentId: 'frame', props: paint(35, 50) });
  });
  const expected = [bounds(engine, 'frame'), origin(engine, 'one'), origin(engine, 'two')];
  expect(expected[0]).toEqual([0, 0, 117, 74]);
  const json = engine.save();
  const before = engine.document.documentRevision;
  engine.transaction('Apply flow', (tx) => tx.applyLayout('frame'));
  expect(engine.document.documentRevision).toBe(before + 1);
  expect(engine.document.elements.frame.props).toMatchObject({ width: 117, height: 74 });
  expect(engine.document.elements.frame.layout).toBeUndefined();
  expect(engine.scene.elements.one.layoutMatrix).toBeUndefined();
  expect([bounds(engine, 'frame'), origin(engine, 'one'), origin(engine, 'two')]).toEqual(expected);
  engine.undo();
  expect(engine.document.elements.frame.layout.flow.mode).toBe('grid');
  expect(engine.scene.elements.one.layoutMatrix.slice(4)).toEqual([12, 12]);
  engine.replaceDocument(json);
  expect([bounds(engine, 'frame'), origin(engine, 'one'), origin(engine, 'two')]).toEqual(expected);
});

test('an unknown container version keeps its placeholder, author props and flow data', () => {
  const engine = new CanvasEngine('unknown-flow');
  engine.transaction('Create a saved flow', (tx) => {
    tx.create({ id: 'future', type: 'box', props: paint(220, 150),
      layout: { flow: { mode: 'flex', padding: 8, autoSize: 'both' } } });
    tx.create({ id: 'child', type: 'rect', parentId: 'future', props: paint(90, 20) });
  });
  const incoming = JSON.parse(engine.save());
  incoming.elements.future.version = 99;
  engine.replaceDocument(JSON.stringify(incoming));
  const saved = engine.save();
  expect(engine.scene.elements.future.status).toBe('unknown');
  expect(bounds(engine, 'future')).toEqual([0, 0, 64, 32]);
  expect(origin(engine, 'child')).toEqual([8, 8]);
  expect(() => engine.transaction('Apply unknown layout', (tx) => tx.applyLayout('future'))).toThrow('props are read-only');
  expect(engine.save()).toBe(saved);
});
