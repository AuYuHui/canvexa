import { isJsonObject, type CompositeElementDefinition, type JsonObject, type Rect } from '@canvexa/core';
import { jsx } from '@canvexa/core/jsx-runtime';

type PanelProps = JsonObject & { readonly face: string; readonly accent: string };
const bounds: Rect = [0, 0, 154, 76];
const color = /^#[0-9a-f]{6}$/i;

export const appearancePanel: CompositeElementDefinition<PanelProps> = {
  type: 'example.appearance-panel', version: 1, defaults: { face: '#304982', accent: '#50d5bb' },
  schema: (value): value is PanelProps => isJsonObject(value) && typeof value.face === 'string' && color.test(value.face)
    && typeof value.accent === 'string' && color.test(value.accent),
  geometry: () => ({ bounds, ports: [
    { id: 'in', position: [0, 38], normal: [-1, 0], direction: 'input' },
    { id: 'out', position: [154, 38], normal: [1, 0], direction: 'output' },
  ], semantics: { label: 'Animated panel', role: 'button', actions: ['select'] } }),
  compose: ({ face, accent }) => [
    jsx('rect', { rect: bounds, fill: face }, 'surface'),
    jsx('rect', { rect: [10, 9, 134, 10], fill: accent }, 'indicator'),
    jsx('rect', { rect: [10, 55, 92, 4], fill: '#ffffffbf' }, 'trace'),
    jsx('rect', { rect: [10, 64, 50, 4], fill: '#ffffff8f' }, 'tail'),
  ],
};
