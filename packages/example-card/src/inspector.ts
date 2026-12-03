import { isJsonObject, type ElementDefinition, type JsonObject, type Rect } from '@canvexa/core';

type InspectorCardProps = JsonObject & {
  readonly label: string;
  readonly width: number;
  readonly accent: string;
  readonly showIndicator: boolean;
  readonly appearance: 'plain' | 'tinted';
};

export const inspectorCard: ElementDefinition<InspectorCardProps> = {
  type: 'example.inspector-card', version: 1,
  defaults: { label: 'Project card', width: 168, accent: '#58d9b0', showIndicator: true, appearance: 'plain' },
  schema: (props): props is InspectorCardProps => isJsonObject(props) && typeof props.label === 'string' && props.label.trim().length > 0
    && props.label.length <= 48 && typeof props.width === 'number' && Number.isInteger(props.width) && props.width >= 128 && props.width <= 240
    && typeof props.accent === 'string' && /^#[0-9a-f]{6}$/i.test(props.accent) && typeof props.showIndicator === 'boolean'
    && (props.appearance === 'plain' || props.appearance === 'tinted'),
  inspector: {
    title: 'Card properties',
    fields: [
      { kind: 'text', key: 'label', label: 'Card label', maxLength: 48 },
      { kind: 'number', key: 'width', label: 'Card width', min: 128, max: 240, step: 1 },
      { kind: 'color', key: 'accent', label: 'Accent color' },
      { kind: 'boolean', key: 'showIndicator', label: 'Show indicator' },
      { kind: 'choice', key: 'appearance', label: 'Appearance', options: [{ value: 'plain', label: 'Plain' }, { value: 'tinted', label: 'Tinted' }] },
    ],
  },
  prepare: ({ label, width, accent, showIndicator, appearance }) => {
    const bounds: Rect = [0, 0, width, 76];
    return {
      bounds,
      draw: [
        { kind: 'rect', rect: bounds, fill: appearance === 'tinted' ? '#574d83' : '#2c4663' },
        { kind: 'text', at: [14, 15], text: label, size: 20, color: '#f1f6ff', paragraph: { width: width - 28, height: 25, maxLines: 1 } },
        ...(showIndicator ? [{ kind: 'rect' as const, rect: [14, 52, width - 28, 9] as const, fill: accent }] : []),
      ],
      ports: [{ id: 'out', position: [width, 38], normal: [1, 0], direction: 'output' }],
      semantics: { label, role: 'button', actions: ['select'] },
    };
  },
};
