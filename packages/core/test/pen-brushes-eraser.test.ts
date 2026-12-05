import { describe, expect, it } from 'vitest';
import {
  appendPenSample,
  beginPenDraft,
  CanvasEngine,
  computeAutoFitFontSize,
  erasePenStrokeByCircle,
  erasePenStrokeBySegment,
  hitTest,
  MAX_PEN_DRAFT_POINTS,
  MAX_PEN_POINTS,
  PEN_BRUSH_KINDS,
  penStrokeContours,
  simplifyPenPoints,
  type Point,
} from '@canvexa/core';

describe('Wave 3 Multi-Brush Ink, 512-Point Fitting, Pixel Eraser & Typography (re #205)', () => {
  it('prepares all 9 pen brush kinds in CanvasEngine with distinct Skia recipes and valid hit-testing', () => {
    const engine = new CanvasEngine('wave3-brushes');
    const samplePts: Point[] = [
      [0, 0], [28, 8], [60, 4], [95, 22], [120, 48], [80, 74], [30, 62], [8, 28],
    ];
    const samplePressures = [0.4, 0.7, 0.9, 0.85, 0.6, 0.5, 0.8, 0.35];

    engine.transaction('Create all 9 brushes', (tx) => {
      PEN_BRUSH_KINDS.forEach((brushKind, idx) => {
        tx.create('pen', {
          id: `brush-${brushKind}`,
          x: idx * 200,
          y: 40,
          points: samplePts,
          pressures: samplePressures,
          stroke: { color: '#2563EB', width: 8 },
          brushKind,
          brushOpacity: 0.85,
          ...(brushKind === 'fountain' ? { nibAngleDeg: 35 } : {}),
          ...(brushKind === 'reed' ? { nibAngleDeg: 45 } : {}),
        });
      });
    });

    // Verify every brush prepared cleanly and obeys validator segment budgets
    for (const brushKind of PEN_BRUSH_KINDS) {
      const el = engine.scene.elements[`brush-${brushKind}`];
      expect(el).toBeDefined();
      expect(el.draw.length).toBeGreaterThanOrEqual(1);
      expect(el.bounds).not.toBeNull();
      for (const item of el.draw) {
        if (item.kind === 'shape') {
          expect(item.contours.length).toBeLessThanOrEqual(16);
          expect(item.contours.every((c) => c.segments.length <= 128)).toBe(true);
        }
      }
    }

    // Distinct brush properties:
    const markerDraw = engine.scene.elements['brush-marker'].draw[0];
    expect(markerDraw.kind === 'shape' && markerDraw.effects?.blend).toBe('multiply');
    expect(markerDraw.kind === 'shape' && markerDraw.stroke?.cap).toBe('square');

    const pencilDraws = engine.scene.elements['brush-pencil'].draw;
    expect(pencilDraws.length).toBe(3); // base + 2 graphite grain passes

    const crayonDraws = engine.scene.elements['brush-crayon'].draw;
    expect(crayonDraws.length).toBe(3); // waxy body + 2 coarse tooth passes

    const watercolorDraws = engine.scene.elements['brush-watercolor'].draw;
    expect(watercolorDraws.length).toBe(2); // soft blur wash halo + inner wet pigment
    expect(watercolorDraws[0].kind === 'shape' && watercolorDraws[0].effects?.blur).toBeGreaterThan(0);

    const fountainDraw = engine.scene.elements['brush-fountain'].draw[0];
    expect(fountainDraw.kind === 'shape' && fountainDraw.fill).toMatch(/^#2563EB/i);

    const reedDraw = engine.scene.elements['brush-reed'].draw[0];
    expect(reedDraw.kind === 'shape' && reedDraw.fill).toMatch(/^#2563EB/i);

    const fillDraw = engine.scene.elements['brush-fill'].draw[0];
    expect(fillDraw.kind === 'shape' && fillDraw.contours[0].closed).toBe(true);
    expect(fillDraw.kind === 'shape' && fillDraw.fill).toBeDefined();

    // Hit testing works on committed brush strokes
    expect(hitTest(engine.scene, [28, 48])).toBe('brush-pen');
  });

  it('supports up to 512 draft points with smooth <=128-segment chunking and RDP simplification', () => {
    expect(MAX_PEN_POINTS).toBe(128);
    expect(MAX_PEN_DRAFT_POINTS).toBe(512);

    let draft = beginPenDraft([10, 20], 1, 0.5, MAX_PEN_DRAFT_POINTS)!;
    for (let i = 1; i <= 400; i += 1) {
      draft = appendPenSample(draft, [10 + i * 2, 20 + Math.sin(i * 0.12) * 30], false, 0.3 + 0.5 * ((i % 10) / 10));
    }
    draft = appendPenSample(draft, [820, 20], true, 0.8);
    expect(draft.points.length).toBeGreaterThan(MAX_PEN_POINTS);
    expect(draft.points.length).toBeLessThanOrEqual(MAX_PEN_DRAFT_POINTS);

    const contours = penStrokeContours(draft.points, false)!;
    expect(contours.length).toBeGreaterThan(1);
    expect(contours.every((c) => c.segments.length <= 128)).toBe(true);

    // Committing a 400+ point stroke succeeds in CanvasEngine for both open & pressure strokes
    const engine = new CanvasEngine('wave3-512');
    engine.transaction('Add 400-pt strokes', (tx) => {
      tx.create('pen', { id: 'long-monoline', x: 0, y: 0, points: draft.points, stroke: { color: '#111827', width: 4 }, brushKind: 'monoline' });
      tx.create('pen', { id: 'long-fountain', x: 0, y: 120, points: draft.points, pressures: draft.pressures, stroke: { color: '#111827', width: 8 }, brushKind: 'fountain' });
    });
    expect(engine.scene.elements['long-monoline'].draw[0].kind).toBe('shape');
    expect(engine.scene.elements['long-fountain'].draw[0].kind).toBe('shape');

    // RDP simplification preserves endpoints and paired pressures
    const simplified = simplifyPenPoints(draft.points, draft.pressures, 2.5, 48);
    expect(simplified.points.length).toBeLessThanOrEqual(48);
    expect(simplified.points[0]).toEqual(draft.points[0]);
    expect(simplified.points.at(-1)).toEqual(draft.points.at(-1));
    expect(simplified.pressures?.length).toBe(simplified.points.length);
  });

  it('carves clean gaps through straight 2-point ruler lines and multi-point pressure strokes with pixel eraser', () => {
    // 1. 2-point laser-straight line split cleanly down the middle by perpendicular eraser swipe!
    const rulerLine: Point[] = [[0, 0], [200, 0]];
    const carvedLine = erasePenStrokeBySegment(rulerLine, undefined, [100, -30], [100, 30], 15);
    expect(carvedLine).toHaveLength(2);
    expect(carvedLine[0].points[0][0]).toBeCloseTo(0, 1);
    expect(carvedLine[0].points.at(-1)![0]).toBeLessThan(86);
    expect(carvedLine[1].points[0][0]).toBeGreaterThan(114);
    expect(carvedLine[1].points.at(-1)![0]).toBeCloseTo(200, 1);

    // 2. Multi-point pressure stroke preserves paired pressures on surviving fragments
    const curve: Point[] = Array.from({ length: 21 }, (_, i) => [i * 10, 0] as Point);
    const pressures = Array.from({ length: 21 }, (_, i) => Number((0.2 + i * 0.04).toFixed(3)));
    const splitCurve = erasePenStrokeByCircle(curve, pressures, [100, 0], 18);
    expect(splitCurve).toHaveLength(2);
    expect(splitCurve[0].pressures?.length).toBe(splitCurve[0].points.length);
    expect(splitCurve[1].pressures?.length).toBe(splitCurve[1].points.length);
    expect(splitCurve[0].pressures![0]).toBeCloseTo(0.2, 2);
    expect(splitCurve[1].pressures!.at(-1)!).toBeCloseTo(1.0, 2);

    // 3. Complete erasure returns []
    const gone = erasePenStrokeByCircle([[0, 0], [10, 0]], undefined, [5, 0], 30);
    expect(gone).toEqual([]);
  });

  it('supports justify paragraph alignment and computeAutoFitFontSize for 200x200 sticky notes', () => {
    const engine = new CanvasEngine('wave3-typography');
    engine.transaction('Create justified text', (tx) => {
      tx.create('text', {
        id: 't1',
        x: 0,
        y: 0,
        width: 240,
        height: 120,
        label: 'Justified typography alignment inside Canvexa.',
        color: '#111827',
        size: 16,
        paragraph: { align: 'justify', lineHeight: 22 },
      });
    });
    const textDraw = engine.scene.elements.t1.draw[0];
    expect(textDraw.kind === 'text' && textDraw.paragraph?.align).toBe('justify');

    // Short note keeps full baseSize
    const shortSize = computeAutoFitFontSize('Quick idea', 200, 200, { baseSize: 18, minSize: 9, padding: 16 });
    expect(shortSize).toBe(18);

    // Long multi-sentence paragraph shrinks smoothly inside 200x200 without clipping
    const longParagraph = 'This is a long multi-sentence sticky note paragraph that should automatically shrink its font size inside a two hundred by two hundred sticky note container so that every single word remains readable without getting clipped at the bottom edge of the note.';
    const fittedSize = computeAutoFitFontSize(longParagraph, 200, 200, { baseSize: 18, minSize: 8, padding: 16 });
    expect(fittedSize).toBeLessThan(16);
    expect(fittedSize).toBeGreaterThanOrEqual(8);

    // Long CJK text also shrinks smoothly
    const longCjk = '这是一段很长的中文便签测试内容，用来验证在二百乘二百像素的便签纸内部，当文字数量超过默认字号可容纳的行数时，自动缩字算法能够精确计算全角字符宽度并平滑缩小字号以避免底部裁切。'.repeat(2);
    const fittedCjk = computeAutoFitFontSize(longCjk, 200, 200, { baseSize: 18, minSize: 8, padding: 16 });
    expect(fittedCjk).toBeLessThan(15);
    expect(fittedCjk).toBeGreaterThanOrEqual(8);
  });
});
