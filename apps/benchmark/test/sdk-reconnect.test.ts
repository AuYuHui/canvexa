import { describe, expect, it } from 'vitest';
import { acceptsReconnect, closestHandle, nearestReconnectPort, reconnectAutoPan, type ReconnectPort } from '../src/sdk-reconnect';

const inPort: ReconnectPort = {
  endpoint: { elementId: 'a', portId: 'in' }, anchor: { position: [20, 30] },
  direction: 'input', maxConnections: 2, occupied: 2,
};
const outPort: ReconnectPort = {
  endpoint: { elementId: 'b', portId: 'out' }, anchor: { position: [30, 31] },
  direction: 'output', occupied: 1,
};

describe('reconnect worklet geometry', () => {
  it('returns the nearest port in the hit radius even when it is invalid, and accounts for the departing endpoint', () => {
    expect(nearestReconnectPort([inPort, outPort], [29, 31], 18)).toBe(outPort);
    expect(nearestReconnectPort([inPort, outPort], [12, 30], 7)).toBeNull();
    expect(acceptsReconnect(outPort, 'target', inPort.endpoint)).toBe(false);
    expect(acceptsReconnect(inPort, 'target', { point: [0, 0] })).toBe(false);
    expect(acceptsReconnect(inPort, 'target', inPort.endpoint)).toBe(true);
    expect(acceptsReconnect(outPort, 'source', { point: [0, 0] })).toBe(true);
    expect(closestHandle([inPort.anchor, outPort.anchor], [29, 31], 8)).toBe('target');
  });

  it('keeps the viewport still away from edges and bounds a delayed frame step', () => {
    expect(reconnectAutoPan([100, 150], 200, 300, 16)).toStrictEqual([0, 0]);
    expect(reconnectAutoPan([200, 0], 200, 300, 100)).toStrictEqual([-5.12, 5.12]);
  });
});
