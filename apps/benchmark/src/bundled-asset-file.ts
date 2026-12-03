import { Asset } from 'expo-asset';

function isFileUri(uri: string | null): uri is string {
  return !!uri?.startsWith('file://') && !uri.startsWith('file:///android_res/');
}

export async function loadBundledAssetFile(moduleId: number) {
  const asset = await Asset.fromModule(moduleId).downloadAsync();
  let uri = asset.localUri;
  if (uri && !isFileUri(uri)) {
    // Android's drawable name is accepted by image views but needs extraction for byte reads.
    uri = (await Asset.fromURI(asset.uri).downloadAsync()).localUri;
  }
  return isFileUri(uri) ? { uri, hash: asset.hash } : null;
}
