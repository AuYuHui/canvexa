import { CanvasEngine } from '@canvexa/core';

export function createPaintEngine(): CanvasEngine {
  const engine = new CanvasEngine('paint-styles');
  engine.transaction('Seed paint styles', (tx) => {
    tx.create({ id: 'source', type: 'rect', transform: { matrix: [1, 0, 0, 1, 55, 55] },
      props: { width: 190, height: 116, cornerRadii: [52, 0, 28, 7], fill: '#718aff',
        stroke: { color: '#bccaff', width: 6 } } });
    tx.create({ id: 'opacity', type: 'group', transform: { matrix: [1, 0, 0, 1, 340, 55] }, props: { opacity: 0.5 } });
    tx.create({ id: 'red', type: 'rect', parentId: 'opacity', props: { width: 135, height: 90, fill: '#ff0000', opacity: 0.5 } });
    tx.create({ id: 'green', type: 'rect', parentId: 'opacity', transform: { matrix: [1, 0, 0, 1, 54, 36] },
      props: { width: 135, height: 90, fill: '#00ff00' } });
    tx.create({ id: 'line', type: 'line', transform: { matrix: [1, 0, 0, 1, 55, 240] },
      props: { from: [0, 0], to: [230, 0], stroke: { color: '#80dfa2', width: 8, dash: [24, 18], dashOffset: 6 } } });
    tx.create({ id: 'curve', type: 'path', transform: { matrix: [1, 0, 0, 1, 340, 209] }, props: {
      contours: [{ from: [0, 88], segments: [{ kind: 'cubic', control1: [57, -63], control2: [114, 183], to: [205, 24] }] }],
      stroke: { color: '#f7a879', width: 9, dash: [17, 13, 11], dashOffset: -5 },
    } });
    tx.create({ id: 'outline', type: 'rect', transform: { matrix: [1, 0, 0, 1, 55, 351] },
      props: { width: 190, height: 118, cornerRadii: [42, 14, 0, 26],
        stroke: { color: '#e7c16f', width: 9, dash: [18, 13, 11] } } });
    tx.create({ id: 'hidden', type: 'rect', transform: { matrix: [1, 0, 0, 1, 467, 375] },
      props: { width: 140, height: 100, fill: '#ff0000', opacity: 0 } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
