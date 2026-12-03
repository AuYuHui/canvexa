import { CanvasEngine, type ElementDefinition, type JsonValue, type Point, type Rect, type Transaction } from '@canvexa/core';

export const B04_ELEMENT_COUNT = 1000;
export const B04_MARQUEE: Rect = [40, 65, 326, 385];
const side = 10;
const tileBounds: Rect = [0, 0, 32, 24];
const colors = ['#5da4cc', '#e7a66e', '#83c4a5', '#a68acb'];

const editorTile: ElementDefinition<number> = {
  type: 'benchmark.editor-tile',
  version: 1,
  defaults: 0,
  schema: (value: JsonValue): value is number => typeof value === 'number'
    && Number.isInteger(value) && value >= 0 && value < colors.length,
  prepare: (color) => ({
    bounds: tileBounds,
    draw: [{ kind: 'rect', rect: tileBounds, fill: colors[color] }],
    ports: [{ id: 'in', direction: 'input', position: [0, 12], normal: [-1, 0] },
      { id: 'out', direction: 'output', position: [32, 12], normal: [1, 0] }],
  }),
};

function tile(tx: Transaction, id: string, [x, y]: Point, color: number, parentId?: string) {
  tx.create({ id, type: editorTile.type, parentId, transform: { matrix: [1, 0, 0, 1, x, y] }, props: color });
}

export function createB04Engine(): CanvasEngine {
  const engine = new CanvasEngine('b04-editor');
  engine.register(editorTile);
  engine.transaction('Seed B04 editor workload', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 34, 52] },
      props: { width: 318, height: 410, fill: '#26394f' } });
    tx.create({ id: 'grid', type: 'group', parentId: 'frame', transform: { matrix: [1, 0, 0, 1, 18, 28] } });
    for (let row = 0; row < side; row += 1) {
      const rowGroup = 'row-' + row;
      const y = row * 36;
      tx.create({ id: rowGroup, type: 'group', parentId: 'grid', transform: { matrix: [1, 0, 0, 1, 0, y] } });
      for (let column = 0; column < side; column += 1) {
        const id = !row && !column ? 'source' : 'tile-' + row + '-' + column;
        tile(tx, id, [column * 30, 0], (row + column) % colors.length, rowGroup);
      }
      const peer = 'peer-' + row;
      const fixed = 'fixed-' + row;
      tile(tx, peer, [384, 80 + y], 2);
      tile(tx, fixed, [544, 80 + y], 3);
      tx.connect('moving-edge-' + row, { elementId: 'tile-' + row + '-9', portId: 'out' }, { elementId: peer, portId: 'in' },
        '0-moving-' + row, { route: 'bezier', style: { color: '#73acca', width: 1 } });
      tx.connect('static-edge-' + row, { elementId: peer, portId: 'out' }, { elementId: fixed, portId: 'in' },
        '0-static-' + row, { route: 'smoothstep', style: { color: '#637394', width: 1 } });
    }
    const offscreen = B04_ELEMENT_COUNT - 2 - side * (side + 5);
    for (let i = 0; i < offscreen; i += 1) {
      tx.create({ id: 'background-' + i, type: 'rect', transform: { matrix: [1, 0, 0, 1, 900 + i % 32 * 58, 32 + Math.floor(i / 32) * 42] },
        props: { width: 44, height: 28, fill: colors[i % colors.length] } });
    }
  });
  engine.replaceDocument(engine.save());
  return engine;
}
