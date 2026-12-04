import { afterEach, describe, expect, it, vi } from 'vitest';

const { mockSendAccessibilityEvent, mockFindNodeHandle } = vi.hoisted(() => ({
  mockSendAccessibilityEvent: vi.fn(),
  mockFindNodeHandle: vi.fn((target: { tag?: number } | null) => target?.tag ?? null),
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { sendAccessibilityEvent: mockSendAccessibilityEvent },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  findNodeHandle: mockFindNodeHandle,
  Modal: 'Modal',
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  SafeAreaView: 'SafeAreaView',
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
}));

import { CanvasEngine, projectCanvasSemantics } from '@canvexa/core';
import {
  getCanvasAccessibilityFocusBridge,
  requestSemanticFocus,
  setCanvasAccessibilityFocusBridge,
  type CanvasAccessibilityFocusBridge,
  type CanvasSemanticFocusEvent,
} from '../src/canvas-semantic-focus.ts';
import {
  ANDROID_KEYCODES,
  getCanvasSemanticKeyboardView,
  IOS_HID_USAGES,
  mapHardwareKeyToCanvasCommand,
  setCanvasSemanticKeyboardView,
  type CanvasKeyboardReceiverComponent,
} from '../src/canvas-semantic-keyboard.tsx';
import {
  createSemanticOwnerController,
  projectEffectiveCanvasSemantics,
} from '../src/canvas-semantics.tsx';

function createSemanticEngine() {
  const engine = new CanvasEngine('semantics-bridge-test');
  engine.transaction('Seed elements', (tx) => {
    tx.create({ id: 'first', type: 'rect', order: 'a' });
    tx.create({ id: 'second', type: 'rect', order: 'b' });
    tx.create({ id: 'third', type: 'rect', order: 'c' });
  });
  return engine;
}

afterEach(() => {
  mockSendAccessibilityEvent.mockReset();
  setCanvasAccessibilityFocusBridge(null);
  setCanvasSemanticKeyboardView(null);
});

