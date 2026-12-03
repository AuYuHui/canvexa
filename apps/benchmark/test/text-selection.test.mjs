import { nearestCanvasTextCaret, selectCanvasTextRange } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

const fragment = (x, y, width, left, right) => ({ rect: [x, y, width, 16], left, right });
const layout = {
  text: 'abc\nאב 👋🏽',
  lines: [
    { top: 2, bottom: 18, fragments: [fragment(10, 2, 10, 0, 1), fragment(20, 2, 10, 1, 2), fragment(30, 2, 10, 2, 3)] },
    { top: 22, bottom: 38, fragments: [fragment(8, 22, 20, 11, 7), fragment(28, 22, 10, 7, 6),
      fragment(38, 22, 10, 6, 5), fragment(48, 22, 10, 5, 4)] },
  ],
};
const caret = (x, y) => nearestCanvasTextCaret(layout, [x, y]);

test('a visual caret preserves RTL offsets and treats an emoji fragment as a whole', () => {
  expect(caret(55, 27)).toMatchObject({ offset: 4, x: 58 });
  expect(caret(9, 25)).toMatchObject({ offset: 11, x: 8 });
  const range = selectCanvasTextRange(layout, caret(9, 25), caret(27, 25));
  expect(layout.text.slice(range.start, range.end)).toBe('👋🏽');
  expect(range.rects).toEqual([[8, 22, 20, 16]]);
});

test('a reverse multiline drag produces a sorted logical range and geometry on both lines', () => {
  const range = selectCanvasTextRange(layout, caret(37, 24), caret(21, 12));
  expect([range.anchor.offset, range.focus.offset, range.start, range.end]).toEqual([6, 1, 1, 6]);
  expect(layout.text.slice(range.start, range.end)).toBe('bc\nאב');
  expect(range.rects).toEqual([[20, 2, 20, 16], [38, 22, 20, 16]]);
  expect(selectCanvasTextRange(layout, caret(15, 10), caret(15, 10)).rects).toEqual([]);
});

test('disjoint bidi runs stay separate when a visual gap is outside the logical range', () => {
  const mixed = { lines: [{ top: 2, bottom: 18, fragments: [
    fragment(0, 2, 10, 0, 1), fragment(10, 2, 10, 3, 4), fragment(20, 2, 10, 2, 1),
  ] }] };
  const range = selectCanvasTextRange(mixed, nearestCanvasTextCaret(mixed, [0, 6]), nearestCanvasTextCaret(mixed, [21, 6]));
  expect(range.rects).toEqual([[0, 2, 10, 16], [20, 2, 10, 16]]);
});
