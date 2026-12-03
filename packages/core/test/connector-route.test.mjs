import { CanvasEngine, commitCanvasConnectorControl, connectorControlHandles, connectorPath, solveConnectorControl } from '@canvexa/core';
import { expect, test } from 'vitest';

const definition = { key: 'fixture.waypoints', version: 1, kind: 'polyline', controls: [[0.25, 0.3], [0.75, 0.3]] };
const controls = [[0.3, -0.2], [0.7, -0.2]];
const first = { point: [20, 40] };
const second = { point: [220, 40] };

function fixture() {
  const engine = new CanvasEngine('routes');
  engine.registerConnectorRoute(definition);
  engine.transaction('Seed', (tx) => tx.connect('wire', first, second, undefined, { route: definition.key }));
  return engine;
}

const wire = (engine) => engine.scene.elements.wire;

test('registered routes use exact endpoints and let each connector edit its bounded controls', () => {
  const engine = fixture();
  const before = wire(engine).draw[0];
  expect(before).toMatchObject({ kind: 'path', from: first.point, segments: [
    { kind: 'line', to: [70, 100] }, { kind: 'line', to: [170, 100] }, { kind: 'line', to: second.point },
  ] });
  engine.transaction('Edit controls', (tx) => tx.setProps('wire', { ...engine.document.elements.wire.props, routeControls: controls }));
  const edited = wire(engine).draw[0];
  expect(edited.segments).toEqual([{ kind: 'line', to: [80, 0] }, { kind: 'line', to: [160, 0] }, { kind: 'line', to: second.point }]);
  engine.undo();
  expect(wire(engine).draw[0]).toEqual(before);
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(wire(engine).draw[0]).toEqual(edited);
});

test('unload and re-register resolve legacy authored keys and preserve byte-identical document data', () => {
  const engine = fixture();
  const json = engine.save();
  const prepared = wire(engine).draw[0];
  const stamp = engine.scene.stamp;
  engine.unregisterConnectorRoute(definition.key);
  expect(wire(engine).connection.route).toBe(definition.key);
  expect(wire(engine).connection.routePlan).toBeUndefined();
  expect(wire(engine).draw[0]).toMatchObject({ kind: 'line', from: first.point, to: second.point });
  expect(engine.save()).toBe(json);
  expect(engine.scene.stamp.registryRevision).toBe(stamp.registryRevision + 1);
  const late = engine.commitReconnect({ originId: 'late', sequence: 1, base: stamp, connectorId: 'wire',
    elementGeneration: wire(engine).elementGeneration, side: 'target', next: { point: [70, 120] } });
  expect(late).toMatchObject({ status: 'rejected', reason: 'CONNECTION_CONFLICT' });
  const missing = new CanvasEngine('new-consumer');
  missing.replaceDocument(json);
  expect(missing.save()).toBe(json);
  missing.registerConnectorRoute(definition);
  expect(wire(missing).draw[0]).toEqual(prepared);
  expect(missing.save()).toBe(json);
});

test('curve plans validate control arity and malformed changes leave the live Scene unchanged', () => {
  const engine = fixture();
  expect(() => engine.registerConnectorRoute({ ...definition, key: 'fixture.invalid', kind: 'cubic', controls: [[0.5, 0.2]] }))
    .toThrow('match');
  expect(() => engine.registerConnectorRoute({ ...definition, key: 'fixture.unbounded', controls: [[0.5, 0.6]] }))
    .toThrow('bounds');
  const before = engine.scene;
  expect(() => engine.transaction('Bad control', (tx) => tx.setProps('wire', { ...engine.document.elements.wire.props, routeControls: [] })))
    .toThrow('one to eight');
  expect(engine.scene).toBe(before);
  engine.registerConnectorRoute({ key: 'fixture.quad', version: 1, kind: 'quadratic', controls: [[0.5, 0.1]] });
  engine.transaction('Quad', (tx) => tx.setProps('wire', { ...engine.document.elements.wire.props, route: 'fixture.quad' }));
  expect(wire(engine).draw[0].segments).toEqual([{ kind: 'quad', control: [120, 60], to: second.point }]);
  expect(connectorPath('fixture.cubic', { position: first.point }, { position: second.point }, 0, { kind: 'cubic', controls }))
    .toEqual({ from: first.point, segments: [{ kind: 'cubic', control1: [80, 0], control2: [160, 0], to: second.point }] });
});

