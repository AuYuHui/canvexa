import { expect, test } from 'vitest';
import { CanvasEngine, hitTest } from '@canvexa/core';

const asset = { id: 'photo', contentId: 'photo-v1', version: 1, uri: 'asset:original', thumbnailUri: 'asset:smaller' };

test('image fills, crops and thumbnail metadata round-trip through the public document', () => {
  const engine = new CanvasEngine('fill');
  const props = { width: 100, height: 100, cornerRadii: 26,
    imageFill: { assetId: 'photo', fit: 'cover', crop: [0.25, 0, 0.5, 1], placeholder: '#537177' } };
  engine.transaction('Fill shape', (tx) => {
    tx.putAsset(asset);
    tx.create({ id: 'rounded', type: 'rect', props });
    tx.create({ id: 'img', type: 'image', transform: { matrix: [1, 0, 0, 1, 200, 0] },
      props: { width: 100, height: 100, assetId: 'photo', fit: 'contain' } });
  });
  const draw = engine.scene.elements.rounded.draw;
  expect(draw[0].imageFill).toStrictEqual(props.imageFill);
  expect(engine.scene.imageAssetIds).toStrictEqual(['photo']);
  expect(hitTest(engine.scene, [50, 50])).toBe('rounded');
  expect(hitTest(engine.scene, [1, 1])).toBeNull();
  expect(hitTest(engine.scene, [201, 1])).toBe('img');
  engine.replaceDocument(engine.save());
  expect(engine.document.assets.photo).toStrictEqual(asset);
  expect(engine.scene.elements.rounded.draw).toStrictEqual(draw);
});

test('deleting a referenced asset or using an invalid crop cannot partially publish', () => {
  const engine = new CanvasEngine('image');
  engine.transaction('Image', (tx) => {
    tx.putAsset(asset);
    tx.create({ id: 'a', type: 'ellipse', props: { width: 150, height: 100, imageFill: { assetId: 'photo' } } });
  });
  const before = engine.scene;
  expect(() => engine.transaction('Remove in-use asset', (tx) => tx.removeAsset('photo'))).toThrow(/Missing draw asset/);
  expect(() => engine.transaction('Replace crop', (tx) => tx.setProps('a', { width: 150, height: 100,
    imageFill: { assetId: 'photo', crop: [0.25, 0, 1, 1] } }))).toThrow(/Image crop/);
  expect(engine.scene).toBe(before);
  engine.transaction('Remove references', (tx) => { tx.remove('a'); tx.removeAsset('photo'); });
  expect(engine.scene.imageAssetIds).toBeUndefined();
  engine.undo();
  expect(engine.document.assets.photo).toStrictEqual(asset);
  expect(engine.scene.imageAssetIds).toStrictEqual(['photo']);
});
