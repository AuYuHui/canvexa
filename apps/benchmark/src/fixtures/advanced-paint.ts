import { CanvasEngine, type ElementEffect } from '@canvexa/core';
import { channelSwapEffect } from '@canvexa/example-card/effect';

export const channelSwapReference: ElementEffect = {
  key: channelSwapEffect.key, version: channelSwapEffect.version, options: { mix: 1, shadow: true },
};

export function createAdvancedPaintEngine(): CanvasEngine {
  const engine = new CanvasEngine('advanced-paint');
  engine.registerEffectPlugin(channelSwapEffect);
  engine.transaction('Seed advanced paint', (tx) => {
    tx.create({ id: 'source', type: 'rect', transform: { matrix: [1, 0, 0, 1, 58, 66] }, props: {
      width: 148, height: 119,
      gradientFill: { kind: 'linear', from: [0, 0], to: [148, 0], stops: [
        { offset: 0, color: '#f05a55' }, { offset: 1, color: '#518dff' },
      ] },
      stroke: { color: '#71ead4', width: 12, alignment: 'inside' },
    } });
    tx.create({ id: 'radial', type: 'ellipse', transform: { matrix: [1, 0, 0, 1, 274, 66] }, props: {
      width: 138, height: 119,
      gradientFill: { kind: 'radial', center: [69, 60], radius: 75, stops: [
        { offset: 0, color: '#fff9dc' }, { offset: 1, color: '#8b458f' },
      ] },
      stroke: { color: '#ffd17c', width: 8, alignment: 'outside' },
    } });
    tx.create({ id: 'masked', type: 'rect', transform: { matrix: [1, 0, 0, 1, 465, 66] }, props: {
      width: 116, height: 120, fill: '#be9aff', mask: { fillRule: 'evenodd', contours: [
        { from: [0, 0], closed: true, segments: [{ kind: 'line', to: [116, 0] }, { kind: 'line', to: [116, 120] }, { kind: 'line', to: [0, 120] }] },
        { from: [29, 28], closed: true, segments: [{ kind: 'line', to: [88, 28] }, { kind: 'line', to: [88, 92] }, { kind: 'line', to: [29, 92] }] },
      ] },
    } });
    tx.create({ id: 'shadow', type: 'rect', transform: { matrix: [1, 0, 0, 1, 58, 279] }, props: {
      width: 143, height: 88, fill: '#e97837', cornerRadii: 10,
      effects: { shadow: { offset: [12, 24], sigma: 6, color: '#56c7ee' } },
    } });
    tx.create({ id: 'blurred', type: 'rect', transform: { matrix: [1, 0, 0, 1, 279, 279] }, props: {
      width: 112, height: 88, fill: '#e4417f', effects: { blur: 6, filter: 'grayscale' },
    } });
    tx.create({ id: 'blend-base', type: 'rect', transform: { matrix: [1, 0, 0, 1, 455, 266] },
      props: { width: 100, height: 96, fill: '#4ac570' } });
    tx.create({ id: 'blend-top', type: 'rect', transform: { matrix: [1, 0, 0, 1, 497, 309] }, props: {
      width: 91, height: 90, fill: '#e4a257', opacity: 0.65, effects: { blend: 'multiply' },
    } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
