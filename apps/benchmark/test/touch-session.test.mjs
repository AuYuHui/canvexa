import { advanceCanvasTouch, CANVAS_LONG_PRESS_MS } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

const contact = (id, x, y = 0) => ({ id, x, y, absoluteX: x + 16, absoluteY: y + 42 });
const packet = (kind, allTouches, changedTouches = allTouches, timestamp = 0) => ({ kind, allTouches, changedTouches, timestamp });

test('the original pointer yields one stationary press on release and supports viewport capture', () => {
  const finger = contact(4, 16, 40);
  const down = advanceCanvasTouch(null, packet('down', [finger], [finger], 25));
  expect(down.effect).toEqual({ kind: 'capture', contact: finger });
  expect(advanceCanvasTouch(down.session, packet('up', [finger], [finger], 124)).effect?.kind).toBe('tap');
  expect(advanceCanvasTouch(down.session, packet('up', [], [finger], 25 + CANVAS_LONG_PRESS_MS)).effect)
    .toMatchObject({ kind: 'long-press', duration: CANVAS_LONG_PRESS_MS, contact: finger });
  const outside = contact(4, -20, 100);
  const move = advanceCanvasTouch(down.session, packet('move', [outside]));
  expect(move.effect).toMatchObject({ kind: 'motion', contact: outside, delta: [-36, 60] });
  const result = advanceCanvasTouch(move.session, packet('up', [], [outside]));
  expect(result).toMatchObject({ session: null, effect: { kind: 'release', contact: outside } });
  expect(advanceCanvasTouch(result.session, packet('up', [], [outside])).effect).toBeUndefined();
});

test('a second pointer interrupts motion and the surviving pointer cannot replay a drag or tap', () => {
  const first = contact(7, 10), second = contact(12, 40);
  const down = advanceCanvasTouch(null, packet('down', [first]));
  const current = contact(7, 15);
  const move = advanceCanvasTouch(down.session, packet('move', [current]));
  const together = advanceCanvasTouch(move.session, packet('down', [current, second], [second]));
  expect(together.effect).toEqual({ kind: 'pinch-start', ids: [7, 12], interrupted: 'motion' });
  const wider = contact(12, 65);
  const zoom = advanceCanvasTouch(together.session, packet('move', [wider, current]));
  expect(zoom.effect).toEqual({ kind: 'pinch', previous: [27.5, 0], focus: [40, 0], ratio: 2 });
  const lift = advanceCanvasTouch(zoom.session, packet('up', [wider, current], [wider]));
  expect(lift).toEqual({ session: { owner: 'drain' }, effect: { kind: 'pinch-end' } });
  expect(advanceCanvasTouch(lift.session, packet('move', [contact(7, 70)])).effect).toBeUndefined();
  expect(advanceCanvasTouch(lift.session, packet('up', [], [current]))).toEqual({ session: null });
});

test('system cancellation, pointer loss and a third contact never release a pending action', () => {
  const first = contact(1, 10), second = contact(2, 30), third = contact(3, 50);
  const down = advanceCanvasTouch(null, packet('down', [first]));
  expect(advanceCanvasTouch(down.session, packet('cancel', [], [first]))).toEqual({
    session: null, effect: { kind: 'cancel', owner: 'pending', reason: 'system' },
  });
  expect(advanceCanvasTouch(down.session, packet('up', [], [second])).effect?.kind).toBe('cancel');
  const pair = advanceCanvasTouch(down.session, packet('down', [first, second], [second]));
  const capped = advanceCanvasTouch(pair.session, packet('down', [first, second, third], [third]));
  expect(capped).toEqual({ session: { owner: 'drain' }, effect: { kind: 'cancel', owner: 'pinch', reason: 'contact-limit' } });
  expect(advanceCanvasTouch(capped.session, packet('up', [first, second], [second])).effect).toBeUndefined();
});
