import type { CanvasFragment } from './canvas-fragment.js';
import { DOCUMENT_LIMIT, finishDocument, readDocument } from './document.js';
import type { CanvasEngine } from './engine.js';
import type { AssetRecord, CanvasDocumentSnapshot, DuplicateResult, Point } from './types.js';
import { CanvasError, check, dictionary, isObject } from './validation.js';

export const CANVAS_PACKAGE_LIMITS = Object.freeze({
  assets: 128, blobs: 128, blobBytes: 8_388_608, totalBytes: 16_777_216,
  characters: 28_311_552, clipboardCharacters: 262_144,
});

export type CanvasAssetVariant = 'original' | 'thumbnail';
export interface CanvasPackageBlob { readonly digest: string; readonly base64: string; readonly byteLength: number }

export interface CanvasPackageSource {
  /** Read only from a source authorized by the host and respect the byte limit before returning. */
  read(asset: AssetRecord, variant: CanvasAssetVariant, maximumBytes: number): Promise<string>;
  /** Lowercase SHA-256 of the ASCII canonical base64 string, without whitespace. */
  digest(base64: string): Promise<string>;
}

export interface CanvasResourceLease {
  readonly uris: Readonly<Record<string, string>>;
  /** Adopt already readable resources after the author transaction succeeds. */
  keep(): void;
  discard(): Promise<void>;
}

export interface CanvasPackageStorage extends CanvasPackageSource {
  /** Stage content-addressed assets without changing the active document or existing blobs. */
  stage(blobs: readonly CanvasPackageBlob[]): Promise<CanvasResourceLease>;
}

