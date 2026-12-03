import { expect, test } from 'vitest';
import { CanvasEngine, hitTest, isScenePointVisible } from '@canvexa/core';

function make(type, props) {
  const engine = new CanvasEngine('paint-test');
  engine.transaction('Draw', (tx) => tx.create({ id: 'shape', type, props }));
  return engine;
}

const stroke = { color: '#33cc66', width: 2 };

test('rectangles support four independent radii and preserve the old fill-only representation', () => {
  const rectangular = make('rect', { width: 100, height: 80, fill: '#585fec' });
  expect(rectangular.scene.elements.shape.draw[0].kind).toBe('rect');
  const engine = make('rect', { width: 100, height: 80, fill: '#585fec', cornerRadii: [32, 0, 12, 2] });
  expect(engine.scene.elements.shape.bounds).toStrictEqual([0, 0, 100, 80]);
  expect(hitTest(engine.scene, [1, 1])).toBeNull();
  expect(hitTest(engine.scene, [99, 1])).toBe('shape');
  expect(hitTest(engine.scene, [99, 79])).toBeNull();
  expect(hitTest(engine.scene, [1, 79])).toBe('shape');
  const normalized = make('rect', { width: 100, height: 80, cornerRadii: [300, 300, 0, 0], stroke });
  expect(normalized.scene.elements.shape.draw[0].contours[0].from).toStrictEqual([50, 0]);
  expect(hitTest(normalized.scene, [50, 40])).toBeNull();
});

test('dashes use local length, paint gaps remain unpickable, and positive and negative phase wrap', () => {
  const line = make('line', { from: [0, 0], to: [100, 0], stroke: { ...stroke, dash: [20, 20], dashOffset: 7 } });
  expect(hitTest(line.scene, [12, 0])).toBe('shape');
  expect(hitTest(line.scene, [19, 0])).toBeNull();
  expect(hitTest(line.scene, [40, 0])).toBe('shape');
  const repeated = make('line', { from: [0, 0], to: [100, 0], stroke: { ...stroke, dash: [20], dashOffset: -33 } });
  expect(repeated.scene.elements.shape.draw[0].strokeContours).toStrictEqual(line.scene.elements.shape.draw[0].strokeContours);
  line.replaceDocument(line.save());
  expect(hitTest(line.scene, [19, 0])).toBeNull();
  const gap = make('line', { from: [0, 0], to: [10, 0], stroke: { ...stroke, dash: [10, 100], dashOffset: 20 } });
  expect(gap.scene.elements.shape.draw[0].strokeContours).toStrictEqual([]);
  expect(hitTest(gap.scene, [5, 0])).toBeNull();
});

test('curve dash distances account for uneven parameter speed and closed paths join at the seam', () => {
  const engine = make('path', { contours: [{ from: [0, 0], segments: [
    { kind: 'cubic', control1: [0, 0], control2: [0, 0], to: [100, 0] },
  ] }], stroke: { ...stroke, dash: [20, 20] } });
  expect(engine.scene.elements.shape.draw[0].strokeContours[0].segments[0].to[0]).toBeCloseTo(20, 4);
  expect(hitTest(engine.scene, [29, 0])).toBeNull();
  expect(hitTest(engine.scene, [55, 0])).toBe('shape');
  const rect = make('rect', { width: 50, height: 50, stroke: { ...stroke, dash: [16, 12], dashOffset: 8 } });
  const seams = rect.scene.elements.shape.draw[0].strokeContours;
  expect(seams.some(({ from, segments }) => from[1] > 0 && from[0] === 0
    && segments.some(({ to }) => to[0] > 0 && to[1] === 0))).toBe(true);
  const continuous = make('rect', { width: 50, height: 50, stroke: { ...stroke, dash: [1000, 20] } });
  expect(continuous.scene.elements.shape.draw[0].strokeContours[0].closed).toBe(true);
});

test('nested opacity affects presence for picking while retaining author data and history', () => {
  const engine = new CanvasEngine('opacity');
  engine.transaction('Opacity', (tx) => {
    tx.create({ id: 'back', type: 'rect', props: { width: 60, height: 60, fill: '#616161' } });
    tx.create({ id: 'group', type: 'group', props: { opacity: 0.5 } });
    tx.create({ id: 'front', type: 'rect', parentId: 'group', props: { width: 60, height: 60, fill: '#336699', opacity: 0.5 } });
  });
  expect(engine.scene.elements.front.effectiveOpacity).toBe(0.25);
  expect(hitTest(engine.scene, [20, 20])).toBe('front');
  const guard = engine.captureTransform('front');
  engine.transaction('Hide', (tx) => tx.setProps('group', { opacity: 0 }));
  expect(engine.scene.elements.front.effectiveOpacity).toBe(0);
  expect(isScenePointVisible(engine.scene, 'front', [20, 20])).toBe(false);
  expect(hitTest(engine.scene, [20, 20])).toBe('back');
  expect(engine.commitTransform({ originId: 'drag-before-hide', sequence: 1, guard, delta: [8, 0] }).status).toBe('rejected');
  engine.undo();
  expect(engine.scene.elements.front.effectiveOpacity).toBe(0.25);
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(hitTest(engine.scene, [20, 20])).toBe('back');
  expect(engine.document.elements.front.props.opacity).toBe(0.5);
});

