import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CanvasEngine, CanvasError, hitTest } from '@canvexa/core';

function makeGrid(count) {
  const elements = {};
  for (let index = 0; index < count; index += 1) {
    const order = String(index).padStart(6, '0');
    const id = `rect-${order}`;
    elements[id] = {
      id, type: 'rect', version: 1, parentId: null, order,
      transform: { matrix: [1, 0, 0, 1, (index % 500) * 32, Math.floor(index / 500) * 32] },
      props: { width: 20, height: 20, fill: '#67adbf' },
    };
  }
  return JSON.stringify({ schemaVersion: 1, id: `b08-grid-${count}`, documentRevision: 1, elements, assets: {} });
}

const samples = [];
const engine = new CanvasEngine('b08-baseline');
for (const elements of [10_000, 10_001, 100_000]) {
  const serialized = makeGrid(elements);
  const baseline = engine.scene;
  const input = { elements, characters: serialized.length,
    sha256: createHash('sha256').update(serialized).digest('hex') };
  try {
    const scene = engine.replaceDocument(serialized);
    assert.equal(scene.order.length, elements);
    const firstHit = hitTest(scene, [10, 10]);
    const last = elements - 1;
    const lastHit = hitTest(scene, [(last % 500) * 32 + 10, Math.floor(last / 500) * 32 + 10]);
    assert.equal(firstHit, 'rect-000000');
    assert.equal(lastHit, `rect-${String(last).padStart(6, '0')}`);
    samples.push({ ...input, result: 'accepted', documentRevision: scene.stamp.documentRevision, firstHit, lastHit });
  } catch (error) {
    if (!(error instanceof CanvasError)) throw error;
    assert.equal(engine.scene, baseline);
    samples.push({ ...input, result: 'rejected', code: error.code, message: error.message,
      previousSceneElements: baseline.order.length });
  }
}

console.log(JSON.stringify({ workload: 'B08 document admission baseline', device: `${process.platform} ${process.arch}`,
  runtime: process.version, configuration: 'Node, public Core API', samples }, null, 2));
