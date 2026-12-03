import type { CanvasEngine } from './engine.js';
import type { ExtensionCommandDefinition, ExtensionCommandRequest } from './extensions.js';
import type { JsonObject, JsonValue, SceneStamp } from './types.js';
import { check, copyJson, id, isJsonObject } from './validation.js';

type InspectorControl =
  | { readonly kind: 'text'; readonly maxLength: number }
  | { readonly kind: 'boolean' | 'color' }
  | { readonly kind: 'number'; readonly min: number; readonly max: number; readonly step?: number }
  | { readonly kind: 'choice'; readonly options: readonly { readonly value: string; readonly label: string }[] };

export type CanvasInspectorField<Key extends string = string> = InspectorControl & { readonly key: Key; readonly label: string };
export type CanvasInspectorValue = string | number | boolean;

export interface CanvasInspectorDefinition<Key extends string = string> {
  readonly title: string;
  readonly fields: readonly CanvasInspectorField<Key>[];
}

export interface CanvasInspectorModel extends Omit<CanvasInspectorDefinition, 'fields'> {
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly stamp: SceneStamp;
  readonly extensionRevision: number;
  readonly editable: boolean;
  readonly fields: readonly (CanvasInspectorField & { readonly value: CanvasInspectorValue })[];
}

const maximumFields = 16;
const colorPattern = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;

export function isCanvasInspectorValue(field: CanvasInspectorField, value: unknown): value is CanvasInspectorValue {
  switch (field.kind) {
    case 'text': return typeof value === 'string' && value.length <= field.maxLength;
    case 'boolean': return typeof value === 'boolean';
    case 'color': return typeof value === 'string' && colorPattern.test(value);
    case 'choice': return field.options.some((option) => option.value === value);
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < field.min || value > field.max) return false;
      if (field.step === undefined) return true;
      const ticks = (value - field.min) / field.step;
      return Math.abs(ticks - Math.round(ticks)) <= 1e-7;
    }
  }
}

function label(value: unknown): string {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= 80, 'INVALID_INSPECTOR', 'Invalid Inspector label');
  return value;
}

export function normalizeCanvasInspector(raw: CanvasInspectorDefinition | undefined, defaults: JsonValue): CanvasInspectorDefinition | undefined {
  if (raw === undefined) return undefined;
  const value = copyJson(raw);
  check(isJsonObject(value) && isJsonObject(defaults) && Array.isArray(value.fields)
    && value.fields.length > 0 && value.fields.length <= maximumFields, 'INVALID_INSPECTOR', 'Expected 1–16 fields on object props');
  const keys = new Set<string>();
  const fields = value.fields.map((input: JsonValue): CanvasInspectorField => {
    check(isJsonObject(input), 'INVALID_INSPECTOR', 'Expected an Inspector field');
    const { key, kind } = input;
    id(key, 'Inspector property key');
    check(!keys.has(key) && Object.hasOwn(defaults, key), 'INVALID_INSPECTOR', 'Inspector keys must be unique properties in defaults');
    keys.add(key);
    const base = { key, label: label(input.label) };
    let field: CanvasInspectorField;
    switch (kind) {
      case 'text': {
        const { maxLength } = input;
        check(typeof maxLength === 'number' && Number.isInteger(maxLength) && maxLength >= 1 && maxLength <= 256,
          'INVALID_INSPECTOR', 'Text fields need a maximum length of 1–256');
        field = { ...base, kind, maxLength };
        break;
      }
      case 'boolean': case 'color':
        field = { ...base, kind };
        break;
      case 'number': {
        const { min, max, step } = input;
        check(typeof min === 'number' && typeof max === 'number' && min >= -1_000_000 && max <= 1_000_000 && min < max
          && (step === undefined || (typeof step === 'number' && step >= 0.000001 && step <= max - min && (max - min) / step <= 1_000_000)),
        'INVALID_INSPECTOR', 'Invalid number range or step');
        field = { ...base, kind, min, max, ...(step === undefined ? {} : { step }) };
        break;
      }
      case 'choice': {
        const { options } = input;
        check(Array.isArray(options) && options.length >= 2 && options.length <= 12, 'INVALID_INSPECTOR', 'Choice fields need 2–12 options');
        const choices = new Set<string>();
        field = { ...base, kind, options: Object.freeze(options.map((option: JsonValue) => {
          check(isJsonObject(option) && typeof option.value === 'string' && option.value.length > 0 && option.value.length <= 80
            && !choices.has(option.value), 'INVALID_INSPECTOR', 'Invalid or duplicate choice');
          choices.add(option.value);
          return Object.freeze({ value: option.value, label: label(option.label) });
        })) };
        break;
      }
      default:
        check(false, 'INVALID_INSPECTOR', 'Unsupported Inspector control');
    }
    check(isCanvasInspectorValue(field, defaults[key]), 'INVALID_INSPECTOR', 'Default value does not match the Inspector field');
    return Object.freeze(field);
  });
  return Object.freeze({ title: label(value.title), fields: Object.freeze(fields) });
}

