import { CanvasEngine, isJsonObject } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { NativePanelRoute, NativeTextRoute } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

const manifest = {
  adapterKey: 'card.input', adapterVersion: 1, componentKey: 'card.editor', regionKey: 'label',
  componentKind: 'rn-core', regionModel: 'native-child-rect', gestureBindingKey: 'screen-modal',
  supportedTransforms: ['screen'], supportedClips: ['none'], supportsOriginalTouchStream: true, supportEvidenceId: 'WP16.screen-text',
};
const nativeInput = { componentKey: 'card.editor', inputAdapterKey: 'card.input', regionKey: 'label', mode: 'screen' };
const definition = { ...exampleCard, nativeInput };

function fixture() {
  const engine = new CanvasEngine('native-route');
  engine.registerNativeInputAdapter(manifest);
  engine.register(definition);
  engine.transaction('Seed', (tx) => tx.create({ id: 'card', type: definition.type, props: { label: 'Author text', allowOutput: true } }));
  return engine;
}

test('Core resolves the registered component and native region before publishing a definition', () => {
  const empty = new CanvasEngine('unregistered');
  expect(() => empty.register(definition)).toThrow('Native component, adapter or region is unavailable');
  const engine = fixture();
  const { scene } = engine;
  const json = engine.save();
  expect(() => engine.registerNativeInputAdapter({ ...manifest, adapterKey: 'other.adapter' })).toThrow('Native component key is already registered');
  expect(scene.elements.card.nativeInput).toEqual(nativeInput);
  expect(JSON.parse(json).elements.card.props).toEqual({ label: 'Author text', allowOutput: true });
  expect(() => engine.stageDefinitionUpdate({ ...definition, nativeInput: { ...nativeInput, regionKey: 'unknown' } }, 'a'.repeat(64)))
    .toThrow('Native component, adapter or region is unavailable');
  expect(engine.scene).toBe(scene);
  expect(() => engine.unregisterNativeInputAdapter(manifest.adapterKey)).toThrow('referenced');
  engine.unregister(definition.type);
  engine.unregisterNativeInputAdapter(manifest.adapterKey);
  expect(engine.scene.elements.card.nativeInput).toBeUndefined();
  expect(engine.save()).toBe(json);
});

test('native layout leaves the editor inactive until real focus and only its final event can submit', () => {
  const engine = fixture();
  const session = engine.beginTextEdit('card');
  const route = new NativeTextRoute(session);
  expect(route.canFinish).toBe(false);
  expect(route.change(1, 'Before focus')).toBe(false);
  expect(route.focus()).toBe(true);
  expect(route.change(8, 'Native draft')).toBe(true);
  expect(route.change(7, 'Old native change')).toBe(false);
  expect(route.requestFinish()).toBe('blur');
  expect(engine.document.documentRevision).toBe(1);
  expect(route.endEditing('Final native text')).toBe('commit');
  expect(route.endEditing('Late duplicate')).toBe(false);
  expect(route.change(9, 'Late change')).toBe(false);
  session.commit();
  expect(engine.document.documentRevision).toBe(2);
  expect(engine.document.elements.card.props.label).toBe('Final native text');
  engine.undo();
  expect(engine.document.elements.card.props.label).toBe('Author text');
});

test('blur retains the draft and old Native callbacks cannot commit across cancellation or document replacement', () => {
  const engine = fixture();
  const original = engine.save();
  const first = new NativeTextRoute(engine.beginTextEdit('card'));
  first.focus();
  first.change(3, 'Discarded');
  first.blur();
  expect(first.endEditing('Blurred draft')).toBe('blurred');
  expect(first.session.snapshot.draft).toBe('Blurred draft');
  expect(engine.save()).toBe(original);
  expect(first.cancel()).toBe(true);
  expect(first.cancel()).toBe(false);
  expect(first.endEditing('Late old route')).toBe(false);
  const second = new NativeTextRoute(engine.beginTextEdit('card'));
  expect(second.session.snapshot.routeEpoch).toBeGreaterThan(first.session.snapshot.routeEpoch);
  expect(second.session.snapshot.draft).toBe('Author text');
  second.focus();
  second.change(4, 'Unsaved draft');
  expect(second.requestFinish()).toBe('blur');
  engine.replaceDocument(original);
  expect(second.endEditing('Late replaced document')).toBe(false);
  expect(second.session.snapshot.draft).toBe('Unsaved draft');
  expect(engine.save()).toBe(original);
});

