import { CanvasEngine, type TransformTimeline } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';

const timeline: TransformTimeline = {
  kind: 'sequence', children: [
    { kind: 'parallel', children: [
      { kind: 'path', durationMs: 1600, segments: [
        { kind: 'cubic', control1: [30, -4], control2: [46, -52], to: [96, -44] },
        { kind: 'line', to: [120, 28] },
      ] },
      { kind: 'keyframes', frames: [
        { atMs: 800, to: { rotation: Math.PI / 10 } },
        { atMs: 1600, to: { rotation: Math.PI / 6 } },
      ] },
      { kind: 'spring', durationMs: 1600, frequencyHz: 2, dampingRatio: 0.85, to: { scale: [1.08, 0.94] } },
    ] },
    { kind: 'tween', durationMs: 1000, easing: 'ease-in-out', to: { translation: [144, 62], rotation: 0, scale: [1, 1] } },
  ],
};

export function createTimelineEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-timeline');
  engine.register(exampleCard);
  engine.transaction('Seed transform timeline', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 40, 70] },
      props: { width: 478, height: 333, fill: '#2e4560' } });
    tx.create({ id: 'source', type: exampleCard.type, parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 80, 110] },
      animation: timeline, props: { label: 'Timeline card', allowOutput: true } });
    tx.create({ id: 'target', type: exampleCard.type, transform: { matrix: [1, 0, 0, 1, 454, 355] },
      props: { label: 'Linked card', allowOutput: false } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, 'z-wire',
      { route: 'bezier', style: { color: '#bcd5ed', width: 2, arrowheads: 'target' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
