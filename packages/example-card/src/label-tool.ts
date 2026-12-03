import { CanvasError, isJsonObject, type CanvasInputRouteDefinition, type CanvasToolDefinition,
  type ExtensionCommandDefinition, type JsonObject } from '@canvexa/core';
import { exampleCard } from './index.js';

type MarkCardArguments = JsonObject & { readonly elementId: string; readonly elementGeneration: number };
const prefix = 'Marked ';

export const cardLabelCommand: ExtensionCommandDefinition<MarkCardArguments> = {
  key: 'example.card.mark-label',
  label: 'Mark card label',
  schema: (value): value is MarkCardArguments => isJsonObject(value) && typeof value.elementId === 'string'
    && typeof value.elementGeneration === 'number' && Number.isSafeInteger(value.elementGeneration) && value.elementGeneration > 0,
  execute(transaction, { elementId, elementGeneration }, { document, scene }) {
    const element = document.elements[elementId];
    const prepared = scene.elements[elementId];
    if (element?.type !== exampleCard.type || prepared?.elementGeneration !== elementGeneration || !prepared.textEditable
      || !isJsonObject(element.props) || typeof element.props.label !== 'string') {
      throw new CanvasError('UNAVAILABLE_MARK_TARGET', 'Card is unavailable for marking');
    }
    const label = element.props.label;
    const next = label.startsWith(prefix) ? label.slice(prefix.length) : prefix + label;
    transaction.setProps(elementId, { ...element.props, label: next });
  },
};

export const cardLabelRoute: CanvasInputRouteDefinition = {
  key: 'example.card.mark-on-tap', gesture: 'tap', targetType: exampleCard.type, commandKey: cardLabelCommand.key,
};

export const cardLabelTool: CanvasToolDefinition = { key: 'example.card.label-tool', routeKey: cardLabelRoute.key };

export const cardLabelHoldRoute: CanvasInputRouteDefinition = {
  ...cardLabelRoute, key: 'example.card.mark-on-hold', gesture: 'long-press',
};

export const cardLabelHoldTool: CanvasToolDefinition = { key: 'example.card.hold-tool', routeKey: cardLabelHoldRoute.key };
