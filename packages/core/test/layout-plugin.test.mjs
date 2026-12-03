import { CanvasEngine, hitTest, LAYOUT_PLUGIN_LIMITS } from '../dist/index.js';
import { expect, test, vi } from 'vitest';

const rule = {
  mode: 'plugin', key: 'test.stack', version: 1, options: { gap: 7 }, autoSize: 'height',
  fallback: { mode: 'flex', direction: 'row', padding: 8, gap: 5 },
};
const dimensions = (width, height) => ({ width, height, fill: '#354a73' });
const card = {
  type: 'test.plugin-card', version: 1, defaults: { width: 40, height: 20 }, schema: () => true,
  prepare: ({ width, height }, { measurement }) => {
    const [w, h] = measurement ?? [width, height];
    return { bounds: [4, 6, w, h], draw: [], ports: [{ id: 'out', direction: 'output', position: [4 + w, 6 + h / 2] }] };
  },
};
const createStack = () => ({
  key: rule.key, version: rule.version, schema: (value) => Number.isInteger(value?.gap),
  layout: vi.fn(({ items, options, baseSize }) => {
    let y = 12;
    const positions = items.map(({ bounds }) => {
      const at = [24, y];
      y += bounds[3] + options.gap;
      return at;
    });
    return { size: [baseSize[0], y + 5], positions };
  }),
});

function seed(options = rule) {
  const engine = new CanvasEngine('layout-plugin');
  engine.register(card);
  engine.transaction('Create plugin layout', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: dimensions(130, 110), layout: { flow: options } });
    tx.create({ id: 'card', type: card.type, parentId: 'frame', order: 'a' });
    tx.create({ id: 'next', type: 'rect', parentId: 'frame', order: 'b', props: dimensions(34, 26) });
    tx.create({ id: 'absolute', type: 'rect', parentId: 'frame', order: 'c', props: dimensions(14, 10),
      layout: { x: { anchor: 'end' }, y: { anchor: 'end' } } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [180, 50] });
  });
  return engine;
}

test('projects one ordered layout for effective bounds, hit testing, ports and late measurements', () => {
  const engine = seed();
  const plugin = createStack();
  const original = engine.document;
  const fallbackGuard = engine.captureTransform('card');
  expect(engine.scene.elements.frame.layoutPluginUnavailable).toBe(true);
  expect(engine.scene.elements.card.worldBounds).toEqual([8, 8, 40, 20]);
  engine.registerLayoutPlugin(plugin);
  expect(engine.document).toBe(original);
  expect(engine.scene.elements.frame.layoutPluginUnavailable).toBeUndefined();
  const [input] = plugin.layout.mock.calls[0];
  expect(Object.isFrozen(input) && Object.isFrozen(input.items) && Object.isFrozen(input.options)).toBe(true);
  expect(input.items.map(({ id }) => id)).toEqual(['card', 'next']);
  expect(engine.scene.elements.card.worldBounds).toEqual([24, 12, 40, 20]);
  expect(engine.scene.elements.next.worldBounds).toEqual([24, 39, 34, 26]);
  expect(engine.scene.elements.frame.bounds).toEqual([0, 0, 130, 77]);
  expect(engine.scene.elements.absolute.worldBounds).toEqual([116, 67, 14, 10]);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([64, 22]);
  expect(hitTest(engine.scene, [30, 45])).toBe('next');
  expect(engine.commitTransform({ originId: 'old-layout', sequence: 1, guard: fallbackGuard, delta: [8, 0] }).status).toBe('rejected');
  expect(engine.applyMeasurements(engine.scene.stamp, { card: [60, 42] })).toBe(true);
  expect(engine.document).toBe(original);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toEqual([84, 33]);
  expect(engine.scene.elements.next.worldBounds).toEqual([24, 61, 34, 26]);
  engine.transaction('Reorder and reposition', (tx) => tx.reparent('next', 'frame', '0'));
  expect(engine.scene.elements.card.worldBounds).toEqual([24, 45, 60, 42]);
});

test('keeps plugin authorship through version mismatch, unloading, JSON reload and undoable baking', () => {
  const engine = seed({ ...rule, drag: 'fixed' });
  const source = engine.save();
  const plugin = createStack();
  engine.registerLayoutPlugin({ ...plugin, version: 2 });
  expect(engine.scene.elements.frame.layoutPluginUnavailable).toBe(true);
  expect(plugin.layout).not.toHaveBeenCalled();
  expect(() => engine.transaction('Bake fallback', (tx) => tx.applyLayout('frame'))).toThrow(/install the layout plugin/i);
  engine.unregisterLayoutPlugin(rule.key);
  engine.registerLayoutPlugin(plugin);
  const before = engine.scene.elements.card.worldBounds;
  expect(engine.scene.elements.card.layoutDragDisabled).toBe(true);
  engine.unregisterLayoutPlugin(rule.key);
  engine.replaceDocument(source);
  expect(engine.save()).toBe(source);
  expect(engine.scene.elements.frame.layoutPluginUnavailable).toBe(true);
  engine.registerLayoutPlugin(plugin);
  expect(engine.scene.elements.card.worldBounds).toEqual(before);
  engine.transaction('Apply masonry', (tx) => tx.applyLayout('frame'));
  expect(engine.scene.elements.card.worldBounds).toEqual(before);
  expect(engine.document.elements.frame.layout).toBeUndefined();
  engine.undo();
  expect(engine.document.elements.frame.layout.flow.key).toBe(rule.key);
  expect(engine.scene.elements.card.worldBounds).toEqual(before);
});

test('rejects failing schemas and geometry atomically, leaving the old registry and document usable', () => {
  const engine = seed();
  const fallback = engine.scene;
  const author = engine.document;
  const plugin = createStack();
  expect(() => engine.registerLayoutPlugin({ ...plugin, schema: () => false })).toThrow(/failed the schema/i);
  expect(() => engine.registerLayoutPlugin({ ...plugin, layout: () => { throw Error('probe'); } })).toThrow(/failed while computing/i);
  expect(() => engine.registerLayoutPlugin({ ...plugin, layout: () => ({ size: [130, 30], positions: [[0, 0]] }) }))
    .toThrow(/one position per child/i);
  expect(engine.scene).toBe(fallback);
  expect(engine.document).toBe(author);
  engine.registerLayoutPlugin(plugin);
  const active = engine.scene;
  expect(() => engine.transaction('Invalid layout options', (tx) => {
    tx.setLayout('frame', { flow: { ...rule, options: { gap: 'bad' } } });
  })).toThrow(/failed the schema/i);
  expect(engine.scene).toBe(active);
  expect(engine.document).toBe(author);
});

test('bounds authored options and limits plugin children before invoking third-party code', () => {
  const engine = seed();
  expect(() => engine.transaction('Oversized layout options', (tx) => {
    tx.setLayout('frame', { flow: { ...rule, options: 'x'.repeat(LAYOUT_PLUGIN_LIMITS.optionCharacters) } });
  })).toThrow(/options are too large/i);
  engine.transaction('Create over-budget layout', (tx) => {
    for (let index = 0; index < LAYOUT_PLUGIN_LIMITS.items; index += 1) {
      tx.create({ id: `item-${index}`, type: 'rect', parentId: 'frame', props: dimensions(1, 1) });
    }
  });
  const plugin = createStack();
  const fallback = engine.scene;
  expect(() => engine.registerLayoutPlugin(plugin)).toThrow(/too many children/i);
  expect(plugin.layout).not.toHaveBeenCalled();
  expect(engine.scene).toBe(fallback);
});
