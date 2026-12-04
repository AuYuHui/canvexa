import { expect, test } from 'vitest';

import { CanvasEngine, CanvasError, hitCompositeRegion, hitTest, TransformSessions } from '@canvexa/core';
import { jsx, jsxs } from '@canvexa/core/jsx-runtime';
import { exampleCard, exampleCardPlugin, exampleNoteElement } from '@canvexa/example-card';

const type = exampleCard.type;
const at = (x, y) => ({ matrix: [1, 0, 0, 1, x, y] });
const error = (code) => expect.objectContaining({ constructor: CanvasError, code });
const source = { elementId: 'left', portId: 'out' };
const target = { elementId: 'right', portId: 'in' };

function makeExample() {
  const engine = new CanvasEngine('external-package');
  engine.register(exampleCard);
  engine.transaction('Create scene', (tx) => {
    tx.putAsset({ id: 'image-asset', contentId: 'example-image', uri: 'asset:example-image', version: 1 });
    tx.create({ id: 'frame', type: 'group', transform: at(20, 30) });
    tx.create({ id: 'row', type: 'group', parentId: 'frame', transform: at(5, 10) });
    tx.create({ id: 'left', type, parentId: 'row', props: { label: 'First card', allowOutput: true } });
    tx.create({ id: 'right', type, parentId: 'row', transform: at(300, 0) });
    tx.create({ id: 'photo', type: 'image', parentId: 'frame', transform: at(0, 90),
      props: { assetId: 'image-asset', width: 64, height: 48 } });
    tx.create({ id: 'background', type: 'rect', order: '0-background' });
    tx.connect('wire', source, target);
  });
  return engine;
}

test('external card, nested group, image, port, connector, edit, history and JSON share the SDK entry point', () => {
  const engine = makeExample();
  const sceneBefore = engine.scene;
  expect(sceneBefore.elements.left.textEditable).toBe(true);
  expect(sceneBefore.elements.photo.textEditable).toBe(false);
  expect(sceneBefore.elements.wire.textEditable).toBe(false);
  expect(sceneBefore.elements.wire.draw[0].from).toStrictEqual([153, 67]);
  expect(sceneBefore.elements.wire.draw[0].to).toStrictEqual([325, 67]);
  const receipt = engine.commitTransform({
    originId: 'pointer', sequence: 1, guard: engine.captureTransform('left'), delta: [24, 8],
  });
  expect(receipt.status).toBe('accepted');
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual([177, 75]);
  engine.acknowledgeTransform(receipt);
  const session = engine.beginTextEdit('left');
  const text = 'A longer label that expands the external card';
  session.receive({ routeEpoch: session.snapshot.routeEpoch, sequence: 1, text,
    selection: [text.length, text.length], composing: 'inactive' });
  session.commit();
  const { bounds, ports, semantics } = engine.scene.elements.left;
  const out = ports.find((port) => port.id === 'out');
  expect(bounds[2] > sceneBefore.elements.left.bounds[2]).toBeTruthy();
  expect(semantics.label).toBe('A longer label that expands the external card');
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual(out.position);
  engine.undo();
  expect(engine.scene.elements.wire.draw[0].from).toStrictEqual([177, 75]);
  engine.redo();
  const serialized = engine.save();
  const consumer = new CanvasEngine('other-instance');
  consumer.register(exampleCard);
  consumer.replaceDocument(serialized);
  expect(consumer.save()).toBe(serialized);
  expect(consumer.scene.order).toStrictEqual(engine.scene.order);
  expect(consumer.scene.elements.wire.draw).toStrictEqual(engine.scene.elements.wire.draw);
  expect(consumer.scene.elements.left.worldBounds).toStrictEqual(engine.scene.elements.left.worldBounds);
});

test('compiled JSX preserves keyed visuals and mapped actions while document identity and ports stay on the owner', () => {
  const engine = makeExample();
  const before = engine.scene.elements.left;
  expect(before.visualKeys).toEqual(['card/surface', 'card/caption/label']);
  expect(hitCompositeRegion(before.visualHits, before.worldMatrix, 29, 44)).toMatchObject({
    visualKey: 'card/surface', action: 'select',
  });
  expect(hitCompositeRegion(before.visualHits, before.worldMatrix, 40, 60)).toMatchObject({
    visualKey: 'card/caption/label', action: 'edit',
  });
  expect(hitCompositeRegion(before.visualHits, before.worldMatrix, 150, 100)).toBeNull();
  engine.transaction('Update title', (tx) => tx.setProps('left', { label: 'Another card', allowOutput: true }));
  const after = engine.scene.elements.left;
  expect(after.elementGeneration).toBe(before.elementGeneration);
  expect(after.visualKeys).toEqual(before.visualKeys);
  expect(after.draw[0]).toEqual(before.draw[0]);
  expect(after.draw[1].text).toBe('Another card');
  expect(engine.scene.elements.wire.draw[0].from).toEqual(after.ports[1].position);
  expect(engine.document.elements['card/caption/label']).toBeUndefined();
  expect(engine.save()).not.toContain('card/caption/label');
});

