import { describe, expect, it, vi } from 'vitest';
import { CanvasResourceLedger, emptyCanvasScene, encodeCanvasSceneSnapshot, ImageCache, SceneResourceLifecycle } from '../dist/interaction.js';

const stamp = { documentId: 'doc', documentGeneration: 3, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0 };
const scope = { documentGeneration: stamp.documentGeneration };
const image = { kind: 'image', owner: 'decode', size: { bytes: 4096, source: 'estimated' }, ...scope };
const resident = { runtime: 'rn', stage: 'active', purpose: 'cache', ...scope };
const exportHolder = { runtime: 'export', stage: 'in-flight', purpose: 'job', ...scope };

describe('resource ownership', () => {
  it('counts shared bytes once and releases only after the last holder ends', () => {
    const ledger = new CanvasResourceLedger(() => 12);
    const identity = {};
    const cache = ledger.retain(identity, image, resident);
    const job = ledger.retain(identity, image, exportHolder);
    expect(cache.id).toBe(job.id);
    expect(ledger.stats).toMatchObject({ live: 1, references: 2, estimatedBytes: 4096 });
    expect(ledger.inspect(cache.id)).toMatchObject({ createdAt: 12, holders: [resident, exportHolder] });
    expect(cache.release('cache evicted')).toBe(true);
    expect(cache.release('late duplicate')).toBe(false);
    expect(ledger.stats).toMatchObject({ live: 1, references: 1, released: 0 });
    expect(job.release('export finished')).toBe(true);
    expect(job.move(resident)).toBe(false);
    expect(ledger.stats).toMatchObject({ live: 0, estimatedBytes: 0, lastReleased: { reason: 'export finished' } });
  });

  it('keeps a shared Picture active during a failed install, then releases all app claims at close', () => {
    const resources = new SceneResourceLifecycle();
    const picture = { REANIMATED_MAGIC_KEY: true };
    const first = { ...emptyCanvasScene(stamp), nodes: [{ picture }] };
    const next = { ...first, stamp: { ...stamp, sceneRevision: 2 } };
    resources.publish(1, first, encodeCanvasSceneSnapshot(first));
    resources.complete(1, true);
    resources.publish(2, next, encodeCanvasSceneSnapshot(next));
    expect(resources.ledger.stats).toMatchObject({ live: 4, references: 5, unknownSize: 3 });
    resources.complete(1, false);
    expect(resources.ledger.stats.references).toBe(5);
    resources.complete(2, false);
    expect(resources.ledger.stats).toMatchObject({ live: 2, references: 2 });
    resources.close();
    expect(resources.ledger.stats).toMatchObject({ live: 0, references: 0 });
  });

  it('frees the export image pin when a deleted asset leaves its frozen export', async () => {
    const ledger = new CanvasResourceLedger();
    const discard = vi.fn();
    const cache = new ImageCache(async () => ({ image: {}, bytes: 4096, discard }), () => {}, undefined, ledger);
    const request = { key: 'one', asset: { id: 'one' }, ...scope };
    cache.sync([request]);
    await vi.waitFor(() => expect(ledger.stats.live).toBe(1));
    const pin = cache.pin([request]);
    expect(pin?.get('one').status).toBe('ready');
    cache.sync([]);
    expect(ledger.stats).toMatchObject({ live: 1, references: 2, estimatedBytes: 4096 });
    pin.release();
    expect(ledger.stats).toMatchObject({ live: 0, references: 0 });
    expect(discard).not.toHaveBeenCalled();
  });
});
