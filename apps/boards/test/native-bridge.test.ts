import { afterEach, describe, expect, it, vi } from 'vitest';

const { requireOptionalNativeModuleMock } = vi.hoisted(() => ({
  requireOptionalNativeModuleMock: vi.fn(),
}));

vi.mock('expo', () => ({
  requireOptionalNativeModule: requireOptionalNativeModuleMock,
}));

async function loadFreshBridge() {
  vi.resetModules();
  return import('../modules/canvas-native-bridge/index');
}

describe('canvas-native-bridge payload parsers and safe JS fallbacks', () => {
  afterEach(() => {
    requireOptionalNativeModuleMock.mockReset();
  });

  it('validates and normalizes PDF, shortcut, modifier, and drop payloads', async () => {
    const bridge = await loadFreshBridge();

    expect(
      bridge.parseRenderedPdfPage({
        base64Png: '  iVBORw0KGgo= ',
        width: 559.6,
        height: 792.2,
        pageCount: 4,
      }),
    ).toEqual({
      base64Png: 'iVBORw0KGgo=',
      width: 560,
      height: 792,
      pageCount: 4,
    });
    expect(bridge.parseRenderedPdfPage({ base64Png: '', width: 100, height: 100, pageCount: 1 })).toBeNull();
    expect(bridge.parseRenderedPdfPage({ base64Png: 'abc', width: 0, height: 100, pageCount: 1 })).toBeNull();
    expect(bridge.parseRenderedPdfPage({ base64Png: 'abc', width: 100, height: 100, pageCount: 1.5 })).toBeNull();

    expect(
      bridge.parseNativeKeyShortcutEvent({ key: 'g', shift: 1, alt: 0, meta: true, ctrl: false }),
    ).toEqual({ key: 'g', shift: true, alt: false, meta: true, ctrl: false });
    expect(bridge.parseNativeKeyShortcutEvent({ key: '' })).toBeNull();

    expect(
      bridge.parseNativeModifiersEvent({ shift: true, alt: false, meta: 1, space: 0 }),
    ).toEqual({ shift: true, alt: false, meta: true, space: false });

    expect(
      bridge.parseNativeExternalDropEvent({
        x: 120,
        y: 240,
        uris: ['file:///tmp/a.png', '', 42],
        text: 'https://canvexa.dev',
      }),
    ).toEqual({
      x: 120,
      y: 240,
      uris: ['file:///tmp/a.png'],
      text: 'https://canvexa.dev',
    });
    expect(bridge.parseNativeExternalDropEvent({ x: 10, y: 20, uris: [] })).toBeNull();
    expect(bridge.parseNativeExternalDropEvent({ x: Number.NaN, y: 20, uris: ['file:///a'] })).toBeNull();
  });

  it('gracefully falls back to null and no-op unsubscribes when native module is absent or throws', async () => {
    requireOptionalNativeModuleMock.mockReturnValue(null);
    const absent = await loadFreshBridge();

    expect(await absent.renderPdfPageAsync('file:///doc.pdf', 0, 560)).toBeNull();
    const unsubKey = absent.subscribeNativeKeyShortcuts(() => {});
    const unsubMod = absent.subscribeNativeModifiers(() => {});
    const unsubDrop = absent.subscribeExternalDrop(() => {});
    expect(() => {
      unsubKey();
      unsubMod();
      unsubDrop();
    }).not.toThrow();

    requireOptionalNativeModuleMock.mockImplementation(() => {
      throw new Error('Native runtime unavailable');
    });
    const throwing = await loadFreshBridge();
    expect(await throwing.renderPdfPageAsync('file:///doc.pdf', 0, 560)).toBeNull();
    expect(() => throwing.subscribeExternalDrop(() => {})()).not.toThrow();
  });

  it('invokes native renderPdfPageAsync with clamped width and forwards typed native events', async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const removeSpy = vi.fn();
    const renderSpy = vi.fn(async () => ({
      base64Png: 'ZmFrZS1wZGYtcG5n',
      width: 560,
      height: 725,
      pageCount: 3,
    }));

    requireOptionalNativeModuleMock.mockReturnValue({
      renderPdfPageAsync: renderSpy,
      addListener: (eventName: string, fn: (payload: unknown) => void) => {
        listeners.set(eventName, fn);
        return { remove: removeSpy };
      },
    });

    const bridge = await loadFreshBridge();

    // Clamps maxWidth and rejects invalid pageIndex / empty URI
    expect(await bridge.renderPdfPageAsync('   ', 0, 560)).toBeNull();
    expect(await bridge.renderPdfPageAsync('file:///a.pdf', -1, 560)).toBeNull();
    const rendered = await bridge.renderPdfPageAsync('file:///a.pdf', 0, 9999);
    expect(renderSpy).toHaveBeenCalledWith('file:///a.pdf', 0, 2400);
    expect(rendered).toEqual({
      base64Png: 'ZmFrZS1wZGYtcG5n',
      width: 560,
      height: 725,
      pageCount: 3,
    });

    const shortcuts: unknown[] = [];
    const modifiers: unknown[] = [];
    const drops: unknown[] = [];

    const offKey = bridge.subscribeNativeKeyShortcuts((e) => shortcuts.push(e));
    const offMod = bridge.subscribeNativeModifiers((e) => modifiers.push(e));
    const offDrop = bridge.subscribeExternalDrop((e) => drops.push(e));

    listeners.get('onKeyShortcut')?.({ key: 'l', shift: false, alt: false, meta: true, ctrl: false });
    listeners.get('onKeyShortcut')?.({ key: '' }); // malformed -> ignored
    listeners.get('onModifiersChanged')?.({ shift: true, alt: true, meta: false, space: true });
    listeners.get('onExternalDrop')?.({ x: 300, y: 150, uris: ['file:///tmp/drop.pdf'] });
    listeners.get('onExternalDrop')?.({ x: 300, y: 150, uris: [] }); // empty -> ignored

    expect(shortcuts).toEqual([{ key: 'l', shift: false, alt: false, meta: true, ctrl: false }]);
    expect(modifiers).toEqual([{ shift: true, alt: true, meta: false, space: true }]);
    expect(drops).toEqual([{ x: 300, y: 150, uris: ['file:///tmp/drop.pdf'] }]);

    offKey();
    offMod();
    offDrop();
    expect(removeSpy).toHaveBeenCalledTimes(3);
  });

  it('triggers native tactile haptics when available and no-ops safely when unavailable', async () => {
    requireOptionalNativeModuleMock.mockReturnValue(null);
    const absent = await loadFreshBridge();
    expect(() => absent.triggerNativeHaptic('selection')).not.toThrow();

    const hapticSpy = vi.fn();
    requireOptionalNativeModuleMock.mockReturnValue({ triggerHaptic: hapticSpy });
    const present = await loadFreshBridge();
    present.triggerNativeHaptic('selection');
    present.triggerNativeHaptic('light');
    present.triggerNativeHaptic('medium');
    expect(hapticSpy.mock.calls).toEqual([['selection'], ['light'], ['medium']]);

    requireOptionalNativeModuleMock.mockReturnValue({
      triggerHaptic: () => {
        throw new Error('haptics unsupported');
      },
    });
    const throwing = await loadFreshBridge();
    expect(() => throwing.triggerNativeHaptic('light')).not.toThrow();
  });
});