test('keyed JSX reorders visual children and rejects invalid candidate trees atomically', () => {
  const engine = new CanvasEngine('composite-budget');
  const sample = (key) => jsx('rect', { rect: [0, 0, 10, 10], fill: '#d1e2f3' }, key);
  const definition = {
    type: 'test.composite-budget', version: 1, defaults: { mode: 'initial' }, schema: () => true,
    geometry: () => ({ bounds: [0, 0, 10, 10] }),
    compose: ({ mode }) => {
      if (mode === 'overflow') return Array.from({ length: 129 }, (_, index) => sample(index));
      const first = sample('a');
      const second = sample(mode === 'duplicate' ? 'a' : 'b');
      return jsxs('group', { children: mode === 'swapped' ? [second, first] : [first, second] }, 'group');
    },
  };
  engine.register(definition);
  engine.transaction('Create composite', (tx) => tx.create({ id: 'test', type: definition.type }));
  expect(engine.scene.elements.test.visualKeys).toEqual(['group/a', 'group/b']);
  engine.transaction('Reorder visuals', (tx) => tx.setProps('test', { mode: 'swapped' }));
  expect(engine.scene.elements.test.visualKeys).toEqual(['group/b', 'group/a']);
  const { scene, document } = engine;
  for (const mode of ['overflow', 'duplicate']) {
    expect(() => engine.transaction('Invalid composition', (tx) => tx.setProps('test', { mode }))).toThrow(error('PREPARE_FAILED'));
    expect(engine.scene).toBe(scene);
    expect(engine.document).toBe(document);
  }
  expect(() => engine.register({ ...definition, type: 'test.duplicate-defaults', defaults: { mode: 'duplicate' } }))
    .toThrow(error('PREPARE_FAILED'));
  expect(engine.scene).toBe(scene);
});

test('losing a port or ancestor retires edges atomically and undo uses new generations', () => {
  const engine = makeExample();
  expect(() => engine.transaction('bad direction', (tx) => tx.connect('bad-direction', target, source)))
    .toThrow(error('INVALID_CONNECTION'));
  const priorWire = engine.scene.elements.wire.elementGeneration;
  const update = engine.transaction('Remove output port', (tx) => tx.setProps('left', {
    label: 'First card', allowOutput: false,
  }));
  expect(update.changed).toStrictEqual(['left', 'wire']);
  expect(update.revoked).toStrictEqual([{ id: 'wire', elementGeneration: priorWire }]);
  expect(engine.document.elements.wire).toBe(undefined);
  expect(engine.getConnections('left', 'out')).toStrictEqual([]);
  expect(engine.getConnections('right')).toStrictEqual([]);
  engine.undo();
  expect(engine.scene.elements.wire.elementGeneration).not.toBe(priorWire);
  expect(engine.getConnections('right', 'in')).toStrictEqual(['wire']);
  engine.transaction('Delete parent group', (tx) => tx.remove('frame'));
  expect(engine.scene.order).toStrictEqual(['background']);
  engine.undo();
  expect(engine.scene.elements.wire.status).toBe('ready');
});

