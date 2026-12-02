import { isConnector, MAX_DEPTH } from './document.js';
import { boundsOfPoints, equalTransform, identity, multiply, transform, transformBounds, transformPoint } from './math.js';
import { connectorProps, type Definitions } from './registry.js';
import type {
  ElementRecord, Endpoint, Point, PreparedElement, Rect, SceneElement, SceneSnapshot, SceneStamp, AssetRecord, ElementMeasurement,
} from './types.js';
import { check, compareKeys, dictionary } from './validation.js';

const unknownBounds: Rect = Object.freeze([0, 0, 64, 32]);
const unknown: PreparedElement = Object.freeze({
  bounds: unknownBounds,
  draw: Object.freeze([Object.freeze({ kind: 'rect' as const, rect: unknownBounds, fill: '#848a96' })]),
});

export function connectorGeometry(from: Point, to: Point) {
  const bounds = boundsOfPoints([from, to]);
  return {
    bounds, worldBounds: bounds,
    draw: Object.freeze([Object.freeze({ kind: 'line' as const, from, to, color: '#617089', width: 2 })]),
  };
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
        }
      }
      const elementGeneration = generations.get(id);
      check(elementGeneration, 'INVALID_GENERATION', 'Missing element generation');
      resolved[id] = Object.freeze({
        ...prepared, id, parentId, elementGeneration, worldMatrix, worldBounds,
        ports: Object.freeze((prepared.ports ?? []).map((port) =>
          Object.freeze({ ...port, position: transformPoint(worldMatrix, port.position) }))),
        status: available ? 'ready' : 'unknown',
      });
      visit(id, depth + 1);
    }
  };
  visit(null, 1);
  check(orderedIds.length === Object.keys(elements).length, 'INVALID_TREE', 'Element hierarchy contains a cycle');

  const usage = new Map<string, number>();
  const resolveEndpoint = (endpoint: Endpoint) => {
    if ('point' in endpoint) return { position: endpoint.point };
    const element = resolved[endpoint.elementId];
    check(element && !isConnector(elements[element.id]), 'INVALID_CONNECTION', 'Unknown or non-connectable endpoint element');
    if (element.status === 'unknown') return { unknown: true as const };
    const port = element.ports.find(({ id }) => id === endpoint.portId);
    return port ? { position: port.position, port, key: element.id + ':' + port.id } : {};
  };

  for (const record of connectors) {
    const { source, target } = connectorProps(record.props);
    const from = resolveEndpoint(source);
    const to = resolveEndpoint(target);
    if ((!from.position && !from.unknown) || (!to.position && !to.unknown)) {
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
    const ready = from.position && to.position;
    const geometry = from.position && to.position
      ? connectorGeometry(from.position, to.position)
      : { bounds: null, worldBounds: null, draw: Object.freeze([]) };
    resolved[record.id] = Object.freeze({
      ...geometry, id: record.id, parentId: null, connection: Object.freeze({ source, target }),
      elementGeneration, status: ready ? 'ready' : 'waiting-for-port',
      worldMatrix: identity, ports: Object.freeze([]),
    });
  }

  const scene: SceneSnapshot = Object.freeze({
    stamp, elements: Object.freeze(resolved),
    order: Object.freeze(pruned.size ? orderedIds.filter((id) => !pruned.has(id)) : orderedIds),
  });
  return { scene, pruned };
}
