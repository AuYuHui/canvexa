import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

export const B05_ELEMENT_COUNT = 1_000;
export const B05_CARD_COUNT = 20;
export const B05_EDGE_COUNT = 15;
const columns = 4;

function cardId(index: number): string {
  if (index === 0) return 'source';
  if (index === 1) return 'target';
  return 'card-' + String(index + 1).padStart(2, '0');
}

export function createB05Engine(): CanvasEngine {
  const engine = new CanvasEngine('b05-native');
  engine.register(exampleCard);
  engine.transaction('Seed B05 native handoff workload', (tx) => {
    for (let index = 0; index < B05_CARD_COUNT; index += 1) {
      const column = index % columns;
      const x = 20 + column * 154;
      const y = 20 + Math.floor(index / columns) * 104;
      tx.create({ id: cardId(index), type: exampleCard.type, transform: { matrix: [1, 0, 0, 1, x, y] },
        props: { label: 'Card ' + String(index + 1).padStart(2, '0'), allowOutput: column < columns - 1 } });
      if (column > 0) tx.connect('edge-' + index, { elementId: cardId(index - 1), portId: 'out' },
        { elementId: cardId(index), portId: 'in' }, '0-edge-' + index, { style: { width: 1, color: '#6588af' } });
    }
    const offscreen = B05_ELEMENT_COUNT - B05_CARD_COUNT - B05_EDGE_COUNT;
    for (let index = 0; index < offscreen; index += 1) {
      const x = 900 + 52 * (index % 100);
      const y = 16 + 39 * Math.floor(index / 100);
      tx.create({ id: 'rect-' + index, type: 'rect', transform: { matrix: [1, 0, 0, 1, x, y] },
        props: { width: 36, height: 24, fill: '#315763' } });
    }
  });
  return engine;
}
