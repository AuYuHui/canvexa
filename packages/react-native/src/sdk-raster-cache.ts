import { useCallback, useEffect, useRef } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { Skia } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime } from 'react-native-worklets';
import type { CanvasResourceLedger, CanvasResourceLease, CanvasResourceScope } from './resource-ledger.js';
import type { CanvasRasterEntries, CanvasRasterEntry, CanvasRasterJob, CanvasRasterReport, RasterReply } from './sdk-raster-plan.js';

export interface CanvasRasterCacheOptions {
  readonly bytes?: number;
  readonly onReport?: (report: CanvasRasterReport) => void;
  readonly ledger?: CanvasResourceLedger;
}

let runtime: ReturnType<typeof createWorkletRuntime> | undefined;
let occupied = false;

export function disposeRasterEntries(entries: CanvasRasterEntries | null | undefined, keep?: CanvasRasterEntries): number {
  'worklet';
  if (!entries) return 0;
  let disposed = 0;
  for (const key of Object.keys(entries)) {
    const entry = entries[key];
    if (!entry || keep?.[key] === entry) continue;
    try {
      entry.image.dispose();
    } catch {
      // Ignore double-dispose or driver teardown error.
    }
    disposed += 1;
  }
  return disposed;
}

export function disposeRasterReply(reply: RasterReply | null | undefined): number {
  'worklet';
  if (!reply || !reply.entries.length) return 0;
  let disposed = 0;
  for (let i = 0; i < reply.entries.length; i += 1) {
    try {
      reply.entries[i].image.dispose();
    } catch {
      // Ignore teardown errors.
    }
    disposed += 1;
  }
  return disposed;
}

/** Tracks active vector raster cache SkImage allocations in CanvasResourceLedger and guarantees zero-leak retirement. */
export class RasterCacheLedgerTracker {
  readonly #leases = new Map<string, { readonly entry: CanvasRasterEntry; readonly lease: CanvasResourceLease }>();

  constructor(private readonly ledger?: CanvasResourceLedger) {}

  sync(entries: CanvasRasterEntries, scope: CanvasResourceScope): void {
    const activeKeys = new Set(Object.keys(entries));
    for (const [key, tracked] of this.#leases) {
      if (activeKeys.has(key) && entries[key] === tracked.entry) continue;
      this.#leases.delete(key);
      tracked.lease.release('raster entry evicted');
    }
    if (!this.ledger) return;
    for (const key of activeKeys) {
      const entry = entries[key];
      if (!entry || this.#leases.has(key)) continue;
      const identity = typeof entry.image === 'object' && entry.image !== null ? entry.image : entry;
      const lease = this.ledger.retain(
        identity,
        {
          kind: 'raster',
          bucket: 'rasterCache',
          owner: 'raster',
          size: { bytes: entry.bytes, source: 'estimated' },
          ...scope,
        },
        {
          runtime: 'raster',
          stage: 'active',
          purpose: 'vector raster cache',
          ...scope,
        },
      );
      this.#leases.set(key, { entry, lease });
    }
  }

  retireAll(reason = 'raster cache retired', disposeImages = false): number {
    let disposed = 0;
    for (const [key, tracked] of this.#leases) {
      this.#leases.delete(key);
      if (disposeImages) {
        try {
          tracked.entry.image.dispose();
        } catch {
          // Ignore double-dispose errors.
        }
        disposed += 1;
      }
      tracked.lease.release(reason);
    }
    return disposed;
  }

  get size(): number {
    return this.#leases.size;
  }
}

function buildRasters(api: typeof Skia, id: number, jobs: readonly CanvasRasterJob[], done: (reply: RasterReply) => void) {
  'worklet';
  const start = performance.now();
  const entries: CanvasRasterEntry[] = [];
  try {
    for (const { pictures, opacity, ...placement } of jobs) {
      const { width, height, rect, scale } = placement;
      let surface: ReturnType<typeof api.Surface.MakeRaster> | null = null;
      let layer: ReturnType<typeof api.Paint> | null = null;
      try {
        surface = api.Surface.MakeRaster(width, height);
        if (!surface) continue;
        const canvas = surface.getCanvas();
        canvas.clear(api.Color('#00000000'));
        canvas.scale(...scale);
        canvas.translate(-rect[0], -rect[1]);
        if (opacity < 1) {
          layer = api.Paint();
          layer.setAlphaf(opacity);
          canvas.saveLayer(layer, api.XYWHRect(...rect));
        }
        for (const picture of pictures) canvas.drawPicture(picture);
        if (layer) canvas.restore();
        entries.push({ ...placement, image: surface.makeImageSnapshot() });
      } catch {
        // The prepared Picture remains the display source when any raster cannot be built.
      } finally {
        layer?.dispose();
        surface?.dispose();
      }
    }
  } finally {
    scheduleOnRN(done, { id, entries, elapsedMs: performance.now() - start });
  }
}

export function useCanvasRasterWorker(ledger?: CanvasResourceLedger) {
  const mail = useSharedValue<RasterReply | null>(null);
  const mount = useRef({ active: false, generation: 0 });
  const trackerRef = useRef<RasterCacheLedgerTracker | null>(null);

  useEffect(() => {
    const tracker = new RasterCacheLedgerTracker(ledger);
    trackerRef.current = tracker;
    const lifecycle = mount.current;
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
      lifecycle.generation += 1;
      const pendingReply = mail.get();
      if (pendingReply) {
        disposeRasterReply(pendingReply);
        mail.set(null);
      }
      tracker.retireAll('raster worker unmounted', false);
    };
  }, [ledger, mail]);

  const syncLedger = useCallback((entries: CanvasRasterEntries, scope: CanvasResourceScope) => {
    trackerRef.current?.sync(entries, scope);
  }, []);

  const retireAll = useCallback((reason: string, disposeImages = false) => {
    trackerRef.current?.retireAll(reason, disposeImages);
  }, []);

  const build = useCallback((id: number, jobs: readonly CanvasRasterJob[]) => {
    const generation = mount.current.generation;
    if (!mount.current.active) return;
    if (occupied) {
      mail.set({ id, entries: [], elapsedMs: 0, busy: true });
      return;
    }
    const finish = (result: RasterReply) => {
      occupied = false;
      if (mount.current.active && mount.current.generation === generation) {
        const previousReply = mail.get();
        if (previousReply) disposeRasterReply(previousReply);
        mail.set(result);
      } else {
        disposeRasterReply(result);
      }
    };
    try {
      occupied = true;
      runtime ??= createWorkletRuntime({ name: 'Canvexa vector raster cache' });
      scheduleOnRuntime(runtime, buildRasters, Skia, id, jobs, finish);
    } catch { finish({ id, entries: [], elapsedMs: 0 }); }
  }, [mail]);
  return { mail, build, syncLedger, retireAll };
}
