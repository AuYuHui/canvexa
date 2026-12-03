import { expect, test } from 'vitest';

import { CanvasEngine, isScenePointVisible } from '../dist/index.js';
import { CANVAS_SVG_LIMITS, decodeCanvasSvg, exportCanvasSvg, importCanvasSvg } from '@canvexa/core/svg';

const svg = (body, attributes = '') => '<svg xmlns="http://www.w3.org/2000/svg" ' + attributes + '>' + body + '</svg>';
const shapes = (engine) => engine.scene.order.map((id) => engine.scene.elements[id]).filter(({ draw }) => draw.length);

test('import normalizes SVG viewport, inherited paint and path commands into editable records in one history transaction', () => {
  const engine = new CanvasEngine('test');
  const source = svg('<g transform="translate(5 3) scale(2)" color="#028" fill="currentColor">'
    + '<path d="M0 0h10v4a5 5 0 0 1 5 5t6 6Z" style="fill-opacity:.5; stroke:rgba(10,20,30,.5);stroke-width:2"/>'
    + '</g>', 'width="240" height="80" viewBox="10 0 100 40"');
  const parsed = decodeCanvasSvg(source);
  expect(parsed.viewport).toEqual([240, 80]);
  const result = importCanvasSvg(engine, source, [30, 20]);
  const [shape] = shapes(engine);
  expect(engine.document.elements[shape.id].type).toBe('path');
  expect(shape.worldMatrix).toEqual([4, 0, 0, 4, 40, 26]);
  expect(shape.draw[0]).toMatchObject({ kind: 'shape', fill: '#00228880',
    stroke: { color: '#0a141e80', width: 2, cap: 'butt', join: 'miter', miterLimit: 4 },
    contours: [{ closed: true, from: [0, 0], segments: [
      { kind: 'line', to: [10, 0] }, { kind: 'line', to: [10, 4] },
      { kind: 'cubic', to: [15, 9] }, { kind: 'quad', control: [15, 9], to: [21, 15] },
    ] }] });
  expect(engine.document.documentRevision).toBe(1);
  expect(engine.scene.elements[result.roots[0]].clip).toEqual([0, 0, 240, 80]);
  engine.undo();
  expect(engine.scene.order).toEqual([]);
  engine.redo();
  expect(shapes(engine)[0].draw).toEqual(shape.draw);
});

test('vector round trip preserves gradient space, inside strokes, clip holes, order, opacity and world geometry', () => {
  const engine = new CanvasEngine('source');
  importCanvasSvg(engine, svg('<defs><clipPath id="clip"><path clip-rule="evenodd" d="M5 5H90V90H5Z M20 20H35V35H20Z"/></clipPath>'
    + '<radialGradient id="gradient" gradientTransform="translate(.03 .04)"><stop offset="5%" stop-color="#123456"/>'
    + '<stop offset="1" stop-color="white" stop-opacity=".25"/></radialGradient></defs>'
    + '<g clip-path="url(#clip)" transform="translate(7 9)"><rect x="3" y="4" width="86" height="66" rx="2" ry="5"'
    + ' fill="url(#gradient)" opacity=".75"/><path d="M0 65Q40 80 96 60" fill="none" stroke="#789abc" stroke-dasharray="5 8"/></g>',
  'width="110" height="110"'), [30, 44]);
  engine.transaction('Add inside stroke', (tx) => tx.create({ id: 'inside', type: 'rect', transform: { matrix: [1, 0, 0, 1, 120, 130] },
    props: { width: 12, height: 12, fill: '#123456', stroke: { color: '#abcdef', alignment: 'inside', width: 2 } } }));
  const exported = exportCanvasSvg(engine, { region: [30, 44, 110, 110] });
  expect(exported).toMatchObject({ mimeType: 'image/svg+xml', region: [30, 44, 110, 110], stamp: engine.scene.stamp });
  expect(exported.source).toContain('clip-rule="evenodd"');
  const copy = new CanvasEngine('copy');
  importCanvasSvg(copy, exported.source, [30, 44]);
  const [insideFill, insideStroke, card, stroke] = shapes(copy);
  const [, original, originalStroke] = shapes(engine);
  expect(card.worldMatrix).toEqual(original.worldMatrix);
  expect(card.draw).toEqual(original.draw);
  expect(card.effectiveOpacity).toBe(.75);
  expect(stroke.draw).toEqual(originalStroke.draw);
  expect(isScenePointVisible(copy.scene, card.id, [60, 80])).toBe(false);
  expect(isScenePointVisible(copy.scene, card.id, [49, 66])).toBe(true);
  expect(insideFill.draw[0].fill).toBe('#123456');
  expect(insideStroke.draw[0].stroke.width).toBe(4);
  expect(insideStroke.clipChain.length).toBeGreaterThan(insideFill.clipChain.length);
});

test('SVG import rejects active markup, unresolved references, malformed geometry and over-budget input atomically', () => {
  const engine = new CanvasEngine('test');
  const baseline = engine.document;
  for (const [source, code] of [
    ['<!DOCTYPE svg [<!ENTITY external SYSTEM "file:///private/example">]><svg>&external;</svg>', 'UNSUPPORTED_SVG'],
    [svg('<defs><clipPath id="unused"><script/></clipPath></defs><circle r="4"/>'), 'UNSUPPORTED_SVG'],
    [svg('<path d="M0 0L3 4" fill="url(https://example.test/paint.svg#paint)"/>'), 'UNSUPPORTED_SVG'],
    [svg('<path d="M0 0L3" />'), 'INVALID_SVG'],
    [svg('<rect width="10" height="10" fill="url(#missing)"/>'), 'INVALID_SVG'],
    [svg('<g opacity=".5"><circle r="2"/><circle r="2"/></g>'), 'UNSUPPORTED_SVG'],
    [' '.repeat(CANVAS_SVG_LIMITS.characters + 1), 'SVG_LIMIT'],
  ]) {
    expect(() => importCanvasSvg(engine, source)).toThrow(expect.objectContaining({ code }));
    expect(engine.document).toBe(baseline);
  }
});

test('SVG selection preserves an external ancestor crop and reports draw types outside the vector profile', () => {
  const engine = new CanvasEngine('test');
  engine.transaction('Create fixture', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: { width: 60, height: 50 } });
    tx.create({ id: 'vector', parentId: 'frame', type: 'rect', transform: { matrix: [1, 0, 0, 1, 50, 5] },
      props: { width: 60, height: 25, fill: '#435265' } });
    tx.create({ id: 'label', type: 'text', props: { width: 80, height: 30, label: 'Example', size: 12, color: '#506070' } });
  });
  const result = exportCanvasSvg(engine, { elementIds: ['vector'] });
  expect(result.region).toEqual([50, 5, 10, 25]);
  expect(result.source).toContain('<clipPath');
  expect(() => exportCanvasSvg(engine, { elementIds: ['label'] }))
    .toThrow(expect.objectContaining({ code: 'UNSUPPORTED_SVG_EXPORT' }));
});
