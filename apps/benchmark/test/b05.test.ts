import { expect, test } from 'vitest';
import { createB05Engine } from '../src/fixtures/b05';

test('B05 fixes 20 directly editable cards and their routes inside a 1,000-element document', () => {
  const engine = createB05Engine();
  const elements = Object.values(engine.scene.elements);
  const cards = elements.filter(({ textEditable }) => textEditable);
  const connections = elements.filter(({ connection }) => connection);

  expect(elements).toHaveLength(1_000);
  expect(cards).toHaveLength(20);
  expect(connections).toHaveLength(15);
  expect(connections.every(({ connection }) => connection?.anchors?.length === 2)).toBe(true);
  expect(cards.every(({ worldBounds, visualHits }) => {
    if (!worldBounds) return false;
    const [x, y, width, height] = worldBounds;
    return x >= 0 && y >= 0 && x + width <= 640 && y + height <= 560 && visualHits?.some(({ action }) => action === 'edit');
  })).toBe(true);
  expect(engine.getConnections('source', 'out')).toEqual(['edge-1']);
  expect(engine.beginTextEdit('target').snapshot.draft).toBe('Card 02');
});
