import { describe, expect, it } from 'vitest';
import {
  CanvasEngine,
  createSmartSnap,
  exportCanvasPagesPdf,
  exportCanvasPdf,
  routeOrthogonalAvoidObstacles,
  solveResizeSizeSnap,
  solveSmartSnap,
  type Point,
  type Rect,
} from '@canvexa/core';

function segmentIntersectsRectInterior(a: Point, b: Point, [rx, ry, rw, rh]: Rect): boolean {
  const eps = 0.5;
  const left = rx + eps, right = rx + rw - eps, top = ry + eps, bottom = ry + rh - eps;
  if (Math.abs(a[0] - b[0]) < 1e-3) {
    const x = (a[0] + b[0]) * 0.5;
    if (x <= left || x >= right) return false;
    return Math.max(a[1], b[1]) > top && Math.min(a[1], b[1]) < bottom;
  }
  if (Math.abs(a[1] - b[1]) < 1e-3) {
    const y = (a[1] + b[1]) * 0.5;
    if (y <= top || y >= bottom) return false;
    return Math.max(a[0], b[0]) > left && Math.min(a[0], b[0]) < right;
  }
  return false;
}

describe('Wave 4 Core: Auto Ports, Obstacle Avoidance, Match-Size Snap, History Coalescing & Vector PDF (re #217)', () => {
  it('resolves dynamic portId="auto" cleanly as nodes move and routes elbows around intermediate obstacles', () => {
    const engine = new CanvasEngine('wave4-routing');
    engine.register({
      type: 'test.portbox',
      version: 1,
      defaults: { width: 100, height: 80 },
      schema: (p): p is { width: number; height: number } => typeof (p as { width?: unknown })?.width === 'number',
      prepare: ({ width, height }) => ({
        bounds: [0, 0, width, height],
        draw: [{ kind: 'rect', rect: [0, 0, width, height], fill: '#3B82F6' }],
        ports: [
          { id: 'top', position: [width / 2, 0], normal: [0, -1], direction: 'both' },
          { id: 'right', position: [width, height / 2], normal: [1, 0], direction: 'both' },
          { id: 'bottom', position: [width / 2, height], normal: [0, 1], direction: 'both' },
          { id: 'left', position: [0, height / 2], normal: [-1, 0], direction: 'both' },
        ],
      }),
    });

    engine.transaction('Seed boxes + obstacle + auto connector', (tx) => {
      tx.create('test.portbox', { id: 'a', x: 0, y: 100, width: 100, height: 80 });
      tx.create('test.portbox', { id: 'blocker', x: 180, y: 80, width: 120, height: 120 });
      tx.create('test.portbox', { id: 'b', x: 400, y: 100, width: 100, height: 80 });
      tx.connect('edge', { elementId: 'a', portId: 'auto' }, { elementId: 'b', portId: 'auto' }, undefined, {
        route: 'step',
      });
    });

    // 1. Dynamic 'auto' picked right port of A ([100, 140]) and left port of B ([400, 140])
    const conn = engine.scene.elements.edge.connection!;
    expect(conn.anchors?.[0].position).toEqual([100, 140]);
    expect(conn.anchors?.[1].position).toEqual([400, 140]);

    // 2. Step path MUST detour around 'blocker' ([180, 80, 120, 120]) instead of cutting straight through y=140!
    const draw = engine.scene.elements.edge.draw[0];
    expect(draw.kind).toBe('path');
    if (draw.kind === 'path') {
      let cur = draw.from;
      const blockerRect: Rect = [180, 80, 120, 120];
      for (const seg of draw.segments) {
        expect(segmentIntersectsRectInterior(cur, seg.to, blockerRect)).toBe(false);
        cur = seg.to;
      }
      expect(draw.segments.length).toBeGreaterThan(2);
    }

    // 3. Moving B directly below A dynamically flips auto ports to bottom of A ([50, 180]) -> top of B ([50, 360])!
    engine.transaction('Move B below A', (tx) => {
      tx.setTransform('b', { matrix: [1, 0, 0, 1, 0, 360] });
    });
    const movedConn = engine.scene.elements.edge.connection!;
    expect(movedConn.anchors?.[0].position).toEqual([50, 180]);
    expect(movedConn.anchors?.[1].position).toEqual([50, 360]);

    // 4. Direct helper unit check
    const routed = routeOrthogonalAvoidObstacles([100, 140], [1, 0], [400, 140], [-1, 0], [[180, 80, 120, 120]]);
    for (let i = 0; i < routed.length - 1; i += 1) {
      expect(segmentIntersectsRectInterior(routed[i], routed[i + 1], [180, 80, 120, 120])).toBe(false);
    }
  });

  it('supports solveResizeSizeSnap, numeric spacing distances, and distribute-evenly arrangement', () => {
    // 1. Equal-width & equal-height resize snapping
    const peers: Rect[] = [
      [0, 0, 180, 120],
      [300, 0, 140, 220],
    ];
    const matched = solveResizeSizeSnap([50, 200, 177, 123], peers, { tolerance: 6 });
    expect(matched.width).toBe(180);
    expect(matched.height).toBe(120);
    expect(matched.guides.filter((g) => g.kind === 'size')).toHaveLength(4);
    expect(matched.guides[0].distance).toBe(180);
    expect(matched.guides[2].distance).toBe(120);

    // 2. Spacing guides include exact numeric distance readout
    const snap = createSmartSnap([[0, 0, 80, 80], [240, 0, 80, 80]]);
    const solved = solveSmartSnap([121, 0, 80, 80], 1, snap);
    const spacing = solved.guideSegments?.filter((g) => g.kind === 'spacing') ?? [];
    expect(spacing).toHaveLength(2);
    expect(spacing[0].distance).toBe(40);
    expect(spacing[1].distance).toBe(40);

    // 3. 'distribute-evenly' distributes 3+ elements cleanly along dominant spread axis
    const engine = new CanvasEngine('wave4-arrange');
    engine.transaction('Seed 3 boxes', (tx) => {
      tx.create('rect', { id: 'r1', x: 0, y: 0, width: 60, height: 60, fill: '#FEDC60' });
      tx.create('rect', { id: 'r2', x: 75, y: 4, width: 60, height: 60, fill: '#FEDC60' });
      tx.create('rect', { id: 'r3', x: 240, y: 0, width: 60, height: 60, fill: '#FEDC60' });
    });
    engine.arrangeSelection(['r1', 'r2', 'r3'], 'distribute-evenly');
    const x1 = engine.scene.elements.r1.worldBounds![0];
    const x2 = engine.scene.elements.r2.worldBounds![0];
    const x3 = engine.scene.elements.r3.worldBounds![0];
    expect(x2 - (x1 + 60)).toBeCloseTo(x3 - (x2 + 60), 1); // uniform 60px gap!
  });

  it('coalesces rapid transactions sharing coalesceKey within coalesceWindowMs into 1 atomic Undo entry', () => {
    const engine = new CanvasEngine('wave4-history-coalesce');
    engine.transaction('Create box', (tx) => {
      tx.create('rect', { id: 'n1', x: 100, y: 100, width: 80, height: 80, fill: '#2563EB' });
    });

    // 5 rapid keyboard nudges within 500ms sharing coalesceKey -> merged into ONE undo entry!
    for (let step = 1; step <= 5; step += 1) {
      engine.transaction(
        'Nudge selection',
        (tx) => tx.setTransform('n1', { matrix: [1, 0, 0, 1, 100 + step * 10, 100] }),
        { coalesceKey: 'nudge:n1', coalesceWindowMs: 500, timestampMs: 1000 + step * 60 },
      );
    }
    expect(engine.scene.elements.n1.worldBounds![0]).toBe(150);

    // A 6th nudge AFTER the 500ms window starts a NEW undo entry!
    engine.transaction(
      'Nudge selection',
      (tx) => tx.setTransform('n1', { matrix: [1, 0, 0, 1, 200, 100] }),
      { coalesceKey: 'nudge:n1', coalesceWindowMs: 500, timestampMs: 2500 },
    );
    expect(engine.scene.elements.n1.worldBounds![0]).toBe(200);

    // First undo jumps back to 150 (end of coalesced burst), second undo jumps ALL THE WAY back to 100!
    engine.undo();
    expect(engine.scene.elements.n1.worldBounds![0]).toBe(150);
    engine.undo();
    expect(engine.scene.elements.n1.worldBounds![0]).toBe(100);
    engine.redo();
    expect(engine.scene.elements.n1.worldBounds![0]).toBe(150);
  });

  it('exports valid deterministic single-page and multi-page Vector PDF 1.4 with accurate xref offsets', () => {
    const engine = new CanvasEngine('wave4-pdf');
    engine.transaction('Seed vector scene', (tx) => {
      tx.create('rect', { id: 'card', x: 20, y: 20, width: 200, height: 120, fill: '#FEDC60', stroke: { color: '#D97706', width: 2, dash: [4, 2] } });
      tx.create('ellipse', { id: 'dot', x: 260, y: 40, width: 80, height: 80, fill: '#3B82F6' });
      tx.create('pen', { id: 'ink', x: 40, y: 180, points: [[0, 0], [60, 20], [140, -10]], stroke: { color: '#111827', width: 3 } });
      tx.create('text', { id: 'title', x: 32, y: 36, width: 260, height: 60, label: 'Hello (Vector PDF)!', color: '#1E293B', size: 18, paragraph: { fontWeight: 700, align: 'center' } });
    });

    const single = exportCanvasPdf(engine.scene, { title: 'Wave 4 Board', showGrid: true, gridGap: 24 });
    const text = new TextDecoder('latin1').decode(single);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toContain('/Title (Wave 4 Board)');
    expect(text).toContain('(Hello \\(Vector PDF\\)!) Tj');
    expect(text).toContain('xref\n');

    // Verify every single xref byte offset points directly to `<objNum> 0 obj`!
    const xrefMatch = /xref\n0 (\d+)\n([\s\S]*?)trailer\n/.exec(text);
    expect(xrefMatch).not.toBeNull();
    const objLines = xrefMatch![2].trim().split('\n');
    expect(objLines[0]).toBe('0000000000 65535 f ');
    for (let i = 1; i < objLines.length; i += 1) {
      const offset = parseInt(objLines[i].slice(0, 10), 10);
      const slice = text.slice(offset, offset + 12);
      expect(slice.startsWith(`${i} 0 obj`)).toBe(true);
    }

    // Multi-page Scenes PDF exports `/Count 2`
    const multi = exportCanvasPagesPdf([
      { scene: engine.scene, bounds: [0, 0, 400, 240], title: 'Scene 1', showGrid: true },
      { scene: engine.scene, bounds: [200, 0, 200, 200], title: 'Scene 2', showGrid: false },
    ], { title: 'Scenes Deck' });
    const multiText = new TextDecoder('latin1').decode(multi);
    expect(multiText).toContain('/Count 2');
    expect(multiText.endsWith('%%EOF\n')).toBe(true);
  });
});
