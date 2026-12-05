import {
  CanvasEngine,
  applyRichTextFormat,
  hitTest,
  type ShapeDraw,
  type TextSpan,
} from '@canvexa/core';
import { exportCanvasSvg } from '@canvexa/core/svg';
import { describe, expect, test } from 'vitest';

import {
  BOARD_ELEMENT_TYPES,
  BOARD_SHAPE_KINDS,
  SHAPE_FILL_SWATCHES,
  SHAPE_PRESETS,
  STICKY_COLORS,
  boardsPlugin,
  buildPaperCurlShadowDraws,
  buildShapeContours,
  createFileCardProps,
  createLinkCardProps,
  createShapeProps,
  createStickyProps,
  createTextBoxProps,
  extractDomainFromUrl,
  formatFileSize,
  resolveTextBoxHeight,
  type BoardShapeKind,
} from '../src/elements/index';

function createBoardsEngine(id = 'boards-test'): CanvasEngine {
  return new CanvasEngine({ id, plugins: [boardsPlugin] });
}

function sendInput(
  session: ReturnType<CanvasEngine['beginTextEdit']>,
  text: string,
  selection: readonly [number, number],
  composing: 'active' | 'inactive' | 'unknown' = 'inactive',
): boolean {
  return session.receive({
    routeEpoch: session.snapshot.routeEpoch,
    sequence: session.snapshot.sequence + 1,
    text,
    selection,
    composing,
  });
}

describe('boardsPlugin installation & exports', () => {
  test('installs via options and supports engine.use / engine.unuse lifecycle', () => {
    const engine = new CanvasEngine('plugin-lifecycle');
    engine.use(boardsPlugin);

    engine.transaction('Create all board elements', (tx) => {
      tx.create({ id: 's1', type: BOARD_ELEMENT_TYPES.sticky, props: createStickyProps({ text: 'Hello' }) });
      tx.create({ id: 'sh1', type: BOARD_ELEMENT_TYPES.shape, props: createShapeProps('diamond', { text: 'Decide' }) });
      tx.create({ id: 't1', type: BOARD_ELEMENT_TYPES.textbox, props: createTextBoxProps({ text: 'Title' }) });
      tx.create({ id: 'l1', type: BOARD_ELEMENT_TYPES.linkCard, props: createLinkCardProps('https://canvexa.dev/docs') });
      tx.create({ id: 'f1', type: BOARD_ELEMENT_TYPES.fileCard, props: createFileCardProps('Spec.pdf', 'file:///spec.pdf') });
    });

    expect(engine.scene.elements.s1.status).toBe('ready');
    expect(engine.scene.elements.sh1.status).toBe('ready');
    expect(engine.scene.elements.t1.status).toBe('ready');
    expect(engine.scene.elements.l1.status).toBe('ready');
    expect(engine.scene.elements.f1.status).toBe('ready');
    expect(engine.scene.elements.s1.textEditable).toBe(true);
    expect(engine.scene.elements.sh1.textEditable).toBe(true);
    expect(engine.scene.elements.t1.textEditable).toBe(true);

    engine.unuse(boardsPlugin.name);
    expect(engine.scene.elements.s1.status).toBe('unknown');
    expect(engine.scene.elements.sh1.status).toBe('unknown');
    expect(engine.scene.elements.t1.status).toBe('unknown');
    expect(engine.scene.elements.l1.status).toBe('unknown');
    expect(engine.scene.elements.f1.status).toBe('unknown');
  });

  test('exports 7 sticky presets, 12+1 shape fill swatches, and 64 shape presets covering all 8 categories', () => {
    expect(STICKY_COLORS).toHaveLength(7);
    expect(new Set(STICKY_COLORS.map((preset) => preset.id)).size).toBe(7);
    expect(STICKY_COLORS.map((preset) => preset.fill)).toEqual([
      '#FEDC60', '#93D5FF', '#A3E887', '#FFADD2', '#D4B8FF', '#FFC078', '#E5E7EB',
    ]);
    for (const preset of STICKY_COLORS) {
      expect(preset.fill).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(preset.text).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }

    expect(SHAPE_FILL_SWATCHES).toHaveLength(13);
    expect(SHAPE_FILL_SWATCHES.filter((swatch) => swatch.fill !== 'transparent')).toHaveLength(12);
    expect(SHAPE_FILL_SWATCHES.some((swatch) => swatch.fill === 'transparent')).toBe(true);

    expect(SHAPE_PRESETS).toHaveLength(64);
    expect(BOARD_SHAPE_KINDS).toHaveLength(64);
    expect(new Set(SHAPE_PRESETS.map((preset) => preset.kind))).toEqual(new Set(BOARD_SHAPE_KINDS));
    expect(new Set(SHAPE_PRESETS.map((preset) => preset.category))).toEqual(
      new Set(['basic', 'arrows', 'flowchart', 'callout', 'stars', 'geometry', 'wireframe', 'symbols']),
    );
  });
});

