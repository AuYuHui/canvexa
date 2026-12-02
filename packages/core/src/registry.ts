import { point, rectangle } from './math.js';
import type {
  DrawInstruction, ElementDefinition, Endpoint, JsonObject, JsonValue, PortDefinition, PreparationContext, PreparedElement, Rect,
} from './types.js';
import { CanvasError, check, copyJson, id, integer, isJsonObject, isObject } from './validation.js';

interface Definition {
  version: number;
  defaults: JsonValue;
  prepare: (props: JsonValue, context: PreparationContext) => PreparedElement;
  migrate?: (props: JsonValue, fromVersion: number) => JsonValue;
  textProperty?: string;
}

export type Definitions = ReadonlyMap<string, Definition>;

function color(value: unknown): string {
  check(typeof value === 'string' && /^#(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(value),
    'INVALID_DEFINITION', 'Expected a six- or eight-digit hexadecimal color');
  return value;
}

function positive(value: unknown, label: string): number {
  check(typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000,
    'INVALID_DEFINITION', 'Invalid ' + label);
  return value;
}

function smallText(value: unknown): string {
  check(typeof value === 'string' && value.length <= 4096, 'INVALID_DEFINITION', 'Invalid text or label');
  return value;
}

function normalizeDraw(value: JsonValue): DrawInstruction {
  check(isJsonObject(value), 'INVALID_DEFINITION', 'Expected a draw instruction');
  switch (value.kind) {
    case 'rect':
      return Object.freeze({ kind: 'rect', rect: rectangle(value.rect), fill: color(value.fill) });
    case 'text':
      return Object.freeze({
        kind: 'text', at: point(value.at), text: smallText(value.text), color: color(value.color), size: positive(value.size, 'font size'),
      });
    case 'image':
      id(value.assetId, 'draw asset ID');
      return Object.freeze({ kind: 'image', rect: rectangle(value.rect), assetId: value.assetId });
    case 'line':
      return Object.freeze({
        kind: 'line', from: point(value.from), to: point(value.to), color: color(value.color), width: positive(value.width, 'line width'),
      });
    default:
      throw new CanvasError('INVALID_DEFINITION', 'Unsupported draw instruction');
  }
}

function normalizePrepared(result: PreparedElement): PreparedElement {
  const value = copyJson(result);
  check(isJsonObject(value) && Array.isArray(value.draw) && value.draw.length <= 128,
    'INVALID_DEFINITION', 'Invalid prepared drawable');
  const ports: PortDefinition[] = [];
  if (value.ports !== undefined) {
    check(Array.isArray(value.ports) && value.ports.length <= 32, 'INVALID_DEFINITION', 'Invalid port list');
    const ids = new Set<string>();
    for (const port of value.ports as readonly JsonValue[]) {
      check(isJsonObject(port), 'INVALID_DEFINITION', 'Expected a port descriptor');
      const { id: key, direction, position, maxConnections } = port;
      id(key, 'port ID');
      check(!ids.has(key), 'INVALID_DEFINITION', 'Duplicate port ' + key);
      check(direction === 'input' || direction === 'output' || direction === 'both',
        'INVALID_DEFINITION', 'Invalid port direction');
      if (maxConnections !== undefined) integer(maxConnections, 1, 'port connection limit');
      ids.add(key);
      ports.push(Object.freeze({ id: key, direction, position: point(position), maxConnections }));
    }
  }
  let semantics: PreparedElement['semantics'];
  if (value.semantics !== undefined) {
    check(isJsonObject(value.semantics), 'INVALID_DEFINITION', 'Invalid semantics descriptor');
    semantics = Object.freeze({ label: smallText(value.semantics.label) });
  }
  return Object.freeze({
    bounds: value.bounds === null ? null : rectangle(value.bounds),
    draw: Object.freeze((value.draw as readonly JsonValue[]).map(normalizeDraw)),
    ports: Object.freeze(ports),
    semantics,
  });
}