test('reconnecting through the SDK validates the final draft and keeps the connector in history', () => {
  const engine = makeExample();
  const incoming = { elementId: 'left', portId: 'in' };
  const outside = { elementId: 'outside', portId: 'in' };
  const props = engine.document.elements.wire.props;
  engine.transaction('Add cross-group target, reservation and cycle', (tx) => {
    tx.create({ id: 'outside', type, transform: at(400, 200) });
    tx.connect('reserve', { point: [0, 120] }, target);
    tx.connect('loop', source, incoming);
    tx.setProps('wire', { ...props, label: 'Editable connector', data: { note: 'retain' } });
  });
  const baseline = engine.scene;
  const saved = engine.save();
  const generation = baseline.elements.wire.elementGeneration;
  expect(engine.getConnections('left')).toStrictEqual(['loop', 'wire']);
  expect(engine.getConnections('left', 'in')).toStrictEqual(['loop']);
  expect(engine.getConnections('right', 'in')).toStrictEqual(['reserve', 'wire']);
  expect(Object.isFrozen(engine.getConnections('left'))).toBe(true);
  expect(() => engine.transaction('Reconnect to a full input', (tx) => {
    tx.setTransform('outside', at(600, 200));
    tx.reconnect('loop', 'target', target);
  })).toThrow(error('INVALID_CONNECTION'));
  expect(() => engine.transaction('Reconnect to a missing port', (tx) => {
    tx.reconnect('wire', 'target', { ...outside, portId: 'missing' });
  })).toThrow(error('INVALID_CONNECTION'));
  expect(engine.save()).toBe(saved);
  expect(engine.scene).toBe(baseline);

  const commit = engine.transaction('Reconnect across groups', (tx) => tx.reconnect('wire', 'target', outside));
  expect(commit.changed).toStrictEqual(['wire']);
  expect(commit.revoked).toStrictEqual([]);
  expect(engine.scene.elements.wire.elementGeneration).toBe(generation);
  expect(engine.scene.elements.wire.draw[0].to).toStrictEqual([400, 227]);
  expect(engine.document.elements.wire.props).toEqual({
    ...props, target: outside, label: 'Editable connector', data: { note: 'retain' },
  });
  expect(engine.getConnections('right')).toStrictEqual(['reserve']);
  expect(engine.getConnections('outside', 'in')).toStrictEqual(['wire']);
  expect(engine.transaction('Keep the current endpoint', (tx) => tx.reconnect('wire', 'target', outside))).toBeNull();
  expect(engine.undo().label).toBe('Undo Reconnect across groups');
  expect(engine.getConnections('right', 'in')).toStrictEqual(['reserve', 'wire']);
  expect(engine.redo().label).toBe('Redo Reconnect across groups');
  const consumer = new CanvasEngine('reconnected-document');
  consumer.register(exampleCard);
  consumer.replaceDocument(engine.save());
  expect(consumer.getConnections('outside')).toStrictEqual(['wire']);
  expect(consumer.scene.elements.wire.draw).toStrictEqual(engine.scene.elements.wire.draw);
});

test('moving a group revises only its connected geometry and cancellation restores the published scene', () => {
  const engine = makeExample();
  engine.transaction('Add independent edge', (tx) => tx.connect('unrelated', { point: [0, 0] }, { point: [10, 10] }));
  const baseline = engine.scene;
  const drag = new TransformSessions('connection-preview', baseline);
  const session = drag.start(engine.captureTransform('row'));
  drag.update(session, [10, 20]);
  const { wire, unrelated } = drag.preview.effectiveScene.elements;
  expect(wire.draw[0].from).toStrictEqual([163, 87]);
  expect(wire.draw[0].to).toStrictEqual([335, 87]);
  expect(unrelated).toBe(baseline.elements.unrelated);
  expect(engine.scene).toBe(baseline);
  drag.cancel(session);
  expect(drag.preview.effectiveScene).toBe(baseline);
});

test('reconnect delivery is idempotent and the scene acknowledges the specific endpoint', () => {
  const engine = makeExample();
  const initial = engine.scene;
  const next = { point: [500, 300] };
  const command = {
    originId: 'reconnect-test', sequence: 1, base: initial.stamp, connectorId: 'wire',
    elementGeneration: initial.elements.wire.elementGeneration, side: 'target', next,
  };
  const receipt = engine.commitReconnect(command);
  expect(receipt).toMatchObject({ status: 'accepted', endpoint: next, commandId: 'reconnect-test:1' });
  expect(engine.commitReconnect(command)).toBe(receipt);
  expect(engine.document.documentRevision).toBe(2);
  expect(engine.getPublication().reconnectCoverage).toStrictEqual([{ receipt, disposition: 'incorporated' }]);
  expect(engine.acknowledgeTransform(receipt)).toBe(false);
  expect(engine.undo().label).toBe('Undo Reconnect wire');
  expect(engine.scene.elements.wire.connection.target).toStrictEqual(target);
  expect(engine.getPublication().reconnectCoverage).toStrictEqual([{ receipt, disposition: 'superseded' }]);
  expect(engine.commitReconnect(command)).toBe(receipt);
  expect(engine.acknowledgeReconnect(receipt)).toBe(true);
  expect(() => engine.commitReconnect(command)).toThrow(error('STALE_SEQUENCE'));
  expect(engine.commitReconnect({ ...command, sequence: 2 })).toMatchObject({
    status: 'rejected', reason: 'CONNECTION_CONFLICT',
  });
  expect(engine.scene.elements.wire.connection.target).toStrictEqual(target);
});

