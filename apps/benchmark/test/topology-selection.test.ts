import { getElementDrawBounds } from '@canvexa/core';
import { expect, test } from 'vitest';
import { B09_SELECTION_MARQUEES, createTopologyEngine, TOPOLOGY_PROFILES } from '../src/fixtures/topology';
import { containsRect } from '@canvexa/react-native/interaction';

test('B09 changes the selection and affected edges while retaining the same document and camera region', () => {
  const profiles = TOPOLOGY_PROFILES.filter((profile) => profile.kind === 'selection');
  expect(profiles.map(({ count }) => count)).toStrictEqual([1, 100, 500]);
  const documents = new Set<string>();
  for (const [index, profile] of profiles.entries()) {
    const engine = createTopologyEngine(profile);
    documents.add(engine.save());
    const before = engine.scene;
    const selected = before.order.filter((id) => {
      const bounds = getElementDrawBounds(before, id);
      return bounds && containsRect(B09_SELECTION_MARQUEES[profile.count], bounds);
    });
    expect(before.order).toHaveLength(1015);
    expect(selected).toHaveLength(profile.count);
    expect(selected).toContain('source');
    const routes = before.order.filter((id) => before.elements[id].connection);
    const affected = new Set(selected.flatMap((id) => engine.getConnections(id)));
    expect(routes).toHaveLength(256);
    expect(affected.size).toBe((index + 1) * 64);

    engine.transaction('Move selection', (tx) => tx.transformSelection(selected, [1, 0, 0, 1, 36, 22]));
    const after = engine.scene;
    for (const id of routes) {
      const oldAnchors = before.elements[id].connection?.anchors;
      const anchors = after.elements[id].connection?.anchors;
      expect(anchors?.[1]).toStrictEqual(oldAnchors?.[1]);
      if (affected.has(id) && oldAnchors) {
        expect(anchors?.[0].position).toStrictEqual([oldAnchors[0].position[0] + 36, oldAnchors[0].position[1] + 22]);
      } else {
        expect(anchors?.[0]).toStrictEqual(oldAnchors?.[0]);
      }
    }
    const reopened = createTopologyEngine(profile);
    reopened.replaceDocument(engine.save());
    expect(routes.map((id) => reopened.scene.elements[id].connection?.anchors))
      .toStrictEqual(routes.map((id) => after.elements[id].connection?.anchors));
    engine.undo();
    expect(engine.canUndo).toBe(false);
    expect(engine.scene.elements.source.worldMatrix).toStrictEqual(before.elements.source.worldMatrix);
  }
  expect(documents.size).toBe(1);
}, 15_000);
