import { isJsonObject, type ElementDefinition, type JsonObject, type JsonValue, type Rect } from '@canvexa/core';

export type CardProps = JsonObject & { readonly label: string; readonly allowOutput: boolean };

export const exampleCard: ElementDefinition<CardProps> = {
  type: 'example.card',
  version: 2,
  textProperty: 'label',
  defaults: { label: 'Untitled', allowOutput: true },
  schema: (value: JsonValue): value is CardProps =>
    isJsonObject(value) && typeof value.label === 'string' && value.label.length <= 120
    && typeof value.allowOutput === 'boolean',
  migrate: (old, version) => {
    if (version !== 1 || !isJsonObject(old) || typeof old.title !== 'string') {
      throw new Error('Expected example.card v1 title');
    }
    const { title, ...props } = old;
    return { ...props, label: title, allowOutput: true };
  },
  prepare: ({ label, allowOutput }, { measurement }) => {
    const width = Math.max(128, (measurement?.[0] ?? label.length * 8) + 28);
    const height = Math.max(54, (measurement?.[1] ?? 16) + 20);
    const bounds: Rect = [0, 0, width, height];
    return {
      bounds,
      draw: [
        { kind: 'rect', rect: bounds, fill: '#253459' },
        { kind: 'text', at: [14, 32], text: label, color: '#eef5ff', size: 16 },
      ],
      ports: [
        { id: 'in', position: [0, height / 2], normal: [-1, 0], direction: 'input', maxConnections: 2 },
        ...(allowOutput ? [{ id: 'out', position: [width, height / 2] as const, normal: [1, 0] as const,
          direction: 'output' as const }] : []),
      ],
      semantics: { label },
    };
  },
};
