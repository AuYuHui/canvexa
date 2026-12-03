import { expect, test } from 'vitest';
import { CanvasEngine, CanvasExporter, captureCanvasFragment } from '../dist/index.js';

test('animated image copies its source and poster but static export captures the poster', () => {
  const engine = new CanvasEngine('animation');
  engine.transaction('Create animation', (tx) => {
    tx.putAsset({ id: 'frames', contentId: 'gif', uri: 'file:///loop.gif', version: 1 });
    tx.putAsset({ id: 'poster', contentId: 'poster', uri: 'file:///poster.png', version: 1 });
    tx.create({ id: 'animated', type: 'animated-image', props: { width: 120, height: 90,
      assetId: 'frames', posterAssetId: 'poster', opacity: 0.75, fit: 'cover' } });
  });
  const element = engine.scene.elements.animated;
  expect(element.media).toEqual({ kind: 'animated-image', assetId: 'frames' });
  expect(element.draw[0]).toEqual({ kind: 'image', assetId: 'poster', rect: [0, 0, 120, 90], fit: 'cover' });
  expect(element.effectiveOpacity).toBe(0.75);
  const fragment = captureCanvasFragment(engine, ['animated']);
  expect(Object.keys(fragment.document.assets).sort()).toEqual(['frames', 'poster']);
  const destination = new CanvasEngine('animated-copy');
  const copy = destination.pasteDocument(JSON.stringify(fragment.document), fragment.roots);
  expect(destination.scene.elements[copy.ids.animated].media).toEqual(element.media);
  const exporter = new CanvasExporter({ id: 'raster', fonts: [], render: async () => ({ bytes: new Uint8Array(1) }) });
  expect(exporter.capture(engine, { target: { elementIds: ['animated'] }, format: 'png' }).assets.map(({ id }) => id)).toEqual(['poster']);
});

test('no authored poster uses the source for static drawing and the source stays required', () => {
  const engine = new CanvasEngine('animation');
  engine.transaction('Create animation', (tx) => {
    tx.putAsset({ id: 'frames', contentId: 'webp', uri: 'file:///animated.webp', version: 1 });
    tx.create({ id: 'animated', type: 'animated-image', props: { width: 120, height: 90, assetId: 'frames' } });
  });
  expect(engine.scene.imageAssetIds).toEqual(['frames']);
  expect(() => engine.transaction('Remove live asset', (tx) => tx.removeAsset('frames'))).toThrow('Missing media asset frames');
  expect(engine.scene.elements.animated.draw[0].assetId).toBe('frames');
});
