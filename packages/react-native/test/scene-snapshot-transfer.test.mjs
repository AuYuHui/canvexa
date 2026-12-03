import { describe, expect, it } from 'vitest';
import { decodeCanvasSceneSnapshot, emptyCanvasScene, encodeCanvasSceneSnapshot } from '../dist/interaction.js';

const stamp = { documentId: 'wire', documentGeneration: 1, documentRevision: 3, sceneRevision: 4, registryRevision: 2, metricsRevision: 0 };

describe('compact scene transfer', () => {
  it('deduplicates native handles while preserving ordered nodes, an index and exact portable fields', () => {
    const picture = { REANIMATED_MAGIC_KEY: true };
    const paint = Float32Array.from([0.2, 0.5, 0.6, 1]);
    const hit = () => true;
    const scene = { ...emptyCanvasScene(stamp), nodes: [
      { id: '\u00001', picture, paint, transform: [1, 0, 0, 1, -0, 5], optional: undefined },
      { id: '__proto__', picture, evaluate: hit, clip: null },
    ], viewIndex: { all: [0, 1], always: [], cells: { '-1,0': [1] } } };
    const packet = encodeCanvasSceneSnapshot(scene);
    expect(packet.handles).toStrictEqual([picture, paint, hit]);
    const restored = decodeCanvasSceneSnapshot(packet);
    expect(restored).toStrictEqual(scene);
    expect(restored.nodes[0].picture).toBe(restored.nodes[1].picture);
    expect(restored.nodes[0].paint).toBe(paint);
    expect(restored.nodes[1].evaluate).toBe(hit);
  });

  it('rejects an inconsistent stamp, truncated handles and incomplete snapshots', () => {
    const scene = { ...emptyCanvasScene(stamp), nodes: [{ id: 'first', picture: { REANIMATED_MAGIC_KEY: true } }] };
    const packet = encodeCanvasSceneSnapshot(scene);
    expect(() => decodeCanvasSceneSnapshot({ ...packet, stamp: { ...stamp, sceneRevision: 5 } })).toThrow('Invalid prepared scene snapshot');
    expect(() => decodeCanvasSceneSnapshot({ ...packet, handles: [] })).toThrow('Invalid prepared scene handle');
    expect(() => decodeCanvasSceneSnapshot({ ...packet, nodeCount: 2 })).toThrow('Invalid prepared scene snapshot');
  });
});