test('gesture revalidation rejects an incompatible or unavailable port and stale document', () => {
  const engine = makeExample();
  const initial = engine.scene;
  const request = {
    originId: 'reconnect-guard', sequence: 1, base: initial.stamp, connectorId: 'wire',
    elementGeneration: initial.elements.wire.elementGeneration, side: 'target', next: source,
  };
  expect(engine.commitReconnect(request)).toMatchObject({ status: 'rejected', reason: 'INVALID_CONNECTION' });
  expect(engine.commitReconnect({ ...request, sequence: 2, next: { ...source, portId: 'absent' } }))
    .toMatchObject({ status: 'rejected', reason: 'UNAVAILABLE_TARGET' });
  expect(engine.scene).toBe(initial);
  engine.replaceDocument(engine.save());
  expect(() => engine.commitReconnect(request)).toThrow(error('STALE_DOCUMENT'));
});

test.each([
  ['straight', ['line'], [30, 25], [30, 5]],
  ['bezier', ['cubic'], [40.71, 15.625], [30, 25]],
  ['step', ['line', 'line', 'line'], [60, 25], [30, 25]],
  ['smoothstep', ['line', 'quad', 'line', 'quad', 'line'], [58, 2], [60, 0]],
])('the %s connector route draws and hits its authored path after reload', (route, kinds, onPath, offPath) => {
  const engine = new CanvasEngine('route-fixture');
  engine.transaction('Create connector', (tx) => tx.connect('link', { point: [0, 0] }, { point: [120, 100] },
    'a', { route, style: { color: '#114477', width: 4, cornerRadius: 8 } }));
  const { connection, draw, bounds } = engine.scene.elements.link;
  expect(connection.route).toBe(route);
  expect(draw[0]).toMatchObject({ from: [0, 0], color: '#114477', width: 4 });
  if (route === 'straight') {
    expect(draw[0]).toMatchObject({ kind: 'line', to: [120, 100] });
  } else {
    expect(draw[0].segments.map(({ kind }) => kind)).toStrictEqual(kinds);
    expect(draw[0].segments.at(-1).to).toStrictEqual([120, 100]);
    expect(Object.isFrozen(draw[0].segments[0].to)).toBe(true);
  }
  expect(bounds).toStrictEqual([0, 0, 120, 100]);
  expect(hitTest(engine.scene, onPath)).toBe('link');
  expect(hitTest(engine.scene, offPath)).toBeNull();
  const consumer = new CanvasEngine('route-consumer');
  consumer.replaceDocument(engine.save());
  expect(consumer.scene.elements.link.draw).toStrictEqual(draw);
  expect(hitTest(consumer.scene, onPath)).toBe('link');
});

test('curved cross-group preview uses transformed world port normals and agrees with commit', () => {
  const engine = new CanvasEngine('curved-cross-group');
  engine.register(exampleCard);
  engine.transaction('Connect a reflected card', (tx) => {
    tx.create({ id: 'frame', type: 'group', transform: { matrix: [0, -2, -3, 0, 300, 350] } });
    tx.create({ id: 'left', type, parentId: 'frame' });
    tx.create({ id: 'right', type, transform: at(500, 100) });
    tx.connect('wire', source, target, 'z-wire', { route: 'bezier' });
  });
  const baseline = engine.scene.elements.wire;
  expect(baseline.connection.anchors[0].normal).toStrictEqual([0, -1]);
  expect(baseline.connection.anchors[1].normal).toStrictEqual([-1, 0]);
  const drag = new TransformSessions('route-gesture', engine.scene);
  const session = drag.start(engine.captureTransform('frame'));
  drag.update(session, [15, 25]);
  const preview = drag.preview.effectiveScene;
  const stroke = preview.elements.wire.draw[0];
  const [{ control1, control2, to }] = stroke.segments;
  expect(stroke.from).toStrictEqual([baseline.draw[0].from[0] + 15, baseline.draw[0].from[1] + 25]);
  expect(control1[0]).toBe(stroke.from[0]);
  expect(control1[1]).toBeLessThan(stroke.from[1]);
  expect(control2[0]).toBeLessThan(to[0]);
  expect(control2[1]).toBe(to[1]);
  const midpoint = stroke.from.map((value, i) => (value + 3 * control1[i] + 3 * control2[i] + to[i]) / 8);
  expect(hitTest(preview, midpoint)).toBe('wire');
  expect(engine.scene.elements.wire).toBe(baseline);
  drag.end(session);
  expect(engine.commitTransform(drag.nextCommand()).status).toBe('accepted');
  expect(engine.scene.elements.wire.draw[0]).toStrictEqual(stroke);
});

