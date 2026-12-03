import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

export function createContainerEngine(): CanvasEngine {
  const engine = new CanvasEngine('containers');
  engine.register(exampleCard);
  engine.transaction('Seed frame and box', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 72, 48] },
      props: { width: 212, height: 188, fill: '#304965' } });
    tx.create({ id: 'source', type: 'rect', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 148, 48] },
      props: { width: 120, height: 86, fill: '#f3ab78' } });
    tx.create({ id: 'nested', type: 'box', parentId: 'frame', transform: { matrix: [1, 0.25, 0, 1, 26, 102] },
      props: { width: 116, height: 67, fill: '#3e6269', clipsChildren: true } });
    tx.create({ id: 'ellipse', type: 'ellipse', parentId: 'nested', transform: { matrix: [1, 0, 0, 1, 46, -14] },
      props: { width: 112, height: 114, fill: '#f07e98' } });
    tx.create({ id: 'box', type: 'box', transform: { matrix: [1, 0, 0, 1, 362, 98] },
      props: { width: 170, height: 126, fill: '#52617c' } });
    tx.create({ id: 'overflow', type: 'rect', parentId: 'box', transform: { matrix: [1, 0, 0, 1, 100, 40] },
      props: { width: 140, height: 70, fill: '#76c8a2' } });
    tx.create({ id: 'editor-frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 74, 340] },
      props: { width: 104, height: 94, fill: '#304965' } });
    tx.create({ id: 'card', type: exampleCard.type, parentId: 'editor-frame', transform: { matrix: [1, 0, 0, 1, 12, 12] },
      props: { label: 'Clipped card', allowOutput: true } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [472, 378] }, undefined,
      { label: 'Linked outside the frame' });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
