import { CanvasEngine, commitCanvasPathControl, getEditableCanvasPath, pathControlHandles, solvePathControl } from '@canvexa/core';
import { ribbon } from '@canvexa/example-card/path-controls';
import { expect, test } from 'vitest';

function create(definition = ribbon) {
  const engine = new CanvasEngine('external-path-controls');
  engine.register(definition);
  engine.transaction('Seed external Draw', (tx) => {
    tx.create({ id: 'source', type: definition.type, transform: { matrix: [1, 0.5, -0.2, 1, 100, 100] } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function command(engine, controlId, world) {
  const element = engine.scene.elements.source;
  const control = element.pathControls.find(({ id }) => id === controlId);
  return { id: 'source', elementGeneration: element.elementGeneration, base: engine.scene.stamp, address: control.address, controlId, world };
}

test('a public Draw definition names and constrains its handles and persists the exact preview', () => {
  const engine = create();
  const first = engine.scene.elements.source;
  const shape = getEditableCanvasPath(engine, 'source');
  const [crest, tail] = pathControlHandles(shape, first.worldMatrix, first.pathControls);
  expect([crest.controlId, tail.controlId]).toStrictEqual(['crest', 'tail']);
  expect(commitCanvasPathControl(engine, command(engine, 'crest', crest.world))).toBeNull();
  const submitted = command(engine, 'crest', [crest.world[0] + 35, crest.world[1] - 170]);
  const preview = solvePathControl(shape, first.worldMatrix, submitted.address, submitted.world, first.pathControls[0]);
  expect(preview?.local).toStrictEqual([109, -60]);
  expect(() => commitCanvasPathControl(engine, { ...submitted, controlId: 'tail' }))
    .toThrow(expect.objectContaining({ code: 'PATH_EDIT_UNAVAILABLE' }));
  expect(commitCanvasPathControl(engine, submitted)).toBeTruthy();
  expect(engine.document.elements.source.props).toEqual({ crest: [109, -60], tail: [220, 160] });
  expect(engine.scene.elements.source.draw[0]).toStrictEqual(preview.shape);
  expect(engine.scene.elements.source.worldMatrix).toStrictEqual(first.worldMatrix);
  expect(() => commitCanvasPathControl(engine, submitted)).toThrow(expect.objectContaining({ code: 'PATH_EDIT_CONFLICT' }));
  engine.undo();
  expect(engine.document.elements.source.props.crest).toStrictEqual([109, 40]);
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.source.draw[0]).toStrictEqual(preview.shape);
  const saved = engine.save();
  const stale = command(engine, 'crest', [205, 90]);
  engine.unregister(ribbon.type);
  expect(engine.scene.elements.source.pathControls).toBeUndefined();
  expect(getEditableCanvasPath(engine, 'source')).toBeNull();
  expect(() => commitCanvasPathControl(engine, stale)).toThrow(expect.objectContaining({ code: 'PATH_EDIT_CONFLICT' }));
  expect(engine.save()).toStrictEqual(saved);
  engine.register(ribbon);
  expect(getEditableCanvasPath(engine, 'source')).toStrictEqual(preview.shape);
});

test('registration rejects ambiguous or unbound handles before publishing', () => {
  const engine = new CanvasEngine('invalid-path-controls');
  const before = engine.scene;
  expect(() => engine.register({ ...ribbon, pathControls: [ribbon.pathControls[0], ribbon.pathControls[0]] }))
    .toThrow(expect.objectContaining({ code: 'INVALID_PATH_CONTROLS' }));
  expect(() => engine.register({ ...ribbon, pathControls: [{ ...ribbon.pathControls[0], property: 'tail' }] }))
    .toThrow(/Control property must match/);
  expect(engine.scene).toBe(before);
});

test('a divergent plug-in candidate rolls back before history or observers see it', () => {
  const divergent = { ...ribbon, prepare: (props) => {
    const prepared = ribbon.prepare(props);
    return props.crest[1] === 40 ? prepared : { ...prepared, draw: [{ ...prepared.draw[0], fill: '#aa0000' }] };
  } };
  const engine = create(divergent);
  const previous = engine.document;
  const scene = engine.scene;
  const notifications = [];
  const unsubscribe = engine.subscribeDocument((document) => notifications.push(document));
  const original = pathControlHandles(scene.elements.source.draw[0], scene.elements.source.worldMatrix, scene.elements.source.pathControls)[0];
  expect(() => commitCanvasPathControl(engine, command(engine, 'crest', [original.world[0], original.world[1] - 40])))
    .toThrow(expect.objectContaining({ code: 'PATH_EDIT_DIVERGED' }));
  unsubscribe();
  expect(engine.document).toBe(previous);
  expect(engine.scene).toBe(scene);
  expect(engine.canUndo).toBe(false);
  expect(notifications).toHaveLength(0);
});
