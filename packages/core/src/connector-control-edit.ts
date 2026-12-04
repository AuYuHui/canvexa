import type { ConnectorRoutePlan } from './connector-route.js';
import { connectorBounds, connectorControlWorld, connectorDecorations, connectorPath, projectConnectorControl } from './connector.js';
import type { CanvasEngine } from './engine.js';
import { WORLD_LIMIT } from './math.js';
import type { ConnectorAnchor, ConnectorDecorations, ConnectorRoute, ConnectorStyle, Point, SceneStamp, StrokePath } from './types.js';
import { check, isJsonObject } from './validation.js';

export interface ConnectorControlGeometry {
  readonly anchors?: readonly [ConnectorAnchor, ConnectorAnchor];
  readonly routePlan?: ConnectorRoutePlan;
  readonly route: ConnectorRoute;
  readonly style: ConnectorStyle;
  readonly label?: string;
}

export interface ConnectorControlHandle {
  readonly index: number;
  readonly world: Point;
}

export interface ConnectorControlPreview {
  readonly routePlan: ConnectorRoutePlan;
  readonly path: StrokePath;
  readonly decorations: ConnectorDecorations;
  readonly offset: number;
}

export interface ConnectorControlCommand {
  readonly id: string;
  readonly elementGeneration: number;
  readonly base: SceneStamp;
  readonly index: number;
  readonly world: Point;
}

const minChordSquared = 1e-12;

function chordSquared([x, y]: Point, [tx, ty]: Point): number {
  'worklet';
  return (tx - x) ** 2 + (ty - y) ** 2;
}

function inWorld([x, y]: Point): boolean {
  'worklet';
  return Math.abs(x) <= WORLD_LIMIT && Math.abs(y) <= WORLD_LIMIT;
}

export function connectorControlHandles({ anchors, routePlan }: ConnectorControlGeometry): readonly ConnectorControlHandle[] {
  'worklet';
  if (!anchors || !routePlan) return [];
  const source = anchors[0].position, target = anchors[1].position;
  if (chordSquared(source, target) < minChordSquared) return [];
  return routePlan.controls.map((control, index) => ({ index, world: projectConnectorControl(source, target, control) }));
}

/** Convert a world-space drag into a bounded point relative to the currently published anchors. */
export function solveConnectorControl(connection: ConnectorControlGeometry, index: number, world: Point): ConnectorControlPreview | null {
  'worklet';
  if (!Number.isInteger(index) || index < 0 || !inWorld(world)) return null;
  const { anchors, routePlan, route, style, label } = connection;
  const previous = routePlan?.controls[index];
  if (!anchors || !routePlan || !previous) return null;
  const [source, target] = anchors;
  const [x, y] = source.position, [tx, ty] = target.position;
  const lengthSquared = chordSquared(source.position, target.position);
  if (lengthSquared < minChordSquared) return null;
  const original = projectConnectorControl(source.position, target.position, previous);
  const px = world[0] - x, py = world[1] - y, dx = tx - x, dy = ty - y;
  const next: Point = [
    Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)),
    Math.max(-0.5, Math.min(0.5, (py * dx - px * dy) / lengthSquared)),
  ];
  const projected = connectorControlWorld(source.position, target.position, next);
  const offset = Math.hypot(projected[0] - original[0], projected[1] - original[1]);
  const moved = Math.hypot(world[0] - original[0], world[1] - original[1]) > 1e-9 && offset > 1e-9;
  if (moved && !inWorld(projected)) return null;
  const plan = moved ? { ...routePlan, controls: routePlan.controls.map((control, i) => i === index ? next : control) } : routePlan;
  const path = connectorPath(route, source, target, style.cornerRadius, plan);
  const decorations = connectorDecorations(path, style, label);
  const [bx, by, bw, bh] = connectorBounds(path, decorations);
  if (!inWorld([bx, by]) || !inWorld([bx + bw, by + bh]) || bw > WORLD_LIMIT || bh > WORLD_LIMIT) return null;
  return { routePlan: plan, path, decorations, offset: moved ? offset : 0 };
}

export function commitCanvasConnectorControl(engine: CanvasEngine, { id, elementGeneration, base, index, world }: ConnectorControlCommand) {
  const { stamp, elements } = engine.scene;
  const node = elements[id];
  check(stamp.documentId === base.documentId && stamp.documentGeneration === base.documentGeneration
    && stamp.documentRevision === base.documentRevision && stamp.sceneRevision === base.sceneRevision
    && stamp.registryRevision === base.registryRevision && stamp.metricsRevision === base.metricsRevision
    && node?.elementGeneration === elementGeneration, 'CONNECTION_CONFLICT', 'Connector changed during path editing');
  const props = engine.document.elements[id].props;
  const bendableBuiltin = node.connection?.route === 'bezier' || node.connection?.route === 'smoothstep';
  const effectivePlan = node.connection?.routePlan
    ?? (bendableBuiltin
      ? { kind: node.connection!.route === 'bezier' ? ('quadratic' as const) : ('polyline' as const), controls: [[0.5, 0] as const] }
      : undefined);
  check(node.connection && effectivePlan && node.status === 'ready' && !node.locked && !node.hiddenByCollapse && isJsonObject(props),
    'CONNECTOR_CONTROL_UNAVAILABLE', 'Connector path controls are unavailable');
  const preview = solveConnectorControl({ ...node.connection, routePlan: effectivePlan }, index, world);
  check(preview, 'INVALID_ROUTE_CONTROLS', 'Connector control exceeds the route geometry budget');
  if (!preview.offset) return null;
  return engine.transaction('Move connector path control', (tx) => tx.setProps(id,
    { ...props, routeControls: preview.routePlan.controls.map(([x, y]) => [x, y]) }));
}
