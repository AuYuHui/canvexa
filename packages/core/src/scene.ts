import { connectorBounds, connectorDecorations, connectorLabelAppearance, connectorPath, pathBounds } from './connector.js';
import { isConnector, MAX_DEPTH } from './document.js';
import { equalTransform, identity, multiply, point, rectangle, transform, transformBounds, transformPoint } from './math.js';
import { connectorProps, normalizeStrokePath, type Definitions } from './registry.js';
import type {
  ConnectorAnchor, ConnectorDecorations, DrawInstruction, ElementRecord, Endpoint, Matrix2D, Point, PreparedElement, Rect,
  SceneElement, SceneSnapshot, SceneStamp,
  AssetRecord, ElementMeasurement,
} from './types.js';
import { check, compareKeys, dictionary, isJsonObject } from './validation.js';

const unknownBounds: Rect = Object.freeze([0, 0, 64, 32]);
const unknown: PreparedElement = Object.freeze({
  bounds: unknownBounds,
  draw: Object.freeze([Object.freeze({ kind: 'rect' as const, rect: unknownBounds, fill: '#848a96' })]),
});

interface ElementConnections {
  readonly all: string[];
  readonly ports: Map<string, string[]>;
}

const connectionLookups = new WeakMap<SceneSnapshot, Map<string, ElementConnections>>();
const noConnections: readonly string[] = Object.freeze([]);

function buildConnectionLookup(scene: SceneSnapshot) {
  const lookup = new Map<string, ElementConnections>();
  for (const id of scene.order) {
    const connection = scene.elements[id].connection;
    if (!connection) continue;
    for (const end of [connection.source, connection.target]) {
      if ('point' in end) continue;
      let element = lookup.get(end.elementId);
      if (!element) {
        element = { all: [], ports: new Map() };
        lookup.set(end.elementId, element);
      }
      let port = element.ports.get(end.portId);
      if (!port) {
        port = [];
        element.ports.set(end.portId, port);
      }
      if (element.all.at(-1) !== id) element.all.push(id);
      if (port.at(-1) !== id) port.push(id);
    }
  }
  for (const { all, ports } of lookup.values()) {
    Object.freeze(all);
    for (const port of ports.values()) Object.freeze(port);
  }
  connectionLookups.set(scene, lookup);
  return lookup;
}

export function connectedIds(scene: SceneSnapshot, elementId: string, portId?: string): readonly string[] {
  const lookup = connectionLookups.get(scene) ?? buildConnectionLookup(scene);
  const element = lookup.get(elementId);
  return (portId === undefined ? element?.all : element?.ports.get(portId)) ?? noConnections;
}

export function projectConnector(
  config: NonNullable<SceneElement['connection']>, source?: ConnectorAnchor, target?: ConnectorAnchor,
) {
  if (!source || !target) {
    return { bounds: null, worldBounds: null, draw: Object.freeze([]), connection: Object.freeze(config) };
  }
  const { route, style, label } = config;
  const { color, width, cornerRadius } = style;
  const anchors = Object.freeze([Object.freeze(source), Object.freeze(target)] as const);
  const path = connectorPath(route, source, target, cornerRadius);
  const raw = connectorDecorations(path, style, label);
  const decorations: ConnectorDecorations = Object.freeze({
    labelBounds: raw.labelBounds && rectangle(raw.labelBounds),
    arrows: Object.freeze(raw.arrows.map(([left, tip, right]) => Object.freeze([point(left), point(tip), point(right)] as const))),
  });
  const bounds = rectangle(connectorBounds(path, decorations));
  const stroke = route === 'straight'
    ? { kind: 'line' as const, from: source.position, to: target.position, color, width }
    : { kind: 'path' as const, ...normalizeStrokePath(path.from, path.segments), color, width };
  const draw: DrawInstruction[] = [Object.freeze(stroke)];
  for (const [left, tip, right] of decorations.arrows) {
    draw.push(Object.freeze({ kind: 'line', from: left, to: tip, color, width }));
    draw.push(Object.freeze({ kind: 'line', from: tip, to: right, color, width }));
  }
  if (decorations.labelBounds && label) {
    const [x, y, w, h] = decorations.labelBounds;
    const { padding, size, foreground, background } = connectorLabelAppearance;
    draw.push(Object.freeze({ kind: 'rect', rect: decorations.labelBounds, fill: background }));
    draw.push(Object.freeze({
      kind: 'text', at: point([x + padding, y + (h + size) / 2 - 1]),
      text: label, color: foreground, size, maxWidth: w - padding * 2,
    }));
  }
  return {
    bounds, worldBounds: bounds, draw: Object.freeze(draw),
    ...(label ? { semantics: Object.freeze({ label }) } : {}),
    connection: Object.freeze({ ...config, anchors, decorations }),
  };
}

