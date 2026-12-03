import { expect, test } from 'vitest';
import { CanvasEngine, getCanvasSemanticNode, locateCanvasSemanticCursor, projectCanvasSemantics } from '@canvexa/core';

test('public semantic descriptors sort into a read-only projection and route editable actions only to eligible targets', () => {
  const engine = new CanvasEngine('semantic-descriptor');
  engine.register({
    type: 'sample.semantic', version: 1, defaults: { label: 'Callout' }, schema: () => true, textProperty: 'label',
    prepare: ({ label, disabled = false }) => ({
      bounds: [0, 0, 24, 16],
      draw: [{ kind: 'rect', rect: [0, 0, 24, 16], fill: '#d1e2f3' }],
      semantics: { label, role: 'header', readingOrder: -1, actions: ['select', 'edit'], relatedIds: ['body'],
        state: { checked: 'mixed', disabled } },
    }),
  });
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'body', type: 'rect' });
    tx.create({ id: 'hidden', type: 'rect', props: { width: 22, height: 16, fill: '#d1e2f3', opacity: 0 } });
    tx.create({ id: 'header', type: 'sample.semantic' });
  });
  const read = () => projectCanvasSemantics(engine.scene, engine.document.elements);
  const nodes = read();
  expect(nodes.map(({ elementId }) => elementId)).toEqual(['header', 'body']);
  expect(nodes[0]).toMatchObject({ label: 'Callout', role: 'header', actions: ['select', 'edit'], relatedIds: ['body'], state: { checked: 'mixed' } });
  expect(Object.isFrozen(nodes[0].actions)).toBe(true);
  engine.transaction('Lock header', (tx) => tx.setLocked('header', true));
  expect(read()[0].actions).toEqual(['select']);
  engine.transaction('Unlock header', (tx) => tx.setLocked('header', false));
  const unlocked = read()[0];
  engine.transaction('Disable header', (tx) => tx.setProps('header', { label: 'Callout', disabled: true }));
  expect(read()[0].actions).toEqual([]);
  expect(read()[0].key).toBe(unlocked.key);
});

test('a cursor survives clipping, leaves revoked identities, and returns to the beginning for a new document generation', () => {
  const engine = new CanvasEngine('semantic-focus');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: { width: 100, height: 100 } });
    tx.create({ id: 'inside', type: 'rect', parentId: 'frame', props: { width: 20, height: 20, fill: '#d1e2f3' } });
    tx.create({ id: 'fallback', type: 'rect' });
  });
  const read = () => projectCanvasSemantics(engine.scene, engine.document.elements);
  const current = () => getCanvasSemanticNode(engine.scene, engine.document.elements, 'inside');
  const initial = current();
  const cursor = { ...initial, index: read().findIndex(({ key }) => key === initial.key) };
  engine.transaction('Move outside clip', (tx) => tx.setTransform('inside', { matrix: [1, 0, 0, 1, 140, 140] }));
  expect(current()).toMatchObject({ key: initial.key, hasVisibleBounds: false });
  expect(read()[locateCanvasSemanticCursor(read(), cursor)].key).toBe(initial.key);
  engine.transaction('Delete focused element', (tx) => tx.remove('inside'));
  expect(read()[locateCanvasSemanticCursor(read(), cursor)].elementId).toBe('fallback');
  engine.transaction('Rebuild previous ID', (tx) => tx.create({ id: 'inside', type: 'rect', parentId: 'frame' }));
  expect(current().key).not.toBe(initial.key);
  engine.replaceDocument(engine.save());
  expect(locateCanvasSemanticCursor(read(), cursor)).toBe(0);
  expect(locateCanvasSemanticCursor([], cursor)).toBe(-1);
});
