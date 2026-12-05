import { canvasAudioWaveformDraw } from './audio-waveform.js';
import { connectorBounds, connectorDecorations, connectorLabelAppearance, connectorPath, pathBounds } from './connector.js';
import { resolveAutoPort } from './connector-avoid.js';
import { isCustomConnectorRouteKey, prepareConnectorRoute, type ConnectorGroupRoute, type ConnectorRouteBoundary,
  type ConnectorRouteDefinition } from './connector-route.js';
import { isConnector, MAX_DEPTH, type elementLocks } from './document.js';
import { createLayoutResolver, flowsIn, type LayoutRegistry } from './layout.js';
import { equalTransform, identity, multiply, point, rectangle, transform, transformBounds, transformPoint } from './math.js';
import { connectorProps, normalizeStrokePath } from './registry.js';
import { shapeBounds } from './shape.js';
import type {
  ConnectorAnchor, ConnectorDecorations, DrawInstruction, ElementRecord, Endpoint, Matrix2D, Point, Rect,
  SceneElement, SceneSnapshot, SceneStamp,
  AssetRecord, ElementMeasurement,
} from './types.js';
import { check, compareKeys, dictionary, isJsonObject } from './validation.js';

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

export function connectorGroupRoute(elements: SceneSnapshot['elements'],
  { route, source, target }: Pick<NonNullable<SceneElement['connection']>, 'route' | 'source' | 'target'>): ConnectorGroupRoute | undefined {
  if (route !== 'group-boundary') return undefined;
  const ancestors = (endpoint: Endpoint): readonly ConnectorRouteBoundary[] => {
    const boundaries: ConnectorRouteBoundary[] = [];
    let parent = 'elementId' in endpoint ? elements[endpoint.elementId].parentId : null;
    while (parent !== null) {
      const { id, bounds, worldMatrix, parentId } = elements[parent];
      if (bounds && bounds[2] > 0 && bounds[3] > 0) boundaries.push({ id, bounds, matrix: worldMatrix });
      parent = parentId;
    }
    return boundaries;
  };
  return [ancestors(source), ancestors(target)];
}

