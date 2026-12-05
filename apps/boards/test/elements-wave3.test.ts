import {
  CanvasEngine,
  applyTextSpanFormat,
  hitTest,
  type DrawInstruction,
  type Point,
  type ShapeContour,
} from '@canvexa/core';
import { describe, expect, test } from 'vitest';

import {
  BOARD_ELEMENT_TYPES,
  INDENT_STEP_DP,
  addTableCol,
  addTableRow,
  applyBatchStylePatch,
  boardsPlugin,
  buildShapeContour,
  createDefaultTableProps,
  createShapeProps,
  createStickyProps,
  createTextBoxProps,
  distributeTableColsEvenly,
  distributeTableRowsEvenly,
  getSharedSelectionStyle,
  hitTestTableCell,
  recognizeDrawnShape,
  removeTableCol,
  removeTableRow,
  resizeTableToFitContent,
  setTableColDivider,
  setTableRowDivider,
  updateTableCell,
} from '../src/elements/index';

function createBoardsEngine(id = 'wave3-test'): CanvasEngine {
  return new CanvasEngine({ id, plugins: [boardsPlugin] });
}

function samplePolygon(vertices: readonly Point[], stepsPerEdge = 12, jitter = 0): Point[] {
  const out: Point[] = [];
  for (let edge = 0; edge < vertices.length; edge += 1) {
    const a = vertices[edge];
    const b = vertices[(edge + 1) % vertices.length];
    for (let s = 0; s < stepsPerEdge; s += 1) {
      const t = s / stepsPerEdge;
      const wobble = jitter === 0 ? 0 : Math.sin((edge * stepsPerEdge + s) * 1.9) * jitter;
      out.push([a[0] + (b[0] - a[0]) * t + wobble, a[1] + (b[1] - a[1]) * t - wobble * 0.5]);
    }
  }
  out.push(vertices[0]);
  return out;
}