const panelDefinition = {
  type: 'fixture.native-panel', version: 1, defaults: definition.defaults, schema: definition.schema,
  nativeInput: { ...nativeInput, inputKind: 'panel' },
  prepare: () => ({ bounds: [0, 0, 32, 32], draw: [{ kind: 'rect', rect: [0, 0, 32, 32], fill: '#253459' }] }),
};

function panelFixture() {
  const engine = new CanvasEngine('native-panel');
  const registered = engine.registerNativeInputAdapter({ ...manifest, componentKind: 'custom-native', inputKind: 'panel' });
  engine.register(panelDefinition);
  engine.transaction('Seed panel targets', (tx) => {
    for (const id of ['active', 'other']) tx.create({ id, type: panelDefinition.type, props: { label: id, allowOutput: false } });
  });
  engine.registerCommand({
    key: 'fixture.panel-command', label: 'Apply panel label',
    schema: (value) => isJsonObject(value) && typeof value.label === 'string' && typeof value.elementId === 'string',
    execute: (tx, { label, elementId }) => tx.setProps(elementId, { label, allowOutput: false }),
  });
  const open = (epoch = 1) => new NativePanelRoute(engine, registered, 'active', epoch);
  const command = { key: 'fixture.panel-command', args: { label: 'Changed', elementId: 'other' } };
  return { engine, open, command };
}

test('Screen panels can register without a text property and reject a text adapter binding', () => {
  const { engine } = panelFixture();
  expect(engine.scene.elements.active.nativeInput).toMatchObject({ inputKind: 'panel' });
  expect(engine.scene.elements.active.textEditable).toBe(false);
  const text = fixture();
  expect(() => text.register(panelDefinition)).toThrow('Native component, adapter or region is unavailable');
  expect(() => text.register({ ...definition, type: 'text.without.property', textProperty: undefined }))
    .toThrow('Screen input requires an editable text property');
});
test('Native panel scopes a command to its target, allows unrelated edits and accepts the final action once', () => {
  const { engine, open, command } = panelFixture();
  const route = open();
  engine.transaction('Edit another target', (tx) => tx.setProps('other', { label: 'Untouched by panel', allowOutput: false }));
  expect(route.initialProps.label).toBe('active');
  const receipt = route.submit(command, 'panel', 1);
  expect(receipt).toMatchObject({ status: 'accepted', stamp: { documentRevision: 3 } });
  expect(route.submit(command, 'panel', 2)).toBeNull();
  expect(route.cancel()).toBe(false);
  expect(engine.document.elements.active.props.label).toBe('Changed');
  expect(engine.document.elements.other.props.label).toBe('Untouched by panel');
  engine.undo();
  expect(engine.document.elements.active.props.label).toBe('active');
});

test('a cancelled or invalidated Native panel drops native callbacks after target edits, locking or replacement', () => {
  const { engine, open, command } = panelFixture();
  const first = open();
  expect(first.cancel()).toBe(true);
  expect(first.cancel()).toBe(false);
  expect(first.submit(command, 'panel', 1)).toBeNull();
  const changed = open(2);
  engine.transaction('Edit target', (tx) => tx.setProps('active', { label: 'New author value', allowOutput: false }));
  expect(changed.state).toBe('invalidated');
  expect(changed.submit(command, 'panel', 1)).toBeNull();
  const locked = open(3);
  engine.transaction('Lock target', (tx) => tx.setLocked('active', true));
  expect(locked.state).toBe('invalidated');
  expect(() => open(4)).toThrow('Native panel target is unavailable');
  engine.undo();
  const replaced = open(5);
  const json = engine.save();
  engine.replaceDocument(json);
  expect(replaced.submit(command, 'panel', 1)).toBeNull();
  expect(replaced.state).toBe('invalidated');
  expect(engine.save()).toBe(json);
});
