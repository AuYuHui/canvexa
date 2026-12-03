import { CanvasEngine } from '@canvexa/core';
import { expect, test } from 'vitest';

import {
  consumeDelivery, dragOffset, emptyDragQueue, finishDrag, nextDragCommand, startDrag, updateDrag,
} from '@canvexa/react-native/interaction';

function prepare() {
  const engine = new CanvasEngine('sdk-drag-test');
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'card', type: 'rect' });
    tx.create({ id: 'other', type: 'rect' });
  });
  return engine;
}

test('a second drag stays visible while the first waits for author delivery', () => {
  const engine = prepare();
  const guard = engine.captureTransform('card');
  let queue = finishDrag(updateDrag(startDrag(emptyDragQueue, guard), [30, 0]), false);
  const first = nextDragCommand(queue)!;
  queue = { ...queue, sent: true, sequence: first.sequence };
  queue = updateDrag(startDrag(queue, guard), [12, 3]);

  expect(dragOffset(queue)).toStrictEqual([42, 3]);
  expect(nextDragCommand(queue)).toBeNull();
  expect(startDrag(queue, engine.captureTransform('other'))).toBe(queue);

  const receipt = engine.commitTransform(first);
  const publication = engine.getPublication();
  expect(publication.coverage[0].disposition).toBe('incorporated');
  queue = consumeDelivery(queue, { receipt, incorporated: true });
  expect(dragOffset(queue)).toStrictEqual([12, 3]);
  expect(engine.scene.elements.card.worldMatrix[4] + dragOffset(queue)[0]).toBe(42);
  expect(consumeDelivery(queue, { receipt, incorporated: true })).toBe(queue);
  expect(nextDragCommand(queue)).toBeNull();

  engine.acknowledgeTransform(receipt);
  queue = finishDrag(queue, false);
  const second = nextDragCommand(queue)!;
  expect(second.sequence).toBe(2);
  expect(second.guard.documentRevision).toBe(2);
  queue = { ...queue, sent: true, sequence: second.sequence };
  const secondReceipt = engine.commitTransform(second);
  queue = consumeDelivery(queue, { receipt: secondReceipt, incorporated: true });
  expect(queue.items).toHaveLength(0);
  expect(engine.scene.elements.card.worldMatrix.slice(4)).toStrictEqual([42, 3]);
  expect(engine.document.documentRevision).toBe(3);
  expect(engine.undo()?.stamp.documentRevision).toBe(4);
  expect(engine.scene.elements.card.worldMatrix.slice(4)).toStrictEqual([30, 0]);
});

test('canceling a pointer preserves the submitted drag, and a rejected receipt clears its preview', () => {
  const engine = prepare();
  const guard = engine.captureTransform('card');
  let queue = finishDrag(updateDrag(startDrag(emptyDragQueue, guard), [10, 10]), false);
  const command = nextDragCommand(queue)!;
  queue = { ...queue, sent: true, sequence: command.sequence };
  queue = finishDrag(updateDrag(startDrag(queue, guard), [5, 5]), true);
  expect(dragOffset(queue)).toStrictEqual([10, 10]);

  engine.transaction('Move in another transaction', (tx) => {
    tx.setTransform('card', { matrix: [1, 0, 0, 1, 3, 3] });
  });
  const receipt = engine.commitTransform(command);
  expect(receipt.status).toBe('rejected');
  expect(consumeDelivery(queue, { receipt: { ...receipt, sequence: 99 }, incorporated: false })).toBe(queue);
  queue = consumeDelivery(queue, { receipt, incorporated: false });
  expect(queue.items).toHaveLength(0);
  expect(dragOffset(queue)).toStrictEqual([0, 0]);
  expect(engine.scene.elements.card.worldMatrix.slice(4)).toStrictEqual([3, 3]);
});

test('the UI queue retains at most eight finalized gestures and skips an empty move', () => {
  const guard = prepare().captureTransform('card');
  const unchanged = finishDrag(startDrag(emptyDragQueue, guard), false);
  expect(nextDragCommand(unchanged)).toBeNull();
  let queue = unchanged;
  for (let i = 0; i < 8; i += 1) queue = finishDrag(updateDrag(startDrag(queue, guard), [1, 0]), false);
  expect(startDrag(queue, guard)).toBe(queue);
  expect(dragOffset(queue)).toStrictEqual([8, 0]);
  expect(nextDragCommand(queue)?.sequence).toBe(1);
});
