import { CanvasEngine } from '@canvexa/core';

export function createImageEngine(): CanvasEngine {
  const engine = new CanvasEngine('image-resources');
  engine.transaction('Seed image fills', (tx) => {
    tx.putAsset({ id: 'photo', version: 1, contentId: 'sample-photo-a', uri: 'asset:unavailable-full-photo', thumbnailUri: 'asset:late-thumbnail' });
    tx.putAsset({ id: 'broken', version: 1, contentId: 'sample-damaged', uri: 'asset:damaged-photo' });
    tx.create({ id: 'source', type: 'rect', transform: { matrix: [1, 0, 0, 1, 55, 62] }, props: {
      width: 238, height: 165, cornerRadii: [37, 0, 32, 8], stroke: { color: '#b1c5de', width: 4 },
      imageFill: { assetId: 'photo', fit: 'cover', crop: [0.1, 0.12, 0.78, 0.7], placeholder: '#557184' },
    } });
    tx.create({ id: 'contained', type: 'image', transform: { matrix: [1, 0, 0, 1, 350, 62] }, props: {
      assetId: 'photo', width: 215, height: 165, fit: 'contain', placeholder: '#465b78',
    } });
    tx.create({ id: 'broken', type: 'image', transform: { matrix: [1, 0, 0, 1, 55, 321] }, props: {
      assetId: 'broken', width: 238, height: 160, fit: 'cover', placeholder: '#695671',
    } });
    tx.create({ id: 'windows', type: 'path', transform: { matrix: [1, 0, 0, 1, 350, 321] }, props: {
      fillRule: 'evenodd', imageFill: { assetId: 'photo', fit: 'cover', placeholder: '#40636a' }, contours: [
        { from: [0, 0], segments: [{ kind: 'line', to: [215, 0] }, { kind: 'line', to: [215, 160] },
          { kind: 'line', to: [0, 160] }], closed: true },
        { from: [45, 37], segments: [{ kind: 'line', to: [159, 37] }, { kind: 'line', to: [159, 105] },
          { kind: 'line', to: [45, 105] }], closed: true },
      ],
    } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
