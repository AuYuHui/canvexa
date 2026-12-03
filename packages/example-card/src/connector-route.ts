import type { ConnectorRouteDefinition, Point } from '@canvexa/core';

export const cardConnectorRoute: ConnectorRouteDefinition = {
  key: 'example.card.waypoints', version: 1, kind: 'polyline',
  controls: [[0.25, -0.33], [0.72, -0.33]],
};

export const alternateRouteControls: readonly Point[] = [[0.28, 0.4], [0.76, 0.4]];