export function projectConnector(
  config: NonNullable<SceneElement['connection']>, source?: ConnectorAnchor, target?: ConnectorAnchor,
  group?: ConnectorGroupRoute, obstacles?: readonly Rect[],
) {
  if (!source || !target) {
    return { bounds: null, worldBounds: null, draw: Object.freeze([]), connection: Object.freeze(config) };
  }
  const { route, style, label, routePlan } = config;
  const { color, width, cornerRadius } = style;
  const anchors = Object.freeze([Object.freeze(source), Object.freeze(target)] as const);
  const fallback = isCustomConnectorRouteKey(route) && !routePlan;
  const path = connectorPath(route, source, target, cornerRadius, routePlan, group, obstacles);
  const raw = connectorDecorations(path, style, label);
  const decorations: ConnectorDecorations = Object.freeze({
    labelBounds: raw.labelBounds && rectangle(raw.labelBounds),
    arrows: Object.freeze(raw.arrows.map(([left, tip, right]) => Object.freeze([point(left), point(tip), point(right)] as const))),
  });
  const bounds = rectangle(connectorBounds(path, decorations));
  const stroke = route === 'straight' || fallback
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
    const fill = style.labelBackground ?? background;
    const textColor = style.labelColor ?? foreground;
    draw.push(Object.freeze({ kind: 'rect', rect: decorations.labelBounds, fill }));
    draw.push(Object.freeze({
      kind: 'text', at: point([x + padding, y + (h + size) / 2 - 1]),
      text: label, color: textColor, size, maxWidth: w - padding * 2,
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

interface ProjectInput extends LayoutRegistry {
  elements: Readonly<Record<string, ElementRecord>>;
  assets: Readonly<Record<string, AssetRecord>>;
  connectorRoutes: ReadonlyMap<string, ConnectorRouteDefinition>;
  generations: ReadonlyMap<string, number>;
  locks: ReturnType<typeof elementLocks>;
  hiddenByCollapse: ReadonlySet<string>;
  measurements: ReadonlyMap<string, ElementMeasurement>;
  stamp: SceneStamp;
  canPrune?: (record: ElementRecord) => boolean;
}

function checkLocalPoint([x, y]: Point, bounds: Rect | null) {
  check(bounds && x >= bounds[0] && y >= bounds[1] && x <= bounds[0] + bounds[2] && y <= bounds[1] + bounds[3],
    'INVALID_GEOMETRY', 'Draw instruction exceeds its declared bounds');
}

export function projectScene({ elements, assets, definitions, connectorRoutes, layoutPlugins, effectPlugins, generations, locks,
  hiddenByCollapse, measurements, stamp, canPrune }: ProjectInput) {
  const children = new Map<string | null, ElementRecord[]>();
  const orderedIds: string[] = [];
  const connectors: ElementRecord[] = [];
  const resolved = dictionary<SceneElement>();
  const pruned = new Set<string>();
  const imageAssets = new Set<string>();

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
  const layoutResolver = createLayoutResolver(elements, { definitions, layoutPlugins, effectPlugins }, ({ id }) => measurements.get(id), MAX_DEPTH, children);

  const visit = (parentId: string | null, depth: number) => {
    const siblings = children.get(parentId);
    if (!siblings) return;
    check(depth <= MAX_DEPTH, 'INVALID_TREE', 'Element tree exceeds maximum depth');
    for (const record of siblings) {
      const { id, type, props, layout } = record;
      orderedIds.push(id);
      if (isConnector(record)) {
        check(parentId === null && !layout && equalTransform(record.transform, { matrix: identity }),
          'INVALID_CONNECTION', 'Connectors use root world coordinates');
        connectors.push(record);
        continue;
      }
      const parent = parentId === null ? undefined : resolved[parentId];
      const definition = definitions.get(type);
      const available = definition?.version === record.version;
      const textProperty = available ? definition.textProperty : undefined;
      const prepared = layoutResolver.geometry(record);
      const layoutMatrix = layoutResolver.matrix(record);
      const parentRecord = parentId === null ? undefined : elements[parentId];
      const layoutDragDisabled = flowsIn(record, parentRecord) && parentRecord?.layout?.flow?.drag === 'fixed';
      const local = layoutMatrix ? multiply(layoutMatrix, record.transform.matrix) : record.transform.matrix;
      const worldMatrix = transform({ matrix: multiply(parent?.worldMatrix ?? identity, local) }).matrix;
      const worldBounds = prepared.bounds && transformBounds(worldMatrix, prepared.bounds);
      const worldClipBounds = prepared.clip && transformBounds(worldMatrix, prepared.clip);
      const clipChain = worldClipBounds ? Object.freeze([...(parent?.clipChain ?? []), id]) : parent?.clipChain;
      const hidden = hiddenByCollapse.has(id);
      const effectiveOpacity = hidden ? 0 : (parent?.effectiveOpacity ?? 1) * (prepared.opacity ?? 1);
      let draws = prepared.draw;
      if (prepared.media) {
        const { assetId } = prepared.media;
        check(Object.hasOwn(assets, assetId), 'UNKNOWN_ASSET', 'Missing media asset ' + assetId);
        const waveform = assets[assetId].audioWaveform;
        if (prepared.media.kind === 'audio' && waveform && prepared.bounds) {
          draws = Object.freeze([...prepared.draw, ...canvasAudioWaveformDraw(prepared.bounds, waveform, prepared.media.waveformColor)]);
        }
      }
      for (const draw of draws) {
        if (draw.kind === 'rect' || draw.kind === 'image') {
          const [x, y, width, height] = draw.rect;
          checkLocalPoint([x, y], prepared.bounds);
          checkLocalPoint([x + width, y + height], prepared.bounds);
        }
        switch (draw.kind) {
          case 'image':
            check(Object.hasOwn(assets, draw.assetId), 'UNKNOWN_ASSET', 'Missing draw asset ' + draw.assetId);
            if (effectiveOpacity) imageAssets.add(draw.assetId);
            transformBounds(worldMatrix, draw.rect);
            break;
          case 'rect':
            transformBounds(worldMatrix, draw.rect);
            break;
          case 'text': {
            checkLocalPoint(draw.at, prepared.bounds);
            if (draw.paragraph) {
              const { width, height } = draw.paragraph;
              const [x, y] = draw.at;
              checkLocalPoint([x + width, y + height], prepared.bounds);
              transformBounds(worldMatrix, [x, y, width, height]);
            } else {
              transformPoint(worldMatrix, draw.at);
            }
            break;
          }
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
          case 'shape': {
            if (draw.imageFill) {
              const { assetId } = draw.imageFill;
              check(Object.hasOwn(assets, assetId), 'UNKNOWN_ASSET', 'Missing draw asset ' + assetId);
              if (effectiveOpacity) imageAssets.add(assetId);
            }
            const [x, y, width, height] = shapeBounds(draw);
            checkLocalPoint([x, y], prepared.bounds);
            checkLocalPoint([x + width, y + height], prepared.bounds);
            break;
          }
        }
      }
      for (const { bounds: [x, y, width, height] } of prepared.visualHits ?? []) {
        checkLocalPoint([x, y], prepared.bounds);
        checkLocalPoint([x + width, y + height], prepared.bounds);
      }
      const elementGeneration = generations.get(id);
      check(elementGeneration, 'INVALID_GENERATION', 'Missing element generation');
      const locked = locks.locked.has(id);
      const hasLockedDescendant = locks.ancestors.has(id);
      resolved[id] = Object.freeze({
        ...prepared, draw: draws, id, parentId, elementGeneration, worldMatrix, worldBounds,
        ...(available && definition.capabilities ? { capabilities: definition.capabilities } : {}),
        ...(available && definition.renderMode ? { renderMode: definition.renderMode } : {}),
        ...(available && definition.nativeMount ? { nativeMount: definition.nativeMount } : {}),
        ...(available && definition.exportPolicy ? { exportPolicy: definition.exportPolicy } : {}),
        ...(available && definition.cost ? { cost: definition.cost } : {}),
        ...(available && definition.inspector ? { inspector: definition.inspector } : {}),
        ...(available && definition.runtimeHit ? { runtimeHit: definition.runtimeHit } : {}),
        ...(available && definition.nativeInput ? { nativeInput: definition.nativeInput } : {}),
        ...(layoutMatrix ? { layoutMatrix } : {}),
        ...(layoutDragDisabled ? { layoutDragDisabled: true } : {}),
        ...(layoutResolver.usedFallback(id) ? { layoutPluginUnavailable: true } : {}),
        ...(locked ? { locked: true } : {}),
        ...(hasLockedDescendant ? { hasLockedDescendant: true } : {}),
        ...(worldClipBounds ? { worldClipBounds } : {}),
        ...(clipChain ? { clipChain } : {}),
        ...(record.collapsed ? { collapsed: true } : {}),
        ...(hidden ? { hiddenByCollapse: true } : {}),
        ...(effectiveOpacity < 1 ? { effectiveOpacity } : {}),
        ports: Object.freeze((prepared.ports ?? []).map((port) =>
          Object.freeze({ ...port, position: transformPoint(worldMatrix, port.position),
            ...(port.normal ? { normal: projectNormal(worldMatrix, port.normal) } : {}) }))),
        status: available ? 'ready' : 'unknown',
        textEditable: !hidden && !locked && !hasLockedDescendant && textProperty !== undefined
          && isJsonObject(props) && typeof props[textProperty] === 'string',
      });
      visit(id, depth + 1);
    }
  };
  visit(null, 1);
  check(orderedIds.length === Object.keys(elements).length, 'INVALID_TREE', 'Element hierarchy contains a cycle');

  const usage = new Map<string, number>();
  const endpointCenter = (endpoint: Endpoint): Point | null => {
    if ('point' in endpoint) return endpoint.point;
    const element = resolved[endpoint.elementId];
    if (!element || element.status === 'unknown') return null;
    if (element.worldBounds && element.worldBounds[2] > 0 && element.worldBounds[3] > 0) {
      return [
        element.worldBounds[0] + element.worldBounds[2] * 0.5,
        element.worldBounds[1] + element.worldBounds[3] * 0.5,
      ];
    }
    return element.ports[0]?.position ?? null;
  };
  const resolveEndpoint = (endpoint: Endpoint, oppositePoint: Point | null, role: 'source' | 'target') => {
    if ('point' in endpoint) return { anchor: { position: endpoint.point } };
    const element = resolved[endpoint.elementId];
    check(element && !isConnector(elements[element.id]), 'INVALID_CONNECTION', 'Unknown or non-connectable endpoint element');
    if (element.status === 'unknown') return { unknown: true as const };
    if (endpoint.portId === 'auto') {
      const port = oppositePoint
        ? resolveAutoPort(element.ports, element.worldBounds, oppositePoint, role)
        : element.ports.find((p) => (role === 'source' ? p.direction !== 'input' : p.direction !== 'output'));
      return port ? { anchor: port, port, key: element.id + ':' + port.id } : {};
    }
    const port = element.ports.find(({ id }) => id === endpoint.portId);
    return port ? { anchor: port, port, key: element.id + ':' + port.id } : {};
  };

  // Pre-collect drawable non-connector, non-group node rects for obstacle-avoiding elbow routing.
  const obstacleRects: Rect[] = [];
  if (connectors.length > 0) {
    for (const id of orderedIds) {
      const el = resolved[id];
      if (!el || el.status !== 'ready' || el.hiddenByCollapse || el.effectiveOpacity === 0) continue;
      if (el.worldBounds && el.worldBounds[2] > 0 && el.worldBounds[3] > 0 && el.draw.length > 0) {
        obstacleRects.push(el.worldBounds);
      }
    }
  }

  for (const record of connectors) {
    const { routeControls, ...config } = connectorProps(record.props);
    const definition = connectorRoutes.get(config.route);
    const routePlan = definition
      ? prepareConnectorRoute(definition, routeControls)
      : routeControls?.length && (config.route === 'bezier' || config.route === 'smoothstep')
        ? Object.freeze({
          kind: config.route === 'bezier' ? ('quadratic' as const) : ('polyline' as const),
          controls: Object.freeze([routeControls[0]]),
        })
        : undefined;
    const { source, target } = config;
    const targetRef = endpointCenter(target);
    const sourceRef = endpointCenter(source);
    const from = resolveEndpoint(source, targetRef, 'source');
    const to = resolveEndpoint(target, sourceRef, 'target');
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
    const useObstacles = ready && !routePlan && (config.route === 'step' || config.route === 'smoothstep')
      ? obstacleRects : undefined;
    resolved[record.id] = Object.freeze({
      ...projectConnector(routePlan ? { ...config, routePlan } : config, from.anchor, to.anchor,
        ready ? connectorGroupRoute(resolved, config) : undefined, useObstacles), id: record.id, parentId: null,
      ...(locks.locked.has(record.id) ? { locked: true } : {}),
      ...(hiddenByCollapse.has(record.id) ? { hiddenByCollapse: true, effectiveOpacity: 0 } : {}),
      elementGeneration, status: ready ? 'ready' : 'waiting-for-port',
      worldMatrix: identity, ports: Object.freeze([]), textEditable: false,
    });
  }

  const runtimeHits = [...definitions.values()].flatMap(({ runtimeHit }) => runtimeHit ? [runtimeHit] : []);
  const scene: SceneSnapshot = Object.freeze({
    stamp, elements: Object.freeze(resolved),
    order: Object.freeze(pruned.size ? orderedIds.filter((id) => !pruned.has(id)) : orderedIds),
    ...(imageAssets.size ? { imageAssetIds: Object.freeze([...imageAssets]) } : {}),
    ...(runtimeHits.length ? { runtimeHits: Object.freeze(runtimeHits) } : {}),
  });
  return { scene, pruned };
}