test('invalid connector paths reject the draft and legacy straight documents need no style field', () => {
  const engine = makeExample();
  const baseline = engine.scene;
  const wire = engine.document.elements.wire;
  expect(wire.props.style).toBeUndefined();
  expect(baseline.elements.wire.draw[0]).toMatchObject({ kind: 'line', color: '#617089', width: 2 });
  expect(() => engine.transaction('Unsupported route', (tx) => {
    tx.setProps(wire.id, { ...wire.props, route: 'unregistered' });
  })).toThrow(error('INVALID_CONNECTION'));
  expect(() => engine.transaction('Out of range curve', (tx) => tx.connect('boundary',
    { point: [1_000_000, 0] }, { point: [1_000_000, 100] }, undefined, { route: 'bezier' })))
    .toThrow(error('INVALID_GEOMETRY'));
  expect(engine.scene).toBe(baseline);
  expect(engine.document.documentRevision).toBe(1);
});

test('the connector label box and either arrow end are part of the scene and hit geometry', () => {
  const engine = new CanvasEngine('connector-decorations');
  engine.transaction('Add label and arrows', (tx) => tx.connect('wire', { point: [0, 0] }, { point: [200, 0] },
    undefined, { label: '依赖', style: { arrowheads: 'both', arrowSize: 12 } }));
  const wire = engine.scene.elements.wire;
  expect(wire.connection.decorations).toStrictEqual({
    labelBounds: [52, -12, 96, 24],
    arrows: [[[12, 6], [0, 0], [12, -6]], [[188, -6], [200, 0], [188, 6]]],
  });
  expect(wire.worldBounds).toStrictEqual([0, -12, 200, 24]);
  expect(wire.semantics).toEqual({ label: '依赖' });
  expect(wire.draw.map(({ kind }) => kind)).toStrictEqual(['line', 'line', 'line', 'line', 'line', 'rect', 'text']);
  expect(wire.draw.at(-1)).toMatchObject({ text: '依赖', maxWidth: 84 });
  for (const at of [[100, 10], [12, 6], [188, -6]]) expect(hitTest(engine.scene, at)).toBe('wire');
  expect(hitTest(engine.scene, [100, 15])).toBeNull();

  const saved = engine.save();
  expect(() => engine.transaction('Reject an invalid arrow kind', (tx) => tx.setProps('wire', {
    ...engine.document.elements.wire.props, style: { arrowheads: 'invalid' },
  }))).toThrow(error('INVALID_CONNECTION'));
  expect(engine.scene.elements.wire).toBe(wire);
  engine.replaceDocument(saved);
  expect(engine.scene.elements.wire.draw).toStrictEqual(wire.draw);
});

test('curved labels and arrows follow the preview, commit, and reconnect direction', () => {
  const engine = makeExample();
  engine.transaction('Decorate the curve', (tx) => tx.setProps('wire', {
    ...engine.document.elements.wire.props, route: 'bezier', label: 'Dependencies', style: { arrowheads: 'target' },
  }));
  const baseline = engine.scene.elements.wire;
  const drag = new TransformSessions('decorated-drag', engine.scene);
  const session = drag.start(engine.captureTransform('left'));
  drag.update(session, [20, 55]);
  const moved = drag.preview.effectiveScene.elements.wire;
  const { labelBounds, arrows: [[left, tip, right]] } = moved.connection.decorations;
  expect(labelBounds).not.toStrictEqual(baseline.connection.decorations.labelBounds);
  expect(tip).toStrictEqual(moved.draw[0].segments[0].to);
  expect(left[0]).toBeLessThan(tip[0]);
  expect(right[0]).toBeLessThan(tip[0]);
  expect((left[1] + right[1]) / 2).toBeCloseTo(tip[1]);
  drag.end(session);
  expect(engine.commitTransform(drag.nextCommand()).status).toBe('accepted');
  expect(engine.scene.elements.wire.draw).toStrictEqual(moved.draw);
  engine.transaction('Reconnect a labeled curve', (tx) => tx.reconnect('wire', 'target', { point: [440, 120] }));
  expect(engine.scene.elements.wire.connection.decorations.arrows[0][1]).toStrictEqual([440, 120]);
  engine.undo();
  expect(engine.scene.elements.wire.connection.decorations).toStrictEqual(moved.connection.decorations);
});

