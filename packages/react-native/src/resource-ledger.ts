export const CANVAS_RESOURCE_BUCKETS = [
  'preparedScene',
  'serializedScene',
  'decodedImage',
  'rasterCache',
  'animatedAtlas',
  'recording',
  'exportSnapshot',
  'historyPin',
  'nativeHost',
  'mediaBuffer',
] as const;

export type CanvasResourceBucket = (typeof CANVAS_RESOURCE_BUCKETS)[number];

export type CanvasResourceKind =
  | 'prepared-scene'
  | 'serialized-payload'
  | 'worklet-capture'
  | 'picture'
  | 'path'
  | 'image'
  | 'raster'
  | 'animated-atlas'
  | 'recording'
  | 'gpu-texture'
  | 'history'
  | 'export'
  | 'native-host'
  | 'media-buffer'
  | CanvasResourceBucket;

export type CanvasResourceRuntime = 'rn' | 'ui' | 'decode' | 'raster' | 'export' | 'native' | 'media';
export type CanvasResourceStage = 'preparing' | 'prepared' | 'active' | 'pending' | 'in-flight' | 'retired';

export interface CanvasResourceScope {
  readonly documentGeneration: number;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

export interface CanvasResourceDescription extends CanvasResourceScope {
  readonly kind: CanvasResourceKind;
  readonly bucket?: CanvasResourceBucket;
  readonly owner: CanvasResourceRuntime;
  readonly size: { readonly bytes: number; readonly source: 'measured' | 'estimated' } | null;
}

export interface CanvasResourceHolder extends CanvasResourceScope {
  readonly runtime: CanvasResourceRuntime;
  readonly stage: CanvasResourceStage;
  readonly purpose: string;
}

export type CanvasResourceBudgets = Partial<Record<CanvasResourceBucket, number>> & {
  readonly totalBytes?: number;
};

export interface CanvasResourceBucketStats {
  readonly bucket: CanvasResourceBucket;
  readonly live: number;
  readonly references: number;
  readonly estimatedBytes: number;
  readonly measuredBytes: number;
  readonly totalBytes: number;
  readonly unknownSize: number;
  readonly peakLive: number;
  readonly peakBytes: number;
  readonly budgetBytes: number | null;
  readonly overBudget: boolean;
}

export interface CanvasResourceRecordSummary extends CanvasResourceDescription {
  readonly id: number;
  readonly bucket: CanvasResourceBucket;
  readonly createdAt: number;
  readonly bytes: number;
  readonly holders: readonly CanvasResourceHolder[];
}

export interface CanvasResourceLeakFilter {
  readonly bucket?: CanvasResourceBucket;
  readonly documentGeneration?: number;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

export function canvasResourceBucketForKind(kind: CanvasResourceKind, explicit?: CanvasResourceBucket): CanvasResourceBucket {
  if (explicit) return explicit;
  switch (kind) {
    case 'prepared-scene':
    case 'worklet-capture':
    case 'picture':
    case 'path':
    case 'preparedScene':
      return 'preparedScene';
    case 'serialized-payload':
    case 'serializedScene':
      return 'serializedScene';
    case 'image':
    case 'decodedImage':
      return 'decodedImage';
    case 'raster':
    case 'gpu-texture':
    case 'rasterCache':
      return 'rasterCache';
    case 'animated-atlas':
    case 'animatedAtlas':
      return 'animatedAtlas';
    case 'recording':
      return 'recording';
    case 'export':
    case 'exportSnapshot':
      return 'exportSnapshot';
    case 'history':
    case 'historyPin':
      return 'historyPin';
    case 'native-host':
    case 'nativeHost':
      return 'nativeHost';
    case 'media-buffer':
    case 'mediaBuffer':
      return 'mediaBuffer';
  }
}

type RecordEntry = {
  readonly id: number;
  readonly bucket: CanvasResourceBucket;
  readonly description: CanvasResourceDescription;
  readonly createdAt: number;
  readonly holders: Map<number, CanvasResourceHolder>;
  readonly finalizers: Set<(reason: string) => void>;
};

export interface CanvasResourceLease {
  readonly id: number;
  readonly bucket: CanvasResourceBucket;
  move(holder: CanvasResourceHolder): boolean;
  release(reason: string): boolean;
}

/** Ownership accounting across all §11.6 buckets. Neither identity keys nor ledger receipts keep resources alive. */
export class CanvasResourceLedger {
  readonly #identity = new WeakMap<object, number>();
  readonly #records = new Map<number, RecordEntry>();
  readonly #bucketPeaks = new Map<CanvasResourceBucket, { live: number; bytes: number }>();
  #budgets: CanvasResourceBudgets;
  #nextResource = 0;
  #nextHolder = 0;
  #released = 0;
  #peakLive = 0;
  #peakBytes = 0;
  #lastReleased: {
    readonly id: number;
    readonly kind: CanvasResourceKind;
    readonly bucket: CanvasResourceBucket;
    readonly reason: string;
    readonly releasedAt: number;
  } | null = null;

