import {
  sameEndpoint, type ConnectPort, type ConnectorAnchor, type ConnectorSide, type Endpoint, type Point, type PortDefinition, type Rect,
} from '@canvexa/core';

export type PortEndpoint = Extract<Endpoint, { readonly elementId: string }>;

export interface ReconnectPort {
  readonly endpoint: PortEndpoint;
  readonly anchor: ConnectorAnchor;
  readonly direction: PortDefinition['direction'];
  readonly maxConnections?: number;
  readonly occupied: number;
  readonly sceneIndex?: number;
}

export interface SceneConnectionPort extends ReconnectPort, ConnectPort {
  readonly sceneIndex: number;
}

export interface ConnectPreview {
  readonly source: SceneConnectionPort;
  readonly anchor: ConnectorAnchor;
  readonly candidate: SceneConnectionPort | null;
  readonly valid: boolean;
}

export interface ReconnectPreview {
  readonly connectorId: string;
  readonly side: ConnectorSide;
  readonly anchor: ConnectorAnchor;
  readonly candidate: ReconnectPort | null;
  readonly valid: boolean;
}

export function nearestReconnectPort<Port extends ReconnectPort>(sorted: readonly Port[], [x, y]: Point, radius: number,
  visible?: Rect): Port | null {
  'worklet';
  let low = 0, high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid].anchor.position[0] < x - radius) low = mid + 1;
    else high = mid;
  }
  let best: Port | null = null;
  let bestDistance = radius * radius;
  for (let index = low; index < sorted.length; index += 1) {
    const port = sorted[index];
    const [px, py] = port.anchor.position;
    if (px > x + radius) break;
    if (visible && (px < visible[0] || py < visible[1] || px > visible[0] + visible[2] || py > visible[1] + visible[3])) continue;
    const distance = (px - x) ** 2 + (py - y) ** 2;
    if (distance > bestDistance || (best && distance === bestDistance)) continue;
    best = port;
    bestDistance = distance;
  }
  return best;
}

export function acceptsReconnect(port: ReconnectPort, side: ConnectorSide, previous?: Endpoint): boolean {
  'worklet';
  const forbidden = side === 'source' ? 'input' : 'output';
  return port.direction !== forbidden && (port.maxConnections === undefined
    || port.occupied - Number(previous !== undefined && sameEndpoint(port.endpoint, previous)) < port.maxConnections);
}

export function acceptsNewConnection(port: ReconnectPort, side: ConnectorSide): boolean {
  'worklet';
  return acceptsReconnect(port, side);
}

export function previewCanvasConnection(source: SceneConnectionPort, point: Point, candidate: SceneConnectionPort | null): ConnectPreview {
  'worklet';
  const valid = !!candidate && !sameEndpoint(source.endpoint, candidate.endpoint) && acceptsNewConnection(candidate, 'target');
  return { source, candidate, anchor: valid ? candidate.anchor : { position: point }, valid };
}

export function closestHandle([source, target]: readonly [ConnectorAnchor, ConnectorAnchor], [x, y]: Point, radius: number,
  [sourceVisible, targetVisible]: readonly [boolean, boolean] = [true, true]): ConnectorSide | null {
  'worklet';
  const from = sourceVisible ? Math.hypot(x - source.position[0], y - source.position[1]) : Infinity;
  const to = targetVisible ? Math.hypot(x - target.position[0], y - target.position[1]) : Infinity;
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
