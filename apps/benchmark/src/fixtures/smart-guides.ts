import { CanvasEngine } from '@canvexa/core';

export function createSmartGuideEngine(): CanvasEngine {
  const engine = new CanvasEngine('smart-guides');
  engine.transaction('Seed arrangement and guide targets', (tx) => {
    const create = (id: string, x: number, y: number, width: number, height: number, fill: string) => {
      tx.create({ id, type: 'rect', transform: { matrix: [1, 0, 0, 1, x, y] }, props: { width, height, fill } });
    };
    create('source', 80, 56, 52, 60, '#f4ac75');
    create('middle', 207, 98, 86, 46, '#64c5be');
    create('right', 509, 76, 60, 70, '#a791eb');
    create('gap-left', 90, 298, 58, 92, '#446586');
    create('gap-right', 454, 294, 70, 108, '#446586');
    create('gap', 225, 323, 62, 50, '#ec9d65');
    create('center-reference', 400, 481, 120, 54, '#446586');
    create('center', 326, 416, 64, 49, '#66c8bb');
  });
  engine.replaceDocument(engine.save());
  return engine;
}
