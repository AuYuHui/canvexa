import { CanvasEngine, type CameraPose } from '@canvexa/core';
import {
  CanvasResourceLedger,
  emptyCanvasScene,
  encodeCanvasSceneSnapshot,
  ImageCache,
  SceneResourceLifecycle,
} from '@canvexa/react-native/interaction';

export const FLOATING_ORIGIN_POSITIVE_ANCHOR = 999_500;
export const FLOATING_ORIGIN_NEGATIVE_ANCHOR = -999_500;

export function createP1PaintIsolationEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-paint-isolation');
  engine.transaction('Seed P1 bitmap mask & group isolation fixture', (tx) => {
    tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });

    // Alpha bitmap-masked vector shape
    tx.create({
      id: 'alpha-masked',
      type: 'rect',
      transform: { matrix: [1, 0, 0, 1, 36, 44] },
      props: {
        width: 140,
        height: 110,
        gradientFill: {
          kind: 'linear',
          from: [0, 0],
          to: [140, 110],
          stops: [{ offset: 0, color: '#ff6b57' }, { offset: 1, color: '#4c8dff' }],
        },
        mask: { kind: 'bitmap', assetId: 'tile', mode: 'alpha', bounds: [8, 8, 124, 94] },
      },
    });

    // Luminance bitmap-masked imageFill + effects
    tx.create({
      id: 'luma-masked-image',
      type: 'rect',
      transform: { matrix: [1, 0, 0, 1, 212, 44] },
      props: {
        width: 140,
        height: 110,
        imageFill: { assetId: 'tile', fit: 'cover' },
        mask: { kind: 'bitmap', assetId: 'tile', mode: 'luminance', bounds: [0, 0, 140, 110] },
        effects: { blur: 2, blend: 'overlay' },
      },
    });

    // Cross-element isolated group with group blend + opacity (children share one saveLayer)
    tx.create({
      id: 'backdrop',
      type: 'rect',
      transform: { matrix: [1, 0, 0, 1, 36, 194] },
      props: { width: 320, height: 140, fill: '#35608a' },
    });
    tx.create({
      id: 'isolated-group',
      type: 'group',
      transform: { matrix: [1, 0, 0, 1, 56, 208] },
      props: {
        isolation: 'isolate',
        blend: 'multiply',
        opacity: 0.78,
        mask: { kind: 'bitmap', assetId: 'tile', mode: 'alpha', bounds: [0, 0, 260, 116] },
      },
    });
    tx.create({
      id: 'group-child-a',
      type: 'rect',
      parentId: 'isolated-group',
      transform: { matrix: [1, 0, 0, 1, 10, 10] },
      props: { width: 120, height: 84, fill: '#f3a950', effects: { blend: 'color-dodge' } },
    });
    tx.create({
      id: 'group-child-b',
      type: 'ellipse',
      parentId: 'isolated-group',
      transform: { matrix: [1, 0, 0, 1, 92, 22] },
      props: { width: 120, height: 84, fill: '#65e2b5', effects: { blend: 'difference' } },
    });

    // Isolated frame with vector mask + hard-light blend
    tx.create({
      id: 'isolated-frame',
      type: 'frame',
      transform: { matrix: [1, 0, 0, 1, 396, 44] },
      props: {
        width: 164,
        height: 290,
        fill: '#23354d',
        isolation: 'isolate',
        blend: 'hard-light',
        mask: {
          kind: 'vector',
          fillRule: 'nonzero',
          contours: [{
            from: [12, 12],
            closed: true,
            segments: [
              { kind: 'line', to: [152, 12] },
              { kind: 'line', to: [152, 278] },
              { kind: 'line', to: [12, 278] },
            ],
          }],
        },
      },
    });
    tx.create({
      id: 'frame-child',
      type: 'rect',
      parentId: 'isolated-frame',
      transform: { matrix: [1, 0, 0, 1, 24, 32] },
      props: { width: 116, height: 226, fill: '#be9aff', effects: { blend: 'exclusion' } },
    });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

export function createFloatingOriginEngine(): CanvasEngine {
  const engine = new CanvasEngine('floating-origin-extreme');
  engine.transaction('Seed ±1,000,000 floating origin fixture', (tx) => {
    tx.create({
      id: 'source',
      type: 'rect',
      transform: { matrix: [1, 0, 0, 1, FLOATING_ORIGIN_POSITIVE_ANCHOR, FLOATING_ORIGIN_POSITIVE_ANCHOR] },
      props: {
        width: 120,
        height: 80,
        fill: '#4d96ff',
        stroke: { color: '#ffffff', width: 2 },
      },
    });
    tx.create({
      id: 'far-peer',
      type: 'ellipse',
      transform: { matrix: [1, 0, 0, 1, FLOATING_ORIGIN_POSITIVE_ANCHOR + 180.375, FLOATING_ORIGIN_POSITIVE_ANCHOR + 32.25] },
      props: { width: 96, height: 96, fill: '#59dfa2', stroke: { color: '#101722', width: 2 } },
    });
    tx.create({
      id: 'neg-anchor',
      type: 'rect',
      transform: { matrix: [1, 0, 0, 1, FLOATING_ORIGIN_NEGATIVE_ANCHOR, FLOATING_ORIGIN_NEGATIVE_ANCHOR] },
      props: { width: 140, height: 90, fill: '#ff856e', stroke: { color: '#ffffff', width: 2 } },
    });
    tx.connect(
      'far-wire',
      { point: [FLOATING_ORIGIN_POSITIVE_ANCHOR + 120, FLOATING_ORIGIN_POSITIVE_ANCHOR + 40] },
      { point: [FLOATING_ORIGIN_POSITIVE_ANCHOR + 180.375, FLOATING_ORIGIN_POSITIVE_ANCHOR + 80.25] },
      '0-far-wire',
      { route: 'bezier', label: '+1M edge', style: { color: '#ffd166', width: 2, arrowheads: 'target' } },
    );
  });
  engine.replaceDocument(engine.save());
  return engine;
}

