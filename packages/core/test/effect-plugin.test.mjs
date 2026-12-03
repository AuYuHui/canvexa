import { expect, test, vi } from 'vitest';
import { CanvasEngine, CanvasExporter, captureCanvasFragment, EFFECT_PLUGIN_OPTION_LIMIT, getEditableCanvasPath, getElementDrawBounds,
  hitTest, solvePathControl } from '../dist/index.js';

const key = 'test.vector-effect';
const redBlue = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
const options = { shadow: true };
const effect = { key, version: 1, options };
const plugin = () => ({ key, version: 1, schema: (value) => typeof value?.shadow === 'boolean',
  prepare: vi.fn(({ shadow }) => ({ colorMatrix: redBlue, ...(shadow ? { shadow: { offset: [18, 3], sigma: 4, color: '#3478ff' } } : {}) })) });

function seed(authorEffect, props = {}) {
  const engine = new CanvasEngine('effect-plugin');
  engine.transaction('Seed clipped paint', (tx) => {
    tx.create({ id: 'clip', type: 'frame', props: { width: 100, height: 60 } });
    tx.create({ id: 'card', type: 'rect', parentId: 'clip', effect: authorEffect,
      transform: { matrix: [1, 0, 0, 1, 41, 12] }, props: { width: 50, height: 30, fill: '#dc762f', ...props } });
  });
  return engine;
}

test('effect registration updates frozen paint and draw bounds while preserving the document and geometric hit', async () => {
  const engine = seed(effect);
  const author = engine.document;
  const before = engine.scene.stamp;
  const oldGuard = engine.captureTransform('card');
  expect(engine.scene.elements.card).toMatchObject({ effectPluginUnavailable: true, worldBounds: [41, 12, 50, 30] });
  const layer = plugin();
  engine.registerEffectPlugin(layer);
  expect(Object.isFrozen(layer.prepare.mock.calls[0][0])).toBe(true);
  expect(engine.scene.stamp.registryRevision).toBe(before.registryRevision + 1);
  expect(engine.document).toBe(author);
  expect(engine.scene.elements.card.effectPluginUnavailable).toBeUndefined();
  expect(engine.scene.elements.card.draw[0].effects.colorMatrix).toEqual(redBlue);
  expect(engine.scene.elements.card.worldBounds).toEqual([41, 1, 82, 58]);
  expect(getElementDrawBounds(engine.scene, 'card')).toEqual([41, 1, 59, 58]);
  expect(hitTest(engine.scene, [65, 30])).toBe('card');
  expect(hitTest(engine.scene, [95, 30])).toBe('clip');
  expect(engine.commitTransform({ originId: 'stale-effect', sequence: 1, guard: oldGuard, delta: [8, 0] }).status).toBe('rejected');
  const encode = vi.fn(async () => ({ bytes: Uint8Array.of(1) }));
  const exporter = new CanvasExporter({ id: 'effect-snapshot', fonts: [], render: encode });
  const snapshot = exporter.capture(engine, { target: { elementIds: ['card'] }, format: 'png' });
  engine.unregisterEffectPlugin(key);
  expect(engine.scene.elements.card.draw[0].kind).toBe('rect');
  expect(engine.document).toBe(author);
  expect(snapshot.region).toEqual([41, 1, 59, 58]);
  await exporter.start(snapshot).result;
  expect(encode.mock.calls[0][0].scene.elements.card.draw[0].effects.colorMatrix).toEqual(redBlue);
});

