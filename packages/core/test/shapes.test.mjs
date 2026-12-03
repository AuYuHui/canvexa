import { expect, test } from 'vitest';
import { appendPenSample, beginPenDraft, CanvasEngine, hitTest, MAX_PEN_POINTS, penPressureShape, penStroke } from '@canvexa/core';

function createShape(type, props) {
  const engine = new CanvasEngine(type);
  engine.transaction('Draw shape', (tx) => tx.create({ id: 'shape', type, props }));
  return engine;
}

const fill = '#845aca';
const stroke = { color: '#1a542a', width: 4 };

test.each(['ellipse', 'arc', 'line', 'polygon', 'path', 'star', 'pen', 'arrow'])('%s has a built-in default that round-trips', (type) => {
  const engine = createShape(type);
  const shape = engine.scene.elements.shape;
  expect(shape.status).toBe('ready');
  expect(shape.draw[0].kind).toBe('shape');
  expect(shape.bounds[2]).toBeGreaterThan(0);
  expect(shape.bounds[3]).toBeGreaterThan(0);
  const external = new CanvasEngine('external');
  external.replaceDocument(engine.save());
  expect(external.scene.elements.shape.draw).toStrictEqual(shape.draw);
  expect(external.scene.elements.shape.worldBounds).toStrictEqual(shape.worldBounds);
});

test('a star distinguishes its filled center and recesses and keeps parameter edits in history', () => {
  const engine = createShape('star', { width: 100, height: 100, tips: 5, innerRatio: 0.4, fill });
  const initial = engine.scene.elements.shape.draw[0];
  expect(initial.contours[0].segments).toHaveLength(9);
  expect(hitTest(engine.scene, [50, 50])).toBe('shape');
  expect(hitTest(engine.scene, [90, 5])).toBeNull();
  engine.transaction('Change tips', (tx) => tx.setProps('shape', { width: 100, height: 100, tips: 8, innerRatio: 0.4, fill }));
  expect(engine.scene.elements.shape.draw[0].contours[0].segments).toHaveLength(15);
  engine.undo();
  expect(engine.scene.elements.shape.draw[0]).toStrictEqual(initial);
  expect(() => engine.transaction('Invalid star', (tx) => tx.setProps('shape', { width: 100, height: 100, tips: 128, fill })))
    .toThrow(/3–32 tips/);
});

test('arrowhead silhouette, reversal and short double-headed arrows have valid geometry', () => {
  const props = { from: [0, 0], to: [80, 0], shaftWidth: 8, headWidth: 24, headLength: 20, fill };
  const engine = createShape('arrow', props);
  expect(hitTest(engine.scene, [62, 8])).toBe('shape');
  expect(hitTest(engine.scene, [18, 8])).toBeNull();
  engine.transaction('Reverse arrow', (tx) => tx.setProps('shape', { ...props, from: props.to, to: props.from }));
  expect(hitTest(engine.scene, [18, 8])).toBe('shape');
  expect(hitTest(engine.scene, [62, 8])).toBeNull();
  engine.transaction('Short arrow', (tx) => tx.setProps('shape', { ...props, to: [10, 0], heads: 'both' }));
  expect(hitTest(engine.scene, [5, 0])).toBe('shape');
  expect(() => engine.transaction('Zero length arrow', (tx) => tx.setProps('shape', { ...props, to: [0, 0] })))
    .toThrow(/distinct/);
});

test('bounded Pen sampling preserves the release point and shares committed stroke geometry and hit', () => {
  const origin = [50, 60];
  let draft = beginPenDraft(origin, 2);
  expect(appendPenSample(draft, [50.5, 60])).toBe(draft);
  for (let step = 1; step < 1800; step += 1) draft = appendPenSample(draft, [50 + step, 60 + 0.25 * step]);
  expect(draft.points.length).toBeLessThanOrEqual(MAX_PEN_POINTS);
  expect(draft.spacing).toBeGreaterThan(2);
  const release = [1850, 470];
  draft = appendPenSample(draft, release, true);
  expect(draft.points[0]).toEqual([0, 0]);
  expect(draft.points.at(-1)).toEqual([1800, 410]);
  const path = penStroke(draft.points);
  const engine = new CanvasEngine('pen-draft');
  engine.transaction('Draw pen', (tx) => tx.create({ id: 'ink', type: 'pen', transform: { matrix: [1, 0, 0, 1, ...origin] },
    props: { points: draft.points, stroke } }));
  expect(engine.scene.elements.ink.draw[0].contours[0]).toStrictEqual(path);
  expect(hitTest(engine.scene, release)).toBe('ink');
  expect(hitTest(engine.scene, [release[0], release[1] + 12])).toBeNull();
  engine.undo();
  expect(hitTest(engine.scene, release)).toBeNull();
  engine.redo();
  expect(hitTest(engine.scene, release)).toBe('ink');
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.ink.draw[0].contours[0]).toStrictEqual(path);
});