export function floatingOriginCameraFor(anchor: number, zoom: number, width: number, height: number): CameraPose {
  return {
    x: width * 0.5 - (anchor + 60) * zoom,
    y: height * 0.5 - (anchor + 40) * zoom,
    zoom,
  };
}

export interface LedgerRemountSoakReport {
  readonly cycles: number;
  readonly passed: boolean;
  readonly live: number;
  readonly references: number;
  readonly totalBytes: number;
  readonly peakLive: number;
  readonly peakBytes: number;
  readonly disposedHandles: number;
  readonly leakedHandles: number;
  readonly error?: string;
}

/** Runs a real N-cycle mount/unmount & scene-swap soak against CanvasResourceLedger, SceneResourceLifecycle, and ImageCache. */
export async function runLedgerRemountSoakProbe(cycles = 20): Promise<LedgerRemountSoakReport> {
  const ledger = new CanvasResourceLedger();
  let aliveHandles = 0;
  let disposedHandles = 0;

  const allocHandle = () => {
    aliveHandles += 1;
    let freed = false;
    return {
      dispose() {
        if (freed) return;
        freed = true;
        aliveHandles -= 1;
        disposedHandles += 1;
      },
    };
  };

  try {
    for (let cycle = 1; cycle <= cycles; cycle += 1) {
      const gpuGeneration = Math.floor((cycle - 1) / 5) + 1;
      const surfaceGeneration = cycle;
      const stamp1 = {
        documentId: `soak-${cycle}`,
        documentGeneration: cycle,
        documentRevision: 1,
        sceneRevision: 1,
        registryRevision: 1,
        metricsRevision: 0,
      };
      const stamp2 = { ...stamp1, documentRevision: 2, sceneRevision: 2 };

      const lifecycle = new SceneResourceLifecycle(ledger, { gpuGeneration, surfaceGeneration });
      const sharedPic = allocHandle();
      const oldPic = allocHandle();
      const newPic = allocHandle();
      const scene1 = {
        ...emptyCanvasScene(stamp1),
        nodes: [{ picture: sharedPic }, { picture: oldPic }],
      };
      const scene2 = {
        ...emptyCanvasScene(stamp2),
        nodes: [{ picture: sharedPic }, { picture: newPic }],
      };

      lifecycle.publish(1, scene1 as never, encodeCanvasSceneSnapshot(scene1 as never));
      lifecycle.complete(1, true);
      lifecycle.publish(2, scene2 as never, encodeCanvasSceneSnapshot(scene2 as never));
      lifecycle.complete(2, true);
      lifecycle.flushRetired();

      const cache = new ImageCache(
        async () => {
          const handle = allocHandle();
          return { image: handle, bytes: 8192, discard: () => handle.dispose() };
        },
        () => {},
        undefined,
        ledger,
      );
      cache.setGenerations({ gpuGeneration, surfaceGeneration });
      cache.sync([{
        key: `img-${cycle}`,
        asset: { id: 'a', contentId: `c-${cycle}`, uri: 'asset:fixture-tile', version: 1 },
        documentGeneration: cycle,
      }]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      cache.sync([]);
      cache.flushRetired();
      cache.dispose();
      lifecycle.close();
      ledger.assertZeroLeaks(`soak cycle ${cycle}`);
    }

    const stats = ledger.stats;
    return {
      cycles,
      passed: stats.live === 0 && stats.references === 0 && stats.totalBytes === 0 && aliveHandles === 0,
      live: stats.live,
      references: stats.references,
      totalBytes: stats.totalBytes,
      peakLive: stats.peakLive,
      peakBytes: stats.peakBytes,
      disposedHandles,
      leakedHandles: aliveHandles,
    };
  } catch (error) {
    const stats = ledger.stats;
    return {
      cycles,
      passed: false,
      live: stats.live,
      references: stats.references,
      totalBytes: stats.totalBytes,
      peakLive: stats.peakLive,
      peakBytes: stats.peakBytes,
      disposedHandles,
      leakedHandles: aliveHandles,
      error: String(error),
    };
  }
}
