import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

export function createGroupEditEngine(): CanvasEngine {
  const engine = new CanvasEngine('group-editing');
  engine.register(exampleCard);
  engine.transaction('Seed nested editing groups', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 52, 48] },
      props: { width: 336, height: 284, fill: '#304965' } });
    tx.create({ id: 'assembly', type: 'group', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 28, 24] } });
    tx.create({ id: 'source', type: 'rect', parentId: 'assembly', transform: { matrix: [1, 0, 0, 1, 32, 32] },
      props: { width: 120, height: 64, fill: '#f3ab78' } });
    tx.create({ id: 'companion', type: 'rect', parentId: 'assembly', transform: { matrix: [1, 0, 0, 1, 32, 152] },
      props: { width: 92, height: 52, fill: '#76c8a2' } });
    tx.create({ id: 'detail', type: 'group', parentId: 'assembly', transform: { matrix: [1, 0.15, 0, 1, 174, 99] } });
    tx.create({ id: 'card', type: exampleCard.type, parentId: 'detail', transform: { matrix: [1, 0, 0, 1, 14, 18] },
      props: { label: 'Detail card', allowOutput: true } });
    tx.create({ id: 'clip-tile', type: 'rect', parentId: 'detail', transform: { matrix: [1, 0, 0, 1, 70, 100] },
      props: { width: 100, height: 55, fill: '#91a7ff' } });
    tx.create({ id: 'external', type: 'ellipse', transform: { matrix: [1, 0, 0, 1, 420, 320] },
      props: { width: 130, height: 78, fill: '#6bacb8' } });
    tx.create({ id: 'occluder', type: 'rect', order: 'zz-foreground', transform: { matrix: [1, 0, 0, 1, 198, 128] },
      props: { width: 42, height: 44, fill: '#f07e98' } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [477, 360] }, 'z-wire',
      { style: { color: '#f6e27f', width: 5, arrowheads: 'target' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
