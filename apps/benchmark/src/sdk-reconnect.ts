import {
  sameEndpoint, type ConnectorAnchor, type ConnectorSide, type Endpoint, type Point, type PortDefinition,
} from '@canvexa/core';

export type PortEndpoint = Extract<Endpoint, { readonly elementId: string }>;

export interface ReconnectPort {
  readonly endpoint: PortEndpoint;
  readonly anchor: ConnectorAnchor;
  readonly direction: PortDefinition['direction'];
  readonly maxConnections?: number;
  readonly occupied: number;
}

export interface ReconnectPreview {
  readonly connectorId: string;
  readonly side: ConnectorSide;
  readonly anchor: ConnectorAnchor;
  readonly candidate: ReconnectPort | null;
  readonly valid: boolean;
}

export function nearestReconnectPort(sorted: readonly ReconnectPort[], [x, y]: Point, radius: number): ReconnectPort | null {
  'worklet';
  let low = 0, high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid].anchor.position[0] < x - radius) low = mid + 1;
    else high = mid;
  }
  let best: ReconnectPort | null = null;
  let bestDistance = radius * radius;
  for (let index = low; index < sorted.length; index += 1) {
    const port = sorted[index];
    const [px, py] = port.anchor.position;
    if (px > x + radius) break;
    const distance = (px - x) ** 2 + (py - y) ** 2;
    if (distance > bestDistance || (best && distance === bestDistance)) continue;
    best = port;
    bestDistance = distance;
  }
  return best;
}

export function acceptsReconnect(port: ReconnectPort, side: ConnectorSide, previous: Endpoint): boolean {
  'worklet';
  const forbidden = side === 'source' ? 'input' : 'output';
  return port.direction !== forbidden && (port.maxConnections === undefined
    || port.occupied - Number(sameEndpoint(port.endpoint, previous)) < port.maxConnections);
}

export function closestHandle([source, target]: readonly [ConnectorAnchor, ConnectorAnchor], [x, y]: Point, radius: number): ConnectorSide | null {
  'worklet';
  const from = Math.hypot(x - source.position[0], y - source.position[1]);
  const to = Math.hypot(x - target.position[0], y - target.position[1]);
  return Math.min(from, to) <= radius ? (from < to ? 'source' : 'target') : null;
}

export function reconnectAutoPan([x, y]: Point, width: number, height: number, elapsedMs: number): Point {
  'worklet';
  const margin = 28;
  const factor = 160 * Math.min(elapsedMs, 32) / 1000;
  const horizontal = Math.max(0, Math.min(1, (margin - x) / margin))
    - Math.max(0, Math.min(1, (x + margin - width) / margin));
  const vertical = Math.max(0, Math.min(1, (margin - y) / margin))
    - Math.max(0, Math.min(1, (y + margin - height) / margin));
  return [horizontal * factor, vertical * factor];
}