describe('boards.shape — all 64 independent vector contours', () => {
  test.each(BOARD_SHAPE_KINDS)('prepares valid closed contour, bounds, and 4 ports for %s', (kind: BoardShapeKind) => {
    const engine = createBoardsEngine(`shape-${kind}`);
    const props = createShapeProps(kind, {
      text: `Label ${kind}`,
      strokeColor: '#1D4ED8',
      strokeWidth: 2,
    });

    engine.transaction(`Create ${kind}`, (tx) => {
      tx.create({ id: 'shape', type: BOARD_ELEMENT_TYPES.shape, props });
    });

    const el = engine.scene.elements.shape;
    expect(el.status).toBe('ready');
    expect(el.bounds).toEqual([0, 0, props.width, props.height]);
    expect(el.ports.map((port) => port.id)).toEqual(['top', 'right', 'bottom', 'left']);

    const shapeDraws = el.draw.filter((item): item is ShapeDraw => item.kind === 'shape');
    expect(shapeDraws.length).toBe(1);
    expect(shapeDraws[0].contours.length).toBeGreaterThanOrEqual(1);
    expect(shapeDraws[0].contours.every((contour) => contour.closed)).toBe(true);

    if (kind === 'cylinder') {
      expect(el.draw.some((item) => item.kind === 'path')).toBe(true);
    }

    const textDraw = el.draw.find((item) => item.kind === 'text');
    expect(textDraw).toBeDefined();
    expect(textDraw?.kind === 'text' ? textDraw.text : '').toBe(`Label ${kind}`);

    const rawContours = buildShapeContours(kind, props.width, props.height);
    for (const contour of rawContours) {
      expect(Number.isFinite(contour.from[0]) && Number.isFinite(contour.from[1])).toBe(true);
      expect(contour.from[0]).toBeGreaterThanOrEqual(-0.001);
      expect(contour.from[0]).toBeLessThanOrEqual(props.width + 0.001);
      expect(contour.from[1]).toBeGreaterThanOrEqual(-0.001);
      expect(contour.from[1]).toBeLessThanOrEqual(props.height + 0.001);
    }
  });

  test('supports stroke dash, shadow, opacity, zero stroke, and rejects invalid props', () => {
    const engine = createBoardsEngine('shape-styles');
    engine.transaction('Styled shapes', (tx) => {
      tx.create({
        id: 'dashed',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('hexagon', {
          strokeColor: '#0F172A',
          strokeWidth: 3,
          strokeDash: [8, 4],
          shadow: true,
          opacity: 0.85,
          text: '',
        }),
      });
      tx.create({
        id: 'borderless',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('rect', {
          strokeWidth: 0,
          strokeColor: undefined,
          text: '',
        }),
      });
    });

    const dashed = engine.scene.elements.dashed;
    expect(dashed.effectiveOpacity).toBe(0.85);
    const dashedMain = dashed.draw.find((item): item is ShapeDraw => item.kind === 'shape' && item.stroke !== undefined);
    expect(dashedMain?.stroke?.dash).toEqual([8, 4]);
    expect(dashedMain?.strokeContours?.length).toBeGreaterThan(0);
    // 2 shadow shapes + 1 main shape
    expect(dashed.draw.filter((item) => item.kind === 'shape')).toHaveLength(3);

    const borderless = engine.scene.elements.borderless;
    expect(borderless.draw).toHaveLength(1);
    expect(borderless.draw[0].kind === 'shape' ? borderless.draw[0].stroke : 'unexpected').toBeUndefined();

    expect(() =>
      engine.transaction('Bad shape', (tx) => {
        tx.create({
          id: 'bad',
          type: BOARD_ELEMENT_TYPES.shape,
          props: { ...createShapeProps('rect'), fill: 'not-a-hex' },
        });
      }),
    ).toThrow();
  });

  test('supports no-fill, gradientFill, strokeStyle (none/dotted/dashed), and full shape typography', () => {
    const engine = createBoardsEngine('shape-freeform-props');
    engine.transaction('Create styled shapes', (tx) => {
      tx.create({
        id: 'nofill',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('ellipse', {
          fill: 'transparent',
          strokeStyle: 'dotted',
          strokeColor: '#007AFF',
          strokeWidth: 2,
          text: 'Outline only',
          vAlign: 'bottom',
          underline: true,
        }),
      });
      tx.create({
        id: 'empty-invisible',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('rect', {
          fill: '',
          strokeStyle: 'none',
          text: '',
        }),
      });
      tx.create({
        id: 'gradient',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('rounded-rect', {
          fill: '#007AFF',
          gradientFill: {
            kind: 'linear',
            from: [0, 0],
            to: [180, 120],
            stops: [
              { offset: 0, color: '#007AFF' },
              { offset: 1, color: '#5856D6' },
            ],
          },
          strokeStyle: 'dashed',
          strokeColor: '#FFFFFF',
          strokeWidth: 2,
          text: 'Gradient Card',
          fontFamily: 'Georgia',
          fontWeight: 700,
          italic: true,
          strikethrough: true,
          vAlign: 'top',
        }),
      });
    });

    const nofill = engine.scene.elements.nofill;
    expect(nofill.status).toBe('ready');
    const nofillShape = nofill.draw[0] as ShapeDraw;
    expect(nofillShape.fill).toBeUndefined();
    expect(nofillShape.stroke?.dash).toEqual([2, 4]);
    expect(nofill.draw[1]).toMatchObject({
      kind: 'text',
      spans: [{ start: 0, end: 12, style: { decoration: 'underline' } }],
    });

    const emptyInv = engine.scene.elements['empty-invisible'];
    expect(emptyInv.status).toBe('ready');
    expect((emptyInv.draw[0] as ShapeDraw).fill).toBe('#00000000');
    expect((emptyInv.draw[0] as ShapeDraw).stroke).toBeUndefined();

    const grad = engine.scene.elements.gradient;
    expect(grad.status).toBe('ready');
    const gradShape = grad.draw[0] as ShapeDraw;
    expect(gradShape.fill).toBeUndefined();
    expect(gradShape.gradientFill?.kind).toBe('linear');
    expect(gradShape.stroke?.dash).toEqual([7, 4.4]);
    expect(grad.draw[1]).toMatchObject({
      kind: 'text',
      paragraph: { fontFamilies: ['Georgia'], fontWeight: 700 },
      spans: [{ start: 0, end: 13, style: { fontSlant: 'italic', decoration: 'line-through' } }],
    });
  });
});

