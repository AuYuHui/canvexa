import { getElementDrawBounds } from '@canvexa/core';
import { expect, test } from 'vitest';
import { B04_ELEMENT_COUNT, B04_MARQUEE, createB04Engine } from '../src/fixtures/b04';
import { containsRect } from '@canvexa/react-native/interaction';

test('B04 has 100 projected marquee candidates in a 1000-element clipped hierarchy', () => {
  const engine = createB04Engine();
  const { scene } = engine;
  expect(scene.order).toHaveLength(B04_ELEMENT_COUNT);
  const selected = scene.order.filter((id) => {
    const bounds = getElementDrawBounds(scene, id);
    return bounds && containsRect(B04_MARQUEE, bounds);
  });
  expect(selected).toHaveLength(100);
  expect(scene.elements.source.parentId).toBe('row-0');
  expect(scene.elements['row-0'].parentId).toBe('grid');
  expect(scene.elements.grid.parentId).toBe('frame');
  const clipped = scene.elements['tile-0-9'];
  expect(clipped.worldBounds).toStrictEqual([322, 80, 32, 24]);
  expect(getElementDrawBounds(scene, clipped.id)).toStrictEqual([322, 80, 30, 24]);
  expect(scene.order.filter((id) => scene.elements[id].connection)).toHaveLength(20);
  expect(engine.canUndo).toBe(false);

  engine.transaction('Move 100 tiles', (tx) => tx.transformSelection(selected, [1, 0, 0, 1, 32, 0]));
  const moved = engine.scene;
  expect(moved.elements['moving-edge-0'].connection?.anchors?.[0].position).toStrictEqual([386, 92]);
  expect(moved.elements['static-edge-0'].connection).toStrictEqual(scene.elements['static-edge-0'].connection);
  expect(moved.elements.frame.worldClipBounds).toStrictEqual(scene.elements.frame.worldClipBounds);
  expect(getElementDrawBounds(moved, clipped.id)).toBeNull();
  engine.undo();
  expect(engine.canUndo).toBe(false);
  expect(engine.scene.elements['moving-edge-0'].connection).toStrictEqual(scene.elements['moving-edge-0'].connection);
  expect(getElementDrawBounds(engine.scene, clipped.id)).toStrictEqual([322, 80, 30, 24]);
});
