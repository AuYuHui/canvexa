import { CanvasEngine, canvasInspectorCommand } from '@canvexa/core';
import { inspectorCard } from '@canvexa/example-card/inspector';

export function createInspectorEngine(): CanvasEngine {
  const engine = new CanvasEngine('custom-inspector');
  engine.registerCommand(canvasInspectorCommand);
  engine.register(inspectorCard);
  engine.transaction('Create Inspector cards', (tx) => {
    tx.create({ id: 'source', type: inspectorCard.type, transform: { matrix: [1, 0, 0, 1, 70, 84] } });
    tx.create({ id: 'target', type: 'rect', transform: { matrix: [1, 0, 0, 1, 415, 94] },
      props: { width: 122, height: 76, fill: '#335571' } });
    tx.create({ id: 'wire', type: 'connector', props: {
      source: { elementId: 'source', portId: 'out' }, target: { point: [415, 130] }, route: 'straight',
    } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