function inspectorTarget({ document, scene }: Pick<CanvasEngine, 'document' | 'scene'>, elementId: string) {
  const element = scene.elements[elementId];
  const props = document.elements[elementId]?.props;
  if (element?.status !== 'ready' || element.hiddenByCollapse || !element.inspector || !isJsonObject(props)) return null;
  return { element, props, inspector: element.inspector, editable: !element.locked && !element.hasLockedDescendant };
}

/** Read the acknowledged element properties for a screen-space property editor. */
export function getCanvasInspector(engine: Pick<CanvasEngine, 'document' | 'scene' | 'extensionRevision'>,
  elementId: string): CanvasInspectorModel | null {
  const target = inspectorTarget(engine, elementId);
  if (!target) return null;
  const { element, props, inspector, editable } = target;
  const fields = inspector.fields.flatMap((field) => {
    const value = props[field.key];
    return Object.hasOwn(props, field.key) && isCanvasInspectorValue(field, value) ? [Object.freeze({ ...field, value })] : [];
  });
  if (!fields.length) return null;
  return Object.freeze({ elementId, elementGeneration: element.elementGeneration, stamp: engine.scene.stamp,
    extensionRevision: engine.extensionRevision, editable, title: inspector.title, fields: Object.freeze(fields) });
}

type InspectorArguments = JsonObject & { readonly elementId: string; readonly elementGeneration: number; readonly changes: JsonObject };

/** Register this command once on the same authoring engine that publishes the canvas Scene. */
export const canvasInspectorCommand: ExtensionCommandDefinition<InspectorArguments> = Object.freeze<ExtensionCommandDefinition<InspectorArguments>>({
  key: 'canvexa.inspector.edit',
  label: 'Edit element properties',
  schema: (value): value is InspectorArguments => isJsonObject(value) && typeof value.elementId === 'string'
    && typeof value.elementGeneration === 'number' && Number.isSafeInteger(value.elementGeneration) && isJsonObject(value.changes),
  execute(transaction, { elementId, elementGeneration, changes }, context) {
    id(elementId, 'Inspector target ID');
    const target = inspectorTarget(context, elementId);
    check(target?.editable && target.element.elementGeneration === elementGeneration, 'UNAVAILABLE_INSPECTOR_TARGET', 'Inspector target is unavailable');
    const { props, inspector } = target;
    const entries = Object.entries(changes);
    check(entries.length > 0 && entries.length <= maximumFields, 'INVALID_INSPECTOR_VALUE', 'Expected 1–16 changed Inspector fields');
    for (const [key, value] of entries) {
      const field = inspector.fields.find((candidate) => candidate.key === key);
      check(field && Object.hasOwn(props, key) && isCanvasInspectorValue(field, props[key]) && isCanvasInspectorValue(field, value),
        'INVALID_INSPECTOR_VALUE', 'Invalid value for Inspector property ' + key);
    }
    transaction.setProps(elementId, { ...props, ...changes });
  },
});

export function canvasInspectorRequest(model: CanvasInspectorModel, changes: JsonObject, originId: string,
  sequence: number): ExtensionCommandRequest {
  const { elementId, elementGeneration, stamp: base, extensionRevision } = model;
  return { key: canvasInspectorCommand.key, base, extensionRevision, originId, sequence, args: { elementId, elementGeneration, changes } };
}
