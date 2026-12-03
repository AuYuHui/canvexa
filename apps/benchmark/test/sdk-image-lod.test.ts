import { expect, test } from 'vitest';
import { CanvasEngine } from '@canvexa/core';
import { imageRequests, originalImageKey } from '@canvexa/react-native/interaction';
import { advanceImageLod, chooseOriginals, IMAGE_LOD_DWELL_MS, MAX_ORIGINAL_IMAGES } from '../src/sdk-image-lod';

test('LOD waits at both thresholds and retains the original across the hysteresis band', () => {
  let state = advanceImageLod({}, { photo: 1.2 }, 0);
  expect(chooseOriginals(state, [])).toStrictEqual([]);
  state = advanceImageLod(state, { photo: 1.2 }, IMAGE_LOD_DWELL_MS - 1);
  expect(chooseOriginals(state, [])).toStrictEqual([]);
  state = advanceImageLod(state, { photo: 1.2 }, IMAGE_LOD_DWELL_MS);
  expect(chooseOriginals(state, [])).toStrictEqual(['photo']);
  for (const [step, ratio] of [0.9, 1.03, 0.85, 1.07].entries()) {
    state = advanceImageLod(state, { photo: ratio }, 500 + 350 * step);
    expect(chooseOriginals(state, ['photo'])).toStrictEqual(['photo']);
  }
  state = advanceImageLod(state, { photo: 0.6 }, 2_000);
  state = advanceImageLod(state, { photo: 0.92 }, 2_100);
  state = advanceImageLod(state, {}, 2_200);
  state = advanceImageLod(state, {}, 2_200 + IMAGE_LOD_DWELL_MS - 1);
  expect(chooseOriginals(state, ['photo'])).toStrictEqual(['photo']);
  expect(chooseOriginals(advanceImageLod(state, {}, 2_200 + IMAGE_LOD_DWELL_MS), ['photo'])).toStrictEqual([]);
});

test('original requests keep previous slots and never displace base requests from the resource count', () => {
  const images = Object.fromEntries(Array.from({ length: 40 }, (_, n) => ['photo-' + n, { original: true }]));
  const capped = chooseOriginals(images, ['photo-36', 'photo-37']);
  expect(capped).toHaveLength(MAX_ORIGINAL_IMAGES);
  expect(capped.slice(0, 2)).toStrictEqual(['photo-36', 'photo-37']);

  const engine = new CanvasEngine('lod-test');
  engine.transaction('Seed', (tx) => {
    for (let i = 0; i < 120; i += 1) {
      const id = 'asset-' + i;
      tx.putAsset({ id, contentId: id, version: 1, uri: 'asset:' + id, thumbnailUri: 'thumb:' + id });
      tx.create({ id, type: 'image', props: { width: 30, height: 30, assetId: id } });
    }
  });
  const base = imageRequests(engine.scene, engine.document);
  const desired = base.map(({ key }) => key);
  const result = imageRequests(engine.scene, engine.document, ['obsolete-scene', desired[0], ...desired]);
  expect(result).toHaveLength(128);
  expect(result.slice(0, 120)).toStrictEqual(base);
  expect(result[120]).toMatchObject({ key: originalImageKey(base[0].key), asset: { thumbnailUri: undefined } });
  engine.replaceDocument(engine.save());
  expect(imageRequests(engine.scene, engine.document, desired)).toHaveLength(120);
});
