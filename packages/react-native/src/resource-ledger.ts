export type CanvasResourceKind = 'prepared-scene' | 'serialized-payload' | 'worklet-capture' | 'picture' | 'path' | 'image'
  | 'raster' | 'recording' | 'gpu-texture' | 'history' | 'export' | 'native-host';
export type CanvasResourceRuntime = 'rn' | 'ui' | 'decode' | 'raster' | 'export' | 'native';
export type CanvasResourceStage = 'preparing' | 'prepared' | 'active' | 'pending' | 'in-flight' | 'retired';

export interface CanvasResourceScope {
  readonly documentGeneration: number;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

export interface CanvasResourceDescription extends CanvasResourceScope {
  readonly kind: CanvasResourceKind;
  readonly owner: CanvasResourceRuntime;
  readonly size: { readonly bytes: number; readonly source: 'measured' | 'estimated' } | null;
}

export interface CanvasResourceHolder extends CanvasResourceScope {
  readonly runtime: CanvasResourceRuntime;
  readonly stage: CanvasResourceStage;
  readonly purpose: string;
}

type Record = {
  readonly id: number;
  readonly description: CanvasResourceDescription;
  readonly createdAt: number;
  readonly holders: Map<number, CanvasResourceHolder>;
};

export interface CanvasResourceLease {
  readonly id: number;
  move(holder: CanvasResourceHolder): boolean;
  release(reason: string): boolean;
}

/** Ownership accounting. Neither identity keys nor ledger receipts keep the underlying resource alive. */
export class CanvasResourceLedger {
  readonly #identity = new WeakMap<object, number>();
  readonly #records = new Map<number, Record>();
  #nextResource = 0;
  #nextHolder = 0;
  #released = 0;
  #lastReleased: { readonly id: number; readonly kind: CanvasResourceKind; readonly reason: string; readonly releasedAt: number } | null = null;

  constructor(private readonly now = () => performance.now()) {}

  retain(identity: object, description: CanvasResourceDescription, holder: CanvasResourceHolder): CanvasResourceLease {
    const existing = this.#identity.get(identity);
    let record = existing === undefined ? undefined : this.#records.get(existing);
    if (!record) {
      const id = ++this.#nextResource;
      record = { id, description, createdAt: this.now(), holders: new Map() };
      this.#records.set(id, record);
      this.#identity.set(identity, id);
    }
    const { id, holders } = record;
    const handle = ++this.#nextHolder;
    holders.set(handle, holder);
    return {
      id,
      move: (next) => {
        if (!holders.has(handle)) return false;
        holders.set(handle, next);
        return true;
      },
      release: (reason) => {
        if (!holders.delete(handle)) return false;
        if (!holders.size) {
          this.#records.delete(id);
          this.#released++;
          this.#lastReleased = { id, kind: description.kind, reason, releasedAt: this.now() };
        }
        return true;
      },
    };
  }

  get stats() {
    let estimatedBytes = 0, measuredBytes = 0, unknownSize = 0, references = 0;
    for (const { description, holders } of this.#records.values()) {
      const { size } = description;
      if (!size) unknownSize++;
      else if (size.source === 'measured') measuredBytes += size.bytes;
      else estimatedBytes += size.bytes;
      references += holders.size;
    }
    return { live: this.#records.size, references, estimatedBytes, measuredBytes, unknownSize, released: this.#released,
      lastReleased: this.#lastReleased };
  }

  inspect(id: number) {
    const record = this.#records.get(id);
    if (!record) return null;
    return { id, ...record.description, createdAt: record.createdAt, holders: [...record.holders.values()] };
  }
}