describe('accessibility and semantics bridge', () => {
  it('enforces single semantic owner handoff: suppresses Skia node during ACTIVE in-place edit and restores focus cleanly on exit', () => {
    const engine = createSemanticEngine();
    const controller = createSemanticOwnerController();

    const initial = projectEffectiveCanvasSemantics(engine.scene, engine.document.elements, { ownerController: controller });
    expect(initial.map((n) => n.elementId)).toEqual(['first', 'second', 'third']);

    const target = initial[1];
    controller.setCursor({ key: target.key, documentGeneration: target.documentGeneration, index: 1 });

    // Enter ACTIVE in-place Native editing -> suppress duplicate Skia semantic node for 'second'
    controller.enterInPlaceEditing({
      elementId: target.elementId,
      elementGeneration: target.elementGeneration,
      documentGeneration: target.documentGeneration,
    });

    expect(controller.getSnapshot()).toMatchObject({
      owner: 'native-inplace',
      activeEditingElementId: 'second',
      suppressedElementIds: ['second'],
    });
    expect(controller.isElementSuppressed('second')).toBe(true);
    expect(controller.isElementSuppressed('first')).toBe(false);

    const duringInPlace = projectEffectiveCanvasSemantics(engine.scene, engine.document.elements, { ownerController: controller });
    expect(duringInPlace.map((n) => n.elementId)).toEqual(['first', 'third']);

    // Direct suppressedElementId filter also enforces single semantic owner without a controller
    const directFiltered = projectEffectiveCanvasSemantics(engine.scene, engine.document.elements, { suppressedElementId: 'second' });
    expect(directFiltered.map((n) => n.elementId)).toEqual(['first', 'third']);

    // Exit editing while element still exists -> exact identity restoration
    const restoredExact = controller.exitEditing(projectCanvasSemantics(engine.scene, engine.document.elements));
    expect(restoredExact.reason).toBe('exact');
    expect(restoredExact.restoredNode?.elementId).toBe('second');
    expect(controller.getSnapshot().owner).toBe('canvas');
    expect(controller.isElementSuppressed('second')).toBe(false);

    // Enter editing again, then delete the element before exit -> never reuses revoked identity
    controller.enterInPlaceEditing({
      elementId: target.elementId,
      elementGeneration: target.elementGeneration,
      documentGeneration: target.documentGeneration,
    });
    engine.transaction('Delete edited element', (tx) => tx.remove('second'));
    const restoredDeleted = controller.exitEditing(projectCanvasSemantics(engine.scene, engine.document.elements));
    expect(restoredDeleted.reason).toBe('fallback');
    expect(restoredDeleted.restoredNode?.elementId).toBe('third');

    // Rebuilding the same ID produces a new elementGeneration; stale identity is never reused
    const firstNode = projectCanvasSemantics(engine.scene, engine.document.elements)[0];
    controller.enterInPlaceEditing(firstNode);
    engine.transaction('Rebuild first', (tx) => {
      tx.remove('first');
      tx.create({ id: 'first', type: 'rect', order: 'a' });
    });
    const rebuiltExit = controller.exitEditing(projectCanvasSemantics(engine.scene, engine.document.elements));
    expect(rebuiltExit.reason).toBe('fallback');
    expect(rebuiltExit.restoredNode?.key).not.toBe(firstNode.key);

    // Document generation change resets focus cleanly to the beginning of the new document
    const thirdNode = projectCanvasSemantics(engine.scene, engine.document.elements)[1];
    controller.enterScreenEditing(thirdNode);
    engine.replaceDocument(engine.save());
    const restoredNewDoc = controller.exitEditing(projectCanvasSemantics(engine.scene, engine.document.elements));
    expect(restoredNewDoc.reason).toBe('fallback');
    expect(restoredNewDoc.snapshot.cursor?.index).toBe(0);
    expect(restoredNewDoc.snapshot.cursor?.documentGeneration).toBe(engine.scene.stamp.documentGeneration);

    // Empty canvas exit
    controller.enterInPlaceEditing(restoredNewDoc.restoredNode!);
    expect(controller.exitEditing([])).toMatchObject({ restoredNode: null, reason: 'empty', snapshot: { cursor: null } });
  });

  it('maps Android, iOS, and standard hardware keyboard navigation bindings with modifier & repeat guards', () => {
    // Android KeyEvent keyCodes
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.DPAD_UP })).toBe('previous');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.DPAD_DOWN })).toBe('next');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.MOVE_HOME })).toBe('first');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.MOVE_END })).toBe('last');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.ENTER })).toBe('select');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.NUMPAD_ENTER })).toBe('select');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.E })).toBe('edit');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.R })).toBe('related-first');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.R, shiftKey: true })).toBe('related-last');
    expect(mapHardwareKeyToCanvasCommand({ keyCode: ANDROID_KEYCODES.ESCAPE })).toBe('close');

    // iOS UIKeyboardHIDUsage codes & UIKeyInput strings
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.UP_ARROW })).toBe('previous');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.DOWN_ARROW })).toBe('next');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.HOME })).toBe('first');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.END })).toBe('last');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.RETURN_OR_ENTER })).toBe('select');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.KEYPAD_ENTER })).toBe('select');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.E })).toBe('edit');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.R })).toBe('related-first');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.R, shiftKey: true })).toBe('related-last');
    expect(mapHardwareKeyToCanvasCommand({ hidUsage: IOS_HID_USAGES.ESCAPE })).toBe('close');
    expect(mapHardwareKeyToCanvasCommand({ key: 'UIKeyInputUpArrow' })).toBe('previous');
    expect(mapHardwareKeyToCanvasCommand({ key: 'UIKeyInputEscape' })).toBe('close');

    // Standard key names + modifier & repeat guards
    expect(mapHardwareKeyToCanvasCommand({ key: 'ArrowUp', repeat: true })).toBe('previous');
    expect(mapHardwareKeyToCanvasCommand({ key: 'ArrowDown', repeat: true })).toBe('next');
    expect(mapHardwareKeyToCanvasCommand({ key: 'Enter', repeat: true })).toBeNull();
    expect(mapHardwareKeyToCanvasCommand({ key: 'e', repeat: true })).toBeNull();
    expect(mapHardwareKeyToCanvasCommand({ key: 'R', shiftKey: true })).toBe('related-last');
    expect(mapHardwareKeyToCanvasCommand({ key: 'e', shiftKey: true })).toBeNull();
    expect(mapHardwareKeyToCanvasCommand({ key: 'r', ctrlKey: true })).toBeNull();
    expect(mapHardwareKeyToCanvasCommand({ key: 'r', metaKey: true })).toBeNull();
    expect(mapHardwareKeyToCanvasCommand({ key: 'r', altKey: true })).toBeNull();
  });

  it('requests semantic focus cleanly across standard RN fallback and injected Android native bridge with retry & cancel', async () => {
    const events: CanvasSemanticFocusEvent[] = [];
    const frames: Array<() => void> = [];
    const scheduleFrame = (cb: () => void) => { frames.push(cb); return frames.length; };
    const cancelFrame = () => {};

    // 1) Standard RN (iOS / no bridge)
    const target = { tag: 42 } as unknown as Parameters<typeof requestSemanticFocus>[0] extends () => infer R ? NonNullable<R> : never;
    requestSemanticFocus(() => target, 'card-1', {
      platformOS: 'ios',
      scheduleFrame,
      cancelFrame,
      onEvent: (e) => events.push(e),
    });
    expect(frames).toHaveLength(1);
    frames.shift()!();
    expect(mockSendAccessibilityEvent).toHaveBeenCalledWith(target, 'focus');
    expect(events).toEqual([{ event: 'focus-requested', target: 'card-1' }]);

    // 2) Android native bridge retries unready -> focused within focusWindowMs
    let currentTime = 0;
    let attempts = 0;
    const bridge: CanvasAccessibilityFocusBridge = {
      focus: vi.fn(async () => {
        attempts += 1;
        return attempts < 3 ? 'unready' : 'focused';
      }),
    };
    const androidEvents: string[] = [];
    requestSemanticFocus(() => target, 'card-2', {
      platformOS: 'android',
      bridge,
      now: () => currentTime,
      scheduleFrame,
      cancelFrame,
      onEvent: (e) => androidEvents.push(e.event),
    });

    for (let i = 0; i < 3; i += 1) {
      currentTime += 100;
      frames.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(attempts).toBe(3);
    expect(androidEvents).toEqual(['focus-confirmed']);

    // 3) Cancellation stops retries and ignores late focus resolution
    let resolveLate: ((value: 'focused') => void) | null = null;
    const slowBridge: CanvasAccessibilityFocusBridge = {
      focus: () => new Promise((resolve) => { resolveLate = resolve; }),
    };
    const cancelledEvents: string[] = [];
    const cancel = requestSemanticFocus(() => target, 'card-3', {
      platformOS: 'android',
      bridge: slowBridge,
      scheduleFrame,
      cancelFrame,
      onEvent: (e) => cancelledEvents.push(e.event),
    });
    frames.shift()!();
    cancel();
    resolveLate?.('focused');
    await Promise.resolve();
    expect(cancelledEvents).toEqual([]);

    // 4) Global bridge registration helpers
    setCanvasAccessibilityFocusBridge(bridge);
    expect(getCanvasAccessibilityFocusBridge()).toBe(bridge);
    setCanvasAccessibilityFocusBridge(null);
    expect(getCanvasAccessibilityFocusBridge()).toBeNull();

    const dummyView = (() => null) as unknown as CanvasKeyboardReceiverComponent;
    setCanvasSemanticKeyboardView(dummyView);
    expect(getCanvasSemanticKeyboardView()).toBe(dummyView);
    setCanvasSemanticKeyboardView(null);
    expect(getCanvasSemanticKeyboardView()).toBeNull();
  });
});