function sampleRegularPolygon(sides: number, cx: number, cy: number, radius: number, jitter = 0): Point[] {
  const vertices: Point[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / sides;
    vertices.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  return samplePolygon(vertices, 12, jitter);
}

function sampleFivePointStar(cx: number, cy: number, outerR: number, innerR: number): Point[] {
  const vertices: Point[] = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    vertices.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  return samplePolygon(vertices, 8, 0.8);
}

function sampleContourPoints(contour: ShapeContour, stepsPerSeg = 10): Point[] {
  const pts: Point[] = [contour.from];
  let curr = contour.from;
  for (const seg of contour.segments) {
    if (seg.kind === 'line') {
      for (let i = 1; i <= stepsPerSeg; i += 1) {
        const t = i / stepsPerSeg;
        pts.push([curr[0] + (seg.to[0] - curr[0]) * t, curr[1] + (seg.to[1] - curr[1]) * t]);
      }
      curr = seg.to;
    } else if (seg.kind === 'quad') {
      for (let i = 1; i <= stepsPerSeg; i += 1) {
        const t = i / stepsPerSeg;
        const u = 1 - t;
        pts.push([
          u * u * curr[0] + 2 * u * t * seg.control[0] + t * t * seg.to[0],
          u * u * curr[1] + 2 * u * t * seg.control[1] + t * t * seg.to[1],
        ]);
      }
      curr = seg.to;
    } else {
      for (let i = 1; i <= stepsPerSeg; i += 1) {
        const t = i / stepsPerSeg;
        const u = 1 - t;
        pts.push([
          u * u * u * curr[0] + 3 * u * u * t * seg.control1[0] + 3 * u * t * t * seg.control2[0] + t * t * t * seg.to[0],
          u * u * u * curr[1] + 3 * u * u * t * seg.control1[1] + 3 * u * t * t * seg.control2[1] + t * t * t * seg.to[1],
        ]);
      }
      curr = seg.to;
    }
  }
  return pts;
}

describe('Wave 3: 13-Family Snap-to-Shape Recognizer', () => {
  test('recognizes open primitives: line, arrow, polyline-90, and arc', () => {
    // 1. Line
    const linePts: Point[] = Array.from({ length: 12 }, (_, i) => [i * 14, i * 4]);
    expect(recognizeDrawnShape(linePts, [10, 20])).toMatchObject({ kind: 'line' });

    // 2. Arrow (straight shaft + V-tip barbs)
    const arrowPts: Point[] = [
      ...Array.from({ length: 14 }, (_, i): Point => [i * 12, 80]),
      [142, 62],
      [156, 80],
      [140, 98],
    ];
    const arrowRes = recognizeDrawnShape(arrowPts, [20, 10]);
    expect(arrowRes).toMatchObject({ kind: 'arrow' });
    if (arrowRes?.kind === 'arrow') {
      expect(arrowRes.from).toEqual([20, 90]);
      expect(arrowRes.to[0]).toBeGreaterThan(170);
    }

    // 3. Polyline-90 (L-shaped right-angle bend)
    const lBendPts: Point[] = [
      ...Array.from({ length: 12 }, (_, i): Point => [0, i * 10]),
      ...Array.from({ length: 12 }, (_, i): Point => [i * 12, 110]),
    ];
    const bendRes = recognizeDrawnShape(lBendPts, [50, 30]);
    expect(bendRes).toMatchObject({ kind: 'polyline-90' });
    if (bendRes?.kind === 'polyline-90') {
      expect(bendRes.points).toHaveLength(3);
      expect(bendRes.points[0]).toEqual([50, 30]);
    }

    // 4. Open circular arc (130-degree sweep)
    const arcPts: Point[] = Array.from({ length: 24 }, (_, i) => {
      const angle = -Math.PI * 0.8 + (i / 23) * (Math.PI * 0.72);
      return [100 + 85 * Math.cos(angle), 100 + 85 * Math.sin(angle)];
    });
    const arcRes = recognizeDrawnShape(arcPts, [0, 0]);
    expect(arcRes).toMatchObject({ kind: 'arc' });
    if (arcRes?.kind === 'arc') {
      expect(arcRes.radius).toBeGreaterThan(75);
      expect(arcRes.radius).toBeLessThan(95);
    }
  });

  test('recognizes all 9 closed Wave 3 families: circle, ellipse, rounded-rect, triangle, pentagon, hexagon, star, cloud, heart', () => {
    // 5. Circle (aspect ratio ~1.0)
    const circlePts: Point[] = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return [80 + 62 * Math.cos(a), 80 + 60 * Math.sin(a)];
    });
    expect(recognizeDrawnShape(circlePts)).toMatchObject({ kind: 'shape', shapeKind: 'circle' });

    // 6. Ellipse (aspect ratio 2.0)
    const ellipsePts: Point[] = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return [100 + 95 * Math.cos(a), 60 + 46 * Math.sin(a)];
    });
    expect(recognizeDrawnShape(ellipsePts)).toMatchObject({ kind: 'shape', shapeKind: 'ellipse' });

    // 7. Rounded-rect
    const boxPts = samplePolygon([[0, 0], [180, 0], [180, 110], [0, 110]], 12, 1.2);
    expect(recognizeDrawnShape(boxPts)).toMatchObject({ kind: 'shape', shapeKind: 'rounded-rect' });

    // 8. Triangle
    const triPts = samplePolygon([[80, 0], [160, 140], [0, 140]], 12, 1.0);
    expect(recognizeDrawnShape(triPts)).toMatchObject({ kind: 'shape', shapeKind: 'triangle' });

    // 9. Pentagon
    const pentPts = sampleRegularPolygon(5, 90, 90, 75, 0.9);
    expect(recognizeDrawnShape(pentPts)).toMatchObject({ kind: 'shape', shapeKind: 'pentagon' });

    // 10. Hexagon
    const hexPts = sampleRegularPolygon(6, 90, 90, 78, 0.8);
    expect(recognizeDrawnShape(hexPts)).toMatchObject({ kind: 'shape', shapeKind: 'hexagon' });

    // 11. Star (5-point)
    const starPts = sampleFivePointStar(90, 90, 82, 34);
    expect(recognizeDrawnShape(starPts)).toMatchObject({ kind: 'shape', shapeKind: 'star' });

    // 12. Cloud (both cumulus contour and scalloped multi-lobe hand-drawn cloud)
    const cloudPts = sampleContourPoints(buildShapeContour('cloud', 190, 128), 8);
    expect(recognizeDrawnShape(cloudPts)).toMatchObject({ kind: 'shape', shapeKind: 'cloud' });
    const scallopedCloud: Point[] = Array.from({ length: 73 }, (_, i) => {
      const t = (i / 72) * Math.PI * 2;
      const lobe = 1 + 0.16 * Math.abs(Math.sin(t * 3));
      return [110 + 92 * lobe * Math.cos(t), 80 + 60 * lobe * Math.sin(t)];
    });
    expect(recognizeDrawnShape(scallopedCloud)).toMatchObject({ kind: 'shape', shapeKind: 'cloud' });

    // 13. Heart (top dip + pointed bottom)
    const heartPts = sampleContourPoints(buildShapeContour('heart', 160, 152), 8);
    expect(recognizeDrawnShape(heartPts)).toMatchObject({ kind: 'shape', shapeKind: 'heart' });
  });

  test('rejects tiny strokes (< 24dp) and random scribbles as null', () => {
    expect(recognizeDrawnShape([[0, 0], [12, 5], [18, 14]])).toBeNull();
    const scribble: Point[] = Array.from({ length: 40 }, (_, i) => [
      i * 7 + Math.cos(i * 1.4) * 18,
      Math.sin(i * 0.9) * 52,
    ]);
    expect(recognizeDrawnShape(scribble)).toBeNull();
  });
});