test('pressure strokes keep paint, hit, history and serialized samples aligned', () => {
  let draft = beginPenDraft([0, 0], 2, 0);
  draft = appendPenSample(draft, [30, 0], false, 0);
  draft = appendPenSample(draft, [60, 0], false, 2);
  draft = appendPenSample(draft, [90, 0], true, undefined);
  expect(draft.pressures).toEqual([0, 0, 1, 1]);
  const paint = { color: '#5371fe', width: 20 };
  const props = { points: draft.points, pressures: draft.pressures, stroke: paint };
  const engine = createShape('pen', props);
  const draw = penPressureShape(draft.points, draft.pressures, paint.width, paint.color);
  expect(engine.scene.elements.shape.draw[0]).toStrictEqual(draw);
  expect(hitTest(engine.scene, [15, 6])).toBeNull();
  expect(hitTest(engine.scene, [75, 6])).toBe('shape');
  expect(() => engine.transaction('Malformed samples', (tx) => tx.setProps('shape', { ...props, pressures: [0, 1] })))
    .toThrow(/pressure stroke/);
  const saved = engine.save();
  engine.undo();
  expect(hitTest(engine.scene, [75, 6])).toBeNull();
  engine.redo();
  expect(hitTest(engine.scene, [75, 6])).toBe('shape');
  engine.replaceDocument(saved);
  expect(engine.scene.elements.shape.draw[0]).toStrictEqual(draw);
});

test('compaction preserves pressure and position pairs within the path budget', () => {
  let draft = beginPenDraft([0, 0], 1, 0);
  for (let x = 1; x <= 600; x += 1) draft = appendPenSample(draft, [x, 0], false, x / 600);
  draft = appendPenSample(draft, [605, 0], true, 1);
  expect(draft.points.length).toBeLessThanOrEqual(MAX_PEN_POINTS);
  expect(draft.pressures).toEqual(draft.points.map(([x]) => Math.min(1, x / 600)));
  expect(draft.points.at(-1)).toEqual([605, 0]);
  const fullStroke = Array.from({ length: MAX_PEN_POINTS }, (_, index) => [3 * index, 0]);
  const engine = createShape('pen', { points: fullStroke, pressures: fullStroke.map(() => 1), stroke });
  expect(engine.scene.elements.shape.draw[0].contours.every(({ segments }) => segments.length <= 128)).toBe(true);
  expect(hitTest(engine.scene, [189, 1])).toBe('shape');
});

test('ellipse picking follows nested reflected and skewed transforms and the transform history', () => {
  const engine = new CanvasEngine('affine-ellipse');
  engine.transaction('Nested shape', (tx) => {
    tx.create({ id: 'group', type: 'group', transform: { matrix: [-1, 0.25, 0.5, 1, 220, 30] } });
    tx.create({ id: 'shape', parentId: 'group', type: 'ellipse', props: { width: 80, height: 60, fill },
      transform: { matrix: [1, 0, 0, 1, 10, 20] } });
  });
  const center = [195, 92.5];
  const corner = [219, 55];
  expect(hitTest(engine.scene, center)).toBe('shape');
  expect(hitTest(engine.scene, corner)).toBeNull();
  const receipt = engine.commitTransform({ originId: 'drag', sequence: 1, guard: engine.captureTransform('shape'), delta: [110, 0] });
  expect(receipt.status).toBe('accepted');
  expect(hitTest(engine.scene, center)).toBeNull();
  expect(hitTest(engine.scene, [305, 92.5])).toBe('shape');
  engine.undo();
  expect(hitTest(engine.scene, center)).toBe('shape');
  engine.redo();
  expect(hitTest(engine.scene, [305, 92.5])).toBe('shape');
});