test('invalid paint parameters and excess dash work preserve the current document', () => {
  const engine = make('line', { from: [0, 0], to: [100, 0], stroke });
  const document = engine.document;
  const scene = engine.scene;
  for (const style of [{ dash: [3, 0] }, { dash: [0.01, 0.01] }, { dashOffset: 4 }]) {
    expect(() => engine.transaction('Bad dash', (tx) => tx.setProps('shape', {
      from: [0, 0], to: [200_000, 0], stroke: { ...stroke, ...style },
    }))).toThrow(/dash/i);
  }
  expect(() => engine.transaction('Bad opacity', (tx) => tx.create({ id: 'bad', type: 'group', props: { opacity: 2 } })))
    .toThrow(/Opacity/);
  expect(engine.document).toBe(document);
  expect(engine.scene).toBe(scene);
});

test('inside and outside strokes use their declared side for bounds and hit', () => {
  const frame = { width: 100, height: 80 };
  const outline = { color: '#33cc66', width: 10 };
  const engine = make('rect', { ...frame, stroke: { ...outline, alignment: 'inside' } });
  expect(engine.scene.elements.shape.bounds).toStrictEqual([0, 0, 100, 80]);
  expect(hitTest(engine.scene, [4, 40])).toBe('shape');
  expect(hitTest(engine.scene, [-4, 40])).toBeNull();
  engine.transaction('Outside', (tx) => tx.setProps('shape', { ...frame, stroke: { ...outline, alignment: 'outside' } }));
  expect(engine.scene.elements.shape.bounds).toStrictEqual([-10, -10, 120, 100]);
  expect(hitTest(engine.scene, [4, 40])).toBeNull();
  expect(hitTest(engine.scene, [0, 40])).toBe('shape');
  expect(hitTest(engine.scene, [-8, 40])).toBe('shape');
  engine.undo();
  expect(hitTest(engine.scene, [-8, 40])).toBeNull();
  expect(() => make('line', { from: [0, 0], to: [40, 20], stroke: { ...outline, alignment: 'outside' } })).toThrow(/closed contours/);
});

const stops = [{ offset: 0, color: '#e87839' }, { offset: 1, color: '#438aff' }];

function rectangleContour(x, y, w, h) {
  return { from: [x, y], closed: true, segments: [
    { kind: 'line', to: [x + w, y] }, { kind: 'line', to: [x + w, y + h] }, { kind: 'line', to: [x, y + h] },
  ] };
}

test('gradient fills honor a closed vector mask in picking and survive document reload', () => {
  const props = { width: 100, height: 90, gradientFill: { kind: 'radial', center: [60, 55], radius: 50, stops },
    mask: { fillRule: 'evenodd', contours: [rectangleContour(10, 15, 60, 65), rectangleContour(30, 32, 18, 22)] } };
  const engine = make('rect', props);
  const before = engine.scene.elements.shape.draw[0];
  expect(engine.scene.elements.shape.bounds).toStrictEqual([10, 15, 60, 65]);
  expect(hitTest(engine.scene, [9, 25])).toBeNull();
  expect(hitTest(engine.scene, [18, 20])).toBe('shape');
  expect(hitTest(engine.scene, [38, 45])).toBeNull();
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.shape.draw[0]).toStrictEqual(before);
});

test('bounded blur and shadow expand the draw envelope while preserving geometric hit', () => {
  const props = { width: 100, height: 60, fill: '#438aff', effects: { blur: 4,
    shadow: { sigma: 5, offset: [20, 12], color: '#334455' }, blend: 'screen', filter: 'grayscale' } };
  const engine = make('rect', props);
  expect(engine.scene.elements.shape.bounds).toStrictEqual([-14, -19, 165, 122]);
  expect(hitTest(engine.scene, [20, 20])).toBe('shape');
  expect(hitTest(engine.scene, [115, 65])).toBeNull();
  const saved = engine.save();
  const invalid = [
    { ...props, width: 3000, height: 3000 },
    { ...props, effects: { blur: 100 } },
    { width: 100, height: 60, gradientFill: { kind: 'linear', from: [0, 0], to: [10, 0], stops: [...stops].reverse() } },
  ];
  for (const next of invalid) {
    expect(() => engine.transaction('Reject difficult paint', (tx) => tx.setProps('shape', next))).toThrow(/layer budget|blur|Gradient offsets/);
    expect(engine.save()).toBe(saved);
  }
});