describe('boards.sticky & boards.textbox preparation and ports', () => {
  test('prepares sharp square sticky note with paper-curl shadow, rich typography, and 4 ports', () => {
    const engine = createBoardsEngine('sticky-test');
    const blue = STICKY_COLORS[1];
    const defaults = createStickyProps();
    expect(defaults.width).toBe(200);
    expect(defaults.height).toBe(200);
    expect(defaults.cornerRadius).toBe(0);
    expect(defaults.text).toBe('');
    expect(defaults.fill).toBe('#FEDC60');
    const curlDraws = buildPaperCurlShadowDraws(200, 200);
    expect(curlDraws).toHaveLength(3);
    // Verify calibrated arch profile: corner drop = 14.5dp (y=200), center contact = 1.5dp (y=187).
    const outerCurl = curlDraws[0] as ShapeDraw;
    expect(outerCurl.contours[0].segments[0]).toMatchObject({ kind: 'line', to: [2, 200] });
    expect(outerCurl.contours[0].segments[1]).toMatchObject({ kind: 'quad', to: [100, 187] });

    engine.transaction('Create stickies', (tx) => {
      tx.create({
        id: 'sticky-default',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({
          text: 'Brainstorm\nIdea 2',
          fill: blue.fill,
          textColor: blue.text,
          align: 'center',
          vAlign: 'middle',
          fontFamily: 'Helvetica',
          fontWeight: 700,
          italic: true,
          underline: true,
        }),
      });
      tx.create({
        id: 'sticky-flat',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ shadow: false, text: 'Flat card', strikethrough: true }),
      });
    });

    const s = engine.scene.elements['sticky-default'];
    expect(s.bounds).toEqual([0, 0, 200, 200]);
    expect(s.ports).toEqual([
      { id: 'top', position: [100, 0], normal: [0, -1], direction: 'both' },
      { id: 'right', position: [200, 100], normal: [1, 0], direction: 'both' },
      { id: 'bottom', position: [100, 200], normal: [0, 1], direction: 'both' },
      { id: 'left', position: [0, 100], normal: [-1, 0], direction: 'both' },
    ]);
    // 3 paper-curl shadow shapes + 1 sharp borderless card shape + 1 text draw
    expect(s.draw).toHaveLength(5);
    const cardShape = s.draw[3] as ShapeDraw;
    expect(cardShape.kind).toBe('shape');
    expect(cardShape.stroke).toBeUndefined();
    expect(cardShape.contours[0].segments).toHaveLength(3); // sharp square (4 vertices, 3 line segments)
    expect(s.draw[4]).toMatchObject({
      kind: 'text',
      text: 'Brainstorm\nIdea 2',
      color: blue.text,
      paragraph: { align: 'center', fontWeight: 700, fontFamilies: ['Helvetica'] },
      spans: [{ start: 0, end: 17, style: { fontSlant: 'italic', decoration: 'underline' } }],
    });

    const flat = engine.scene.elements['sticky-flat'];
    // 1 card shape + 1 text draw (no paper-curl shadow)
    expect(flat.draw).toHaveLength(2);
    expect(flat.draw[1]).toMatchObject({
      kind: 'text',
      spans: [{ start: 0, end: 9, style: { decoration: 'line-through' } }],
    });
  });

  test('prepares textbox with autoHeight expansion, background pill, full typography, and 4 ports', () => {
    expect(createTextBoxProps().text).toBe('');
    expect(createTextBoxProps().autoHeight).toBe(true);

    const longCopy = 'Line one\nLine two\nLine three\nLine four\nLine five';
    const grownHeight = resolveTextBoxHeight({
      width: 220,
      height: 48,
      autoHeight: true,
      text: longCopy,
      fontSize: 20,
    });
    expect(grownHeight).toBeGreaterThan(130);

    const engine = createBoardsEngine('textbox-test');
    engine.transaction('Create textboxes', (tx) => {
      tx.create({
        id: 'plain',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({ text: 'Floating heading', fontSize: 28, fontWeight: 700, align: 'left' }),
      });
      tx.create({
        id: 'multiline',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({
          width: 220,
          height: 48,
          text: longCopy,
          fontSize: 20,
          fontFamily: 'Avenir',
          underline: true,
        }),
      });
      tx.create({
        id: 'fixed',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({
          width: 220,
          height: 48,
          autoHeight: false,
          text: longCopy,
          fontSize: 20,
        }),
      });
      tx.create({
        id: 'pill',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({
          text: 'Highlighted callout',
          backgroundColor: '#EFF6FF',
          italic: true,
          align: 'center',
          vAlign: 'middle',
        }),
      });
    });

    const plain = engine.scene.elements.plain;
    expect(plain.draw).toHaveLength(1);
    expect(plain.draw[0]).toMatchObject({
      kind: 'text',
      text: 'Floating heading',
      size: 28,
      paragraph: { fontWeight: 700, align: 'left' },
    });
    expect(plain.ports.map((p) => p.id)).toEqual(['top', 'right', 'bottom', 'left']);

    const multiline = engine.scene.elements.multiline;
    expect(multiline.bounds).toEqual([0, 0, 220, grownHeight]);
    expect(multiline.ports.find((p) => p.id === 'bottom')?.position).toEqual([110, grownHeight]);
    expect(multiline.draw[0]).toMatchObject({
      kind: 'text',
      paragraph: { fontFamilies: ['Avenir'] },
      spans: [{ start: 0, end: longCopy.length, style: { decoration: 'underline' } }],
    });

    const fixed = engine.scene.elements.fixed;
    expect(fixed.bounds).toEqual([0, 0, 220, 48]);

    const pill = engine.scene.elements.pill;
    expect(pill.draw).toHaveLength(2);
    expect(pill.draw[0].kind).toBe('shape');
    expect(pill.draw[1]).toMatchObject({
      kind: 'text',
      text: 'Highlighted callout',
      spans: [{ start: 0, end: 19, style: { fontSlant: 'italic' } }],
    });
  });

  test('connects sticky, shape, and textbox via cardinal ports', () => {
    const engine = createBoardsEngine('ports-connect');
    engine.transaction('Connect board items', (tx) => {
      tx.create({
        id: 'a',
        type: BOARD_ELEMENT_TYPES.sticky,
        transform: { matrix: [1, 0, 0, 1, 0, 0] },
        props: createStickyProps({ text: 'Start' }),
      });
      tx.create({
        id: 'b',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 320, 40] },
        props: createShapeProps('diamond', { text: 'Check' }),
      });
      tx.connect('edge-ab', { elementId: 'a', portId: 'right' }, { elementId: 'b', portId: 'left' }, undefined, {
        route: 'smoothstep',
        style: { arrowheads: 'target' },
      });
    });

    const edge = engine.scene.elements['edge-ab'];
    expect(edge.status).toBe('ready');
    expect(edge.connection?.anchors?.[0].position).toEqual([200, 100]);
    expect(edge.connection?.anchors?.[1].position).toEqual([320, 104]);
  });
});

