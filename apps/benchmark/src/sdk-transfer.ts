import {
  CANVAS_PACKAGE_LIMITS, captureCanvasFragment, encodeCanvasPackage, importCanvasPackage,
  type CanvasEngine, type CanvasPackageStorage,
} from '@canvexa/core';
import { Asset } from 'expo-asset';
import { getStringAsync, setStringAsync } from 'expo-clipboard';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { Directory, File, FileMode, Paths } from 'expo-file-system';

import tileAsset from '../assets/fixture-tile.png';

const vaultLimit = 64 * 1024 * 1024;
const vaultFiles = 512;
const blobName = /^[a-f0-9]{64}\.bin$/;
const archiveName = /^board-\d{8}\.canvexa$/;
let importing = false;

function vault() { return new Directory(Paths.document, 'canvexa-resource-vault'); }

function packagedFile(uri: string): File | undefined {
  const folder = vault();
  const prefix = folder.uri.endsWith('/') ? folder.uri : folder.uri + '/';
  if (!uri.startsWith(prefix)) return undefined;
  const name = uri.slice(prefix.length);
  return blobName.test(name) ? new File(folder, name) : undefined;
}

async function readFile(file: File, max: number): Promise<string> {
  if (!file.exists || file.size <= 0 || file.size > max) throw new Error('Resource file is unavailable or too large');
  return file.base64();
}

export function packagedImageSource(uri: string, maximumBytes: number) {
  const file = packagedFile(uri);
  if (!file) return undefined;
  const size = file.size;
  if (!file.exists || size <= 0 || size > maximumBytes) throw new Error('Resource file is unavailable or too large');
  return { size, async read() {
    const handle = file.open(FileMode.ReadOnly);
    try {
      if (handle.size !== size) throw new Error('Resource file changed during admission');
      const bytes = await handle.readBytes(size);
      if (bytes.byteLength !== size) throw new Error('Resource file changed during read');
      return bytes;
    } finally {
      handle.close();
    }
  } };
}

const storage: CanvasPackageStorage = {
  digest: (base64) => digestStringAsync(CryptoDigestAlgorithm.SHA256, base64),
  async read(asset, variant, max) {
    const uri = variant === 'original' ? asset.uri : asset.thumbnailUri;
    if (uri === 'asset:fixture-tile') {
      const bundled = await Asset.fromModule(tileAsset).downloadAsync();
      let local = bundled.localUri;
      if (local && (!local.startsWith('file://') || local.startsWith('file:///android_res/'))) {
        // Metro can represent Android's bundled drawable by name. Resolve its bytes to a cache file.
        local = (await Asset.fromURI(bundled.uri).downloadAsync()).localUri;
      }
      if (local?.startsWith('file://') && !local.startsWith('file:///android_res/')) return readFile(new File(local), max);
    }
    const file = uri && packagedFile(uri);
    if (!file) throw new Error('Asset source is outside the local package fixture');
    return readFile(file, max);
  },
  async stage(blobs) {
    if (importing) throw new Error('A package import is already staging resources');
    importing = true;
    const folder = vault();
    const created: File[] = [];
    const discard = async () => {
      try { for (const file of created) if (file.exists) file.delete(); }
      finally { importing = false; }
    };
    try {
      folder.create({ idempotent: true, intermediates: true });
      const present = folder.list().filter((entry): entry is File => entry instanceof File && blobName.test(entry.name));
      let size = present.reduce((total, file) => total + file.size, 0);
      let count = present.length;
      const uris: Record<string, string> = Object.create(null);
      for (const blob of blobs) {
        const file = new File(folder, blob.digest + '.bin');
        if (file.exists) {
          if (await readFile(file, blob.byteLength) !== blob.base64) throw new Error('Cached package resource does not match');
        } else {
          size += blob.byteLength;
          if (size > vaultLimit || ++count > vaultFiles) throw new Error('Package resource vault is full');
          const temporary = new File(folder, 'pending-resource');
          if (!temporary.exists) temporary.create();
          await temporary.write(blob.base64, { encoding: 'base64' });
          if (temporary.size !== blob.byteLength) throw new Error('Package resource write did not finish');
          temporary.rename(file.name);
          created.push(file);
        }
        uris[blob.digest] = file.uri;
      }
      return { uris: Object.freeze(uris), keep: () => { importing = false; }, discard };
    } catch (error) {
      await discard();
      throw error;
    }
  },
};

export type TransferAction = 'copy-transfer' | 'paste-transfer' | 'save-transfer' | 'open-transfer';

function archives(folder: Directory) {
  return folder.list().filter((entry): entry is File => entry instanceof File && archiveName.test(entry.name))
    .sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name));
}

export async function runTransfer(engine: CanvasEngine, action: TransferAction) {
  const expected = engine.captureDocument();
  if (action === 'copy-transfer') {
    const selection = captureCanvasFragment(engine, ['cards', 'image']);
    const data = await encodeCanvasPackage(selection, storage, { clipboard: true });
    if (!await setStringAsync(data, { android: { isSensitive: true }, ios: { localOnly: true } })) throw new Error('Clipboard write failed');
    return { status: 'Copied sample · ' + data.length + ' characters' };
  }
  if (action === 'paste-transfer') {
    const result = await importCanvasPackage(engine, await getStringAsync(), storage, { clipboard: true, expected });
    return { status: 'Pasted sample', select: result.kind === 'selection' ? result.roots : [] };
  }
  const folder = new Directory(Paths.document, 'canvexa-transfer-files');
  folder.create({ idempotent: true, intermediates: true });
  const existing = archives(folder);
  if (action === 'open-transfer') {
    const file = existing.at(-1);
    if (!file || file.size > CANVAS_PACKAGE_LIMITS.characters * 4) throw new Error('No saved package within the file budget');
    const result = await importCanvasPackage(engine, await file.text(), storage, { expected });
    return { status: 'Opened offline package', select: result.kind === 'selection' ? result.roots : [] };
  }
  const data = await encodeCanvasPackage(captureCanvasFragment(engine), storage);
  const number = Number(existing.at(-1)?.name.slice(6, 14) ?? '0') + 1;
  if (number > 99_999_999) throw new Error('Package slot sequence is full');
  const name = 'board-' + String(number).padStart(8, '0') + '.canvexa';
  const temporary = new File(folder, 'pending-package');
  if (!temporary.exists) temporary.create();
  await temporary.write(data);
  temporary.rename(name);
  for (const file of existing) file.delete();
  return { status: 'Saved package · ' + data.length + ' characters' };
}