test('coincident endpoints have a finite label box and no arrow direction', () => {
  const engine = new CanvasEngine('zero-length-connector');
  engine.transaction('Add one-point connector', (tx) => tx.connect('wire', { point: [80, 70] }, { point: [80, 70] },
    undefined, { route: 'smoothstep', label: 'Point', style: { arrowheads: 'both' } }));
  expect(engine.scene.elements.wire.connection.decorations).toStrictEqual({ labelBounds: [32, 58, 96, 24], arrows: [] });
  expect(hitTest(engine.scene, [80, 80])).toBe('wire');
});

test('unknown and future definitions preserve raw author data; v1 migration runs inside load', () => {
  const engine = makeExample();
  const serialized = engine.save();
  engine.unregister(type);
  expect(engine.document.documentRevision).toBe(1);
  expect(engine.scene.elements.left.status).toBe('unknown');
  expect(engine.scene.elements.left.textEditable).toBe(false);
  expect(engine.scene.elements.wire.status).toBe('waiting-for-port');
  expect(engine.getConnections('left', 'out')).toStrictEqual(['wire']);
  expect(engine.save()).toBe(serialized);
  engine.register(exampleCard);
  expect(engine.scene.elements.wire.status).toBe('ready');
  const future = JSON.parse(serialized);
  future.elements.left.version = 99;
  future.elements.left.props = { future: ['open', { format: 'unknown' }] };
  engine.replaceDocument(JSON.stringify(future));
  expect(JSON.parse(engine.save())).toStrictEqual(future);
  expect(engine.scene.elements.left.status).toBe('unknown');
  const v1 = JSON.parse(serialized);
  v1.elements.left = { ...v1.elements.left, version: 1, props: { title: 'Old card', custom: 'kept' } };
  engine.replaceDocument(JSON.stringify(v1));
  const migrated = engine.document.elements.left;
  expect(migrated.version).toBe(2);
  expect(migrated.props.label).toBe('Old card');
  expect(migrated.props.custom).toBe('kept');
  const candidate = engine.document;
  v1.elements.left.props = { title: 77 };
  expect(() => engine.replaceDocument(JSON.stringify(v1))).toThrow(error('MIGRATION_FAILED'));
  expect(engine.document).toBe(candidate);
});

test('an extension cannot publish malformed geometry or embed executable objects in its prepared descriptors', () => {
  const engine = makeExample();
  const saved = engine.save();
  engine.register({
    version: exampleCard.version,
    schema: exampleCard.schema,
    defaults: exampleCard.defaults,
    type: 'example.invalid',
    prepare: () => ({ bounds: [0, 0, 16, 16], draw: [{ kind: 'rect', fill: () => 'bad', rect: [0, 0, 16, 16] }] }),
  });
  const scene = engine.scene;
  expect(() => engine.transaction('failed external geometry', (tx) => {
    tx.create({ id: 'good', type });
    tx.create({ id: 'bad', type: 'example.invalid' });
  })).toThrow(error('PREPARE_FAILED'));
  expect(engine.scene).toBe(scene);
  expect(engine.save()).toBe(saved);
});

test('late measurement updates card geometry, visual, port and connector in one publication without a history entry', () => {
  const engine = makeExample();
  const baseline = engine.scene.stamp;
  const saved = engine.document;
  const oldGuard = engine.captureTransform('left');
  expect(engine.applyMeasurements(baseline, { left: [176, 40] })).toBe(true);
  const { left, wire } = engine.scene.elements;
  expect(left.bounds).toStrictEqual([0, 0, 204, 60]);
  expect(left.draw[0].rect).toStrictEqual(left.bounds);
  expect(left.ports[1].position).toStrictEqual([229, 70]);
  expect(wire.draw[0].from).toStrictEqual([229, 70]);
  expect(engine.scene.stamp.metricsRevision).toBe(baseline.metricsRevision + 1);
  expect(engine.document).toBe(saved);
  expect(engine.applyMeasurements(baseline, { left: [230, 40] })).toBe(false);
  expect(engine.commitTransform({ originId: 'pointer', sequence: 1, guard: oldGuard, delta: [10, 0] }).status).toBe('rejected');
  expect(engine.undo().label).toBe('Undo Create scene');
  expect(engine.scene.elements.left).toBe(undefined);
});

