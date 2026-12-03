import { CanvasEngine } from '@canvexa/core';

export const B03_ELEMENT_COUNT = 10_000;
export const B03_IMAGE_COUNT = 100;
export const B03_EDGE_COUNT = 90;
export const B03_IMAGE_WIDTH = 50;
export const B03_THUMBNAIL_WIDTH = 256;
const colors = ['#294360', '#315763', '#423e63'];

export function createB03Engine(): CanvasEngine {
  const engine = new CanvasEngine('b03-image');
  engine.transaction('Seed B03 image workload', (tx) => {
    for (let index = 0; index < B03_IMAGE_COUNT; index += 1) {
      const column = index % 10;
      const row = Math.floor(index / 10);
      const x = 16 + 62 * column;
      const y = 13 + 54 * row;
      const suffix = index.toString().padStart(2, '0');
      const assetId = 'photo-' + suffix;
      tx.putAsset({ id: assetId, contentId: 'b03-jpeg-' + suffix,
        uri: 'asset:b03-original/' + suffix, thumbnailUri: 'asset:b03/' + suffix, version: 1 });
      tx.create({ id: 'image-' + suffix, type: 'image', transform: { matrix: [1, 0, 0, 1, x, y] },
        props: { assetId, width: B03_IMAGE_WIDTH, height: 28.125, fit: 'cover', placeholder: '#405369' } });
      tx.create({ id: 'label-' + suffix, type: 'text', transform: { matrix: [1, 0, 0, 1, x, y + 29] },
        props: { width: 50, height: 12, label: 'Photo ' + suffix, color: '#b4c4d5', size: 8 } });
      if (column < 9) tx.connect('edge-' + suffix, { point: [x + 50, y + 14] }, { point: [x + 62, y + 14] },
        '0-edge-' + suffix, { style: { width: 1, color: '#6588af' } });
    }
    const offscreen = B03_ELEMENT_COUNT - 2 * B03_IMAGE_COUNT - B03_EDGE_COUNT;
    for (let index = 0; index < offscreen; index += 1) {
      const x = 900 + 58 * (index % 100);
      const y = 16 + 39 * Math.floor(index / 100);
      tx.create({ id: 'rect-' + index, type: 'rect', transform: { matrix: [1, 0, 0, 1, x, y] },
        props: { width: 44, height: 28, fill: colors[index % colors.length] } });
    }
  });
  return engine;
}
