import { CanvasEngine } from '@canvexa/core';
import { expect, test } from 'vitest';

const red = { color: '#f01234', fontWeight: 700 };
const gold = { color: '#f0cc12', decoration: 'underline' };
const green = { color: '#28bb44', fontSlant: 'italic' };
const label = 'RGB 😀 fin';
const spans = [
  { start: 0, end: 3, style: red }, { start: 4, end: 6, style: gold }, { start: 7, end: 10, style: green },
];

function fixture(overrides = {}) {
  const engine = new CanvasEngine('rich-text');
  engine.transaction('Create rich text', (tx) => tx.create({ id: 'note', type: 'text',
    props: { label, spans, width: 230, height: 80, size: 19, color: '#eeeeee',
      paragraph: { direction: 'rtl', align: 'start', lineHeight: 26 }, ...overrides } }));
  engine.replaceDocument(engine.save());
  return engine;
}

const draw = (engine) => engine.scene.elements.note.draw[0];
const input = (session, text, selection, composing = 'inactive') => session.receive({
  routeEpoch: session.snapshot.routeEpoch, sequence: session.snapshot.sequence + 1, text, selection, composing,
});

test('projects rich runs and one logical semantic string while rejecting invalid ranges atomically', () => {
  const engine = fixture();
  expect(draw(engine)).toMatchObject({ kind: 'text', text: label, at: [0, 0], spans,
    paragraph: { width: 230, height: 80, direction: 'rtl', align: 'start', lineHeight: 26 } });
  expect(engine.scene.elements.note.semantics.label).toBe(label);
  const before = engine.document;
  for (const invalid of [[{ start: 4, end: 5, style: gold }], [spans[1], spans[0]],
    [{ start: 1, end: 8, style: red }, spans[1]], [{ start: 0, end: 1, style: { size: 0 } }]]) {
    expect(() => engine.transaction('Invalid formatting', (tx) => tx.setProps('note', { ...before.elements.note.props, spans: invalid })))
      .toThrow();
    expect(engine.document).toBe(before);
    expect(engine.canUndo).toBe(false);
  }
});

test('preserves styles through composing replacements and sequential edits, then restores them from history and JSON', () => {
  const engine = fixture();
  const edit = engine.beginTextEdit('note');
  input(edit, label, [4, 6]);
  input(edit, 'RGB 😄 fin', [6, 6], 'active');
  expect(edit.snapshot.spans).toEqual(spans);
  expect(() => edit.commit()).toThrow('final input update');
  input(edit, 'New RGB 😄 fin', [4, 4]);
  const expected = [{ start: 0, end: 7, style: red }, { start: 8, end: 10, style: gold }, { start: 11, end: 14, style: green }];
  expect(edit.snapshot.spans).toEqual(expected);
  expect(draw(engine).text).toBe(label);
  expect(edit.commit()?.changed).toEqual(['note']);
  expect(draw(engine)).toMatchObject({ text: 'New RGB 😄 fin', spans: expected });
  engine.undo();
  expect(draw(engine)).toMatchObject({ text: label, spans });
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(draw(engine)).toMatchObject({ text: 'New RGB 😄 fin', spans: expected });
});

test('uses the old caret to disambiguate repeated text and rejects a concurrent formatting edit', () => {
  const engine = fixture({ label: 'xxxx', spans: [
    { start: 0, end: 1, style: red }, { start: 1, end: 2, style: gold }, { start: 2, end: 4, style: green },
  ] });
  const edit = engine.beginTextEdit('note');
  input(edit, 'xxxx', [2, 2]);
  input(edit, 'xxx', [1, 1]);
  expect(edit.snapshot.spans).toEqual([{ start: 0, end: 1, style: red }, { start: 1, end: 3, style: green }]);
  engine.transaction('Independent formatting', (tx) => tx.setProps('note', {
    ...engine.document.elements.note.props, spans: [{ start: 0, end: 4, style: gold }],
  }));
  expect(edit.snapshot.state).toBe('conflicted');
  expect(input(edit, 'xx', [1, 1])).toBe(false);
  expect(draw(engine)).toMatchObject({ text: 'xxxx', spans: [{ start: 0, end: 4, style: gold }] });
});

test('clearing rich text keeps the paragraph and a draft that returns to its baseline creates no history', () => {
  const engine = fixture();
  const edit = engine.beginTextEdit('note');
  input(edit, 'Goodbye', [7, 7]);
  input(edit, label, [10, 10]);
  expect(edit.snapshot.spans).toEqual(spans);
  expect(edit.commit()).toBeNull();
  const clear = engine.beginTextEdit('note');
  input(clear, '', [0, 0]);
  clear.commit();
  expect(draw(engine).text).toBe('');
  expect(draw(engine).spans).toBeUndefined();
  expect(draw(engine).paragraph.direction).toBe('rtl');
});
