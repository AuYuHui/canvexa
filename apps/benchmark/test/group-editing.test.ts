import { projectCanvasSemantics } from '@canvexa/core';
import { canvasGroupAllows, enterCanvasGroupScope, resolveCanvasGroupScope, sameCanvasGroupPath } from '@canvexa/react-native/interaction';
import { expect, test } from 'vitest';

import { createGroupEditEngine } from '../src/fixtures/group-edit';

const node = (id: string, parentIndex: number, group = false) =>
  ({ id, parentIndex, group, opacity: 1, elementGeneration: 1 });
const [outer, sibling, inner, child, front] = [
  node('outer', -1, true), node('sibling', 0), node('inner', 0, true), node('child', 2), node('front', -1),
];
const scene = { stamp: { documentGeneration: 8, sceneRevision: 1 }, nodes: [outer, sibling, inner, child, front] };

test('group scopes include strictly descended nodes and support nested entry and exit', () => {
  const parent = enterCanvasGroupScope(scene, null, outer);
  expect(parent?.members).toStrictEqual({ sibling: true, inner: true, child: true });
  expect(canvasGroupAllows(parent, outer.id)).toBe(false);
  expect(enterCanvasGroupScope(scene, parent, outer)).toBeNull();
  expect(enterCanvasGroupScope(scene, parent, front)).toBeNull();
  const nested = enterCanvasGroupScope(scene, parent, inner);
  expect(nested?.members).toStrictEqual({ child: true });
  expect(nested?.groups.map(({ id }) => id)).toStrictEqual(['outer', 'inner']);
  expect(sameCanvasGroupPath(resolveCanvasGroupScope(scene, parent), parent)).toBe(true);
  expect(enterCanvasGroupScope(scene, null, { ...outer, elementGeneration: 2 })).toBeNull();
});

test('scene publication refreshes memberships and discards stale, locked, hidden or reparented scopes', () => {
  const parent = enterCanvasGroupScope(scene, null, outer);
  const nested = enterCanvasGroupScope(scene, parent, inner);
  const stamp = { ...scene.stamp, sceneRevision: 2 };
  const added = { stamp, nodes: [...scene.nodes, node('replacement', 2)] };
  expect(resolveCanvasGroupScope(added, nested)?.members).toStrictEqual({ child: true, replacement: true });
  expect(enterCanvasGroupScope(added, parent, inner)).toBeNull();
  for (const changed of [{ elementGeneration: 2 }, { parentIndex: -1 }, { locked: true as const }, { opacity: 0 }]) {
    const nodes = [outer, sibling, { ...inner, ...changed }, child, front];
    expect(resolveCanvasGroupScope({ stamp, nodes }, nested)?.groups).toStrictEqual(parent?.groups);
  }
  expect(resolveCanvasGroupScope({ stamp: { ...stamp, documentGeneration: 9 }, nodes: scene.nodes }, nested)).toBeNull();
  expect(resolveCanvasGroupScope({ stamp, nodes: [front] }, nested)).toBeNull();
});

test('group semantic projection includes only descendants of the active group', () => {
  const engine = createGroupEditEngine();
  const visibleIds = (groupId?: string) =>
    projectCanvasSemantics(engine.scene, engine.document.elements, groupId).map(({ elementId }) => elementId);
  expect(visibleIds()).toContain('external');
  expect(visibleIds('assembly').sort()).toStrictEqual(['card', 'clip-tile', 'companion', 'source']);
  expect(visibleIds('detail').sort()).toStrictEqual(['card', 'clip-tile']);
});
