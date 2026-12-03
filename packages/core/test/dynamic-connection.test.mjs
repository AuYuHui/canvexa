import { CanvasEngine } from '@canvexa/core';
import { expect, test } from 'vitest';

const terminal = {
  type: 'terminal', version: 1, defaults: {}, schema: () => true,
  prepare: () => ({ bounds: [0, 0, 20, 20], draw: [], ports: [
    { id: 'in', direction: 'input', position: [0, 10], maxConnections: 1 },
    { id: 'out', direction: 'output', position: [20, 10], maxConnections: 1 },
  ] }),
};

function fixture() {
  const engine = new CanvasEngine('dynamic-connection');
  engine.register(terminal);
  engine.transaction('Create terminals in independent groups', (tx) => {
    tx.create({ id: 'left', type: 'group', transform: { matrix: [-1, 0.25, 0.5, 1, 200, 110] } });
    tx.create({ id: 'right', type: 'group', transform: { matrix: [1, 0, 0, 1, 400, 90] } });
    tx.create({ id: 'a', type: 'terminal', parentId: 'left' });
    tx.create({ id: 'b', type: 'terminal', parentId: 'right' });
    tx.create({ id: 'c', type: 'terminal' });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function port(engine, elementId, portId) {
  return { endpoint: { elementId, portId }, elementGeneration: engine.scene.elements[elementId].elementGeneration };
}

function command(engine, sequence, source = port(engine, 'a', 'out'), target = port(engine, 'b', 'in')) {
  return { originId: 'gesture', sequence, base: engine.scene.stamp, connectorId: 'wire-' + sequence, source, target };
}

test('publishes effective cross-group anchors and one recoverable history entry for a replayed command', () => {
  const engine = fixture();
  const request = command(engine, 1);
  const receipt = engine.commitConnect(request);
  expect(receipt).toMatchObject({ status: 'accepted', connectorId: 'wire-1' });
  expect(engine.commitConnect({ ...request, connectorId: 'wire-replay' })).toBe(receipt);
  expect(engine.scene.stamp.documentRevision).toBe(request.base.documentRevision + 1);
  expect(engine.scene.elements['wire-1'].connection.anchors.map(({ position }) => position)).toEqual([[185, 125], [400, 100]]);
  expect(engine.getConnections('b', 'in')).toEqual(['wire-1']);
  expect(engine.getPublication().connectCoverage).toEqual([{ receipt, disposition: 'incorporated' }]);
  const saved = engine.save();
  engine.undo();
  expect(engine.canUndo).toBe(false);
  expect(engine.getConnections('a', 'out')).toEqual([]);
  expect(engine.getPublication().connectCoverage).toEqual([{ receipt, disposition: 'superseded' }]);
  expect(engine.acknowledgeConnect(receipt)).toBe(true);
  expect(engine.acknowledgeConnect(receipt)).toBe(false);
  expect(() => engine.commitConnect(request)).toThrow('already acknowledged');
  engine.redo();
  const connection = engine.scene.elements['wire-1'].connection;
  engine.replaceDocument(saved);
  expect(engine.scene.elements['wire-1'].connection).toEqual(connection);
});

test('checks both directions and capacities atomically, and permits cycles across distinct ports', () => {
  const engine = fixture();
  const before = engine.document;
  expect(engine.commitConnect(command(engine, 1, port(engine, 'a', 'in'))))
    .toMatchObject({ status: 'rejected', reason: 'INVALID_CONNECTION' });
  expect(engine.commitConnect(command(engine, 2, port(engine, 'a', 'out'), port(engine, 'b', 'out'))))
    .toMatchObject({ status: 'rejected', reason: 'INVALID_CONNECTION' });
  expect(engine.document).toBe(before);
  expect(engine.commitConnect(command(engine, 3))).toMatchObject({ status: 'accepted' });
  const after = engine.document;
  expect(engine.commitConnect(command(engine, 4, port(engine, 'a', 'out'), port(engine, 'c', 'in'))))
    .toMatchObject({ status: 'rejected', reason: 'INVALID_CONNECTION' });
  expect(engine.commitConnect(command(engine, 5, port(engine, 'c', 'out'))))
    .toMatchObject({ status: 'rejected', reason: 'INVALID_CONNECTION' });
  expect(engine.document).toBe(after);
  expect(engine.commitConnect(command(engine, 6, port(engine, 'b', 'out'), port(engine, 'a', 'in'))))
    .toMatchObject({ status: 'accepted' });
});

test('rejects stale stamps, reused element IDs and business failures before accepting a fresh command', () => {
  const engine = fixture();
  const stale = command(engine, 1);
  engine.transaction('Replace source under the same ID', (tx) => {
    tx.remove('a');
    tx.create({ id: 'a', type: 'terminal', parentId: 'left' });
  });
  const before = engine.document;
  expect(engine.commitConnect(stale)).toMatchObject({ status: 'rejected', reason: 'CONNECTION_CONFLICT' });
  expect(engine.commitConnect({ ...command(engine, 2), source: stale.source }))
    .toMatchObject({ status: 'rejected', reason: 'UNAVAILABLE_TARGET' });
  const accepts = (source, target, document) => source.elementId === 'c' && target.portId === 'in' && document === before;
  expect(engine.commitConnect(command(engine, 3), accepts)).toMatchObject({ status: 'rejected', reason: 'CONNECTION_REJECTED' });
  expect(engine.commitConnect(command(engine, 4), () => { throw new Error('Constraint failed'); }))
    .toMatchObject({ status: 'rejected', reason: 'CONNECTION_CONSTRAINT_FAILED' });
  expect(engine.document).toBe(before);
  expect(engine.commitConnect(command(engine, 5, port(engine, 'c', 'out')), accepts)).toMatchObject({ status: 'accepted' });
});
