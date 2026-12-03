import { CanvasEngine } from '@canvexa/core';

export function createImageCropEngine(): CanvasEngine {
  const engine = new CanvasEngine('image-crop');
  engine.transaction('Seed image crop fixture', (tx) => {
    tx.putAsset({ id: 'photo', version: 1, contentId: 'crop-fixture-photo', uri: 'asset:replacement-photo' });
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 60, 58] },
      props: { width: 242, height: 211, fill: '#304965' } });
    tx.create({ id: 'source', type: 'image', parentId: 'frame', transform: { matrix: [1, 0.12, 0, 1, 36, 46] }, props: {
      width: 220, height: 148, assetId: 'photo', fit: 'contain', crop: [0.12, 0.14, 0.72, 0.72], placeholder: '#465b78',
    } });
    tx.create({ id: 'filled', type: 'rect', transform: { matrix: [1, 0, 0, 1, 365, 263] }, props: {
      width: 205, height: 172, cornerRadii: [24, 35, 12, 0], stroke: { color: '#b1c5de', width: 4 },
      imageFill: { assetId: 'photo', fit: 'cover', placeholder: '#557184' },
    } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
