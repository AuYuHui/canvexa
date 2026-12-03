import { CanvasEngine } from '@canvexa/core';

export function createShapeEngine(): CanvasEngine {
  const engine = new CanvasEngine('standard-shapes');
  engine.transaction('Seed standard shapes', (tx) => {
    tx.create({ id: 'source', type: 'ellipse', transform: { matrix: [1, 0, 0, 1, 44, 50] },
      props: { width: 156, height: 104, fill: '#7886ff', stroke: { color: '#cbd2ff', width: 5 } } });
    tx.create({ id: 'arc-pie', type: 'arc', transform: { matrix: [1, 0, 0, 1, 268, 40] },
      props: { width: 138, height: 123, startAngle: -35, sweepAngle: -230, closure: 'pie', fill: '#f2a176' } });
    tx.create({ id: 'arc-open', type: 'arc', transform: { matrix: [1, 0, 0, 1, 452, 40] },
      props: { width: 138, height: 123, startAngle: 140, sweepAngle: 265, stroke: { color: '#bba2fc', width: 12 } } });
    tx.create({ id: 'rect', type: 'rect', transform: { matrix: [1, 0, 0, 1, 44, 222] },
      props: { width: 156, height: 106, fill: '#45b6b3' } });
    tx.create({ id: 'compound', type: 'path', transform: { matrix: [1, 0, 0, 1, 268, 214] },
      props: { fill: '#e9c66d', fillRule: 'evenodd', contours: [
        { from: [0, 16], segments: [{ kind: 'quad', control: [69, -16], to: [138, 16] },
          { kind: 'line', to: [138, 100] }, { kind: 'quad', control: [69, 132], to: [0, 100] }], closed: true },
        { from: [69, 26], segments: [{ kind: 'quad', control: [111, 58], to: [69, 90] },
          { kind: 'quad', control: [27, 58], to: [69, 26] }], closed: true },
      ] } });
    tx.create({ id: 'group', type: 'group', transform: { matrix: [1, 0.09, -0.16, 1, 466, 206] } });
    tx.create({ id: 'polygon', type: 'polygon', parentId: 'group',
      props: { points: [[0, 23], [99, 0], [134, 57], [97, 102], [70, 67], [20, 103]], fill: '#eb7493' } });
    tx.create({ id: 'line', type: 'line', transform: { matrix: [1, 0, 0, 1, 44, 414] },
      props: { from: [0, 60], to: [156, 0], stroke: { color: '#63e1be', width: 12 } } });
    tx.create({ id: 'curve', type: 'path', transform: { matrix: [1, 0, 0, 1, 268, 394] }, props: {
      stroke: { color: '#73b2f7', width: 10 }, contours: [{ from: [0, 80], segments: [
        { kind: 'cubic', control1: [65, -110], control2: [127, 190], to: [203, 45] },
        { kind: 'quad', control: [242, 6], to: [309, 62] },
      ] }],
    } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
