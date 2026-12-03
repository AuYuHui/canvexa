import type { Matrix2D, Point, Rect } from './types.js';
import { check, id, integer, isObject } from './validation.js';

export type BuiltinConnectorRoute = 'straight' | 'bezier' | 'step' | 'smoothstep' | 'group-boundary';
export type CustomConnectorRouteKey = `${string}.${string}`;

export interface ConnectorRoutePlan {
  readonly kind: 'polyline' | 'quadratic' | 'cubic';
  /** [Along the chord, perpendicular to the chord], both in fractions of its length. */
  readonly controls: readonly Point[];
}

export interface ConnectorRouteDefinition extends ConnectorRoutePlan {
  readonly key: CustomConnectorRouteKey;
  readonly version: number;
}

export interface ConnectorRouteBoundary {
  readonly id: string;
  readonly bounds: Rect;
  readonly matrix: Matrix2D;
}

export type ConnectorGroupRoute = readonly [
  source: readonly ConnectorRouteBoundary[], target: readonly ConnectorRouteBoundary[],
];

export function isCustomConnectorRouteKey(key: unknown): key is CustomConnectorRouteKey {
  return typeof key === 'string' && key.length <= 96 && /^[\w-]+(?:\.[\w-]+)+$/.test(key);
}

export function normalizeConnectorControls(value: unknown): readonly Point[] {
  check(Array.isArray(value) && value.length >= 1 && value.length <= 8, 'INVALID_ROUTE_CONTROLS',
    'A connector route needs one to eight controls');
  return Object.freeze(Array.from(value, (entry): Point => {
    check(Array.isArray(entry) && entry.length === 2, 'INVALID_ROUTE_CONTROLS', 'Invalid connector control point');
    const [along, across] = entry;
    check(typeof along === 'number' && along >= 0 && along <= 1 && typeof across === 'number' && across >= -0.5 && across <= 0.5,
      'INVALID_ROUTE_CONTROLS', 'Control point exceeds the relative route bounds');
    return Object.freeze([along, across] as const);
  }));
}

export function prepareConnectorRoute(definition: ConnectorRouteDefinition, controls = definition.controls): ConnectorRoutePlan {
  const { kind } = definition;
  check(kind === 'polyline' || (kind === 'quadratic' && controls.length === 1) || (kind === 'cubic' && controls.length === 2),
    'INVALID_CONNECTOR_ROUTE', 'Controls do not match the connector route kind');
  return Object.freeze({ kind, controls });
}

export function normalizeConnectorRoute(value: unknown): ConnectorRouteDefinition {
  check(isObject(value) && isCustomConnectorRouteKey(value.key), 'INVALID_CONNECTOR_ROUTE', 'Expected a namespaced connector route key');
  id(value.key, 'connector route key');
  integer(value.version, 1, 'connector route version');
  check(value.kind === 'polyline' || value.kind === 'quadratic' || value.kind === 'cubic',
    'INVALID_CONNECTOR_ROUTE', 'Unsupported connector route kind');
  const definition: ConnectorRouteDefinition = { key: value.key, version: value.version, kind: value.kind, controls: normalizeConnectorControls(value.controls) };
  prepareConnectorRoute(definition);
  return Object.freeze(definition);
}