describe('hitTest, text editing, rich text spans, SVG export & save/load roundtrip', () => {
  test('hitTests translated elements and exact diamond contour when text/shadow are absent', () => {
    const engine = createBoardsEngine('hit-test');
    engine.transaction('Place items', (tx) => {
      tx.create({
        id: 'diamond',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 100, 100] },
        props: createShapeProps('diamond', { width: 100, height: 100, text: '', shadow: false }),
      });
      tx.create({
        id: 'sticky',
        type: BOARD_ELEMENT_TYPES.sticky,
        transform: { matrix: [1, 0, 0, 1, 300, 100] },
        props: createStickyProps({ text: 'Note' }),
      });
      tx.create({
        id: 'textbox',
        type: BOARD_ELEMENT_TYPES.textbox,
        transform: { matrix: [1, 0, 0, 1, 300, 360] },
        props: createTextBoxProps({ text: 'Label' }),
      });
    });

    // Center of diamond hits; far top-left bounding corner outside diamond contour misses.
    expect(hitTest(engine.scene, [150, 150])).toBe('diamond');
    expect(hitTest(engine.scene, [105, 105])).toBeNull();

    // Sticky and textbox hit inside bounds and miss outside.
    expect(hitTest(engine.scene, [400, 200])).toBe('sticky');
    expect(hitTest(engine.scene, [380, 380])).toBe('textbox');
    expect(hitTest(engine.scene, [10, 10])).toBeNull();
  });

  test('supports text editing sessions and rich text spans on sticky, shape, and textbox', () => {
    const engine = createBoardsEngine('text-edit');
    const boldSpan: TextSpan = { start: 0, end: 5, style: { fontWeight: 700, color: '#1D4ED8' } };

    engine.transaction('Create editable items', (tx) => {
      tx.create({
        id: 'sticky',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: 'Hello world', spans: [boldSpan] }),
      });
      tx.create({
        id: 'shape',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('callout', { text: 'Initial' }),
      });
      tx.create({
        id: 'textbox',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({ text: 'Plain text' }),
      });
    });

    // Edit sticky note via TextEditSession and confirm spans shift accurately.
    const session = engine.beginTextEdit('sticky');
    expect(sendInput(session, 'Hello brave world', [12, 12])).toBe(true);
    expect(session.commit()?.changed).toEqual(['sticky']);
    const updatedStickyText = engine.scene.elements.sticky.draw.find((d) => d.kind === 'text');
    expect(updatedStickyText).toMatchObject({
      kind: 'text',
      text: 'Hello brave world',
      spans: [{ start: 0, end: 5, style: { fontWeight: 700, color: '#1D4ED8' } }],
    });

    // Apply rich text formatting via core helper on textbox and shape.
    applyRichTextFormat(engine, 'textbox', [0, 5], { bold: true, italic: true }, { textProperty: 'text', textSpansProperty: 'spans' });
    const formattedTextbox = engine.scene.elements.textbox.draw.find((d) => d.kind === 'text');
    expect(formattedTextbox).toMatchObject({
      kind: 'text',
      text: 'Plain text',
      spans: [{ start: 0, end: 5, style: { fontWeight: 700, fontSlant: 'italic' } }],
    });

    applyRichTextFormat(engine, 'shape', [0, 7], { underline: true }, { textProperty: 'text', textSpansProperty: 'spans' });
    const formattedShape = engine.scene.elements.shape.draw.find((d) => d.kind === 'text');
    expect(formattedShape).toMatchObject({
      kind: 'text',
      text: 'Initial',
      spans: [{ start: 0, end: 7, style: { decoration: 'underline' } }],
    });
  });

  test('exports vector shapes cleanly to SVG and survives full JSON save/load roundtrip', () => {
    const engine = createBoardsEngine('roundtrip');
    engine.transaction('Populate board', (tx) => {
      tx.create({
        id: 'vec-db',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 20, 20] },
        props: createShapeProps('cylinder', {
          text: '',
          shadow: true,
          strokeDash: [6, 3],
        }),
      });
      tx.create({
        id: 'sticky1',
        type: BOARD_ELEMENT_TYPES.sticky,
        transform: { matrix: [1, 0, 0, 1, 220, 20] },
        props: createStickyProps({
          text: 'Ship Boards',
          spans: [{ start: 0, end: 4, style: { fontWeight: 700 } }],
        }),
      });
      tx.create({
        id: 'db1',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 500, 20] },
        props: createShapeProps('cylinder', {
          text: 'Local DB',
          shadow: true,
          strokeDash: [6, 3],
        }),
      });
      tx.create({
        id: 'txt1',
        type: BOARD_ELEMENT_TYPES.textbox,
        transform: { matrix: [1, 0, 0, 1, 220, 280] },
        props: createTextBoxProps({
          text: 'Architecture Notes',
          backgroundColor: '#EFF6FF',
          italic: true,
        }),
      });
      tx.connect('link1', { elementId: 'sticky1', portId: 'right' }, { elementId: 'db1', portId: 'left' });
    });

    // Pure-vector shapes (even with soft shadow, dashed stroke, and cylinder rim) export cleanly to SVG.
    const svg = exportCanvasSvg(engine, { elementIds: ['vec-db'] });
    expect(svg.mimeType).toBe('image/svg+xml');
    expect(svg.source).toContain('<svg');
    expect(svg.source).toContain('<path');

    // Save/load roundtrip into a fresh engine with boardsPlugin installed.
    const serialized = engine.save();
    const restored = createBoardsEngine('roundtrip-restored');
    restored.replaceDocument(serialized);

    expect(Object.keys(restored.scene.elements).sort()).toEqual(['db1', 'link1', 'sticky1', 'txt1', 'vec-db']);
    expect(restored.scene.elements.sticky1.status).toBe('ready');
    expect(restored.scene.elements.db1.status).toBe('ready');
    expect(restored.scene.elements.txt1.status).toBe('ready');
    expect(restored.scene.elements.link1.status).toBe('ready');
    expect(restored.document.elements.sticky1.props).toEqual(engine.document.elements.sticky1.props);
    expect(restored.document.elements.db1.props).toEqual(engine.document.elements.db1.props);
    expect(restored.document.elements.txt1.props).toEqual(engine.document.elements.txt1.props);
  });
});