  constructor(private readonly now = () => performance.now(), budgets: CanvasResourceBudgets = {}) {
    this.#budgets = { ...budgets };
    for (const bucket of CANVAS_RESOURCE_BUCKETS) {
      this.#bucketPeaks.set(bucket, { live: 0, bytes: 0 });
    }
  }

  setBudgets(budgets: CanvasResourceBudgets): void {
    this.#budgets = { ...budgets };
  }

  retain(
    identity: object,
    description: CanvasResourceDescription,
    holder: CanvasResourceHolder,
    onFinalRelease?: (reason: string) => void,
  ): CanvasResourceLease {
    const bucket = canvasResourceBucketForKind(description.kind, description.bucket);
    const existing = this.#identity.get(identity);
    let record = existing === undefined ? undefined : this.#records.get(existing);
    if (!record) {
      const id = ++this.#nextResource;
      record = {
        id,
        bucket,
        description: { ...description, bucket },
        createdAt: this.now(),
        holders: new Map(),
        finalizers: new Set(),
      };
      this.#records.set(id, record);
      this.#identity.set(identity, id);
    }
    if (onFinalRelease) record.finalizers.add(onFinalRelease);
    const { id, holders } = record;
    const handle = ++this.#nextHolder;
    holders.set(handle, holder);
    this.#updatePeaks();
    return {
      id,
      bucket: record.bucket,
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
          this.#lastReleased = { id, kind: record.description.kind, bucket: record.bucket, reason, releasedAt: this.now() };
          const callbacks = [...record.finalizers];
          record.finalizers.clear();
          for (const finalize of callbacks) finalize(reason);
        }
        return true;
      },
    };
  }

  #updatePeaks(): void {
    const liveByBucket = new Map<CanvasResourceBucket, { live: number; bytes: number }>();
    let totalBytes = 0;
    for (const { bucket, description } of this.#records.values()) {
      const bytes = description.size?.bytes ?? 0;
      totalBytes += bytes;
      const current = liveByBucket.get(bucket) ?? { live: 0, bytes: 0 };
      current.live += 1;
      current.bytes += bytes;
      liveByBucket.set(bucket, current);
    }
    if (this.#records.size > this.#peakLive) this.#peakLive = this.#records.size;
    if (totalBytes > this.#peakBytes) this.#peakBytes = totalBytes;
    for (const [bucket, current] of liveByBucket) {
      const peak = this.#bucketPeaks.get(bucket)!;
      if (current.live > peak.live) peak.live = current.live;
      if (current.bytes > peak.bytes) peak.bytes = current.bytes;
    }
  }

  get buckets(): Readonly<Record<CanvasResourceBucket, CanvasResourceBucketStats>> {
    const accum = {} as Record<CanvasResourceBucket, {
      live: number; references: number; estimatedBytes: number; measuredBytes: number; unknownSize: number;
    }>;
    for (const bucket of CANVAS_RESOURCE_BUCKETS) {
      accum[bucket] = { live: 0, references: 0, estimatedBytes: 0, measuredBytes: 0, unknownSize: 0 };
    }
    for (const { bucket, description, holders } of this.#records.values()) {
      const entry = accum[bucket];
      entry.live += 1;
      entry.references += holders.size;
      const { size } = description;
      if (!size) entry.unknownSize += 1;
      else if (size.source === 'measured') entry.measuredBytes += size.bytes;
      else entry.estimatedBytes += size.bytes;
    }
    const result = {} as Record<CanvasResourceBucket, CanvasResourceBucketStats>;
    for (const bucket of CANVAS_RESOURCE_BUCKETS) {
      const entry = accum[bucket];
      const totalBytes = entry.estimatedBytes + entry.measuredBytes;
      const peak = this.#bucketPeaks.get(bucket)!;
      const budgetBytes = this.#budgets[bucket] ?? null;
      result[bucket] = {
        bucket,
        live: entry.live,
        references: entry.references,
        estimatedBytes: entry.estimatedBytes,
        measuredBytes: entry.measuredBytes,
        totalBytes,
        unknownSize: entry.unknownSize,
        peakLive: peak.live,
        peakBytes: peak.bytes,
        budgetBytes,
        overBudget: budgetBytes !== null && totalBytes > budgetBytes,
      };
    }
    return result;
  }

  get stats() {
    const buckets = this.buckets;
    let estimatedBytes = 0, measuredBytes = 0, unknownSize = 0, references = 0;
    const overBudgetBuckets: CanvasResourceBucket[] = [];
    for (const bucket of CANVAS_RESOURCE_BUCKETS) {
      const entry = buckets[bucket];
      estimatedBytes += entry.estimatedBytes;
      measuredBytes += entry.measuredBytes;
      unknownSize += entry.unknownSize;
      references += entry.references;
      if (entry.overBudget) overBudgetBuckets.push(bucket);
    }
    const totalBytes = estimatedBytes + measuredBytes;
    const totalBudgetBytes = this.#budgets.totalBytes ?? null;
    return {
      live: this.#records.size,
      references,
      estimatedBytes,
      measuredBytes,
      totalBytes,
      unknownSize,
      peakLive: this.#peakLive,
      peakBytes: this.#peakBytes,
      released: this.#released,
      lastReleased: this.#lastReleased,
      buckets,
      overBudgetBuckets,
      totalBudgetBytes,
      overTotalBudget: totalBudgetBytes !== null && totalBytes > totalBudgetBytes,
    };
  }

  inspect(id: number): CanvasResourceRecordSummary | null {
    const record = this.#records.get(id);
    if (!record) return null;
    return this.#summarize(record);
  }

  #summarize(record: RecordEntry): CanvasResourceRecordSummary {
    return {
      id: record.id,
      ...record.description,
      bucket: record.bucket,
      createdAt: record.createdAt,
      bytes: record.description.size?.bytes ?? 0,
      holders: [...record.holders.values()],
    };
  }

  leaks(filter?: CanvasResourceLeakFilter): readonly CanvasResourceRecordSummary[] {
    const matched: CanvasResourceRecordSummary[] = [];
    for (const record of this.#records.values()) {
      if (filter?.bucket !== undefined && record.bucket !== filter.bucket) continue;
      if (filter?.documentGeneration !== undefined && record.description.documentGeneration !== filter.documentGeneration) continue;
      if (filter?.surfaceGeneration !== undefined && record.description.surfaceGeneration !== filter.surfaceGeneration) continue;
      if (filter?.gpuGeneration !== undefined && record.description.gpuGeneration !== filter.gpuGeneration) continue;
      matched.push(this.#summarize(record));
    }
    return matched;
  }

  staleForGeneration(current: Partial<CanvasResourceScope>): readonly CanvasResourceRecordSummary[] {
    const stale: CanvasResourceRecordSummary[] = [];
    for (const record of this.#records.values()) {
      const desc = record.description;
      const staleGpu = current.gpuGeneration !== undefined && desc.gpuGeneration !== undefined && desc.gpuGeneration < current.gpuGeneration;
      const staleSurface = current.surfaceGeneration !== undefined && desc.surfaceGeneration !== undefined
        && desc.surfaceGeneration < current.surfaceGeneration;
      const staleDoc = current.documentGeneration !== undefined && desc.documentGeneration < current.documentGeneration;
      if (staleGpu || staleSurface || staleDoc) stale.push(this.#summarize(record));
    }
    return stale;
  }

  isZeroLeak(filter?: CanvasResourceLeakFilter): boolean {
    return this.leaks(filter).length === 0;
  }

  assertZeroLeaks(context = 'CanvasResourceLedger', filter?: CanvasResourceLeakFilter): void {
    const leaked = this.leaks(filter);
    if (!leaked.length) return;
    const totalBytes = leaked.reduce((sum, item) => sum + item.bytes, 0);
    const details = leaked.slice(0, 10).map((item) => {
      const holders = item.holders.map((h) => `${h.runtime}:${h.stage}:${h.purpose}`).join(', ');
      return `#${item.id}[${item.bucket}/${item.kind}, bytes=${item.bytes}, docGen=${item.documentGeneration}, surfGen=${item.surfaceGeneration ?? '-'}, gpuGen=${item.gpuGeneration ?? '-'}, holders=${holders}]`;
    }).join('; ');
    throw new Error(`${context}: leaked ${leaked.length} resource(s) (${totalBytes} bytes): ${details}`);
  }
}