function projectNormal([a, b, c, d]: Matrix2D, [x, y]: Point): Point {
  const nx = a * x + c * y;
  const ny = b * x + d * y;
  const length = Math.hypot(nx, ny);
  return point([nx / length, ny / length], 'world port normal');
}

interface ProjectInput {
  elements: Readonly<Record<string, ElementRecord>>;
  assets: Readonly<Record<string, AssetRecord>>;
  definitions: Definitions;
  generations: ReadonlyMap<string, number>;
  measurements: ReadonlyMap<string, ElementMeasurement>;
  stamp: SceneStamp;
  canPrune?: (record: ElementRecord) => boolean;
}

function checkLocalPoint([x, y]: Point, bounds: Rect | null) {
  check(bounds && x >= bounds[0] && y >= bounds[1] && x <= bounds[0] + bounds[2] && y <= bounds[1] + bounds[3],
    'INVALID_GEOMETRY', 'Draw instruction exceeds its declared bounds');
}

export function projectScene({ elements, assets, definitions, generations, measurements, stamp, canPrune }: ProjectInput) {
  const children = new Map<string | null, ElementRecord[]>();
  const orderedIds: string[] = [];
  const connectors: ElementRecord[] = [];
  const resolved = dictionary<SceneElement>();
  const pruned = new Set<string>();

  for (const record of Object.values(elements)) {
    if (record.parentId !== null) {
      const parent = elements[record.parentId];
      check(parent && !isConnector(parent), 'INVALID_TREE', 'Invalid parent for ' + record.id);
    }
    const siblings = children.get(record.parentId);
    if (siblings) siblings.push(record);
    else children.set(record.parentId, [record]);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => compareKeys(a.order, b.order));
    for (let i = 1; i < siblings.length; i += 1) {
      check(siblings[i].order !== siblings[i - 1].order, 'INVALID_ORDER', 'Sibling order keys must be unique');
    }
  }

  const visit = (parentId: string | null, depth: number) => {
    const siblings = children.get(parentId);
    if (!siblings) return;
    check(depth <= MAX_DEPTH, 'INVALID_TREE', 'Element tree exceeds maximum depth');
    for (const record of siblings) {
      const { id, type, props } = record;
      orderedIds.push(id);
      if (isConnector(record)) {
        check(parentId === null && equalTransform(record.transform, { matrix: identity }),
          'INVALID_CONNECTION', 'Connectors use root world coordinates');
        connectors.push(record);
        continue;
      }
      const parent = parentId === null ? identity : resolved[parentId].worldMatrix;
      const worldMatrix = transform({ matrix: multiply(parent, record.transform.matrix) }).matrix;
      const definition = definitions.get(type);
      const available = definition?.version === record.version;
      const textProperty = available ? definition.textProperty : undefined;
      const prepared = available ? definition.prepare(props, Object.freeze({ measurement: measurements.get(id) })) : unknown;
      const worldBounds = prepared.bounds && transformBounds(worldMatrix, prepared.bounds);
      for (const draw of prepared.draw) {
        if (draw.kind === 'rect' || draw.kind === 'image') {
          const [x, y, width, height] = draw.rect;
          checkLocalPoint([x, y], prepared.bounds);
          checkLocalPoint([x + width, y + height], prepared.bounds);
        }
        switch (draw.kind) {
          case 'image':
            check(Object.hasOwn(assets, draw.assetId), 'UNKNOWN_ASSET', 'Missing draw asset ' + draw.assetId);
            transformBounds(worldMatrix, draw.rect);
            break;
          case 'rect':
            transformBounds(worldMatrix, draw.rect);
            break;
          case 'text':
            checkLocalPoint(draw.at, prepared.bounds);
            transformPoint(worldMatrix, draw.at);
            break;
          case 'line':
            checkLocalPoint(draw.from, prepared.bounds);
            checkLocalPoint(draw.to, prepared.bounds);
            transformPoint(worldMatrix, draw.from);
            transformPoint(worldMatrix, draw.to);
            break;
          case 'path': {
            const bounds = pathBounds(draw);
            const [x, y, width, height] = bounds;
            checkLocalPoint([x, y], prepared.bounds);
            checkLocalPoint([x + width, y + height], prepared.bounds);
            transformBounds(worldMatrix, bounds);
            break;
          }
        }
      }
      const elementGeneration = generations.get(id);
      check(elementGeneration, 'INVALID_GENERATION', 'Missing element generation');
      resolved[id] = Object.freeze({
        ...prepared, id, parentId, elementGeneration, worldMatrix, worldBounds,
        ports: Object.freeze((prepared.ports ?? []).map((port) =>
          Object.freeze({ ...port, position: transformPoint(worldMatrix, port.position),
            ...(port.normal ? { normal: projectNormal(worldMatrix, port.normal) } : {}) }))),
        status: available ? 'ready' : 'unknown',
        textEditable: textProperty !== undefined && isJsonObject(props) && typeof props[textProperty] === 'string',
      });
      visit(id, depth + 1);
    }
  };
  visit(null, 1);
  check(orderedIds.length === Object.keys(elements).length, 'INVALID_TREE', 'Element hierarchy contains a cycle');

  const usage = new Map<string, number>();
  const resolveEndpoint = (endpoint: Endpoint) => {
    if ('point' in endpoint) return { anchor: { position: endpoint.point } };
    const element = resolved[endpoint.elementId];
    check(element && !isConnector(elements[element.id]), 'INVALID_CONNECTION', 'Unknown or non-connectable endpoint element');
    if (element.status === 'unknown') return { unknown: true as const };
    const port = element.ports.find(({ id }) => id === endpoint.portId);
    return port ? { anchor: port, port, key: element.id + ':' + port.id } : {};
  };

  for (const record of connectors) {
    const config = connectorProps(record.props);
    const { source, target } = config;
    const from = resolveEndpoint(source);
    const to = resolveEndpoint(target);
    if ((!from.anchor && !from.unknown) || (!to.anchor && !to.unknown)) {
      check(canPrune?.(record), 'INVALID_CONNECTION', 'Missing port for ' + record.id);
      pruned.add(record.id);
      continue;
    }
    check(from.port?.direction !== 'input' && to.port?.direction !== 'output', 'INVALID_CONNECTION', 'Invalid port direction for ' + record.id);
    for (const end of [from, to]) {
      if (!end.port) continue;
      const count = (usage.get(end.key) ?? 0) + 1;
      check(end.port.maxConnections === undefined || count <= end.port.maxConnections,
        'INVALID_CONNECTION', 'Port is at capacity: ' + end.key);
      usage.set(end.key, count);
    }
    const elementGeneration = generations.get(record.id);
    check(elementGeneration, 'INVALID_GENERATION', 'Missing connector generation');
    const ready = from.anchor && to.anchor;
    resolved[record.id] = Object.freeze({
      ...projectConnector(config, from.anchor, to.anchor), id: record.id, parentId: null,
      elementGeneration, status: ready ? 'ready' : 'waiting-for-port',
      worldMatrix: identity, ports: Object.freeze([]), textEditable: false,
    });
  }

  const scene: SceneSnapshot = Object.freeze({
    stamp, elements: Object.freeze(resolved),
    order: Object.freeze(pruned.size ? orderedIds.filter((id) => !pruned.has(id)) : orderedIds),
  });
  return { scene, pruned };
}
