import { Asset } from 'expo-asset';
import { beforeEach, expect, test, vi } from 'vitest';
import { loadBundledAssetFile } from '../src/bundled-asset-file';

vi.mock('expo-asset', () => ({ Asset: { fromModule: vi.fn(), fromURI: vi.fn() } }));
beforeEach(() => vi.resetAllMocks());

test.each(['assets_media_canvasloop', 'file:///android_res/drawable/animation.gif'])(
  'materializes the Android drawable %s and keeps the bundled identity', async (uri) => {
    const localUri = 'file:///cache/canvas-loop.gif';
    vi.mocked(Asset.fromModule).mockReturnValue({
      downloadAsync: async () => ({ uri, localUri: uri, hash: 'fixture-content' }),
    } as Asset);
    vi.mocked(Asset.fromURI).mockReturnValue({ downloadAsync: async () => ({ localUri }) } as Asset);

    await expect(loadBundledAssetFile(1)).resolves.toEqual({ uri: localUri, hash: 'fixture-content' });
    expect(Asset.fromURI).toHaveBeenCalledExactlyOnceWith(uri);
  },
);

test('uses an already materialized file directly', async () => {
  const localUri = 'file:///cache/canvas-repeat.webp';
  vi.mocked(Asset.fromModule).mockReturnValue({
    downloadAsync: async () => ({ localUri, hash: 'fixture-content' }),
  } as Asset);

  await expect(loadBundledAssetFile(1)).resolves.toEqual({ uri: localUri, hash: 'fixture-content' });
  expect(Asset.fromURI).not.toHaveBeenCalled();
});