interface PackageOptions {
  readonly clipboard?: boolean;
  readonly signal?: { throwIfAborted(): void };
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const digestPattern = /^[a-f0-9]{64}$/;
const referencePattern = /^canvexa-blob:([a-f0-9]{64})$/;

function bytes(base64: string): number {
  check(typeof base64 === 'string' && base64.length > 0 && base64.length % 4 === 0
    && base64.length <= Math.ceil(CANVAS_PACKAGE_LIMITS.blobBytes / 3) * 4, 'INVALID_PACKAGE', 'Invalid or oversized package blob');
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const end = base64.length - pad;
  for (let i = 0; i < end; i++) {
    const code = base64.charCodeAt(i);
    check((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 43 || code === 47,
      'INVALID_PACKAGE', 'Package blob is not canonical base64');
  }
  if (pad) check(alphabet.indexOf(base64[end - 1]) % (pad === 1 ? 4 : 16) === 0,
    'INVALID_PACKAGE', 'Package blob has noncanonical padding');
  const length = base64.length / 4 * 3 - pad;
  check(length <= CANVAS_PACKAGE_LIMITS.blobBytes, 'PACKAGE_LIMIT', 'Package blob exceeds its byte budget');
  return length;
}

function charLimit(clipboard?: boolean) {
  return clipboard ? CANVAS_PACKAGE_LIMITS.clipboardCharacters : CANVAS_PACKAGE_LIMITS.characters;
}

function variants(asset: AssetRecord): readonly CanvasAssetVariant[] {
  return asset.thumbnailUri ? ['original', 'thumbnail'] : ['original'];
}

function reference(asset: AssetRecord, variant: CanvasAssetVariant): string {
  const uri = variant === 'original' ? asset.uri : asset.thumbnailUri;
  const digest = uri && referencePattern.exec(uri)?.[1];
  check(digest, 'INVALID_PACKAGE', 'Package asset must reference an embedded blob');
  return digest;
}

export async function encodeCanvasPackage(fragment: CanvasFragment, source: CanvasPackageSource, options: PackageOptions = {}): Promise<string> {
  const { signal, clipboard } = options;
  signal?.throwIfAborted();
  check(!clipboard || fragment.kind === 'selection', 'INVALID_CLIPBOARD', 'Clipboard needs a selection');
  const assets = Object.values(fragment.document.assets);
  check(assets.length <= CANVAS_PACKAGE_LIMITS.assets, 'PACKAGE_LIMIT', 'Too many package assets');
  const records = dictionary<AssetRecord>();
  const blobs = dictionary<string>();
  let total = 0;
  const readBlob = async (asset: AssetRecord, variant: CanvasAssetVariant) => {
    signal?.throwIfAborted();
    const maximum = clipboard ? Math.floor(charLimit(true) / 4) * 3 : CANVAS_PACKAGE_LIMITS.blobBytes;
    const base64 = await source.read(asset, variant, maximum);
    signal?.throwIfAborted();
    const byteLength = bytes(base64);
    check(byteLength <= maximum, 'PACKAGE_LIMIT', 'Clipboard resource exceeds size limit');
    const digest = await source.digest(base64);
    signal?.throwIfAborted();
    check(typeof digest === 'string' && digestPattern.test(digest), 'INVALID_PACKAGE', 'Invalid resource digest');
    if (Object.hasOwn(blobs, digest)) {
      check(blobs[digest] === base64, 'INVALID_PACKAGE', 'Digest collision in package');
    } else {
      total += byteLength;
      check(total <= CANVAS_PACKAGE_LIMITS.totalBytes && Object.keys(blobs).length < CANVAS_PACKAGE_LIMITS.blobs,
        'PACKAGE_LIMIT', 'Package exceeds the resource budget');
      if (clipboard) check(total * 4 / 3 <= charLimit(true), 'PACKAGE_LIMIT', 'Clipboard exceeds its size limit');
      blobs[digest] = base64;
    }
    return 'canvexa-blob:' + digest;
  };
  for (const asset of assets) {
    const uri = await readBlob(asset, 'original');
    const thumbnailUri = asset.thumbnailUri ? await readBlob(asset, 'thumbnail') : undefined;
    records[asset.id] = { ...asset, uri, ...(thumbnailUri ? { thumbnailUri } : {}) };
  }
  const document = { ...fragment.document, assets: records };
  check(JSON.stringify(document).length <= DOCUMENT_LIMIT, 'PACKAGE_LIMIT', 'Packaged document exceeds its size limit');
  const output = JSON.stringify({ format: 'canvexa-package', version: 1, kind: fragment.kind, roots: fragment.roots, document, blobs });
  check(output.length <= charLimit(clipboard), 'PACKAGE_LIMIT', 'Serialized package exceeds its size limit');
  return output;
}

export interface CanvasPackageImportOptions extends PackageOptions {
  readonly expected?: CanvasDocumentSnapshot;
  readonly offset?: Point;
}

export type CanvasPackageImport = { readonly kind: 'document' } | ({ readonly kind: 'selection' } & DuplicateResult);

export async function importCanvasPackage(engine: CanvasEngine, serialized: string, storage: CanvasPackageStorage,
  options: CanvasPackageImportOptions = {}): Promise<CanvasPackageImport> {
  const { expected = engine.captureDocument(), offset, clipboard, signal } = options;
  const checkTarget = () => check(engine.document === expected.document && engine.scene.stamp.documentGeneration === expected.documentGeneration,
    'PACKAGE_CONFLICT', 'Document changed during package import');
  signal?.throwIfAborted();
  checkTarget();
  check(typeof serialized === 'string' && serialized.length <= charLimit(clipboard), 'PACKAGE_LIMIT', 'Package input exceeds its size limit');
  let value: unknown;
  try { value = JSON.parse(serialized) as unknown; } catch { throw new CanvasError('INVALID_PACKAGE', 'Malformed document package'); }
  check(isObject(value) && value.format === 'canvexa-package' && value.version === 1 && isObject(value.blobs)
    && Array.isArray(value.roots) && (value.kind === 'selection' || (value.kind === 'document' && !clipboard)),
  'INVALID_PACKAGE', 'Unsupported document package');
  const { kind, roots } = value;
  const { id, revision, draft } = readDocument(JSON.stringify(value.document));
  check(kind === 'selection' ? roots.length > 0 && roots.length <= Object.keys(draft.elements).length
    && new Set(roots).size === roots.length && roots.every((key) => typeof key === 'string' && draft.elements[key]?.parentId === null)
    : roots.length === 0, 'INVALID_PACKAGE', 'Invalid package selection roots');
  const assets = Object.values(draft.assets);
  const indexed = Object.entries(value.blobs);
  check(assets.length <= CANVAS_PACKAGE_LIMITS.assets && indexed.length <= CANVAS_PACKAGE_LIMITS.blobs,
    'PACKAGE_LIMIT', 'Package exceeds the resource budget');
  const references = new Set(assets.flatMap((asset) => variants(asset).map((variant) => reference(asset, variant))));
  check(references.size === indexed.length, 'INVALID_PACKAGE', 'Package contains missing or unused resources');
  const blobs = dictionary<CanvasPackageBlob>();
  let total = 0;
  for (const [digest, encoded] of indexed) {
    signal?.throwIfAborted();
    check(references.has(digest) && typeof encoded === 'string', 'INVALID_PACKAGE', 'Invalid embedded resource');
    const byteLength = bytes(encoded);
    total += byteLength;
    check(total <= CANVAS_PACKAGE_LIMITS.totalBytes, 'PACKAGE_LIMIT', 'Package exceeds the resource byte budget');
    check(await storage.digest(encoded) === digest, 'PACKAGE_INTEGRITY', 'Embedded resource digest mismatch');
    blobs[digest] = Object.freeze({ digest, base64: encoded, byteLength });
  }

  const reused = new Map<string, AssetRecord>();
  const needed = new Set<string>();
  for (const asset of assets) {
    signal?.throwIfAborted();
    const existing = kind === 'selection' ? expected.document.assets[asset.id] : undefined;
    if (existing) {
      check(existing.contentId === asset.contentId && existing.version === asset.version && !!existing.thumbnailUri === !!asset.thumbnailUri
        && JSON.stringify(existing.audioWaveform) === JSON.stringify(asset.audioWaveform),
        'CLIPBOARD_ASSET_CONFLICT', 'Clipboard resource identity conflicts with the target document');
      for (const variant of variants(asset)) {
        const digest = reference(asset, variant);
        const encoded = await storage.read(existing, variant, blobs[digest].byteLength);
        check(encoded === blobs[digest].base64, 'CLIPBOARD_ASSET_CONFLICT', 'Clipboard resource bytes conflict with the target document');
      }
      reused.set(asset.id, existing);
    } else {
      for (const variant of variants(asset)) needed.add(reference(asset, variant));
    }
  }
  signal?.throwIfAborted();
  checkTarget();
  const lease = needed.size ? await storage.stage([...needed].map((digest) => blobs[digest])) : undefined;
  let applied = false;
  try {
    signal?.throwIfAborted();
    checkTarget();
    const resolved = (asset: AssetRecord, variant: CanvasAssetVariant): string => {
      const uri = lease?.uris[reference(asset, variant)];
      check(typeof uri === 'string' && uri.length > 0 && uri.length <= 2048, 'INVALID_PACKAGE', 'Package resource was not materialized');
      return uri;
    };
    for (const asset of assets) {
      draft.assets[asset.id] = reused.get(asset.id) ?? Object.freeze({ ...asset, uri: resolved(asset, 'original'),
        ...(asset.thumbnailUri ? { thumbnailUri: resolved(asset, 'thumbnail') } : {}) });
    }
    const document = JSON.stringify(finishDocument(id, revision, draft));
    let result: CanvasPackageImport;
    if (kind === 'selection') result = { kind, ...engine.pasteDocument(document, roots, offset, expected) };
    else { engine.replaceDocument(document); result = { kind }; }
    applied = true;
    lease?.keep();
    return Object.freeze(result);
  } finally {
    if (lease && !applied) await lease.discard();
  }
}