test.each([
  ['polyline', [[0.25, 0.3], [0.75, 0.3]]],
  ['quadratic', [[0.25, 0.3]]],
  ['cubic', [[0.25, 0.3], [0.75, 0.3]]],
])('drags a %s control through the shared chord solver, history and reload', (kind, controls) => {
  const engine = new CanvasEngine('route-controls');
  engine.registerConnectorRoute({ ...definition, kind, controls });
  engine.transaction('Create styled route', (tx) => tx.connect('wire', { point: [20, 40] }, { point: [220, 140] }, undefined,
    { route: definition.key, label: 'Connects', style: { arrowheads: 'both', color: '#4287a4' } }));
  const initial = engine.scene;
  const connection = wire(engine).connection;
  const original = connectorControlHandles(connection)[0];
  expect(original.world).toEqual([40, 125]);
  const command = { id: 'wire', elementGeneration: wire(engine).elementGeneration, index: 0, base: initial.stamp, world: original.world };
  expect(commitCanvasConnectorControl(engine, command)).toBeNull();
  const preview = solveConnectorControl(connection, 0, [120, 90]);
  expect(preview.routePlan.controls).toEqual([[0.5, 0], ...controls.slice(1)]);
  expect(commitCanvasConnectorControl(engine, { ...command, world: [120, 90] })).toBeTruthy();
  expect(wire(engine).draw[0]).toMatchObject(preview.path);
  expect(wire(engine).connection.decorations).toEqual(preview.decorations);
  expect(wire(engine).connection.anchors).toEqual(connection.anchors);
  expect(wire(engine).connection.style).toEqual(connection.style);
  expect(wire(engine).connection.label).toBe(connection.label);
  expect(() => commitCanvasConnectorControl(engine, command)).toThrow(expect.objectContaining({ code: 'CONNECTION_CONFLICT' }));
  const result = engine.document.elements.wire.props;
  engine.undo();
  expect(wire(engine).draw).toEqual(initial.elements.wire.draw);
  engine.redo();
  const saved = engine.save();
  engine.replaceDocument(saved);
  expect(engine.document.elements.wire.props).toEqual(result);
  expect(wire(engine).draw[0]).toMatchObject(preview.path);
});

test('clamps relative coordinates and rejects unavailable, stale and degenerate controls without mutation', () => {
  const engine = fixture();
  const connection = wire(engine).connection;
  const candidate = solveConnectorControl(connection, 0, [-200, 1000]);
  expect(candidate.routePlan.controls[0]).toEqual([0, 0.5]);
  expect(solveConnectorControl(connection, 0, [1_000_010, 0])).toBeNull();
  expect(solveConnectorControl(connection, -1, [90, 50])).toBeNull();
  const collapsed = { ...connection, anchors: [connection.anchors[0], connection.anchors[0]] };
  expect(connectorControlHandles(collapsed)).toEqual([]);
  expect(solveConnectorControl(collapsed, 0, [90, 50])).toBeNull();
  const command = { id: 'wire', elementGeneration: wire(engine).elementGeneration,
    index: 0, base: engine.scene.stamp, world: [90, 50] };
  engine.unregisterConnectorRoute(definition.key);
  const fallback = engine.scene;
  expect(() => commitCanvasConnectorControl(engine, command)).toThrow(expect.objectContaining({ code: 'CONNECTION_CONFLICT' }));
  expect(() => commitCanvasConnectorControl(engine, { ...command, base: fallback.stamp }))
    .toThrow(expect.objectContaining({ code: 'CONNECTOR_CONTROL_UNAVAILABLE' }));
  expect(engine.scene).toBe(fallback);
});
