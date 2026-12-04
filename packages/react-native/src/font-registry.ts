import { Skia, type SkTypeface, type SkTypefaceFontProvider } from 'react-native-skia';
import type { CanvasResourceLease, CanvasResourceLedger } from './resource-ledger.js';

export type FontScriptCategory = 'latin' | 'cjk' | 'arabic' | 'devanagari' | 'emoji' | 'symbol' | 'other';

export interface RegisterTypefaceOptions {
  readonly id?: string;
  readonly byteSize?: number;
  readonly script?: FontScriptCategory;
  readonly weight?: number;
  readonly slant?: 'normal' | 'italic';
  /**
   * Whether the registry owns and should dispose the typeface on unregister/dispose.
   * Defaults to `true` when loaded from raw bytes and `false` when a caller passes an existing SkTypeface.
   */
  readonly ownTypeface?: boolean;
}

export interface CanvasRegisteredTypeface {
  readonly id: string;
  readonly family: string;
  readonly byteSize: number;
  readonly script: FontScriptCategory;
  readonly weight?: number;
  readonly slant?: 'normal' | 'italic';
  readonly owned: boolean;
}

export interface FontFallbackChainInput {
  readonly name?: string;
  readonly families: readonly string[];
}

export interface ResolveFontFamiliesOptions {
  readonly fallbackChain?: string;
  readonly includeRegisteredFallbacks?: boolean;
}

export interface CanvasFontRegistrySnapshot {
  readonly revision: number;
  readonly disposed: boolean;
  readonly familyCount: number;
  readonly typefaceCount: number;
  readonly totalBytes: number;
  readonly families: readonly string[];
  readonly fallbackChains: Readonly<Record<string, readonly string[]>>;
  readonly entries: readonly CanvasRegisteredTypeface[];
}

export interface CanvasFontRegistryOptions {
  readonly ledger?: CanvasResourceLedger;
  readonly documentGeneration?: number;
  readonly defaultFallbackChain?: readonly string[];
}

interface StoredTypeface {
  readonly meta: CanvasRegisteredTypeface;
  readonly typeface: SkTypeface;
  readonly lease?: CanvasResourceLease;
}

const MAX_FAMILY_LENGTH = 128;
const DEFAULT_CHAIN_NAME = 'default';
const SCRIPT_FALLBACK_ORDER: readonly FontScriptCategory[] = ['latin', 'cjk', 'arabic', 'devanagari', 'emoji', 'symbol', 'other'];

function validateFamilyName(family: string): string {
  if (typeof family !== 'string' || family.trim() !== family || family.length < 1 || family.length > MAX_FAMILY_LENGTH) {
    throw new Error(`Invalid font family name: '${String(family)}'`);
  }
  return family;
}

function validateFallbackList(families: readonly string[]): readonly string[] {
  if (!Array.isArray(families)) throw new Error('Font fallback chain must be an array of family names');
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const family of families) {
    const clean = validateFamilyName(family);
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  return Object.freeze(unique);
}

function isBytesSource(source: SkTypeface | Uint8Array | ArrayBuffer): source is Uint8Array | ArrayBuffer {
  return source instanceof Uint8Array || source instanceof ArrayBuffer;
}

/**
 * Public typeface and font-fallback registry for external apps (§2 P1 Text, §8.5).
 * Loads/registers custom Latin/CJK/Emoji typefaces into a managed Skia TypefaceFontProvider
 * with deterministic fallback resolution and explicit byte/resource accounting.
 */
export class CanvasFontRegistry {
  readonly #entries = new Map<string, StoredTypeface>();
  readonly #byFamily = new Map<string, StoredTypeface[]>();
  readonly #fallbackChains = new Map<string, readonly string[]>();
  readonly #ledger?: CanvasResourceLedger;
  readonly #documentGeneration: number;
  #provider: SkTypefaceFontProvider | undefined;
  #providerDirty = false;
  #revision = 0;
  #nextId = 0;
  #totalBytes = 0;
  #disposed = false;

