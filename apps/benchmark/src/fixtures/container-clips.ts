import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

export function createContainerClipsEngine(): CanvasEngine {
  const engine = new CanvasEngine('container-clips');
  engine.register(exampleCard);
  engine.transaction('Seed layered contour clips', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 70, 62] }, props: {
      width: 288, height: 225, fill: '#304965', clipPath: { fillRule: 'evenodd', contours: [
        { from: [24, 0], closed: true, segments: [
          { kind: 'line', to: [264, 0] }, { kind: 'quad', control: [288, 0], to: [288, 24] },
          { kind: 'line', to: [288, 201] }, { kind: 'quad', control: [288, 225], to: [264, 225] },
          { kind: 'line', to: [24, 225] }, { kind: 'quad', control: [0, 225], to: [0, 201] },
          { kind: 'line', to: [0, 24] }, { kind: 'quad', control: [0, 0], to: [24, 0] },
        ] },
        { from: [118, 57], closed: true, segments: [
          { kind: 'line', to: [195, 57] }, { kind: 'line', to: [195, 123] }, { kind: 'line', to: [118, 123] },
        ] },
      ] },
    } });
    tx.create({ id: 'source', type: 'rect', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 44, 36] },
      props: { width: 188, height: 103, fill: '#f3ab78' } });
    tx.create({ id: 'nested', type: 'box', parentId: 'frame', transform: { matrix: [1, 0.22, 0, 1, 26, 148] }, props: {
      width: 130, height: 67, clipPath: { contours: [{ from: [0, 0], closed: true, segments: [
        { kind: 'line', to: [130, 0] }, { kind: 'line', to: [0, 67] },
      ] }] },
    } });
    tx.create({ id: 'nested-content', type: 'rect', parentId: 'nested', props: { width: 130, height: 67, fill: '#76c8a2' } });
    tx.create({ id: 'card', type: exampleCard.type, parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 150, 149] },
      props: { label: 'Clipped card', allowOutput: true } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [513, 231] }, undefined,
      { style: { color: '#f6e27f', width: 6, arrowheads: 'target' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