export function prepareDefinition<P extends JsonValue>(definition: ElementDefinition<P>): Definition {
  const { type, version, schema, prepare, migrate, textProperty } = definition;
  id(type, 'element type');
  integer(version, 1, 'element schema version');
  check(typeof schema === 'function' && typeof prepare === 'function' && (migrate === undefined || typeof migrate === 'function'),
    'INVALID_DEFINITION', 'Invalid callbacks for ' + type);
  const validate = (props: JsonValue): P => {
    try {
      if (schema(props) === true) return props;
    } catch (error) {
      throw new CanvasError('INVALID_PROPS', type + ': ' + String(error));
    }
    throw new CanvasError('INVALID_PROPS', 'Invalid props for ' + type);
  };
  const runPrepare = (props: JsonValue, context: PreparationContext) => {
    const values = validate(props);
    try {
      return normalizePrepared(prepare(values, context));
    } catch (error) {
      throw new CanvasError('PREPARE_FAILED', type + ': ' + String(error));
    }
  };
  const defaults = copyJson(definition.defaults);
  validate(defaults);
  if (textProperty !== undefined) {
    id(textProperty, 'editable text property');
    check(isJsonObject(defaults) && typeof defaults[textProperty] === 'string',
      'INVALID_DEFINITION', 'Editable text property must be a string');
  }
  return {
    version, defaults, prepare: runPrepare, textProperty,
    migrate: migrate && ((old, from) => {
      try {
        return validate(copyJson(migrate(old, from)));
      } catch (error) {
        throw new CanvasError('MIGRATION_FAILED', type + ': ' + String(error));
      }
    }),
  };
}

export function endpoint(value: unknown): Endpoint {
  check(isObject(value), 'INVALID_CONNECTION', 'Expected an endpoint reference');
  if (Object.hasOwn(value, 'point')) {
    check(!Object.hasOwn(value, 'elementId') && !Object.hasOwn(value, 'portId'), 'INVALID_CONNECTION', 'Ambiguous endpoint');
    return Object.freeze({ point: point(value.point) });
  }
  const { elementId, portId } = value;
  id(elementId, 'endpoint element ID');
  id(portId, 'endpoint port ID');
  return Object.freeze({ elementId, portId });
}

type ConnectorProps = JsonObject & { source: Endpoint; target: Endpoint; route: 'straight' };

export function connectorProps(props: JsonValue): ConnectorProps {
  check(isJsonObject(props) && props.route === 'straight', 'INVALID_CONNECTION', 'Expected a straight connector');
  return { source: endpoint(props.source), target: endpoint(props.target), route: 'straight' };
}

type SizeProps = JsonObject & { width: number; height: number };
type RectProps = SizeProps & { fill: string };
type TextProps = SizeProps & { label: string; color: string; size: number };
type ImageProps = SizeProps & { assetId: string };
const hasSize = (value: JsonValue): value is SizeProps => isJsonObject(value)
  && typeof value.width === 'number' && typeof value.height === 'number' && value.width > 0 && value.height > 0;
const bounds = ({ width, height }: SizeProps): Rect => [0, 0, width, height];
const noDraw: PreparedElement = Object.freeze({ bounds: null, draw: Object.freeze([]) });

export function builtInDefinitions(): Map<string, Definition> {
  return new Map([
    ['group', prepareDefinition<JsonObject>({
      type: 'group', version: 1, defaults: {}, schema: isJsonObject, prepare: () => noDraw,
    })],
    ['rect', prepareDefinition<RectProps>({
      type: 'rect', version: 1, defaults: { width: 80, height: 60, fill: '#5371fe' },
      schema: (props): props is RectProps => hasSize(props) && typeof props.fill === 'string',
      prepare: (props) => ({ bounds: bounds(props), draw: [{ kind: 'rect', rect: bounds(props), fill: props.fill }] }),
    })],
    ['text', prepareDefinition<TextProps>({
      type: 'text', version: 1, defaults: { width: 120, height: 24, label: '', color: '#111111', size: 16 },
      textProperty: 'label',
      schema: (props): props is TextProps => hasSize(props) && typeof props.label === 'string'
        && typeof props.color === 'string' && typeof props.size === 'number',
      prepare: (props) => ({
        bounds: bounds(props), draw: [{ kind: 'text', at: [0, props.size], text: props.label, color: props.color, size: props.size }],
        semantics: { label: props.label },
      }),
    })],
    ['image', prepareDefinition<ImageProps>({
      type: 'image', version: 1, defaults: { width: 96, height: 96, assetId: 'unassigned' },
      schema: (props): props is ImageProps => hasSize(props) && typeof props.assetId === 'string',
      prepare: (props) => ({ bounds: bounds(props), draw: [{ kind: 'image', rect: bounds(props), assetId: props.assetId }] }),
    })],
    ['connector', prepareDefinition<ConnectorProps>({
      type: 'connector', version: 1, defaults: { source: { point: [0, 0] }, target: { point: [1, 1] }, route: 'straight' },
      schema: (props): props is ConnectorProps => {
        connectorProps(props);
        return true;
      },
      prepare: () => noDraw,
    })],
  ]);
}
