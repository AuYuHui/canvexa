import { CAMERA_MIN_ZOOM, CanvasEngine, isJsonObject, prepareCameraTimeline, type ElementDefinition, type JsonObject, type Rect } from '@canvexa/core';

export type VectorLoad = 'b02' | 'b06';

export const VECTOR_LOAD = {
  b02: { elements: 10_000, columns: 40, rows: 25, edges: 40 },
  b06: { elements: 1_000, columns: 10, rows: 10, edges: 10 },
} as const;

const worldWidth = 640;
const worldHeight = 560;
const panelStep = 720;
const colors = ['#395c82', '#467e86', '#655e92'];

type LinkedRectProps = JsonObject & { readonly width: number; readonly height: number; readonly fill: string };

const linkedRect: ElementDefinition<LinkedRectProps> = {
  type: 'benchmark.vector-linked-rect',
  version: 1,
  defaults: { width: 12, height: 12, fill: colors[0] },
  schema: (value): value is LinkedRectProps => isJsonObject(value) && typeof value.fill === 'string'
    && typeof value.width === 'number' && value.width > 0 && typeof value.height === 'number' && value.height > 0,
  prepare: ({ width, height, fill }) => {
    const bounds: Rect = [0, 0, width, height];
    return { bounds, draw: [{ kind: 'rect', rect: bounds, fill }], ports: [
      { id: 'in', position: [0, height / 2], normal: [-1, 0], direction: 'input' },
      { id: 'out', position: [width, height / 2], normal: [1, 0], direction: 'output' },
    ] };
  },
};

export function createVectorLoadEngine(mode: VectorLoad): CanvasEngine {
  const { elements, columns, rows, edges } = VECTOR_LOAD[mode];
  const perPanel = columns * rows;
  const cellWidth = (worldWidth - 24) / columns;
  const cellHeight = (worldHeight - 24) / rows;
  const width = Math.floor(cellWidth * 0.58);
  const height = Math.floor(cellHeight * 0.58);
  const engine = new CanvasEngine(mode);
  engine.register(linkedRect);
  engine.transaction('Seed ' + mode.toUpperCase() + ' vector workload', (tx) => {
    for (let index = 0; index < elements - edges; index += 1) {
      const slot = index % perPanel;
      const x = 12 + Math.floor(index / perPanel) * panelStep + Math.round((slot % columns) * cellWidth);
      const y = 12 + Math.round(Math.floor(slot / columns) * cellHeight);
      tx.create({ id: 'tile-' + index, type: index < 2 * edges ? linkedRect.type : 'rect',
        transform: { matrix: [1, 0, 0, 1, x, y] }, props: { width, height, fill: colors[index % colors.length] } });
    }
    for (let index = 0; index < edges; index += 1) {
      const pair = 2 * index;
      tx.connect('edge-' + index, { elementId: 'tile-' + pair, portId: 'out' },
        { elementId: 'tile-' + (pair + 1), portId: 'in' }, '0-edge-' + index, { style: { width: 1, color: '#80aabd' } });
    }
  });
  return engine;
}

export function prepareVectorLoadCamera(width: number) {
  const zoom = Math.max(CAMERA_MIN_ZOOM, width / worldWidth);
  return prepareCameraTimeline([
    { center: [320, 280], zoom, durationMs: 2500 },
    { center: [1040, 280], zoom, durationMs: 2500 },
    { center: [1760, 280], zoom: zoom * 1.45, durationMs: 5000 },
    { center: [2480, 280], zoom, durationMs: 5000 },
    { center: [1760, 280], zoom: zoom * 1.45, durationMs: 5000 },
    { center: [320, 280], zoom, durationMs: 5000 },
  ]);
}