describe('Wave 3: Sticky Auto-Shrink, Justify, Indent & Rich Spans', () => {
  test('sticky note auto-shrinks overflowing paragraphs by default and honors autoFitText: false', () => {
    const engine = createBoardsEngine('sticky-autofit');
    const longParagraph = 'This is a long multi-sentence sticky note paragraph designed to overflow a standard 200 by 200 square note so the engine automatically shrinks the font size without clipping any words at the bottom edge.';

    engine.transaction('Create stickies', (tx) => {
      tx.create({
        id: 'short',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: 'Short note' }),
      });
      tx.create({
        id: 'long-fit',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: longParagraph }),
      });
      tx.create({
        id: 'long-fixed',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: longParagraph, autoFitText: false }),
      });
    });

    const getTextDraw = (id: string) => {
      const el = engine.scene.elements[id];
      expect(el.status).toBe('ready');
      return el.draw.find((d): d is Extract<DrawInstruction, { kind: 'text' }> => d.kind === 'text');
    };

    const shortDraw = getTextDraw('short');
    const longFitDraw = getTextDraw('long-fit');
    const longFixedDraw = getTextDraw('long-fixed');

    expect(shortDraw?.size).toBe(18);
    expect(longFitDraw?.size).toBeLessThan(18);
    expect(longFitDraw?.size).toBeGreaterThanOrEqual(8);
    expect(longFixedDraw?.size).toBe(18);
  });

  test('supports justify alignment, indentLevel (0..4), and rich inline spans on sticky, shape, and textbox', () => {
    const engine = createBoardsEngine('typography-wave3');
    const sampleText = 'Hello rich formatted world';
    const spans = applyTextSpanFormat(sampleText, undefined, { start: 6, end: 20 }, {
      fontWeight: 700,
      color: '#DC2626',
    });

    engine.transaction('Create formatted elements', (tx) => {
      tx.create({
        id: 'st',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: sampleText, align: 'justify', indentLevel: 2, spans }),
      });
      tx.create({
        id: 'sh',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('rounded-rect', { text: sampleText, align: 'justify', indentLevel: 1, spans }),
      });
      tx.create({
        id: 'tb',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({ text: sampleText, align: 'justify', indentLevel: 3, spans }),
      });
    });

    // Invalid indentLevel (5) rejected cleanly by schema.
    expect(() => {
      engine.transaction('Invalid indent', (tx) => {
        tx.create({
          id: 'bad-indent',
          type: BOARD_ELEMENT_TYPES.sticky,
          props: { ...createStickyProps({ text: 'bad' }), indentLevel: 5 },
        });
      });
    }).toThrow();

    for (const [id, expectedIndent] of [['st', 2], ['sh', 1], ['tb', 3]] as const) {
      const prepared = engine.scene.elements[id];
      expect(prepared.status).toBe('ready');
      const textDraw = prepared.draw.find((d): d is Extract<DrawInstruction, { kind: 'text' }> => d.kind === 'text');
      expect(textDraw?.paragraph?.align).toBe('justify');
      expect(textDraw?.spans?.some((s) => s.style.color === '#DC2626')).toBe(true);
      expect(textDraw?.at[0]).toBeGreaterThanOrEqual(expectedIndent * INDENT_STEP_DP);
    }

    // Batch ops expose and patch justify, indentDelta, and autoFitText cleanly.
    const stRecord = engine.document.elements.st;
    const shared = getSharedSelectionStyle([stRecord]);
    expect(shared.commonAlign).toBe('justify');
    expect(shared.commonIndentLevel).toBe(2);
    expect(shared.commonAutoFitText).toBe(true);

    const patched = applyBatchStylePatch(stRecord, { indentDelta: 1, autoFitText: false });
    expect(patched?.indentLevel).toBe(3);
    expect(patched?.autoFitText).toBe(false);
  });
});

