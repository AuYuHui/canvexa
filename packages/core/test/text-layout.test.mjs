import { expect, test } from 'vitest';
import { CanvasEngine, getElementDrawBounds, hitTest } from '@canvexa/core';

test('multiline style, geometry and a committed text edit survive history and JSON', () => {
  const engine = new CanvasEngine('text-layout');
  const initial = 'Canvexa 中文\nSecond line';
  const paragraph = { align: 'right', fontFamilies: ['Helvetica', 'sans-serif'], fontWeight: 700, lineHeight: 28, maxLines: 3 };
  engine.transaction('Create text', (tx) => {
    tx.create({ id: 'title', type: 'text', transform: { matrix: [1, 0, 0, 1, 20, 32] },
      props: { width: 180, height: 84, label: initial, color: '#efeefe', size: 18, paragraph } });
    tx.create({ id: 'legacy', type: 'text', props: { width: 80, height: 24, label: 'Old text', color: '#111111', size: 16 } });
  });
  expect(engine.scene.elements.legacy.draw[0]).toEqual({ kind: 'text', at: [0, 16], text: 'Old text', size: 16, color: '#111111' });
  expect(engine.scene.elements.title.draw[0]).toEqual({ kind: 'text', at: [0, 0], text: initial, color: '#efeefe', size: 18,
    paragraph: { ...paragraph, width: 180, height: 84 } });
  expect(getElementDrawBounds(engine.scene, 'title')).toEqual([20, 32, 180, 84]);
  expect(hitTest(engine.scene, [35, 90])).toBe('title');
  expect(hitTest(engine.scene, [35, 117])).toBeNull();

  const edit = engine.beginTextEdit('title');
  const text = '已更新\nA new second line';
  expect(edit.receive({ routeEpoch: edit.snapshot.routeEpoch, sequence: 1, text, composing: 'inactive',
    selection: [text.length, text.length] })).toBe(true);
  expect(edit.commit()?.changed).toEqual(['title']);
  expect(engine.scene.elements.title.draw[0].text).toBe(text);
  engine.undo();
  expect(engine.scene.elements.title.draw[0].text).toBe(initial);
  engine.redo();
  expect(engine.scene.elements.title.draw[0].text).toBe(text);
  const snapshot = engine.scene.elements.title.draw[0];
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.title.draw[0]).toEqual(snapshot);
});

test('paragraph layout is explicit and invalid style changes are atomic', () => {
  const engine = new CanvasEngine('text-newline');
  const props = { width: 120, height: 64, label: '第一行\nSecond line', color: '#efefef', size: 16 };
  engine.transaction('Create text', (tx) => tx.create({ id: 'text', type: 'text', props }));
  expect(engine.scene.elements.text.draw[0].paragraph).toBeUndefined();
  engine.transaction('Enable paragraph', (tx) => tx.setProps('text', { ...props, paragraph: {} }));
  expect(engine.scene.elements.text.draw[0].paragraph).toEqual({ width: 120, height: 64 });
  const document = engine.document;
  const scene = engine.scene;
  for (const paragraph of [{ maxLines: 0 }, { fontWeight: 950 }, { lineHeight: 0 }, { align: 'justify' }, { fontFamilies: ['  '] }]) {
    expect(() => engine.transaction('Invalid style', (tx) => tx.setProps('text', { ...props, paragraph }))).toThrow('Invalid paragraph');
    expect(engine.document).toBe(document);
    expect(engine.scene).toBe(scene);
  }
});
