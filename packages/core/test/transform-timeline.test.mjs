import assert from 'node:assert/strict';
import { test } from 'vitest';
import { CanvasEngine, prepareTransformTimeline, sampleTransformTimeline } from '../dist/index.js';

const identity = [1, 0, 0, 1, 0, 0];
const tween = { kind: 'tween', durationMs: 300, to: { translation: [30, 10] } };

test('seeks a sequence of parallel path, keyframes and scale without keeping a playback clock', () => {
  const timeline = prepareTransformTimeline({ kind: 'sequence', children: [
    { kind: 'parallel', children: [
      { kind: 'path', durationMs: 800, segments: [
        { kind: 'quad', control: [40, -20], to: [80, 0] },
        { kind: 'line', to: [80, 40] },
      ] },
      { kind: 'keyframes', frames: [
        { atMs: 400, to: { rotation: Math.PI / 2 } },
        { atMs: 800, to: { rotation: Math.PI } },
      ] },
      { kind: 'tween', durationMs: 400, to: { scale: [4, 1] } },
    ] },
    { kind: 'tween', durationMs: 200, to: { translation: [100, 60], rotation: 0, scale: [1, 1] } },
  ] });
  assert.equal(timeline.durationMs, 1000);
  const at = (time) => sampleTransformTimeline(timeline, time);
  assert.deepEqual(at(-10), identity);
  assert.equal(at(200)[4], 40);
  assert.equal(at(200)[5], -10);
  assert.ok(Math.abs(Math.hypot(at(200)[0], at(200)[1]) - 2) < 1e-10);
  assert.deepEqual(at(600).slice(4), [80, 20]);
  assert.deepEqual(at(900).slice(4), [90, 50]);
  assert.deepEqual(at(5000), [1, 0, -0, 1, 100, 60]);
  assert.deepEqual(at(200), at(200));
  assert.equal(at(Infinity), null);
});

test('springs provide deterministic seek samples and reach the authored endpoint at the declared duration', () => {
  const to = { translation: [100, 42] };
  for (const dampingRatio of [0.4, 1, 3]) {
    const timeline = prepareTransformTimeline({ kind: 'spring', durationMs: 1000, frequencyHz: 3, dampingRatio, to });
    const sample = (time) => sampleTransformTimeline(timeline, time)[4];
    assert.equal(sample(0), 0);
    assert.equal(sample(1000), 100);
    assert.equal(sample(50), sample(50));
    assert.ok(sample(50) > 0);
    assert.ok(Math.abs(sample(999.999) - 100) < 1e-5);
    if (dampingRatio < 1) assert.ok(sample(180) > 100);
    else assert.ok(sample(180) < 100);
  }
});

test('invalid overlapping tracks and malformed keyframes roll back author transactions', () => {
  const engine = new CanvasEngine('timelines');
  engine.transaction('Seed', (tx) => tx.create({ id: 'box', type: 'rect' }));
  const valid = engine.save();
  const exclusive = { kind: 'parallel', children: [tween, tween] };
  const badKeys = { kind: 'keyframes', frames: [
    { atMs: 10, to: { rotation: 1 } }, { atMs: 9, to: { rotation: 2 } },
  ] };
  for (const invalid of [exclusive, badKeys, { kind: 'tween', durationMs: 1000, to: { scale: [0, 1] } }]) {
    assert.throws(() => engine.transaction('Bad animation', (tx) => tx.setAnimation('box', invalid)),
      { code: 'INVALID_TIMELINE' });
    assert.equal(engine.save(), valid);
  }
});

test('author timeline data survives JSON, duplicate and history while only the final matrix is committed', () => {
  const engine = new CanvasEngine('timelines');
  const program = structuredClone(tween);
  engine.transaction('Seed', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: { width: 300, height: 300 } });
    tx.create({ id: 'box', type: 'rect', parentId: 'frame', layout: { x: { anchor: 'start', offset: 28 } }, animation: program });
  });
  program.to.translation[0] = 300;
  engine.replaceDocument(engine.save());
  const before = engine.scene.elements.box.worldMatrix;
  const timeline = prepareTransformTimeline(engine.document.elements.box.animation);
  for (const time of [120, 20, 300, 0]) sampleTransformTimeline(timeline, time);
  assert.equal(engine.document.documentRevision, 1);
  assert.deepEqual(engine.scene.elements.box.worldMatrix, before);
  const endpoint = sampleTransformTimeline(timeline, timeline.durationMs);
  engine.transaction('Play timeline', (tx) => tx.transformSelection(['box'], endpoint));
  assert.deepEqual(engine.scene.elements.box.worldMatrix.slice(4), [58, 10]);
  assert.deepEqual(JSON.parse(engine.save()).elements.box.animation, tween);
  engine.undo();
  assert.deepEqual(engine.scene.elements.box.worldMatrix, before);
  engine.redo();
  assert.deepEqual(engine.scene.elements.box.worldMatrix.slice(4), [58, 10]);
  let duplicated;
  engine.transaction('Duplicate and clear animation', (tx) => {
    duplicated = tx.duplicate(['box']).roots[0];
    tx.setAnimation('box');
  });
  assert.deepEqual(JSON.parse(engine.save()).elements[duplicated].animation, tween);
  assert.equal(engine.document.elements.box.animation, undefined);
});
