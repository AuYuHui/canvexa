import { CanvasEngine, isJsonObject, type BuiltinContainerFlow, type ElementDefinition, type ElementMeasurement,
  type JsonObject, type PluginContainerFlow, type Rect } from '@canvexa/core';
import { masonryLayout } from '@canvexa/example-card/layout';
import { Skia } from 'react-native-skia';

const label = 'Measured flow label';
const textSize = 18;
const placeholder: ElementMeasurement = [82, 24];
type FlowCardProps = JsonObject & { readonly label: string };

const flowCard: ElementDefinition<FlowCardProps> = {
  type: 'benchmark.flow-card', version: 1, defaults: { label },
  schema: (value): value is FlowCardProps => isJsonObject(value) && typeof value.label === 'string',
  prepare: ({ label }, { measurement = placeholder }) => {
    const width = measurement[0] + 24;
    const height = Math.max(44, measurement[1] + 18);
    const bounds: Rect = [0, 0, width, height];
    return {
      bounds,
      draw: [
        { kind: 'rect', rect: bounds, fill: '#386570' },
        { kind: 'text', at: [12, 8], text: label, size: textSize, color: '#eef5ff',
          paragraph: { width: measurement[0], height: height - 12, maxLines: 1 } },
      ],
      ports: [{ id: 'out', position: [width, height / 2], direction: 'output' }],
      semantics: { label },
    };
  },
};

export const flowModes: readonly BuiltinContainerFlow[] = [
  { mode: 'wrap', padding: 16, gap: 12, autoSize: 'height' },
  { mode: 'grid', columns: 2, padding: 16, gap: 12, autoSize: 'height' },
  { mode: 'flex', direction: 'column', align: 'center', padding: 16, gap: 12, autoSize: 'height' },
];

export const masonryFlow: PluginContainerFlow = {
  mode: 'plugin', key: masonryLayout.key, version: masonryLayout.version, options: { padding: 14, gap: 10 }, autoSize: 'height',
  fallback: { mode: 'flex', direction: 'column', align: 'center', padding: 16, gap: 12 },
};

export function measureFlowCard(text: string): ElementMeasurement {
  const builder = Skia.ParagraphBuilder.Make({ maxLines: 1 });
  try {
    const paragraph = builder.pushStyle({ fontSize: textSize }).addText(text).pop().build();
    try {
      paragraph.layout(4096);
      return [Math.ceil(paragraph.getMaxIntrinsicWidth()), Math.ceil(paragraph.getHeight())];
    } finally {
      paragraph.dispose();
    }
  } finally {
    builder.reset();
  }
}

export function createFlowLayoutEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-flow');
  engine.register(flowCard);
  engine.registerLayoutPlugin(masonryLayout);
  engine.transaction('Seed automatic flow', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0, 0, 1, 58, 76] },
      props: { width: 300, height: 116, fill: '#304965' }, layout: { flow: flowModes[0] } });
    tx.create({ id: 'source', type: flowCard.type, parentId: 'frame', order: 'a' });
    tx.create({ id: 'grid', type: 'box', parentId: 'frame', order: 'b', props: { width: 126, height: 92, fill: '#494369' },
      layout: { flow: { mode: 'grid', columns: 2, padding: 8, gap: [8, 7], autoSize: 'both' } } });
    tx.create({ id: 'grid-a', type: 'rect', parentId: 'grid', props: { width: 44, height: 24, fill: '#edaf77' } });
    tx.create({ id: 'grid-b', type: 'rect', parentId: 'grid', props: { width: 56, height: 22, fill: '#94a8d8' } });
    tx.create({ id: 'grid-c', type: 'rect', parentId: 'grid', props: { width: 38, height: 20, fill: '#7ecdab' } });
    tx.create({ id: 'last', type: 'rect', parentId: 'frame', order: 'c', props: { width: 100, height: 38, fill: '#f3ab78' } });
    tx.create({ id: 'end', type: 'rect', parentId: 'frame', order: 'z',
      layout: { x: { anchor: 'end', offset: -14 }, y: { anchor: 'end', offset: -12 } },
      props: { width: 12, height: 12, fill: '#cde8ff' } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { point: [480, 300] }, '0-wire',
      { route: 'bezier', style: { color: '#b8d5ed' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
