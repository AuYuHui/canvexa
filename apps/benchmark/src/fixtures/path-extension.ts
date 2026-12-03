import { CanvasEngine } from '@canvexa/core';
import { ribbon } from '@canvexa/example-card/path-controls';

export function createPathExtensionEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-custom-controls');
  engine.register(ribbon);
  engine.transaction('Seed custom control points', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 74, 58] },
      props: { width: 350, height: 330, fill: '#203250' } });
    tx.create({ id: 'source', type: ribbon.type, parentId: 'frame', transform: { matrix: [0.96, 0.18, -0.18, 0.96, 96, 70] } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
