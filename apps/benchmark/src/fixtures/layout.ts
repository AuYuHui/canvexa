import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

export const layoutFrameSmall = { width: 320, height: 232 };
export const layoutFrameLarge = { width: 384, height: 288 };

export function createLayoutEngine(): CanvasEngine {
  const engine = new CanvasEngine('p0-layout');
  engine.register(exampleCard);
  engine.transaction('Seed layout constraints', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 64, 80] },
      props: { ...layoutFrameSmall, fill: '#304965' } });
    tx.create({ id: 'source', type: exampleCard.type, parentId: 'frame',
      layout: { x: { anchor: 'end', offset: -22 }, y: { anchor: 'center' } }, props: { label: 'Anchored', allowOutput: true } });
    tx.create({ id: 'absolute', type: 'rect', parentId: 'frame',
      layout: { x: { anchor: 'absolute', offset: 24 }, y: { anchor: 'absolute', offset: 22 } },
      props: { width: 70, height: 42, fill: '#f3ab78' } });
    tx.create({ id: 'lower', type: 'rect', parentId: 'frame',
      layout: { x: { anchor: 'start', offset: 20 }, y: { anchor: 'end', offset: -16 } },
      props: { width: 66, height: 32, fill: '#76c8a2' } });
    tx.create({ id: 'target', type: exampleCard.type, transform: { matrix: [1, 0, 0, 1, 456, 401] },
      props: { label: 'Receiver', allowOutput: false } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire',
      { route: 'bezier', label: 'Depends on' });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
