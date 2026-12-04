import {
  defineElement, isJsonObject,
  type CanvasPlugin, type CompositeElementDefinition, type JsonObject, type JsonValue,
  type PreparationContext, type Rect,
} from '@canvexa/core';
import { cardConnectorRoute } from './connector-route.js';

export type CardProps = JsonObject & { readonly label: string; readonly allowOutput: boolean };

function cardBounds(label: string, { measurement }: PreparationContext, minimumWidth: number): Rect {
  return [0, 0, Math.max(minimumWidth, (measurement?.[0] ?? label.length * 8) + 28), Math.max(54, (measurement?.[1] ?? 16) + 20)];
}

const cardDefinition = (minimumWidth: number, fill: string): CompositeElementDefinition<CardProps> => ({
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
  geometry: ({ label, allowOutput }, context) => {
    const bounds = cardBounds(label, context, minimumWidth);
    const [, , width, height] = bounds;
    return {
      bounds,
      ports: [
        { id: 'in', position: [0, height / 2], normal: [-1, 0], direction: 'input', maxConnections: 2 },
        ...(allowOutput ? [{ id: 'out', position: [width, height / 2] as const, normal: [1, 0] as const,
          direction: 'output' as const }] : []),
      ],
      semantics: { label },
    };
  },
  compose: ({ label }, context) => {
    const bounds = cardBounds(label, context, minimumWidth);
    const [, , width, height] = bounds;
    return <group key="card">
      <rect key="surface" rect={bounds} fill={fill} hit={{ bounds, action: 'select' }} />
      <group key="caption">
        <text key="label" at={[14, 32]} text={label} color="#eef5ff" size={16}
          hit={{ bounds: [8, 8, width - 16, height - 16], action: 'edit' }} />
      </group>
    </group>;
  },
});

export const exampleCard = cardDefinition(128, '#253459');
export const wideExampleCard = cardDefinition(180, '#1e534a');

export const exampleCardVariants = [
  { definition: exampleCard, hash: 'd2dd5dfda7856d99671eb809711e9ab41665b25850cb2f51fffbf7e8c68c0f6e' },
  { definition: wideExampleCard, hash: '67c10bb332ec6d7f4169c4ec0f134e90a725fb4be08de289b6def4082e7860b0' },
] as const;

export type NoteProps = JsonObject & { readonly text: string; readonly color: string };

/** Ergonomic defineElement() showcase using strictly public @canvexa/core APIs. */
export const exampleNoteElement = defineElement<NoteProps>({
  type: 'example.note',
  version: 1,
  defaults: { text: 'Quick note', color: '#2b3e5c' },
  textProperty: 'text',
  capabilities: { editable: true, connectable: true },
  exportPolicy: 'skia-fallback',
  schema: (value): value is NoteProps =>
    isJsonObject(value) && typeof value.text === 'string' && value.text.length <= 240 && typeof value.color === 'string',
  prepare: ({ text, color }) => ({
    bounds: [0, 0, 160, 64],
    draw: [
      { kind: 'rect', rect: [0, 0, 160, 64], fill: color },
      { kind: 'text', at: [12, 24], text, color: '#eef5ff', size: 15 },
    ],
    ports: [
      { id: 'in', position: [0, 32], normal: [-1, 0], direction: 'input', maxConnections: 2 },
      { id: 'out', position: [160, 32], normal: [1, 0], direction: 'output', maxConnections: 2 },
    ],
    semantics: { label: text },
  }),
});

/** Atomic CanvasPlugin installing the example card, defineElement note, and custom connector route via engine.use(). */
export const exampleCardPlugin: CanvasPlugin = {
  name: 'example.card.plugin',
  version: 2,
  elements: [exampleCard, exampleNoteElement],
  connectorRoutes: [cardConnectorRoute],
};
