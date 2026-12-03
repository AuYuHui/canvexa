import { CanvasEngine, TransformSessions, connectorPath, hitTest } from '@canvexa/core';
import { expect, test } from 'vitest';

const port = (elementId, portId) => ({ elementId, portId });
const size = { width: 100, height: 90 };
const delta = (x, y) => ({ matrix: [1, 0, 0, 1, x, y] });

function fixture() {
  const engine = new CanvasEngine('group-route');
  engine.register({
    type: 'terminal', version: 1, defaults: {}, schema: () => true,
    prepare: () => ({ bounds: [0, 0, 20, 20], draw: [], ports: [
      { id: 'in', position: [0, 10], direction: 'input', normal: [-1, 0] },
      { id: 'out', position: [20, 10], direction: 'output', normal: [1, 0] },
    ] }),
  });
  engine.transaction('Nested framed terminals', (tx) => {
    tx.create({ id: 'common', type: 'frame', props: { width: 640, height: 400 } });
    tx.create({ id: 'left', type: 'box', parentId: 'common', props: size,
      transform: { matrix: [0, 1, -1, 0, 160, 40] } });
    tx.create({ id: 'inner', type: 'frame', parentId: 'left', transform: delta(10, 10),
      props: { width: 60, height: 52 } });
    tx.create({ id: 'right', type: 'box', parentId: 'common', props: size,
      transform: { matrix: [-1, 0, 0, 1, 480, 180] } });
    tx.create({ id: 'a', type: 'terminal', parentId: 'inner', transform: delta(8, 7) });
    tx.create({ id: 'b', type: 'terminal', parentId: 'right', transform: delta(20, 22) });
    tx.create({ id: 'near', type: 'terminal', parentId: 'inner', transform: delta(34, 20) });
    tx.connect('wire', port('a', 'out'), port('b', 'in'), undefined, { route: 'group-boundary', label: 'Links', style: { arrowheads: 'both' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

test('routes through private transformed frame boundaries and keeps root hit geometry and decorations', () => {
  const engine = fixture();
  const wire = engine.scene.elements.wire;
  expect(wire.parentId).toBeNull();
  expect(wire.draw[0]).toMatchObject({ kind: 'path', from: [133, 78], segments: [
    { kind: 'line', to: [133, 140] }, { kind: 'line', to: [480, 212] }, { kind: 'line', to: [460, 212] },
  ] });
  expect(wire.connection.decorations.arrows.map((arrow) => arrow[1])).toEqual([[133, 78], [460, 212]]);
  expect(wire.connection.decorations.labelBounds).toBeTruthy();
  expect(hitTest(engine.scene, [133, 123])).toBe('wire');
});

test('uses the same path in Core preview and commit, then restores history and JSON', () => {
  const engine = fixture();
  const original = engine.scene.elements.wire.draw;
  const sessions = new TransformSessions('group-drag', engine.scene);
  const session = sessions.start(engine.captureTransform('left'));
  sessions.update(session, [15, 10]);
  const preview = sessions.preview.effectiveScene.elements.wire.draw;
  expect(preview[0]).toMatchObject({ from: [148, 88], segments: [
    { to: [148, 150] }, { to: [480, 212] }, { to: [460, 212] },
  ] });
  sessions.end(session);
  expect(engine.commitTransform(sessions.nextCommand()).status).toBe('accepted');
  expect(engine.scene.elements.wire.draw).toEqual(preview);
  engine.undo();
  expect(engine.scene.elements.wire.draw).toEqual(original);
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.wire.draw).toEqual(preview);
});

test('reconnects out of a private scope and uses the regular step fallback when both ports share their frames', () => {
  const engine = fixture();
  const original = engine.scene.elements.wire.draw;
  const reconnect = (next, sequence) => engine.commitReconnect({ base: engine.scene.stamp, originId: 'reconnect', sequence,
    connectorId: 'wire', elementGeneration: engine.scene.elements.wire.elementGeneration, side: 'target', next });
  expect(reconnect({ point: [275, 255] }, 1).status).toBe('accepted');
  expect(engine.scene.elements.wire.draw[0]).toMatchObject({ segments: [{ to: [133, 140] }, { to: [275, 255] }] });
  expect(reconnect(port('near', 'in'), 2).status).toBe('accepted');
  const { anchors, style } = engine.scene.elements.wire.connection;
  expect(engine.scene.elements.wire.draw[0]).toMatchObject(connectorPath('smoothstep', ...anchors, style.cornerRadius));
  engine.undo();
  engine.undo();
  expect(engine.scene.elements.wire.draw).toEqual(original);
});