for (const order of ['receipt-first', 'scene-first']) {
  test('two public-SDK translation sessions consume only their own preview, ' + order, async () => {
    const engine = makeExample();
    const chain = new TransformSessions('pointer', engine.scene);
    const visibleX = () => {
      const { elements } = chain.preview.effectiveScene;
      expect(elements.wire.draw[0].from).toStrictEqual(elements.left.ports.find(({ id }) => id === 'out').position);
      return elements.left.worldMatrix[4];
    };
    const initial = visibleX();
    const first = chain.start(engine.captureTransform('left'));
    chain.update(first, [12, 0]);
    chain.end(first);
    const firstCommand = chain.nextCommand();
    await Promise.resolve();
    const second = chain.start(engine.captureTransform('left'));
    chain.update(second, [8, 0]);
    chain.end(second);
    expect(chain.nextCommand()).toBe(null);
    expect(visibleX()).toBe(initial + 20);

    const receipt = engine.commitTransform(firstCommand);
    if (order === 'receipt-first') {
      expect(chain.receiveReceipt(receipt)).toBe(null);
      expect(chain.preview.scene.stamp.documentRevision).toBe(receipt.stamp.documentRevision - 1);
    }
    expect(chain.receivePublication({ scene: engine.scene, coverage: [] })).toBe(null);
    expect(visibleX()).toBe(initial + 20);
    const settled = chain.receivePublication(engine.getPublication());
    expect(settled).toBe(receipt);
    if (order === 'scene-first') expect(chain.receiveReceipt(receipt)).toBe(null);
    expect(engine.acknowledgeTransform(settled)).toBe(true);
    expect(visibleX()).toBe(initial + 20);
    expect(chain.preview.worldOffset).toStrictEqual([8, 0]);

    const secondReceipt = engine.commitTransform(chain.nextCommand());
    expect(secondReceipt.sequence).toBe(2);
    expect(chain.receivePublication(engine.getPublication())).toBe(secondReceipt);
    expect(engine.acknowledgeTransform(secondReceipt)).toBe(true);
    expect(chain.preview.pending).toBe(0);
    expect(visibleX()).toBe(initial + 20);
    expect(engine.undo().label).toBe('Undo Translate left');
    expect(engine.scene.elements.left.worldMatrix[4]).toBe(initial + 12);
    expect(engine.undo().label).toBe('Undo Translate left');
    expect(engine.scene.elements.left.worldMatrix[4]).toBe(initial);
  });
}

test('group preview moves the draw geometry, hit bounds and connector endpoints as one snapshot', () => {
  const engine = makeExample();
  const chain = new TransformSessions('pointer', engine.scene);
  const baseline = engine.scene;
  const id = chain.start(engine.captureTransform('row'));
  chain.update(id, [12, 120]);
  const { effectiveScene } = chain.preview;
  const left = effectiveScene.elements.left;
  expect(left.worldMatrix.slice(4)).toStrictEqual([37, 160]);
  expect(hitTest(effectiveScene, [50, 185])).toBe('left');
  expect(hitTest(effectiveScene, [50, 65])).not.toBe('left');
  expect(effectiveScene.elements.wire.draw[0]).toMatchObject({ from: [165, 187], to: [337, 187] });
  expect(hitTest(effectiveScene, [251, 187])).toBe('wire');
  expect(effectiveScene.elements.photo).toBe(baseline.elements.photo);
  expect(engine.scene).toBe(baseline);

  expect(() => chain.update(id, [1_000_000, 0])).toThrow(error('INVALID_GEOMETRY'));
  expect(chain.preview.effectiveScene).toBe(effectiveScene);
  chain.cancel(id);
  expect(chain.preview.effectiveScene).toBe(baseline);
  expect(hitTest(chain.preview.effectiveScene, [50, 65])).toBe('left');
});

test('document replacement rejects stale publications and a busy chain preserves its eight ended sessions', () => {
  const engine = makeExample();
  const chain = new TransformSessions('pointer', engine.scene);
  const guard = engine.captureTransform('left');
  for (let i = 0; i < 8; i += 1) chain.end(chain.start(guard));
  expect(() => chain.start(guard)).toThrow(error('ENGINE_BUSY'));
  const receipt = engine.commitTransform(chain.nextCommand());
  const publication = engine.getPublication();
  engine.replaceDocument(engine.save());
  expect(chain.receivePublication(engine.getPublication())).toBe(null);
  expect(chain.preview.pending).toBe(0);
  expect(chain.receiveReceipt(receipt)).toBe(null);
  expect(chain.receivePublication(publication)).toBe(null);
  expect(chain.preview.scene.stamp.documentGeneration).toBe(engine.scene.stamp.documentGeneration);
});