test('versioned fallback and effect options survive history, clipboard and reload', () => {
  const engine = seed(undefined, { effects: { filter: 'grayscale' } });
  const layer = plugin();
  engine.registerEffectPlugin({ ...layer, version: 2 });
  const ref = { ...effect, fallback: { filter: 'invert' } };
  engine.transaction('Apply effect', (tx) => tx.setEffect('card', ref));
  expect(engine.document.documentRevision).toBe(2);
  expect(layer.prepare).not.toHaveBeenCalled();
  expect(engine.scene.elements.card.draw[0].effects).toEqual({ filter: 'invert' });
  engine.undo();
  expect(engine.scene.elements.card.draw[0].effects).toEqual({ filter: 'grayscale' });
  engine.redo();
  expect(engine.scene.elements.card.draw[0].effects).toEqual({ filter: 'invert' });
  engine.unregisterEffectPlugin(key);
  const saved = engine.save();
  engine.replaceDocument(saved);
  expect(engine.save()).toBe(saved);
  expect(engine.scene.elements.card.effectPluginUnavailable).toBe(true);
  const clip = captureCanvasFragment(engine, ['card']);
  const pasted = engine.pasteDocument(JSON.stringify(clip.document), clip.roots, [10, 0]);
  expect(engine.document.elements[pasted.roots[0]].effect).toEqual(ref);
  engine.registerEffectPlugin(layer);
  expect(engine.scene.elements.card.draw[0].effects.colorMatrix).toEqual(redBlue);
  expect(engine.scene.elements[pasted.roots[0]].draw[0].effects.colorMatrix).toEqual(redBlue);
});

test('invalid plugin options, matrix alpha, targets and layer budgets reject atomically', () => {
  const engine = seed(effect);
  const layer = plugin();
  const old = engine.scene;
  expect(() => engine.registerEffectPlugin({ ...layer, prepare: () => ({ colorMatrix: [...redBlue.slice(0, 19), 1] }) }))
    .toThrow(/preserve alpha/i);
  expect(() => engine.registerEffectPlugin({ ...layer, prepare: () => ({ custom: 'unpublished' }) })).toThrow(/unknown property/i);
  expect(engine.scene).toBe(old);
  engine.registerEffectPlugin(layer);
  expect(() => engine.transaction('Options beyond contract', (tx) => tx.setEffect('card', { ...effect, options: [] })))
    .toThrow(expect.objectContaining({ code: 'INVALID_EFFECT_PLUGIN_OPTIONS' }));
  expect(() => engine.transaction('Oversized options', (tx) => tx.setEffect('card', { ...effect, options: 'x'.repeat(EFFECT_PLUGIN_OPTION_LIMIT) })))
    .toThrow(/options are too large/i);
  expect(() => engine.transaction('Layer too large', (tx) => tx.setProps('card', { width: 2050, height: 1990, fill: '#476523' })))
    .toThrow(/local effect layer budget/i);
  expect(() => engine.transaction('Apply to container', (tx) => tx.setEffect('clip', effect))).toThrow(/single drawable/i);
  expect(() => engine.transaction('Apply to text', (tx) => tx.create({ id: 'text', type: 'text', effect }))).toThrow(/vector drawable/i);
  expect(engine.document.documentRevision).toBe(1);
  expect(engine.document.elements.card.props.width).toBe(50);
});

test('path handles preview the prepared effect and commit the same expanded geometry', () => {
  const engine = new CanvasEngine('path-effect');
  const layer = plugin();
  engine.registerEffectPlugin(layer);
  engine.transaction('Draw vector with effect', (tx) => tx.create({ id: 'path', type: 'path', effect,
    props: { contours: [{ from: [0, 0], closed: true, segments: [
      { kind: 'line', to: [36, 0] }, { kind: 'line', to: [36, 28] }, { kind: 'line', to: [0, 28] },
    ] }], fill: '#ce8824' } }));
  const edit = { id: 'path', address: { contour: 0, segment: 0, part: 'to' }, world: [53, 0],
    base: engine.scene.stamp, elementGeneration: engine.scene.elements.path.elementGeneration };
  const prepared = getEditableCanvasPath(engine, 'path');
  const preview = solvePathControl(prepared, engine.scene.elements.path.worldMatrix, edit.address, edit.world);
  expect(layer.prepare).toHaveBeenCalledTimes(1);
  expect(preview.changed).toBe(true);
  expect(engine.commitPathControl(edit)).not.toBeNull();
  expect(layer.prepare).toHaveBeenCalledTimes(1);
  expect(engine.scene.elements.path.bounds).toEqual(preview.bounds);
  expect(engine.scene.elements.path.draw[0].effects).toEqual(preview.shape.effects);
});