describe('Wave 3: First-Class Native Table Element (boards.table)', () => {
  test('registers boards.table, renders header/zebra/grid/cells cleanly, supports hitTest and save/load roundtrip', () => {
    const engine = createBoardsEngine('table-render');
    let tableProps = createDefaultTableProps({
      headerRow: true,
      headerCol: true,
      alternatingRows: true,
      roundedCorners: true,
      headerColor: '#E0ECFF',
      borderColor: '#CBD5E1',
      textAlign: 'center',
      description: 'Roadmap milestones',
    });
    tableProps = updateTableCell(tableProps, 0, 0, 'Phase');
    tableProps = updateTableCell(tableProps, 0, 1, 'Owner');
    tableProps = updateTableCell(tableProps, 1, 0, 'Wave 3');
    tableProps = updateTableCell(tableProps, 1, 1, 'Core + UI');

    engine.transaction('Create table', (tx) => {
      tx.create({
        id: 'tbl1',
        type: BOARD_ELEMENT_TYPES.table,
        transform: { matrix: [1, 0, 0, 1, 120, 80] },
        props: tableProps,
      });
    });

    const prepared = engine.scene.elements.tbl1;
    expect(prepared.status).toBe('ready');
    expect(prepared.bounds).toEqual([0, 0, 420, 180]);
    expect(prepared.ports).toHaveLength(4);
    expect(prepared.semantics?.label).toBe('Roadmap milestones');

    const textDraws = prepared.draw.filter((d): d is Extract<DrawInstruction, { kind: 'text' }> => d.kind === 'text');
    expect(textDraws.map((d) => d.text)).toEqual(['Phase', 'Owner', 'Wave 3', 'Core + UI']);
    // Header cell text uses semibold 600, body cell uses 400.
    expect(textDraws[0].paragraph?.fontWeight).toBe(600);
    expect(textDraws[3].paragraph?.fontWeight).toBe(400);

    const lineDraws = prepared.draw.filter((d) => d.kind === 'line');
    // 3x3 grid has 2 internal horizontal + 2 internal vertical hairlines.
    expect(lineDraws).toHaveLength(4);

    // Hit test inside and outside table bounds.
    expect(hitTest(engine.scene, [200, 140])).toBe('tbl1');
    expect(hitTest(engine.scene, [10, 10])).toBeNull();

    // Save/load roundtrip preserves exact table cells & styling.
    const saved = engine.save();
    const restored = createBoardsEngine('table-restored');
    restored.replaceDocument(saved);
    expect(restored.scene.elements.tbl1.status).toBe('ready');
    expect(restored.document.elements.tbl1.props).toEqual(tableProps);
  });

  test('pure table-ops helpers manage rows, cols, cell hits, dividers, distribution, and fit-to-content', () => {
    const base = createDefaultTableProps();
    expect(base.rows).toBe(3);
    expect(base.cols).toBe(3);
    expect(base.colWidths.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(base.rowHeights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);

    // hitTestTableCell
    expect(hitTestTableCell(base, [-5, 10])).toBeNull();
    expect(hitTestTableCell(base, [10, 10])).toEqual({ row: 0, col: 0 });
    expect(hitTestTableCell(base, [410, 170])).toEqual({ row: 2, col: 2 });

    // add/remove rows and cols
    const withRow = addTableRow(base);
    expect(withRow.rows).toBe(4);
    expect(withRow.height).toBeGreaterThan(base.height);
    expect(withRow.cells).toHaveLength(4);

    const removedRow = removeTableRow(withRow, 1);
    expect(removedRow.rows).toBe(3);

    const withCol = addTableCol(base, 1);
    expect(withCol.cols).toBe(4);
    expect(withCol.width).toBeGreaterThan(base.width);
    expect(withCol.cells[0]).toHaveLength(4);

    const removedCol = removeTableCol(withCol);
    expect(removedCol.cols).toBe(3);

    // Min-1 row/col guard
    const single = createDefaultTableProps({ rows: 1, cols: 1 });
    expect(removeTableRow(single).rows).toBe(1);
    expect(removeTableCol(single).cols).toBe(1);

    // Dividers & distribute evenly
    const movedCol = setTableColDivider(base, 0, 0.5);
    expect(movedCol.colWidths[0]).toBeCloseTo(0.5, 4);
    expect(movedCol.colWidths[2]).toBeCloseTo(1 / 3, 4);
    expect(hitTestTableCell(movedCol, [200, 10])).toEqual({ row: 0, col: 0 });

    const movedRow = setTableRowDivider(movedCol, 0, 0.55);
    expect(movedRow.rowHeights[0]).toBeCloseTo(0.55, 4);

    const even = distributeTableRowsEvenly(distributeTableColsEvenly(movedRow));
    expect(even.colWidths[0]).toBeCloseTo(1 / 3, 5);
    expect(even.rowHeights[0]).toBeCloseTo(1 / 3, 5);

    // Fit to content expands wide/tall cells cleanly
    let populated = updateTableCell(base, 0, 0, 'A very long column heading for milestone tracking');
    populated = updateTableCell(populated, 1, 0, 'Line 1\nLine 2\nLine 3\nLine 4');
    const fitted = resizeTableToFitContent(populated);
    expect(fitted.colWidths[0]).toBeGreaterThan(fitted.colWidths[1]);
    expect(fitted.rowHeights[1]).toBeGreaterThan(fitted.rowHeights[2]);
    expect(fitted.width).toBeGreaterThan(260);
    expect(fitted.height).toBeGreaterThan(150);
  });
});