test('text edits preserve composing drafts, reject stale routes and commit one author transaction', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const routeEpoch = edit.snapshot.routeEpoch;
  expect(() => engine.beginTextEdit('right')).toThrow(error('ENGINE_BUSY'));
  expect(edit.receive({ routeEpoch, sequence: 1, text: '拼', selection: [1, 1], composing: 'active' })).toBe(true);
  expect(() => edit.commit()).toThrow(error('EDIT_COMPOSING'));
  expect(engine.document.elements.left.props.label).toBe('First card');
  expect(edit.receive({ routeEpoch, sequence: 1, text: 'older', selection: [5, 5], composing: 'inactive' })).toBe(false);
  engine.transaction('other element during composition', (tx) => tx.setProps('right', {
    label: 'Changed elsewhere', allowOutput: true,
  }));
  expect(edit.snapshot.draft).toBe('拼');
  edit.receive({ routeEpoch, sequence: 2, text: '拼音', selection: [2, 2], composing: 'inactive' });
  const commit = edit.commit();
  expect(commit.stamp.documentRevision).toBe(3);
  expect(engine.document.elements.left.props.label).toBe('拼音');

  const reopened = engine.beginTextEdit('left');
  expect(reopened.receive({
    routeEpoch, sequence: 3, text: 'outdated mount', selection: [0, 0], composing: 'inactive',
  })).toBe(false);
  reopened.cancel();
  expect(() => reopened.commit()).toThrow(error('EDIT_NOT_ACTIVE'));
  expect(engine.undo().label).toBe('Undo Edit text');
  expect(engine.document.elements.left.props.label).toBe('First card');
});

test('changing the same text elsewhere or recreating an edited element preserves the unresolved draft', () => {
  const engine = makeExample();
  const edit = engine.beginTextEdit('left');
  const change = { sequence: 1, text: 'my draft', selection: [3, 3], composing: 'active' };
  edit.receive({ ...change, routeEpoch: edit.snapshot.routeEpoch });
  engine.transaction('external update', (tx) => tx.setProps('left', { label: 'External', allowOutput: true }));
  expect(edit.snapshot.state).toBe('conflicted');
  expect(edit.snapshot.draft).toBe('my draft');
  expect(() => edit.commit()).toThrow(error('EDIT_NOT_ACTIVE'));
  const newEdit = engine.beginTextEdit('left');
  newEdit.receive({ ...change, routeEpoch: newEdit.snapshot.routeEpoch });
  engine.transaction('recreate same ID', (tx) => {
    tx.remove('left');
    tx.create({ id: 'left', type, parentId: 'row' });
  });
  expect(newEdit.snapshot.state).toBe('suspended');
  expect(newEdit.snapshot.draft).toBe('my draft');
  expect(engine.document.elements.left.props.label).toBe('Untitled');
});

test('exampleCardPlugin installs card, defineElement note, and custom connector route atomically via engine.use()', () => {
  const engine = new CanvasEngine('plugin-showcase');
  engine.use(exampleCardPlugin);
  expect(engine.hasPlugin(exampleCardPlugin.name)).toBe(true);
  expect(engine.getConnectorRoute('example.card.waypoints')).toBeDefined();

  engine.transaction('Seed plugin scene', (tx) => {
    tx.create(exampleCard.type, { id: 'c1', x: 20, y: 30, props: { label: 'Plugin card', allowOutput: true } });
    tx.create(exampleNoteElement.type, { id: 'n1', x: 260, y: 40, props: { text: 'Defined note', color: '#2b3e5c' } });
    tx.connect({
      id: 'e1',
      source: { elementId: 'c1', portId: 'out' },
      target: { elementId: 'n1', portId: 'in' },
      route: 'example.card.waypoints',
    });
  });

  expect(engine.scene.elements.c1.status).toBe('ready');
  expect(engine.scene.elements.n1.textEditable).toBe(true);
  expect(engine.getConnections('c1')).toEqual(['e1']);

  engine.unuse(exampleCardPlugin.name);
  expect(engine.hasPlugin(exampleCardPlugin.name)).toBe(false);
  expect(engine.scene.elements.c1.status).toBe('unknown');
});