test('signed arc sweeps and pie or chord closures use the same contour for bounds and hit', () => {
  const pie = createShape('arc', { width: 80, height: 60, startAngle: 360, sweepAngle: 90, closure: 'pie', fill });
  expect(pie.scene.elements.shape.bounds).toStrictEqual([40, 30, 40, 30]);
  expect(hitTest(pie.scene, [48, 36])).toBe('shape');
  expect(hitTest(pie.scene, [30, 40])).toBeNull();
  const chord = createShape('arc', { width: 80, height: 60, sweepAngle: 90, closure: 'chord', fill });
  expect(hitTest(chord.scene, [48, 36])).toBeNull();
  expect(hitTest(chord.scene, [62, 47])).toBe('shape');
  const open = createShape('arc', { width: 80, height: 60, sweepAngle: -90, stroke });
  const bounds = open.scene.elements.shape.bounds;
  expect(bounds[0]).toBeCloseTo(38);
  expect(bounds[1]).toBeCloseTo(-2);
  expect(bounds[2]).toBeCloseTo(44);
  expect(bounds[3]).toBeCloseTo(34);
  expect(hitTest(open.scene, [68.28, 8.79])).toBe('shape');
  expect(hitTest(open.scene, [60, 15])).toBeNull();
  expect(hitTest(open.scene, [68.28, 51.21])).toBeNull();
});

test('path fill rules preserve compound holes and winding across quadratic edges', () => {
  const contours = [
    { from: [0, 0], segments: [{ kind: 'line', to: [120, 0] }, { kind: 'line', to: [120, 100] }, { kind: 'line', to: [0, 100] }], closed: true },
    { from: [60, 22], segments: [{ kind: 'quad', control: [105, 50], to: [60, 78] },
      { kind: 'quad', control: [15, 50], to: [60, 22] }], closed: true },
  ];
  const alternate = createShape('path', { contours, fillRule: 'evenodd', fill });
  const winding = createShape('path', { contours, fill });
  expect(hitTest(alternate.scene, [60, 50])).toBeNull();
  expect(hitTest(alternate.scene, [19, 50])).toBe('shape');
  expect(hitTest(winding.scene, [60, 50])).toBe('shape');
  expect(hitTest(alternate.scene, [101, 50])).toBe('shape');
  expect(hitTest(alternate.scene, [121, 50])).toBeNull();
});

test('strokes use curve extrema and include rounded line ends, and a concave polygon excludes its recess', () => {
  const curve = createShape('path', { stroke: { ...stroke, width: 10 },
    contours: [{ from: [0, 100], segments: [{ kind: 'quad', control: [60, 0], to: [120, 100] }] }] });
  expect(curve.scene.elements.shape.bounds).toStrictEqual([-5, 45, 130, 60]);
  expect(hitTest(curve.scene, [60, 48])).toBe('shape');
  expect(hitTest(curve.scene, [60, 43])).toBeNull();
  expect(hitTest(curve.scene, [-4, 100])).toBe('shape');
  const line = createShape('line', { from: [20, 20], to: [50, 20], stroke });
  expect(hitTest(line.scene, [51, 20])).toBe('shape');
  expect(hitTest(line.scene, [52, 22])).toBeNull();
  const polygon = createShape('polygon', { points: [[0, 0], [80, 0], [80, 80], [40, 40], [0, 80]], fill });
  expect(hitTest(polygon.scene, [40, 30])).toBe('shape');
  expect(hitTest(polygon.scene, [40, 68])).toBeNull();
});

test('failed shape projection leaves geometry, document and history unchanged', () => {
  const engine = createShape('ellipse', { width: 80, height: 60, fill });
  const document = engine.document;
  const scene = engine.scene;
  expect(() => engine.transaction('Invalid path', (tx) => tx.create({ id: 'bad', type: 'path',
    props: { contours: [{ from: [0, 0], segments: [] }], fill } }))).toThrow(/Invalid stroke path segments/);
  expect(() => engine.transaction('Outside world', (tx) => tx.setTransform('shape', { matrix: [1, 0, 0, 1, 999_950, 0] })))
    .toThrow(/coordinate/);
  expect(engine.document).toBe(document);
  expect(engine.scene).toBe(scene);
  engine.undo();
  expect(engine.scene.elements.shape).toBeUndefined();
});
