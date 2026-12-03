import { expect, test } from 'vitest';
import { createTopologyEngine, TOPOLOGY_PROFILES } from '../src/fixtures/topology';

const dragProfiles = TOPOLOGY_PROFILES.filter((profile) => profile.kind !== 'selection');

test.each(dragProfiles)('freezes B09 $id topology and preserves both connector endpoints after reload', (profile) => {
  const engine = createTopologyEngine(profile);
  const { elements } = engine.document;
  const edgeCount = Object.values(elements).filter(({ type }) => type === 'connector').length;
  if (profile.kind === 'degree') {
    expect(edgeCount).toBe(256);
    expect(engine.getConnections('source')).toHaveLength(profile.degree);
    expect(engine.getConnections('fixed')).toHaveLength(256 - profile.degree);
  } else {
    const descendants = Object.values(elements).filter(({ id }) => id.startsWith('group-') || id.startsWith('leaf-'));
    expect(descendants).toHaveLength(profile.descendants);
    expect(edgeCount).toBe(128);
    let depth = 1, ancestor = elements['leaf-0'].parentId;
    while (ancestor !== null) {
      depth += 1;
      ancestor = elements[ancestor].parentId;
    }
    expect(depth).toBe(profile.depth);
    expect(descendants.flatMap(({ id }) => engine.getConnections(id))).toHaveLength(64);
  }
  const connections = Object.values(engine.scene.elements).flatMap(({ id, connection }) => {
    if (!connection?.anchors || !('elementId' in connection.source)) return [];
    const [from, to] = connection.anchors;
    const moved = connection.source.elementId === 'source' || connection.source.elementId.startsWith('leaf-');
    return [{ id, from: moved ? [from.position[0] + 8, from.position[1] + 5] : from.position, to: to.position }];
  });
  expect(connections).toHaveLength(edgeCount);
  const receipt = engine.commitTransform({
    originId: 'probe', sequence: 1, guard: engine.captureTransform('source'), delta: [8, 5],
  });
  expect(receipt.status).toBe('accepted');
  const actualEndpoints = () => connections.map(({ id }) => {
    const anchors = engine.scene.elements[id].connection?.anchors;
    return { id, from: anchors?.[0].position, to: anchors?.[1].position };
  });
  expect(actualEndpoints()).toStrictEqual(connections);
  engine.replaceDocument(engine.save());
  expect(actualEndpoints()).toStrictEqual(connections);
});