describe('boards.link-card & boards.file-card (M4 rich cards)', () => {
  test('creates link card with domain extraction, optional preview image, ports, semantics, and validation', () => {
    expect(extractDomainFromUrl('https://www.example.org/guides/canvas')).toBe('example.org');
    expect(extractDomainFromUrl('docs.canvexa.dev/intro')).toBe('docs.canvexa.dev');

    const engine = createBoardsEngine('link-card-test');
    engine.transaction('Create link cards', (tx) => {
      tx.putAsset({
        id: 'og-banner-1',
        contentId: 'sha256-og1',
        uri: 'file:///cache/og1.png',
        version: 1,
      });
      tx.create({
        id: 'link-plain',
        type: BOARD_ELEMENT_TYPES.linkCard,
        transform: { matrix: [1, 0, 0, 1, 10, 20] },
        props: createLinkCardProps('https://canvexa.dev/boards', {
          title: 'Canvexa Infinite Canvas',
          description: 'Local-first whiteboard powered by Skia Graphite.',
        }),
      });
      tx.create({
        id: 'link-rich',
        type: BOARD_ELEMENT_TYPES.linkCard,
        transform: { matrix: [1, 0, 0, 1, 360, 20] },
        props: createLinkCardProps('https://canvexa.dev/showcase', {
          title: 'Visual Showcase',
          imageAssetId: 'og-banner-1',
          accentColor: '#7C3AED',
        }),
      });
      tx.connect('link-edge', { elementId: 'link-plain', portId: 'right' }, { elementId: 'link-rich', portId: 'left' });
    });

    const plain = engine.scene.elements['link-plain'];
    expect(plain.status).toBe('ready');
    expect(plain.ports.map((port) => port.id)).toEqual(['top', 'right', 'bottom', 'left']);
    expect(plain.semantics?.label).toContain('Canvexa Infinite Canvas');
    expect(plain.draw.some((item) => item.kind === 'image')).toBe(false);
    expect(plain.draw.some((item) => item.kind === 'text' && item.text === 'canvexa.dev')).toBe(true);
    expect(hitTest(engine.scene, [150, 90])).toBe('link-plain');

    const rich = engine.scene.elements['link-rich'];
    expect(rich.status).toBe('ready');
    expect(rich.draw.some((item) => item.kind === 'image' && item.assetId === 'og-banner-1')).toBe(true);
    expect(engine.scene.elements['link-edge'].status).toBe('ready');

    // Invalid props rejected atomically.
    expect(() =>
      engine.transaction('Invalid link', (tx) => {
        tx.create({
          id: 'bad-link',
          type: BOARD_ELEMENT_TYPES.linkCard,
          props: { ...createLinkCardProps('https://a.dev'), url: '' },
        });
      }),
    ).toThrow();
  });

  test('creates file card with MIME/size/page metadata, optional preview, ports, semantics, and JSON roundtrip', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(1_572_864)).toBe('1.5 MB');

    const engine = createBoardsEngine('file-card-test');
    engine.transaction('Create file cards', (tx) => {
      tx.putAsset({
        id: 'pdf-thumb-1',
        contentId: 'sha256-pdf1',
        uri: 'file:///cache/pdf-page1.png',
        version: 1,
      });
      tx.create({
        id: 'pdf-doc',
        type: BOARD_ELEMENT_TYPES.fileCard,
        transform: { matrix: [1, 0, 0, 1, 40, 40] },
        props: createFileCardProps('Architecture-RFC.pdf', 'file:///boards/b1/assets/rfc.pdf', {
          fileSizeBytes: 2_457_600,
          pageCount: 14,
          previewAssetId: 'pdf-thumb-1',
        }),
      });
      tx.create({
        id: 'csv-data',
        type: BOARD_ELEMENT_TYPES.fileCard,
        transform: { matrix: [1, 0, 0, 1, 360, 40] },
        props: createFileCardProps('Q4-Metrics.csv', 'file:///boards/b1/assets/metrics.csv', {
          fileSizeBytes: 18_432,
        }),
      });
    });

    const pdf = engine.scene.elements['pdf-doc'];
    expect(pdf.status).toBe('ready');
    expect(pdf.ports.map((port) => port.id)).toEqual(['top', 'right', 'bottom', 'left']);
    expect(pdf.semantics?.label).toContain('Architecture-RFC.pdf');
    expect(pdf.draw.some((item) => item.kind === 'image' && item.assetId === 'pdf-thumb-1')).toBe(true);
    expect(pdf.draw.some((item) => item.kind === 'text' && item.text === 'PDF · 2.3 MB · 14 pages')).toBe(true);
    expect(hitTest(engine.scene, [150, 120])).toBe('pdf-doc');

    const csv = engine.scene.elements['csv-data'];
    expect(csv.status).toBe('ready');
    expect(csv.draw.some((item) => item.kind === 'text' && item.text === 'CSV · 18 KB')).toBe(true);

    // Save/load roundtrip preserves file cards and linked preview assets.
    const serialized = engine.save();
    const restored = createBoardsEngine('file-card-restored');
    restored.replaceDocument(serialized);
    expect(restored.scene.elements['pdf-doc'].status).toBe('ready');
    expect(restored.scene.elements['csv-data'].status).toBe('ready');
    expect(restored.document.elements['pdf-doc'].props).toEqual(engine.document.elements['pdf-doc'].props);

    // Rejects invalid pageCount or negative fileSizeBytes.
    expect(() =>
      engine.transaction('Invalid file card', (tx) => {
        tx.create({
          id: 'bad-file',
          type: BOARD_ELEMENT_TYPES.fileCard,
          props: { ...createFileCardProps('a.pdf', 'file:///a.pdf'), pageCount: 0 },
        });
      }),
    ).toThrow();
  });
});