  constructor(options?: CanvasFontRegistryOptions) {
    this.#ledger = options?.ledger;
    this.#documentGeneration = options?.documentGeneration ?? 1;
    if (options?.defaultFallbackChain?.length) {
      this.#fallbackChains.set(DEFAULT_CHAIN_NAME, validateFallbackList(options.defaultFallbackChain));
    }
  }

  get revision(): number { return this.#revision; }
  get disposed(): boolean { return this.#disposed; }
  get totalBytes(): number { return this.#totalBytes; }

  registerTypeface(
    family: string,
    source: SkTypeface | Uint8Array | ArrayBuffer,
    options?: RegisterTypefaceOptions,
  ): CanvasRegisteredTypeface {
    this.#requireAlive();
    const cleanFamily = validateFamilyName(family);

    let typeface: SkTypeface;
    let byteSize: number;
    let owned: boolean;

    if (isBytesSource(source)) {
      const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
      if (bytes.byteLength === 0) throw new Error(`Font byte buffer for '${cleanFamily}' is empty`);
      const data = Skia.Data.fromBytes(bytes);
      const created = Skia.Typeface.MakeFromData(data);
      data.dispose?.();
      if (!created) throw new Error(`Failed to decode typeface bytes for '${cleanFamily}'`);
      typeface = created;
      byteSize = options?.byteSize ?? bytes.byteLength;
      owned = options?.ownTypeface ?? true;
    } else {
      if (!source || typeof source !== 'object') {
        throw new Error(`Expected an SkTypeface or byte buffer for '${cleanFamily}'`);
      }
      typeface = source;
      byteSize = options?.byteSize ?? 0;
      owned = options?.ownTypeface ?? false;
    }

    if (!Number.isFinite(byteSize) || byteSize < 0) {
      if (owned) typeface.dispose?.();
      throw new Error(`Invalid typeface byteSize for '${cleanFamily}'`);
    }

    const entryId = options?.id ?? `${cleanFamily}#${++this.#nextId}`;
    if (this.#entries.has(entryId)) {
      if (owned) typeface.dispose?.();
      throw new Error(`Typeface entry '${entryId}' is already registered`);
    }

    const meta: CanvasRegisteredTypeface = Object.freeze({
      id: entryId,
      family: cleanFamily,
      byteSize,
      script: options?.script ?? 'latin',
      ...(options?.weight === undefined ? {} : { weight: options.weight }),
      ...(options?.slant === undefined ? {} : { slant: options.slant }),
      owned,
    });

    let lease: CanvasResourceLease | undefined;
    if (this.#ledger) {
      lease = this.#ledger.retain(
        meta,
        {
          kind: 'prepared-scene',
          bucket: 'preparedScene',
          owner: 'rn',
          documentGeneration: this.#documentGeneration,
          size: byteSize > 0 ? { bytes: byteSize, source: isBytesSource(source) ? 'measured' : 'estimated' } : null,
        },
        {
          runtime: 'rn',
          stage: 'active',
          purpose: `font:${cleanFamily}`,
          documentGeneration: this.#documentGeneration,
        },
      );
    }

    const stored: StoredTypeface = { meta, typeface, lease };
    this.#entries.set(entryId, stored);
    const list = this.#byFamily.get(cleanFamily) ?? [];
    list.push(stored);
    this.#byFamily.set(cleanFamily, list);
    this.#totalBytes += byteSize;
    this.#providerDirty = true;
    this.#revision += 1;
    return meta;
  }

  registerFontFallbackChain(chainOrInput: readonly string[] | FontFallbackChainInput): readonly string[] {
    this.#requireAlive();
    const isArray = Array.isArray(chainOrInput);
    const name = isArray ? DEFAULT_CHAIN_NAME : ((chainOrInput as FontFallbackChainInput).name ?? DEFAULT_CHAIN_NAME);
    const cleanName = validateFamilyName(name);
    const list = validateFallbackList(isArray ? chainOrInput : (chainOrInput as FontFallbackChainInput).families);
    this.#fallbackChains.set(cleanName, list);
    this.#revision += 1;
    return list;
  }

  resolveFontFamilies(
    requested?: readonly string[],
    options?: ResolveFontFamiliesOptions,
  ): readonly string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const append = (family: string) => {
      if (family.length > 0 && !seen.has(family)) {
        seen.add(family);
        out.push(family);
      }
    };

    for (const family of requested ?? []) append(family);

    const namedChain = options?.fallbackChain ? this.#fallbackChains.get(options.fallbackChain) : undefined;
    for (const family of namedChain ?? []) append(family);

    if (options?.fallbackChain !== DEFAULT_CHAIN_NAME) {
      for (const family of this.#fallbackChains.get(DEFAULT_CHAIN_NAME) ?? []) append(family);
    }

    if (options?.includeRegisteredFallbacks !== false && this.#byFamily.size > 0) {
      for (const script of SCRIPT_FALLBACK_ORDER) {
        for (const stored of this.#entries.values()) {
          if (stored.meta.script === script) append(stored.meta.family);
        }
      }
    }

    return Object.freeze(out);
  }

  getFontProvider(): SkTypefaceFontProvider | undefined {
    if (this.#disposed || this.#entries.size === 0) return undefined;
    if (this.#provider && !this.#providerDirty) return this.#provider;

    const previous = this.#provider;
    const next = Skia.TypefaceFontProvider.Make();
    try {
      for (const stored of this.#entries.values()) {
        next.registerFont(stored.typeface, stored.meta.family);
      }
    } catch (error) {
      next.dispose?.();
      throw error;
    }
    this.#provider = next;
    this.#providerDirty = false;
    previous?.dispose?.();
    return next;
  }

  unregisterTypeface(family: string, id?: string): boolean {
    if (this.#disposed) return false;
    const list = this.#byFamily.get(family);
    if (!list?.length) return false;

    const targets = id === undefined ? [...list] : list.filter((entry) => entry.meta.id === id);
    if (!targets.length) return false;

    const remaining = id === undefined ? [] : list.filter((entry) => entry.meta.id !== id);
    if (remaining.length) this.#byFamily.set(family, remaining);
    else this.#byFamily.delete(family);

    for (const stored of targets) {
      this.#entries.delete(stored.meta.id);
      this.#totalBytes = Math.max(0, this.#totalBytes - stored.meta.byteSize);
      stored.lease?.release('font-unregistered');
      if (stored.meta.owned) stored.typeface.dispose?.();
    }

    this.#providerDirty = true;
    if (this.#entries.size === 0 && this.#provider) {
      this.#provider.dispose?.();
      this.#provider = undefined;
      this.#providerDirty = false;
    }
    this.#revision += 1;
    return true;
  }

  getSnapshot(): CanvasFontRegistrySnapshot {
    const fallbackChains: Record<string, readonly string[]> = {};
    for (const [name, list] of this.#fallbackChains.entries()) {
      fallbackChains[name] = list;
    }
    return Object.freeze({
      revision: this.#revision,
      disposed: this.#disposed,
      familyCount: this.#byFamily.size,
      typefaceCount: this.#entries.size,
      totalBytes: this.#totalBytes,
      families: Object.freeze([...this.#byFamily.keys()]),
      fallbackChains: Object.freeze(fallbackChains),
      entries: Object.freeze([...this.#entries.values()].map((entry) => entry.meta)),
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#provider?.dispose?.();
    this.#provider = undefined;
    this.#providerDirty = false;
    for (const stored of this.#entries.values()) {
      stored.lease?.release('font-registry-disposed');
      if (stored.meta.owned) stored.typeface.dispose?.();
    }
    this.#entries.clear();
    this.#byFamily.clear();
    this.#fallbackChains.clear();
    this.#totalBytes = 0;
    this.#revision += 1;
  }

  #requireAlive(): void {
    if (this.#disposed) throw new Error('CanvasFontRegistry has been disposed');
  }
}

export function createCanvasFontRegistry(options?: CanvasFontRegistryOptions): CanvasFontRegistry {
  return new CanvasFontRegistry(options);
}
