import { CanvasEngine, isJsonObject, type DrawInstruction, type ElementDefinition, type ElementEffect, type Rect } from '@canvexa/core';
import { stripeShader } from '@canvexa/example-card/shader';
import { BASIC_FIXTURE, basicCells } from './basic';

export const B10_LATIN_FONT = 'CanvexaFixtureLatin';
export const B10_CJK_FONT = 'CanvexaFixtureCjk';
export const B10_INPUT_TARGET = 'cell-0';
export const B10_FIRST_EFFECT: ElementEffect = {
  key: stripeShader.key, version: stripeShader.version, options: { palette: 'warm', band: 8 },
};

const colors = ['#6794db', '#8bb991', '#d1a366'];
const cellId = (index: number) => 'cell-' + index;
type CellProps = { index: number; shaderSurface?: true };
const cell: ElementDefinition<CellProps> = {
  type: 'b10-cell',
  version: 1,
  defaults: { index: 0 },
  schema: (value): value is CellProps => isJsonObject(value) && typeof value.index === 'number'
    && Number.isInteger(value.index) && value.index >= 0 && value.index < basicCells.length
    && (value.shaderSurface === undefined || (value.index === 0 && value.shaderSurface === true)),
  prepare: ({ index, shaderSurface }) => {
    const kind = basicCells[index].kind;
    const latin = index % 2 !== 0;
    const text = latin ? 'Node ' + (index + 1) : '中英混排';
    const bounds: Rect = kind === 'rect' ? [-16, -10, 32, 20]
      : kind === 'image' ? [-12, -9, 24, 18] : [-20, -9, 60, 16];
    if (shaderSurface) {
      const paint: DrawInstruction = { kind: 'shape', fill: colors[0], fillRule: 'nonzero', contours: [{
        from: [-16, -10], closed: true, segments: [
          { kind: 'line', to: [16, -10] }, { kind: 'line', to: [16, 10] }, { kind: 'line', to: [-16, 10] },
        ],
      }] };
      return { bounds, draw: [paint], ports: [{ id: 'center', position: [0, 0], direction: 'both' }] };
    }
    const paint: DrawInstruction = kind === 'rect' ? { kind, rect: bounds, fill: colors[index % colors.length] }
      : kind === 'image' ? { kind, rect: bounds, assetId: 'tile', fit: 'stretch' }
        : { kind: 'text', at: [bounds[0], bounds[1]], text, color: '#e1ebf9', size: 10,
          paragraph: { width: bounds[2], height: bounds[3], maxLines: 1, fontFamilies: [latin ? B10_LATIN_FONT : B10_CJK_FONT] } };
    return { bounds, draw: [paint], ports: [{ id: 'center', position: [0, 0], direction: 'both' }] };
  },
};

export function applyB10FirstEffect(engine: CanvasEngine): void {
  if (engine.document.elements[B10_INPUT_TARGET]?.type !== cell.type) throw new Error('B10 effect target is unavailable');
  engine.transaction('Apply the B10 stripe shader', (tx) => {
    tx.setProps(B10_INPUT_TARGET, { index: 0, shaderSurface: true });
    tx.setEffect(B10_INPUT_TARGET, B10_FIRST_EFFECT);
  });
}

export function createB10Engine(): CanvasEngine {
  const engine = new CanvasEngine('b10-cold');
  engine.register(cell);
  engine.transaction('Seed B01 as an interactive SDK scene', (tx) => {
    tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });
    for (const [index, { x, y }] of basicCells.entries()) {
      tx.create({ id: cellId(index), type: cell.type, transform: { matrix: [1, 0, 0, 1, x, y] },
        props: { index }, order: 'cell-' + index.toString().padStart(3, '0') });
    }
    for (const [source, target] of BASIC_FIXTURE.connections) {
      tx.connect('edge-' + source, { elementId: cellId(source), portId: 'center' },
        { elementId: cellId(target), portId: 'center' }, '0-edge-' + source,
        { route: 'straight', style: { width: 2, color: '#91e0bf' } });
    }
  });
  return engine;
}
