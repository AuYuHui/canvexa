import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { cardLabelCommand, cardLabelHoldRoute, cardLabelHoldTool, cardLabelRoute, cardLabelTool } from '@canvexa/example-card/label-tool';
import { expect, test } from 'vitest';

function makeFixture() {
  const engine = new CanvasEngine('extension');
  engine.register(exampleCard);
  engine.registerCommand(cardLabelCommand);
  engine.registerInputRoute(cardLabelRoute);
  engine.registerTool(cardLabelTool);
  engine.transaction('Seed', (tx) => tx.create({ id: 'card', type: exampleCard.type, props: { label: 'Card', allowOutput: true } }));
  engine.replaceDocument(engine.save());
  return engine;
}

const label = (engine) => engine.document.elements.card.props.label;
const args = (engine) => ({ elementId: 'card', elementGeneration: engine.scene.elements.card.elementGeneration });
const envelope = (engine, sequence = 1) => ({ originId: 'taps', sequence, base: engine.scene.stamp, extensionRevision: engine.extensionRevision });
const tap = (engine, tool, sequence = 1, point = [40, 24]) => ({ ...envelope(engine, sequence), ...args(engine), tool, point });

test('tap and direct dispatch share one transaction path and redelivery cannot add history', () => {
  const engine = makeFixture();
  const tool = engine.selectTool(cardLabelTool.key);
  const request = tap(engine, tool);
  const applied = engine.dispatchToolTap(request);
  expect(applied).toMatchObject({ status: 'accepted', commandId: 'taps:1', commit: { label: 'Mark card label' } });
  expect(label(engine)).toBe('Marked Card');
  expect(engine.dispatchToolTap(request)).toBe(applied);
  expect(engine.document.documentRevision).toBe(2);
  expect(engine.acknowledgeExtensionCommand(applied)).toBe(true);
  expect(() => engine.dispatchToolTap(request)).toThrow('already acknowledged');
  const direct = engine.dispatchCommand({ ...envelope(engine, 2), key: cardLabelCommand.key, args: args(engine) });
  expect(direct).toMatchObject({ status: 'accepted', commit: { label: 'Mark card label' } });
  expect(label(engine)).toBe('Card');
  engine.undo();
  expect(label(engine)).toBe('Marked Card');
  engine.undo();
  expect(label(engine)).toBe('Card');
  expect(engine.canUndo).toBe(false);
});

test('a registered long press shares the dispatcher and refuses a tap on the same route', () => {
  const engine = makeFixture();
  engine.registerInputRoute(cardLabelHoldRoute);
  engine.registerTool(cardLabelHoldTool);
  const tool = engine.selectTool(cardLabelHoldTool.key);
  expect(tool.gesture).toBe('long-press');
  expect(engine.dispatchToolTap(tap(engine, tool))).toMatchObject({ status: 'rejected', reason: 'GESTURE_ROUTE_MISMATCH' });
  const request = { ...tap(engine, tool, 2), gesture: 'long-press' };
  const receipt = engine.dispatchToolGesture(request);
  expect(receipt).toMatchObject({ status: 'accepted', commit: { label: 'Mark card label' } });
  expect(engine.dispatchToolGesture(request)).toBe(receipt);
  expect(label(engine)).toBe('Marked Card');
  expect(engine.document.documentRevision).toBe(2);
});

test('an unloaded tool cannot be replayed into a new route or a replacement document', () => {
  const engine = makeFixture();
  const stale = tap(engine, engine.selectTool(cardLabelTool.key));
  const oldToolbar = { ...envelope(engine), originId: 'old-toolbar', key: cardLabelCommand.key, args: args(engine) };
  expect(() => engine.unregisterCommand(cardLabelCommand.key)).toThrow('referenced');
  expect(() => engine.unregisterInputRoute(cardLabelRoute.key)).toThrow('referenced');
  engine.unregisterTool(cardLabelTool.key);
  expect(engine.activeTool).toBeNull();
  engine.unregisterInputRoute(cardLabelRoute.key);
  engine.unregisterCommand(cardLabelCommand.key);
  engine.registerCommand(cardLabelCommand);
  engine.registerInputRoute(cardLabelRoute);
  engine.registerTool(cardLabelTool);
  expect(engine.selectTool(cardLabelTool.key).epoch).toBeGreaterThan(stale.tool.epoch);
  const late = engine.dispatchToolTap(stale);
  expect(late).toMatchObject({ status: 'rejected', reason: 'STALE_TOOL_ROUTE' });
  expect(engine.dispatchCommand(oldToolbar)).toMatchObject({ status: 'rejected', reason: 'STALE_EXTENSION_REGISTRY' });
  expect(engine.document.documentRevision).toBe(1);
  engine.replaceDocument(engine.save());
  expect(engine.activeTool).toBeNull();
  expect(() => engine.dispatchToolTap(stale)).toThrow('another document generation');
  expect(label(engine)).toBe('Card');
});

test('outside points, stale scene stamps and missing route dependencies are rejected', () => {
  const engine = makeFixture();
  const tool = engine.selectTool(cardLabelTool.key);
  expect(engine.dispatchToolTap(tap(engine, tool, 1, [500, 500])))
    .toMatchObject({ status: 'rejected', reason: 'UNAVAILABLE_TOOL_TARGET' });
  const stale = tap(engine, tool, 2);
  engine.transaction('Change card', (tx) => tx.setProps('card', { label: 'New', allowOutput: true }));
  expect(engine.dispatchToolTap(stale)).toMatchObject({ status: 'rejected', reason: 'STALE_EXTENSION_SCENE' });
  expect(label(engine)).toBe('New');
  expect(() => engine.registerTool({ key: 'invalid.tool', routeKey: 'missing' })).toThrow('unavailable input route');
  expect(() => engine.registerInputRoute({ ...cardLabelRoute, key: 'invalid.route', commandKey: 'missing' }))
    .toThrow('registered command');
});

test('a failed extension rolls back writes already made to its transaction', () => {
  const engine = makeFixture();
  engine.registerCommand({
    key: 'example.card.fail',
    label: 'Fail while marking',
    schema: () => true,
    execute(tx) {
      tx.setProps('card', { label: 'Uncommitted', allowOutput: true });
      throw new Error('Fixture failure');
    },
  });
  const before = engine.scene;
  const receipt = engine.dispatchCommand({ ...envelope(engine), key: 'example.card.fail', args: null });
  expect(receipt).toMatchObject({ status: 'rejected', reason: 'EXTENSION_COMMAND_FAILED' });
  expect(engine.scene).toBe(before);
  expect(label(engine)).toBe('Card');
  expect(engine.canUndo).toBe(false);
});
