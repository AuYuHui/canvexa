import { expect, test, vi } from 'vitest';
import { CanvasEngine, hitTest } from '../dist/index.js';
import { jsx } from '../dist/jsx-runtime.js';
import { exportCanvasSvg } from '../dist/svg.js';

const type = 'test.lod';
const bounds = [0, 0, 80, 60];
const detail = { kind: 'rect', rect: bounds, fill: '#28578e' };
const compact = { kind: 'rect', rect: [12, 8, 56, 44], fill: '#b27c23' };
const level = { enterBelowDp: 40, exitAboveDp: 54, prepare: () => [compact] };
const definition = {
  type, version: 1, defaults: {}, schema: () => true,
  prepare: () => ({ bounds, draw: [detail], ports: [{ id: 'out', position: [80, 30], direction: 'output' }],
    semantics: { label: 'Card', role: 'button', actions: ['select'] } }),
  renderPolicy: { cache: 'picture', lod: [level] },
};

test('carries raster intent as a render policy for the host', () => {
  const engine = new CanvasEngine('raster-policy');
  engine.register({ ...definition, renderPolicy: { cache: 'raster' } });
  engine.transaction('Add card', (tx) => tx.create({ id: 'card', type }));
  expect(engine.scene.elements.card.renderPolicy).toEqual({ cache: 'raster' });
  expect(engine.save()).not.toContain('raster"');
});

test('keeps compact instructions immutable and preserves document, hit, port and export detail', () => {
  const callback = vi.fn(() => [compact]);
  const engine = new CanvasEngine('detail');
  engine.register({ ...definition, renderPolicy: { cache: 'picture', lod: [{ ...level, prepare: callback }] } });
  engine.transaction('Add card', (tx) => tx.create({ id: 'card', type }));
  const { renderPolicy, ports, semantics } = engine.scene.elements.card;
  expect(renderPolicy).toEqual({ cache: 'picture', lod: [{ enterBelowDp: 40, exitAboveDp: 54, draw: [compact] }] });
  expect(Object.isFrozen(renderPolicy.lod[0].draw[0].rect)).toBe(true);
  const calls = callback.mock.calls.length;
  expect(hitTest(engine.scene, [2, 2])).toBe('card');
  expect(ports[0]).toMatchObject({ id: 'out', position: [80, 30] });
  expect(semantics.label).toBe('Card');
  const saved = engine.save();
  expect(saved).not.toMatch(/enterBelowDp|renderPolicy/);
  const svg = exportCanvasSvg(engine, { elementIds: ['card'] });
  expect(svg.source).toContain(detail.fill);
  expect(svg.source).not.toContain(compact.fill);
  expect(callback).toHaveBeenCalledTimes(calls);
  engine.replaceDocument(saved);
  expect(engine.scene.elements.card.renderPolicy).toEqual(renderPolicy);
});

test('rejects inverted and overlapping thresholds without publishing a partial registry update', () => {
  const engine = new CanvasEngine('thresholds');
  engine.register(definition);
  engine.transaction('Add card', (tx) => tx.create({ id: 'card', type }));
  const original = engine.scene;
  for (const lod of [[], [{ ...level, enterBelowDp: 54 }], [level, { ...level, enterBelowDp: 20, exitAboveDp: 44 }],
    [{ ...level, exitAboveDp: Infinity }]]) {
    expect(() => engine.register({ ...definition, type: 'test.invalid-lod', renderPolicy: { lod } })).toThrow(/LOD/);
    expect(engine.scene).toBe(original);
  }
});

test('leaves the previous document and scene active when a prop change produces invalid LOD', () => {
  const engine = new CanvasEngine('lod-rollback');
  engine.register({ ...definition, renderPolicy: { lod: [{ ...level, prepare: ({ invalid }) =>
    [invalid ? { ...compact, rect: [40, 40, 80, 60] } : compact] }] } });
  engine.transaction('Add card', (tx) => tx.create({ id: 'card', type }));
  const scene = engine.scene;
  const document = engine.document;
  expect(() => engine.transaction('Invalid compact level', (tx) => tx.setProps('card', { invalid: true }))).toThrow(/exceeds the element bounds/);
  expect(engine.scene).toBe(scene);
  expect(engine.document).toBe(document);
});

test('rejects compact drawings that escape the bounds, introduce media or exceed the command budget', () => {
  const engine = new CanvasEngine('invalid-compact');
  for (const [draw, message] of [
    [[{ ...compact, rect: [-1, 0, 80, 60] }], /exceeds the element bounds/],
    [[{ kind: 'line', from: [0, 12], to: [50, 12], width: 5, color: '#335588' }], /exceeds the element bounds/],
    [[{ kind: 'image', rect: bounds, assetId: 'new-asset' }], /vector instructions/],
    [Array.from({ length: 17 }, () => compact), /16 draw instructions/],
  ]) {
    expect(() => engine.register({ ...definition, renderPolicy: { lod: [{ ...level, prepare: () => draw }] } })).toThrow(message);
  }
});

test('supports a Composite with whole-element selection and rejects hidden per-visual affordances', () => {
  const { prepare: _prepare, ...base } = definition;
  const engine = new CanvasEngine('composite-lod');
  const composite = { ...base, type: 'test.composite-lod', geometry: () => ({ bounds }),
    compose: () => jsx('rect', { rect: bounds, fill: detail.fill }, 'card-face') };
  engine.register(composite);
  engine.transaction('Add composite', (tx) => tx.create({ id: 'card', type: composite.type }));
  expect(engine.scene.elements.card.visualKeys).toEqual(['card-face']);
  expect(engine.scene.elements.card.renderPolicy.lod[0].draw).toEqual([compact]);
  expect(() => engine.register({ ...composite, type: 'test.composite-hit-lod',
    compose: () => jsx('rect', { rect: bounds, fill: detail.fill, hit: { bounds, action: 'select' } }, 'card-face') }))
    .toThrow(/per-visual hit regions/);
});
