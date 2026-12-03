import { expect, test } from 'vitest';
import { CanvasEngine, hitTest } from '@canvexa/core';

function fixture() {
  const engine = new CanvasEngine('locks');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'root', type: 'group' });
    tx.create({ id: 'group', type: 'group', parentId: 'root' });
    tx.create({ id: 'label', type: 'text', parentId: 'group', props: { width: 120, height: 30, label: 'Original', size: 15, color: '#223344' } });
    tx.create({ id: 'free', type: 'rect', parentId: 'root', transform: { matrix: [1, 0, 0, 1, 200, 0] } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

test('lock publishes descendants and protected ancestors as revoked and rejects unfinished edits', () => {
  const engine = fixture();
  const guard = engine.captureTransform('label');
  const accepted = engine.commitTransform({ originId: 'drag', sequence: 1, guard, delta: [4, 0] });
  expect(accepted.status).toBe('accepted');
  const edit = engine.beginTextEdit('label');
  const update = { routeEpoch: edit.snapshot.routeEpoch, sequence: 1, text: 'Draft', selection: [5, 5], composing: 'inactive' };
  expect(edit.receive(update)).toBe(true);
  const latest = engine.captureTransform('label');
  const stamp = engine.scene;
  const commit = engine.transaction('Lock group', (tx) => tx.setLocked('group', true));
  expect(commit.changed).toStrictEqual(['group']);
  expect(commit.revoked).toStrictEqual(['root', 'group', 'label'].map((id) => ({ id, elementGeneration: stamp.elements[id].elementGeneration })));
  expect(engine.scene.elements.label.locked).toBe(true);
  expect(engine.scene.elements.label.textEditable).toBe(false);
  expect(engine.scene.elements.root.hasLockedDescendant).toBe(true);
  expect(engine.scene.elements.free.elementGeneration).toBe(stamp.elements.free.elementGeneration);
  expect(engine.getPublication().coverage[0].disposition).toBe('superseded');
  expect(hitTest(engine.scene, [6, 2])).toBe('label');
  expect(edit.snapshot.state).toBe('suspended');
  expect(edit.receive({ ...update, sequence: 2 })).toBe(false);
  expect(() => edit.commit()).toThrow('Text edit cannot commit');
  expect(() => engine.beginTextEdit('label')).toThrow('subtree is locked');
  expect(engine.commitTransform({ originId: 'drag', sequence: 2, guard: latest, delta: [11, 0] }))
    .toMatchObject({ status: 'rejected', reason: 'ELEMENT_LOCKED' });
  engine.undo();
  expect(engine.scene.elements.label.locked).toBeUndefined();
  expect(edit.receive({ ...update, sequence: 3 })).toBe(false);
  expect(engine.commitTransform({ originId: 'drag', sequence: 3, guard: latest, delta: [11, 0] }))
    .toMatchObject({ status: 'rejected', reason: 'TRANSFORM_CONFLICT' });
  expect(engine.document.elements.label.transform.matrix[4]).toBe(4);
  expect(engine.beginTextEdit('label').snapshot.routeEpoch).not.toBe(update.routeEpoch);
});

test('structural editing respects inherited locks, with batch unlock and history preserving authority', () => {
  const engine = fixture();
  engine.transaction('Lock both', (tx) => tx.setLocked(['label', 'group'], true));
  const before = engine.document;
  const anchor = { matrix: [1, 0, 0, 1, 20, 30] };
  const blocked = [
    (tx) => tx.setProps('label', { width: 10, height: 20, label: 'Changed', size: 16, color: '#123456' }),
    (tx) => tx.setTransform('root', anchor),
    (tx) => tx.reparent('label', null),
    (tx) => tx.reparent('free', 'group'),
    (tx) => tx.create({ id: 'new', type: 'rect', parentId: 'group' }),
    (tx) => tx.group('new', ['group', 'free']),
    (tx) => tx.ungroup('root'),
    (tx) => tx.duplicate(['free', 'group']),
    (tx) => tx.removeMany(['free', 'root']),
    (tx) => tx.setLocked('label', false),
  ];
  for (const mutate of blocked) {
    expect(() => engine.transaction('Rejected', mutate)).toThrow(/Locked/);
    expect(engine.document).toBe(before);
  }
  engine.transaction('Move free sibling', (tx) => tx.setTransform('free', anchor));
  engine.transaction('Unlock batch', (tx) => tx.setLocked(['label', 'group'], false));
  expect(engine.document.elements.label.locked).toBeUndefined();
  expect(engine.captureTransform('root').chain[0].id).toBe('root');
  engine.undo();
  expect(engine.scene.elements.label.locked).toBe(true);
  expect(engine.document.elements.group.locked).toBe(true);
  engine.redo();
  expect(engine.scene.elements.label.locked).toBeUndefined();
});

test('preserves locked connector bindings and refuses port changes that would prune them', () => {
  const engine = new CanvasEngine('locked-graph');
  engine.register({
    type: 'terminal', version: 1, defaults: {}, schema: () => true,
    prepare: (props) => ({
      bounds: [0, 0, 10, 10], draw: [{ kind: 'rect', rect: [0, 0, 10, 10], fill: '#334455' }],
      ports: props.hidden ? [] : [{ id: 'port', direction: 'both', position: [5, 5] }],
    }),
  });
  const endpoint = id => ({ elementId: id, portId: 'port' });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'a', type: 'terminal' });
    tx.create({ id: 'b', type: 'terminal', transform: { matrix: [1, 0, 0, 1, 80, 30] } });
    tx.connect('wire', endpoint('a'), endpoint('b'));
    tx.setLocked('a', true);
  });
  const locked = engine.document;
  expect(() => engine.transaction('Detach locked port', (tx) => tx.reconnect('wire', 'source', { point: [1, 2] }))).toThrow('Locked element a');
  expect(() => engine.transaction('Connect locked port', (tx) => tx.connect('new', endpoint('a'), { point: [5, 6] }))).toThrow('Locked element a');
  expect(() => engine.transaction('Delete crossing link', (tx) => tx.remove('b'))).toThrow('Locked element a');
  expect(() => engine.transaction('Prune crossing link', (tx) => tx.setProps('b', { hidden: true }))).toThrow('Missing port for wire');
  expect(engine.document).toBe(locked);
  const base = engine.scene;
  expect(engine.commitReconnect({ originId: 'ports', sequence: 1, base: base.stamp,
    connectorId: 'wire', elementGeneration: base.elements.wire.elementGeneration, side: 'target', next: { point: [90, 45] } }))
    .toMatchObject({ status: 'accepted' });
  engine.transaction('Lock wire', (tx) => tx.setLocked('wire', true));
  const stillDrawn = engine.scene.elements.wire;
  expect(stillDrawn.connection.source).toStrictEqual(endpoint('a'));
  expect(stillDrawn.locked).toBe(true);
  expect(engine.getPublication().reconnectCoverage[0].disposition).toBe('superseded');
  expect(engine.commitReconnect({ originId: 'ports', sequence: 2, base: engine.scene.stamp,
    connectorId: 'wire', elementGeneration: stillDrawn.elementGeneration, side: 'target', next: endpoint('b') }))
    .toMatchObject({ status: 'rejected', reason: 'ELEMENT_LOCKED' });
  expect(() => engine.transaction('Clone locked wire', (tx) => tx.duplicate(['wire']))).toThrow('Locked subtree wire');
});

test('lock flags survive JSON, while old documents default to writable', () => {
  const engine = fixture();
  expect(engine.scene.elements.label.locked).toBeUndefined();
  engine.transaction('Lock', (tx) => tx.setLocked('group', true));
  const serialized = engine.save();
  const record = JSON.parse(serialized);
  expect(record.elements.group.locked).toBe(true);
  expect(record.elements.label.locked).toBeUndefined();
  engine.replaceDocument(serialized);
  expect(engine.scene.elements.label.locked).toBe(true);
  const before = engine.document;
  record.elements.group.locked = 'true';
  expect(() => engine.replaceDocument(JSON.stringify(record))).toThrow('Element lock must be boolean');
  expect(engine.document).toBe(before);
});
