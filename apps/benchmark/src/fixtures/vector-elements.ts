import { CanvasEngine } from '@canvexa/core';

export function createVectorElementsEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-vector');
  engine.transaction('Seed vector elements', (tx) => {
    tx.create({ id: 'source', type: 'star', transform: { matrix: [1, 0, 0, 1, 74, 70] },
      props: { width: 146, height: 144, tips: 5, innerRatio: 0.49, fill: '#9d8cff' } });
    tx.create({ id: 'arrow', type: 'arrow', transform: { matrix: [1, 0, 0, 1, 340, 119] },
      props: { from: [0, 0], to: [158, 62], shaftWidth: 18, headLength: 49, headWidth: 62, fill: '#f4ad70' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
