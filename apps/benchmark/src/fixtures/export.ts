import { CanvasEngine } from '@canvexa/core';

export function createExportEngine(): CanvasEngine {
  const engine = new CanvasEngine('p0-export');
  engine.transaction('Seed export fixture', (tx) => {
    tx.putAsset({ id: 'photo', version: 1, contentId: 'export-photo-a', uri: 'asset:export-fixture-photo',
      thumbnailUri: 'asset:replacement-photo' });
    tx.putAsset({ id: 'broken', version: 1, contentId: 'export-damaged', uri: 'asset:damaged-photo' });
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 72, 80] },
      props: { width: 304, height: 246, fill: '#304965' } });
    tx.create({ id: 'source', type: 'rect', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 76, 56] },
      props: { width: 246, height: 148, cornerRadii: [20, 0, 28, 8], stroke: { color: '#e3eeff', width: 4 },
        imageFill: { assetId: 'photo', fit: 'cover', placeholder: '#608379' } } });
    tx.create({ id: 'title', type: 'text', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 24, 21] },
      props: { width: 258, height: 27, label: 'Frozen scene', size: 22, color: '#e3eeff' } });
    tx.create({ id: 'target', type: 'ellipse', transform: { matrix: [1, 0, 0, 1, 431, 154] },
      props: { width: 106, height: 78, fill: '#f3ab78' } });
    tx.connect('wire', { point: [376, 189] }, { point: [431, 192] }, '0-wire', { route: 'bezier' });
    tx.create({ id: 'broken', type: 'image', transform: { matrix: [1, 0, 0, 1, 72, 481] },
      props: { width: 160, height: 61, assetId: 'broken', placeholder: '#695671' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
