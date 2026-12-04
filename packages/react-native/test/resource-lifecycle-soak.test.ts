import { describe, expect, it, vi } from 'vitest';
import type { AssetRecord, SceneStamp } from '@canvexa/core';

vi.mock('react-native', () => ({
  PixelRatio: { get: () => 2 },
}));

vi.mock('react-native-skia', () => ({
  Skia: {
    Color: (value: string) => value,
    XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
    Paint: () => ({ setAntiAlias: () => {}, setColor: () => {}, setStyle: () => {}, setAlphaf: () => {}, dispose: () => {} }),
  },
  ClipOp: { Intersect: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  FillType: { Winding: 0, EvenOdd: 1 },
  TileMode: { Clamp: 0, Decal: 1 },
  FontSlant: { Upright: 0, Italic: 1 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
}));

vi.mock('react-native-reanimated', () => ({
  useSharedValue: <T,>(initial: T) => {
    let value = initial;
    return { get: () => value, set: (next: T) => { value = next; } };
  },
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: () => {},
}));

import {
  CANVAS_RESOURCE_BUCKETS, CanvasResourceLedger,
  type CanvasResourceBucket,
} from '../src/resource-ledger.js';
import { SceneResourceLifecycle } from '../src/scene-resource-lifecycle.js';
import { ImageCache } from '../src/sdk-image-cache.js';
import { AnimatedImagePlayback, type AnimatedImageDecoder, type AnimatedImageFrame } from '../src/animated-image-playback.js';
import { disposeRasterEntries, disposeRasterReply, RasterCacheLedgerTracker } from '../src/sdk-raster-cache.js';
import { GraphiteRecordingTracker, settleUnsettledRecording } from '../src/graphite-recording.js';
import { disposeCanvasScene, disposePreparationCache } from '../src/sdk-scene-prepare.js';
import type { SdkPreparationCache, SdkScene } from '../src/sdk-scene-types.js';
import type { CanvasRasterEntries, RasterReply } from '../src/sdk-raster-plan.js';

function makeStamp(docGen: number, rev: number): SceneStamp {
  return {
    documentId: 'soak-doc',
    documentGeneration: docGen,
    documentRevision: rev,
    sceneRevision: rev,
    registryRevision: 1,
    metricsRevision: 0,
  };
}

function makeAsset(id: string): AssetRecord {
  return {
    id,
    kind: 'image',
    contentId: `cid:${id}`,
    version: 1,
    uri: `file:///${id}.png`,
    thumbnailUri: `file:///${id}-thumb.png`,
  };
}

describe('CanvasResourceLedger §11.6 buckets, budgets, generations & zero-leak assertions', () => {
  it('tracks all 10 spec §11.6 buckets with generation tagging, budgets, and zero-leak assertions', () => {
    const ledger = new CanvasResourceLedger(() => 100, {
      decodedImage: 8192,
      rasterCache: 4096,
      totalBytes: 20_000,
    });

    const leases = CANVAS_RESOURCE_BUCKETS.map((bucket: CanvasResourceBucket, idx) =>
      ledger.retain(
        { bucket, idx },
        {
          kind: bucket,
          owner: 'rn',
          documentGeneration: 1,
          surfaceGeneration: 2,
          gpuGeneration: 3,
          size: { bytes: 2048, source: 'estimated' },
        },
        {
          runtime: 'rn',
          stage: 'active',
          purpose: `bucket-${bucket}`,
          documentGeneration: 1,
          surfaceGeneration: 2,
          gpuGeneration: 3,
        },
      ),
    );

    const stats = ledger.stats;
    expect(stats.live).toBe(10);
    expect(stats.totalBytes).toBe(20_480);
    expect(stats.overTotalBudget).toBe(true);
    expect(stats.overBudgetBuckets).toEqual([]);
    for (const bucket of CANVAS_RESOURCE_BUCKETS) {
      expect(stats.buckets[bucket].live).toBe(1);
      expect(stats.buckets[bucket].totalBytes).toBe(2048);
    }

    // Stale generation detection flags resources belonging to older GPU / surface generations.
    expect(ledger.staleForGeneration({ gpuGeneration: 4 })).toHaveLength(10);
    expect(ledger.staleForGeneration({ surfaceGeneration: 3 })).toHaveLength(10);
    expect(ledger.staleForGeneration({ gpuGeneration: 3, surfaceGeneration: 2 })).toHaveLength(0);

    // Zero-leak assertion throws with informative diagnostics while resources are live.
    expect(() => ledger.assertZeroLeaks('soak-check')).toThrow(/leaked 10 resource\(s\) \(20480 bytes\)/);
    expect(ledger.isZeroLeak()).toBe(false);

    for (const lease of leases) lease.release('teardown');
    expect(ledger.isZeroLeak()).toBe(true);
    expect(() => ledger.assertZeroLeaks('soak-check')).not.toThrow();
    expect(ledger.stats.live).toBe(0);
    expect(ledger.stats.totalBytes).toBe(0);
  });
});

describe('H1-01 / H1-02 25-cycle mount/unmount & scene-swap zero-leak regression', () => {
  it('explicitly disposes every SkPicture, SkPath, SkImage, raster, animated frame, and recording across 25 cycles with 0 leaks', async () => {
    const ledger = new CanvasResourceLedger();
    let totalCreatedHandles = 0;
    let totalDisposedHandles = 0;

    const createHandle = (tag: string) => {
      totalCreatedHandles += 1;
      let disposed = false;
      return {
        tag,
        get disposed() { return disposed; },
        dispose: () => {
          if (disposed) throw new Error(`Double dispose on ${tag}`);
          disposed = true;
          totalDisposedHandles += 1;
        },
      };
    };

    for (let cycle = 1; cycle <= 25; cycle += 1) {
      const gpuGen = Math.ceil(cycle / 5);
      const surfGen = cycle;
      const docGen = cycle;

      // 1. SceneResourceLifecycle with active + pending + shared/unshared SkPicture/SkPath handles
      const lifecycle = new SceneResourceLifecycle(ledger, { gpuGeneration: gpuGen, surfaceGeneration: surfGen });
      const sharedPic = createHandle(`shared-pic-${cycle}`);
      const oldPic = createHandle(`old-pic-${cycle}`);
      const newPic = createHandle(`new-pic-${cycle}`);
      const oldClip = createHandle(`old-clip-${cycle}`);
      const oldMaskPath = createHandle(`old-mask-${cycle}`);
      const rejectedPic = createHandle(`rejected-pic-${cycle}`);

      const scene1 = {
        stamp: makeStamp(docGen, 1),
        reconnectPorts: [],
        hasVisualRegions: false,
        nodes: [
          {
            id: 'n1',
            picture: sharedPic,
            clip: { path: oldClip },
            containerLayer: { vectorMask: { path: oldMaskPath } },
            connection: null,
            imageParts: null,
          },
          { id: 'n2', picture: oldPic, clip: null, connection: null, imageParts: null },
        ],
      } as unknown as SdkScene;

      const scene2 = {
        stamp: makeStamp(docGen, 2),
        reconnectPorts: [],
        hasVisualRegions: false,
        nodes: [
          { id: 'n1', picture: sharedPic, clip: null, connection: null, imageParts: null },
          { id: 'n2', picture: newPic, clip: null, connection: null, imageParts: null },
        ],
      } as unknown as SdkScene;

      const rejectedScene = {
        stamp: makeStamp(docGen, 3),
        reconnectPorts: [],
        hasVisualRegions: false,
        nodes: [{ id: 'n3', picture: rejectedPic, clip: null, connection: null, imageParts: null }],
      } as unknown as SdkScene;

      lifecycle.publish(1, scene1, {
        stamp: scene1.stamp,
        nodeCount: 2,
        estimatedBytes: 1024,
        handles: [],
        payload: '',
      } as never);
      lifecycle.complete(1, true);
      expect(sharedPic.disposed).toBe(false);
      expect(oldPic.disposed).toBe(false);

      // Swap scene: sharedPic stays alive; oldPic & oldClip retire cleanly (deferred until flushRetired/close).
      lifecycle.publish(2, scene2);
      lifecycle.complete(2, true);
      expect(sharedPic.disposed).toBe(false);
      expect(oldPic.disposed).toBe(false); // Safe while in-flight recording may still draw scene1
      expect(oldMaskPath.disposed).toBe(false);
      expect(lifecycle.retiredHandleCount).toBe(3);
      expect(lifecycle.flushRetired()).toBe(3);
      expect(oldPic.disposed).toBe(true);
      expect(oldClip.disposed).toBe(true);
      expect(oldMaskPath.disposed).toBe(true);
      expect(sharedPic.disposed).toBe(false);

      // Rejected pending scene never became active, so its unshared handle disposes immediately.
      lifecycle.publish(3, rejectedScene);
      lifecycle.complete(3, false);
      expect(rejectedPic.disposed).toBe(true);

      // 2. ImageCache with published images, export pin, eviction, flushRetired, and dispose
      const imageCache = new ImageCache<ReturnType<typeof createHandle>>(
        async (asset) => {
          const handle = createHandle(`img-${cycle}-${asset.id}`);
          return {
            image: handle,
            bytes: 4096,
            thumbnail: true,
            discard: () => handle.dispose(),
          };
        },
        () => {},
        { assets: 16, bytes: 1024 * 1024, concurrent: 3 },
        ledger,
      );
      imageCache.setGenerations({ surfaceGeneration: surfGen, gpuGeneration: gpuGen });
      const reqA = { key: `kA-${cycle}`, asset: makeAsset(`a-${cycle}`), documentGeneration: docGen };
      const reqB = { key: `kB-${cycle}`, asset: makeAsset(`b-${cycle}`), documentGeneration: docGen };
      imageCache.sync([reqA, reqB]);
      await vi.waitFor(() => expect(ledger.buckets.decodedImage.live).toBe(2));

      // Evict reqA while published -> deferred to retired queue until flushRetired()
      imageCache.sync([reqB]);
      expect(imageCache.retiredCount).toBe(1);
      expect(imageCache.flushRetired()).toBe(1);
      expect(imageCache.retiredCount).toBe(0);

      // 3. AnimatedImagePlayback advancing multiple frames (verifies previously published frames are NOT leaked!)
      let nextFrameCount = 0;
      const animated = new AnimatedImagePlayback<ReturnType<typeof createHandle>>(
        async (asset): Promise<AnimatedImageDecoder<ReturnType<typeof createHandle>>> => {
          const firstImg = createHandle(`anim-f0-${cycle}-${asset.id}`);
          const makeFrame = (img: ReturnType<typeof createHandle>, finished?: true): AnimatedImageFrame<ReturnType<typeof createHandle>> => ({
            image: img,
            durationMs: 16,
            bytes: 2048,
            ...(finished ? { finished } : {}),
            discard: () => img.dispose(),
          });
          return {
            first: makeFrame(firstImg),
            next: async () => {
              nextFrameCount += 1;
              if (nextFrameCount > 1) return null;
              const secondImg = createHandle(`anim-f1-${cycle}-${asset.id}`);
              return makeFrame(secondImg, true);
            },
            close: () => {},
          };
        },
        () => {},
        undefined,
        ledger,
        { documentGeneration: docGen, surfaceGeneration: surfGen, gpuGeneration: gpuGen },
      );
      animated.setForeground(true);
      animated.retain([{ key: `anim-${cycle}`, asset: makeAsset(`gif-${cycle}`) }]);
      await vi.waitFor(() => expect(ledger.buckets.animatedAtlas.live).toBeGreaterThanOrEqual(1));
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(animated.flushRetired()).toBeGreaterThanOrEqual(0);

      // 4. RasterCacheLedgerTracker + unconsumed RasterReply disposal
      const rasterTracker = new RasterCacheLedgerTracker(ledger);
      const rImg1 = createHandle(`raster-1-${cycle}`);
      const rImg2 = createHandle(`raster-2-${cycle}`);
      const entries: CanvasRasterEntries = {
        k1: { key: 'k1', rect: [0, 0, 64, 64], width: 64, height: 64, scale: [1, 1], bytes: 16384, image: rImg1 as never },
      };
      rasterTracker.sync(entries, { documentGeneration: docGen, surfaceGeneration: surfGen, gpuGeneration: gpuGen });
      expect(ledger.buckets.rasterCache.live).toBe(1);
      const unconsumedReply: RasterReply = {
        id: cycle,
        elapsedMs: 1,
        entries: [{ key: 'k2', rect: [0, 0, 32, 32], width: 32, height: 32, scale: [1, 1], bytes: 4096, image: rImg2 as never }],
      };

      // 5. GraphiteRecordingTracker: active pending frames + unsettled submit failure safety
      const recordingTracker = new GraphiteRecordingTracker(ledger);
      recordingTracker.syncPending(2, { documentGeneration: docGen, surfaceGeneration: surfGen, gpuGeneration: gpuGen });
      expect(ledger.buckets.recording.live).toBe(2);
      const unsettledRec = createHandle(`unsettled-rec-${cycle}`);
      recordingTracker.trackUnsettled(unsettledRec as never, { documentGeneration: docGen, surfaceGeneration: surfGen, gpuGeneration: gpuGen });
      // Must NOT dispose unsettled recording while GPU device is still live!
      expect(settleUnsettledRecording(unsettledRec as never, false)).toBe(false);
      expect(unsettledRec.disposed).toBe(false);

      // Unmount / teardown of cycle:
      lifecycle.close();
      imageCache.dispose();
      animated.dispose();
      disposeRasterEntries(entries);
      disposeRasterReply(unconsumedReply);
      rasterTracker.retireAll('cycle unmount', false);
      // GPU device replaced at end of cycle settles the unsettled recording safely.
      recordingTracker.retireAll('gpu device replaced', true);
      expect(unsettledRec.disposed).toBe(true);

      // Assert zero live objects & zero bytes in CanvasResourceLedger after every cycle!
      ledger.assertZeroLeaks(`cycle-${cycle}`);
      expect(ledger.stats.live).toBe(0);
      expect(ledger.stats.references).toBe(0);
      expect(ledger.stats.totalBytes).toBe(0);
    }

    // Every single native handle created across all 25 cycles was explicitly disposed exactly once.
    expect(totalCreatedHandles).toBeGreaterThan(200);
    expect(totalDisposedHandles).toBe(totalCreatedHandles);
  });

  it('disposes standalone prepared scenes and evicted preparation cache entries cleanly', () => {
    const keptPic = { dispose: vi.fn() };
    const evictedPic = { dispose: vi.fn() };
    const evictedStroke = { dispose: vi.fn() };
    const standaloneClip = { dispose: vi.fn() };

    const oldCache: SdkPreparationCache = {
      pictures: new Map([['a', keptPic as never], ['b', evictedPic as never]]),
      strokes: new Map([['s1', evictedStroke as never]]),
    };
    const nextCache: SdkPreparationCache = {
      pictures: new Map([['a', keptPic as never]]),
      strokes: new Map(),
    };

    expect(disposePreparationCache(oldCache, nextCache)).toBe(2);
    expect(keptPic.dispose).not.toHaveBeenCalled();
    expect(evictedPic.dispose).toHaveBeenCalledTimes(1);
    expect(evictedStroke.dispose).toHaveBeenCalledTimes(1);

    const scene = {
      stamp: makeStamp(1, 1),
      reconnectPorts: [],
      hasVisualRegions: false,
      nodes: [{ picture: keptPic, clip: { path: standaloneClip }, connection: null, imageParts: null }],
    } as unknown as SdkScene;
    expect(disposeCanvasScene(scene)).toBe(2);
    expect(keptPic.dispose).toHaveBeenCalledTimes(1);
    expect(standaloneClip.dispose).toHaveBeenCalledTimes(1);
  });
});
