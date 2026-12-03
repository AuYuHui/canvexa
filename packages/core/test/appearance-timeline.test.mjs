import { expect, test } from 'vitest';
import { CanvasEngine, hitTest, sampleCanvasAppearance } from '../dist/index.js';
import { jsx } from '../dist/jsx-runtime.js';

const type = 'test.appearance';
const def = {
  type, version: 1, schema: () => true, defaults: { fill: '#304982', width: 80 },
  geometry: ({ width }) => ({ bounds: [0, 0, width, 50],
    ports: [{ id: 'out', direction: 'output', position: [width, 25] }], semantics: { label: 'Appearance card' } }),
  compose: ({ fill, width }) => jsx('rect', { rect: [0, 0, width, 50], fill }, 'panel'),
};
const animation = { frames: [{ atMs: 800, props: { fill: '#245c9d' } },
  { atMs: 2000, props: { fill: '#96387a' }, easing: 'ease-in-out' }, { atMs: 2800, props: { fill: '#1c865e' } }] };

function seed(timeline = animation) {
  const engine = new CanvasEngine('appearance');
  engine.register(def);
  engine.transaction('Author appearance', (tx) => {
    tx.create({ id: 'card', type, appearanceAnimation: timeline });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [240, 40] });
  });
  return engine;
}

function command(program, affine) {
  return { id: program.id, elementGeneration: program.elementGeneration, base: program.stamp, ...(affine ? { affine } : {}) };
}

test('roundtrips immutable authored keyframes and samples the simultaneous blend without changing the document', () => {
  const engine = seed();
  const program = engine.prepareAppearanceTimeline('card');
  const saved = engine.save();
  expect(program.frames.map(({ draw }) => draw[0].fill)).toEqual(['#304982', '#245c9d', '#96387a', '#1c865e']);
  expect(sampleCanvasAppearance(program.frames, NaN)).toBeNull();
  expect(sampleCanvasAppearance(program.frames, -1)).toEqual({ from: 0, to: 0, mix: 0 });
  expect(sampleCanvasAppearance(program.frames, 800)).toEqual({ from: 1, to: 1, mix: 0 });
  expect(sampleCanvasAppearance(program.frames, 1400)).toEqual({ from: 1, to: 2, mix: 0.5 });
  expect(sampleCanvasAppearance(program.frames, 8000)).toEqual({ from: 3, to: 3, mix: 0 });
  expect(Object.isFrozen(program.frames[0])).toBe(true);
  expect(Object.isFrozen(program.frames[1].draw[0])).toBe(true);
  expect(engine.save()).toBe(saved);
  expect(hitTest(engine.scene, [12, 25])).toBe('card');
  engine.replaceDocument(saved);
  expect(engine.document.elements.card.appearanceAnimation).toEqual(animation);
  expect(engine.prepareAppearanceTimeline('card').frames).toEqual(program.frames);
});

test('commits final appearance and affine transform as one undoable scene publication with new port geometry', () => {
  const engine = seed();
  const program = engine.prepareAppearanceTimeline('card');
  const start = engine.document.documentRevision;
  const commit = engine.commitAppearanceTimeline(command(program, { matrix: [1, 0, 0, 1, 30, 10] }));
  expect(commit?.label).toBe('Play appearance timeline');
  expect(engine.document.documentRevision).toBe(start + 1);
  expect(engine.document.elements.card.props).toEqual({ fill: '#1c865e', width: 80 });
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([110, 35]);
  expect(hitTest(engine.scene, [38, 20])).toBe('card');
  expect(() => engine.commitAppearanceTimeline(command(program))).toThrow(expect.objectContaining({ code: 'STALE_APPEARANCE_TIMELINE' }));
  engine.undo();
  expect(engine.document.elements.card.props).toEqual(def.defaults);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([80, 25]);
  engine.redo();
  expect(engine.scene.elements.card.draw[0].fill).toBe('#1c865e');
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([110, 35]);
});

test('rejects changed keyframe geometry and malformed programs without publishing any partial command', () => {
  const engine = seed({ frames: [{ atMs: 800, props: { width: 160 } }] });
  const { stamp, elements } = engine.scene;
  const saved = engine.save();
  const error = expect.objectContaining({ code: 'APPEARANCE_GEOMETRY_CONFLICT' });
  expect(() => engine.prepareAppearanceTimeline('card')).toThrow(error);
  expect(() => engine.commitAppearanceTimeline({ id: 'card', base: stamp, elementGeneration: elements.card.elementGeneration,
    affine: { matrix: [1, 0, 0, 1, 20, 20] } })).toThrow(error);
  expect(engine.save()).toBe(saved);
  expect(() => engine.transaction('Invalid paint motion', (tx) => tx.setAppearanceAnimation('card', { frames: [
    { atMs: 400, props: { fill: '#ffffff' } }, { atMs: 300, props: { fill: '#000000' } },
  ] }))).toThrow(expect.objectContaining({ code: 'INVALID_APPEARANCE_TIMELINE' }));
  engine.transaction('Remove paint motion', (tx) => tx.setAppearanceAnimation('card'));
  expect(engine.prepareAppearanceTimeline('card')).toBeNull();
  expect(engine.save()).not.toContain('appearanceAnimation');
});

test('prepares and commits options for the same installed shader program', () => {
  const engine = new CanvasEngine('animated-shader');
  const source = 'uniform float color; half4 main(float2 p) { return half4(color, 0.0, 0.0, 1.0); }';
  engine.registerShaderEffect({ key: 'test.animation', version: 1, source, uniforms: [{ name: 'color', size: 1 }],
    schema: (value) => typeof value === 'number' && value >= 0 && value <= 1, prepare: (value) => [value] },
  () => ({ backend: 'skia.v3', source, uniformFloats: 1, uniforms: [{ name: 'color', size: 1, slot: 0 }] }));
  engine.transaction('Create shader animation', (tx) => tx.create({ id: 'card', type: 'rect', props: { width: 100, height: 66, fill: '#221517' },
    effect: { key: 'test.animation', version: 1, options: 0.2 }, appearanceAnimation: { frames: [{ atMs: 300, effectOptions: 0.8 }] } }));
  const program = engine.prepareAppearanceTimeline('card');
  expect(program.frames.map(({ draw }) => draw[0].shaderFill.uniforms)).toEqual([[0.2], [0.8]]);
  engine.commitAppearanceTimeline(command(program));
  expect(engine.document.elements.card.effect.options).toBe(0.8);
  expect(engine.scene.elements.card.draw[0].shaderFill.uniforms).toEqual([0.8]);
  engine.unregisterEffectPlugin('test.animation');
  expect(() => engine.prepareAppearanceTimeline('card')).toThrow(expect.objectContaining({ code: 'UNAVAILABLE_APPEARANCE_TARGET' }));
});
