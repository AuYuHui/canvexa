import { CanvasEngine } from '@canvexa/core';
import { appearancePanel } from '@canvexa/example-card/appearance';

export function createAppearanceEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-appearance');
  engine.register(appearancePanel);
  engine.transaction('Seed appearance and motion', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 32, 51] },
      props: { width: 474, height: 325, fill: '#263750' } });
    tx.create({ id: 'source', type: appearancePanel.type, parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 110, 120] },
      animation: { kind: 'parallel', children: [
        { kind: 'path', durationMs: 2800, segments: [{ kind: 'line', to: [136, 0] }] },
        { kind: 'keyframes', frames: [{ atMs: 1400, to: { rotation: 0.18 } }, { atMs: 2800, to: { rotation: 0 } }] },
        { kind: 'spring', durationMs: 2800, frequencyHz: 2, dampingRatio: 0.85, to: { scale: [1.1, 1.1] } },
      ] }, appearanceAnimation: { frames: [
        { atMs: 800, props: { face: '#245c9d', accent: '#eae8a2' } },
        { atMs: 2000, props: { face: '#96387a', accent: '#f5bde0' }, easing: 'ease-in-out' },
        { atMs: 2800, props: { face: '#1c865e', accent: '#ffc567' } },
      ] } });
    tx.create({ id: 'target', type: appearancePanel.type, transform: { matrix: [1, 0, 0, 1, 444, 302] },
      props: { face: '#263b55', accent: '#94afd1' } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, 'z-wire',
      { route: 'bezier', style: { color: '#bcd5ed', width: 2, arrowheads: 'target' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
