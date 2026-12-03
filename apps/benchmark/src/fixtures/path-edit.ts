import { CanvasEngine, type ElementEffect } from '@canvexa/core';
import { stripeShader } from '@canvexa/example-card/shader';

export const stripeReference: ElementEffect = { key: stripeShader.key, version: stripeShader.version, options: { palette: 'warm', band: 24 } };

export function createPathEditEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-path-edit');
  engine.transaction('Seed path editor', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 100, 96] },
      props: { width: 370, height: 290, fill: '#203250' } });
    tx.create({ id: 'source', type: 'path', parentId: 'frame', effect: stripeReference,
      transform: { matrix: [0.94, 0.342, -0.342, 0.94, 110, 104] },
      props: { contours: [
        { from: [0, 55], closed: true, segments: [
          { kind: 'quad', control: [78, -22], to: [157, 69] },
          { kind: 'cubic', control1: [184, 145], control2: [230, -3], to: [274, 81] },
          { kind: 'line', to: [260, 150] }, { kind: 'line', to: [0, 140] },
        ] },
        { from: [80, 92], closed: true, segments: [
          { kind: 'line', to: [123, 95] }, { kind: 'line', to: [118, 123] }, { kind: 'line', to: [82, 120] },
        ] },
      ], fillRule: 'evenodd', gradientFill: { kind: 'linear', from: [0, 10], to: [260, 165],
        stops: [{ offset: 0, color: '#8172e7' }, { offset: 1, color: '#4c99d4' }] },
      stroke: { color: '#edf7ff', width: 5, dash: [12, 9] }, opacity: 0.91 } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
