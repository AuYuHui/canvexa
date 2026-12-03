import { CanvasEngine, type Rect } from '@canvexa/core';
import { expect, test } from 'vitest';
import thumbnails from '../assets/media/b03-thumbnails.json';
import { B03_EDGE_COUNT, B03_ELEMENT_COUNT, B03_IMAGE_COUNT, createB03Engine } from '../src/fixtures/b03';
import { imageRequests } from '@canvexa/react-native/interaction';
import { buildViewIndex, overlapsView, queryViewIndex } from '@canvexa/react-native/interaction';

test('B03 round-trips ten thousand author elements and references every distinct JPEG', () => {
  const engine = createB03Engine();
  const elements = Object.values(engine.document.elements);
  expect(elements).toHaveLength(B03_ELEMENT_COUNT);
  expect(elements.filter(({ type }) => type === 'image')).toHaveLength(B03_IMAGE_COUNT);
  expect(elements.filter(({ type }) => type === 'text')).toHaveLength(B03_IMAGE_COUNT);
  expect(elements.filter(({ type }) => type === 'connector')).toHaveLength(B03_EDGE_COUNT);
  expect(new Set(thumbnails).size).toBe(B03_IMAGE_COUNT);
  const source = engine.save();
  const restored = new CanvasEngine('external-b03');
  restored.replaceDocument(source);
  expect(restored.save()).toBe(source);
  expect(imageRequests(restored.scene, restored.document)).toHaveLength(B03_IMAGE_COUNT);
  const view: Rect = [0, 0, 640, 560];
  const bounds = restored.scene.order.map((id, index) => ({ index, bounds: restored.scene.elements[id].worldBounds }));
  const candidates = queryViewIndex(buildViewIndex(bounds), view, []);
  expect(candidates).toHaveLength(290);
  expect(candidates.filter((index) => {
    const element = restored.document.elements[restored.scene.order[index]];
    const rect = bounds[index].bounds;
    return rect && element.type === 'image' && overlapsView(rect, view, [0, 0]);
  })).toHaveLength(B03_IMAGE_COUNT);
});

test('viewport index preserves draw order, injects moved nodes and bounds huge queries', () => {
  const entries = [
    { index: 0, bounds: null }, { index: 1, bounds: [62, 31, 200, 100] as Rect },
    { index: 2, bounds: [900, 70, 70, 140] as Rect }, { index: 3, bounds: [-50_000, -10, 100_000, 20] as Rect },
  ];
  const grid = buildViewIndex(entries);
  expect(queryViewIndex(grid, [0, 0, 200, 150], [])).toStrictEqual([0, 1, 3]);
  expect(queryViewIndex(grid, [0, 0, 200, 150], [2, 1, 2])).toStrictEqual([0, 1, 2, 3]);
  expect(overlapsView(entries[2].bounds as Rect, [0, 0, 200, 150], [-800, 0])).toBe(true);
  expect(queryViewIndex(grid, [-100_000, -100_000, 200_000, 200_000], [])).toBe(grid.all);
});
