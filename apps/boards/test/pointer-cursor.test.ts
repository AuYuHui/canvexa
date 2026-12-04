import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockRequireOptionalNativeModule = vi.fn();

vi.mock('expo', () => ({
  requireOptionalNativeModule: mockRequireOptionalNativeModule,
}));

describe('canvas-pointer-cursor native wrapper', () => {
  beforeEach(() => {
    vi.resetModules();
    mockRequireOptionalNativeModule.mockReset();
  });

  test('forwards distinct cursor kinds, deduplicates repeats, and resets to default', async () => {
    const setCursor = vi.fn();
    mockRequireOptionalNativeModule.mockReturnValue({ setCursor });

    const { setCanvasPointerCursor, resetCanvasPointerCursor } = await import(
      '../modules/canvas-pointer-cursor/index'
    );

    // Initial state is already 'default', so setting 'default' or resetting is deduplicated.
    setCanvasPointerCursor('default');
    resetCanvasPointerCursor();
    expect(setCursor).not.toHaveBeenCalled();

    setCanvasPointerCursor('nwse-resize');
    setCanvasPointerCursor('nwse-resize');
    setCanvasPointerCursor('rotate');
    setCanvasPointerCursor('rotate');
    setCanvasPointerCursor('grabbing');
    resetCanvasPointerCursor();
    resetCanvasPointerCursor();

    expect(mockRequireOptionalNativeModule).toHaveBeenCalledTimes(1);
    expect(mockRequireOptionalNativeModule).toHaveBeenCalledWith('CanvasPointerCursor');
    expect(setCursor.mock.calls).toEqual([
      ['nwse-resize'],
      ['rotate'],
      ['grabbing'],
      ['default'],
    ]);
  });

  test('normalizes empty strings to default and swallows native bridge errors safely', async () => {
    const setCursor = vi.fn(() => {
      throw new Error('window detached');
    });
    mockRequireOptionalNativeModule.mockReturnValue({ setCursor });

    const { setCanvasPointerCursor } = await import('../modules/canvas-pointer-cursor/index');

    expect(() => setCanvasPointerCursor('crosshair')).not.toThrow();
    expect(() => setCanvasPointerCursor('')).not.toThrow();
    expect(setCursor.mock.calls).toEqual([['crosshair'], ['default']]);
  });

  test('gracefully no-ops when native module is absent or lookup throws', async () => {
    mockRequireOptionalNativeModule.mockReturnValue(null);
    const modNull = await import('../modules/canvas-pointer-cursor/index');
    expect(() => modNull.setCanvasPointerCursor('ew-resize')).not.toThrow();
    expect(() => modNull.resetCanvasPointerCursor()).not.toThrow();

    vi.resetModules();
    mockRequireOptionalNativeModule.mockImplementation(() => {
      throw new Error('unsupported runtime');
    });
    const modThrow = await import('../modules/canvas-pointer-cursor/index');
    expect(() => modThrow.setCanvasPointerCursor('eraser')).not.toThrow();
    expect(() => modThrow.resetCanvasPointerCursor()).not.toThrow();
  });
});
