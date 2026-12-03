import { expect, test } from 'vitest';
import { CanvasEngine, CanvasExporter, captureCanvasFragment, getCanvasVideoTarget } from '../dist/index.js';

function createVideoCanvas() {
  const engine = new CanvasEngine('video-test');
  engine.transaction('Create video', (tx) => {
    tx.putAsset({ id: 'motion', uri: 'file:///clip.mp4', contentId: 'clip-1', version: 1 });
    tx.putAsset({ id: 'poster', uri: 'file:///poster.jpg', contentId: 'poster-1', version: 1 });
    tx.create({ id: 'frame', type: 'frame', props: { width: 200, height: 140 } });
    tx.create({ id: 'clip', parentId: 'frame', type: 'video',
      props: { width: 160, height: 90, assetId: 'motion', posterAssetId: 'poster' } });
  });
  return engine;
}

test('video playback follows the document identity, element generation and source', () => {
  const engine = createVideoCanvas();
  const target = () => getCanvasVideoTarget(engine, 'clip');
  const opened = target();
  expect(opened.asset.uri).toBe('file:///clip.mp4');
  engine.transaction('Move video', (tx) => tx.setTransform('clip', { matrix: [1, 0, 0, 1, 6, 7] }));
  expect(target().key).toBe(opened.key);
  engine.transaction('Hide video', (tx) => tx.setCollapsed('frame', true));
  expect(target()).toBeNull();
  engine.undo();
  const shownAgain = target();
  expect(shownAgain.key).not.toBe(opened.key);
  engine.transaction('Replace actual bytes', (tx) => tx.putAsset({ id: 'motion', uri: 'file:///clip-two.mp4', contentId: 'clip-2', version: 2 }));
  const replaced = target();
  expect(replaced.key).not.toBe(shownAgain.key);
  engine.transaction('Remove video', (tx) => tx.remove('clip'));
  expect(target()).toBeNull();
  engine.undo();
  expect(target().key).not.toBe(replaced.key);
  const restored = target();
  engine.replaceDocument(engine.save());
  expect(target().asset).toEqual(restored.asset);
  expect(target().key).not.toBe(restored.key);
});

test('copy preserves both video and poster, while raster export captures the poster', () => {
  const engine = createVideoCanvas();
  expect(engine.scene.imageAssetIds).toEqual(['poster']);
  const fragment = captureCanvasFragment(engine, ['clip']);
  expect(Object.keys(fragment.document.assets).sort()).toEqual(['motion', 'poster']);
  const destination = new CanvasEngine('destination');
  const copied = destination.pasteDocument(JSON.stringify(fragment.document), fragment.roots);
  expect(getCanvasVideoTarget(destination, copied.ids.clip)?.asset?.uri).toBe('file:///clip.mp4');

  const exporter = new CanvasExporter({ id: 'raster', fonts: [], render: async () => ({ bytes: new Uint8Array(1) }) });
  const captured = exporter.capture(engine, { target: { elementIds: ['clip'] }, format: 'png' });
  expect(captured.assets.map(({ id }) => id)).toEqual(['poster']);
  expect(captured.scene.elements.clip.draw).toMatchObject([{ kind: 'image', assetId: 'poster' }]);
});

test('video source references are validated atomically and an omitted poster keeps a stable placeholder', () => {
  const engine = createVideoCanvas();
  const previous = engine.document;
  expect(() => engine.transaction('Invalid source', (tx) => tx.removeAsset('motion'))).toThrow('Missing media asset motion');
  expect(engine.document).toBe(previous);
  engine.transaction('Omit poster', (tx) => tx.setProps('clip', { assetId: 'motion', width: 160, height: 90, label: 'Clip' }));
  expect(engine.scene.elements.clip.draw).toEqual([{ kind: 'rect', rect: [0, 0, 160, 90], fill: '#233247' }]);
});
