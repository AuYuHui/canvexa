import { expect, test } from 'vitest';
import { CanvasEngine, canvasInspectorCommand, canvasInspectorRequest, getCanvasInspector, isJsonObject } from '../dist/index.js';
import { jsx } from '../dist/jsx-runtime.js';

const type = 'test.inspectable';
const inspector = {
  title: 'Card properties',
  fields: [
    { key: 'label', label: 'Label', kind: 'text', maxLength: 16 },
    { key: 'width', label: 'Width', kind: 'number', min: 60, max: 180, step: 5 },
    { key: 'accent', label: 'Accent', kind: 'color' },
    { key: 'enabled', label: 'Enabled', kind: 'boolean' },
    { key: 'appearance', label: 'Appearance', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  ],
};
const fixture = {
  type, version: 1, inspector,
  defaults: { label: 'Original', width: 100, accent: '#28578e', enabled: true, appearance: 'a', untouched: [1, 2] },
  schema: (props) => isJsonObject(props) && typeof props.label === 'string' && props.label.trim().length > 0 && typeof props.width === 'number',
  prepare: ({ width, accent }) => ({ bounds: [0, 0, width, 66], draw: [{ kind: 'rect', rect: [0, 0, width, 66], fill: accent }],
    ports: [{ id: 'out', direction: 'output', position: [width, 33] }] }),
};

function make(props) {
  const engine = new CanvasEngine('inspector-test');
  engine.registerCommand(canvasInspectorCommand);
  engine.register(fixture);
  engine.transaction('Create a card', (tx) => {
    tx.create({ id: 'group', type: 'group' });
    tx.create({ id: 'card', type, parentId: 'group', ...(props ? { props } : {}) });
    tx.create({ id: 'wire', type: 'connector', props: { source: { elementId: 'card', portId: 'out' }, target: { point: [220, 70] }, route: 'straight' } });
  });
  return engine;
}

test('publishes one undoable update of multiple form values with bounds and connector anchors', () => {
  const engine = make();
  const model = getCanvasInspector(engine, 'card');
  expect(model.fields.map(({ value }) => value)).toEqual(['Original', 100, '#28578e', true, 'a']);
  expect(Object.isFrozen(model.fields[4].options[0])).toBe(true);
  const revision = engine.document.documentRevision;
  const changes = { label: 'Updated', width: 140, accent: '#f47799', enabled: false, appearance: 'b' };
  const request = canvasInspectorRequest(model, changes, 'inspector', 1);
  const receipt = engine.dispatchCommand(request);
  expect(receipt).toMatchObject({ status: 'accepted', commit: { label: 'Edit element properties' } });
  expect(engine.dispatchCommand(request)).toBe(receipt);
  expect(engine.document.documentRevision).toBe(revision + 1);
  expect(engine.document.elements.card.props).toEqual({ ...changes, untouched: [1, 2] });
  expect(engine.scene.elements.card.worldBounds).toEqual([0, 0, 140, 66]);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([140, 33]);
  expect(engine.acknowledgeExtensionCommand(receipt)).toBe(true);
  engine.undo();
  expect(engine.document.elements.card.props).toEqual(fixture.defaults);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([100, 33]);
  engine.redo();
  const saved = engine.save();
  expect(saved).not.toMatch(/Card properties|Inspector|options/);
  engine.replaceDocument(saved);
  expect(getCanvasInspector(engine, 'card').fields.map(({ value }) => value)).toEqual(Object.values(changes));
});

test('rejects undeclared fields, incompatible values, and drafts rejected by the element schema', () => {
  const engine = make();
  const model = getCanvasInspector(engine, 'card');
  const previous = engine.document;
  const attempts = [{ unknown: true }, { width: 101 }, { accent: 'pink' }, { enabled: 1 }, { appearance: 'x' }, {}, { label: '' }];
  attempts.forEach((changes, index) => {
    const request = canvasInspectorRequest(model, changes, 'inspector', index + 1);
    const receipt = engine.dispatchCommand(request);
    expect(receipt).toMatchObject({ status: 'rejected', reason: index === 6 ? 'INVALID_PROPS' : 'INVALID_INSPECTOR_VALUE' });
    expect(engine.acknowledgeExtensionCommand(receipt)).toBe(true);
    expect(engine.document).toBe(previous);
  });
  expect(engine.dispatchCommand(canvasInspectorRequest(model, { width: 100 }, 'inspector', 8))).toMatchObject({ status: 'accepted', commit: null });
});

test('guards locked and replaced targets and invalidates baselines after scene or registry change', () => {
  const engine = make();
  const initial = getCanvasInspector(engine, 'card');
  engine.transaction('Lock group', (tx) => tx.setLocked(['group'], true));
  expect(engine.dispatchCommand(canvasInspectorRequest(initial, { width: 105 }, 'inspector', 1)).reason).toBe('STALE_EXTENSION_SCENE');
  const locked = getCanvasInspector(engine, 'card');
  expect(locked.editable).toBe(false);
  expect(engine.dispatchCommand(canvasInspectorRequest(locked, { width: 105 }, 'inspector', 2)).reason).toBe('UNAVAILABLE_INSPECTOR_TARGET');
  engine.undo();
  const model = getCanvasInspector(engine, 'card');
  engine.replaceDocument(engine.save());
  expect(() => engine.dispatchCommand(canvasInspectorRequest(model, { width: 105 }, 'inspector', 3)))
    .toThrow(expect.objectContaining({ code: 'STALE_DOCUMENT' }));
  const recreated = getCanvasInspector(engine, 'card');
  engine.unregister(type);
  expect(getCanvasInspector(engine, 'card')).toBeNull();
  expect(engine.dispatchCommand(canvasInspectorRequest(recreated, { width: 105 }, 'inspector', 1)).reason).toBe('STALE_EXTENSION_SCENE');
});

test('validates metadata atomically and projects compatible fields of a saved Composite definition', () => {
  const engine = new CanvasEngine('inspector-composite');
  const base = engine.scene;
  expect(() => engine.register({ ...fixture, inspector: { ...inspector, fields: [inspector.fields[0], inspector.fields[0]] } })).toThrow(/unique/);
  expect(engine.scene).toBe(base);
  expect(() => engine.register({ ...fixture, defaults: { ...fixture.defaults, width: 103 } })).toThrow(/Default value/);
  const { prepare: _prepare, ...definition } = fixture;
  engine.register({ ...definition, geometry: ({ width }) => ({ bounds: [0, 0, width, 66] }),
    compose: ({ width, accent }) => jsx('rect', { rect: [0, 0, width, 66], fill: accent }, 'card-face') });
  engine.transaction('Load prior props', (tx) => tx.create({ id: 'card', type, props: { label: 'Previous', width: 103, accent: '#f47799' } }));
  expect(getCanvasInspector(engine, 'card').fields.map(({ key }) => key)).toEqual(['label', 'accent']);
  expect(engine.scene.elements.card.visualKeys).toEqual(['card-face']);
});
