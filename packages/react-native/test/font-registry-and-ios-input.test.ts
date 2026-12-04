import { beforeEach, describe, expect, it, vi } from 'vitest';

const skiaMocks = vi.hoisted(() => {
  const registeredFonts: Array<{ providerId: number; typeface: unknown; family: string }> = [];
  const disposedProviders: number[] = [];
  const disposedTypefaces: string[] = [];
  const pushedStyles: Array<Record<string, unknown>> = [];
  const addedTexts: string[] = [];
  let disposedBuilders = 0;
  let nextProviderId = 0;
  let nextDecodedId = 0;

  return {
    registeredFonts,
    disposedProviders,
    disposedTypefaces,
    pushedStyles,
    addedTexts,
    get disposedBuilders() { return disposedBuilders; },
    markBuilderDisposed: () => { disposedBuilders += 1; },
    reset() {
      registeredFonts.length = 0;
      disposedProviders.length = 0;
      disposedTypefaces.length = 0;
      pushedStyles.length = 0;
      addedTexts.length = 0;
      disposedBuilders = 0;
      nextProviderId = 0;
      nextDecodedId = 0;
    },
    nextProviderId: () => ++nextProviderId,
    nextDecodedId: () => ++nextDecodedId,
  };
});

vi.mock('@canvexa/core', async () => vi.importActual('../../core/src/index.ts'));

vi.mock('react-native-skia', () => ({
  ClipOp: { Intersect: 1 },
  FontSlant: { Upright: 0, Italic: 1 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
  Skia: {
    Color: (hex: string) => `color:${hex}`,
    XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, w, h }),
    Data: {
      fromBytes: (bytes: Uint8Array) => ({
        bytes,
        dispose: vi.fn(),
      }),
    },
    Typeface: {
      MakeFromData: (data: { bytes: Uint8Array }) => {
        if (data.bytes[0] === 0) return null;
        const id = `decoded-${skiaMocks.nextDecodedId()}`;
        return {
          id,
          dispose: vi.fn(() => { skiaMocks.disposedTypefaces.push(id); }),
        };
      },
    },
    TypefaceFontProvider: {
      Make: () => {
        const providerId = skiaMocks.nextProviderId();
        return {
          providerId,
          registerFont: vi.fn((typeface: unknown, family: string) => {
            skiaMocks.registeredFonts.push({ providerId, typeface, family });
          }),
          dispose: vi.fn(() => {
            skiaMocks.disposedProviders.push(providerId);
          }),
        };
      },
    },
    ParagraphBuilder: {
      Make: (_style: unknown, fonts?: unknown) => ({
        fonts,
        pushStyle(style: Record<string, unknown>) {
          skiaMocks.pushedStyles.push(style);
          return this;
        },
        addText(text: string) {
          skiaMocks.addedTexts.push(text);
          return this;
        },
        pop() { return this; },
        reset: vi.fn(),
        dispose: vi.fn(() => { skiaMocks.markBuilderDisposed(); }),
        build: () => ({
          layout: vi.fn(),
          paint: vi.fn(),
          getLineMetrics: () => [{ baseline: 14, descent: 4 }],
          getRectsForRange: () => [],
          getGlyphPositionAtCoordinate: () => 0,
          dispose: vi.fn(),
        }),
      }),
    },
  },
}));

import { CanvasEngine, CanvasError } from '@canvexa/core';
import { CanvasFontRegistry, createCanvasFontRegistry } from '../src/font-registry.js';
import { CanvasResourceLedger } from '../src/resource-ledger.js';
import { paintCanvasParagraph } from '../src/sdk-paragraph.js';
import { clearCanvasTextSelectionFormat, formatCanvasTextSelection, type CanvasTextSelectionLayout } from '../src/sdk-text-selection.js';
import {
  advanceCanvasDragPinch,
  advanceCanvasHover,
  advanceCanvasTouch,
  createCanvasDragPinchState,
  normalizeCanvasPointer,
  normalizeCanvasPointerType,
  normalizeCanvasPressure,
  normalizeMouseButton,
  normalizeStylusTilt,
  type CanvasContact,
  type CanvasTouchPacket,
} from '../src/touch-session.js';

beforeEach(() => {
  skiaMocks.reset();
});

describe('CanvasFontRegistry & rich-text paragraph integration', () => {
  it('registers Latin/CJK/Emoji typefaces, tracks byte accounting in ledger, resolves fallbacks, and disposes cleanly', () => {
    const ledger = new CanvasResourceLedger();
    const registry = createCanvasFontRegistry({
      ledger,
      defaultFallbackChain: ['Inter', 'Noto Sans CJK', 'Noto Color Emoji'],
    });

    const latinBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const cjkBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const externalEmojiFace = {
      id: 'caller-owned-emoji',
      dispose: vi.fn(() => { skiaMocks.disposedTypefaces.push('caller-owned-emoji'); }),
    } as never;

    const latin = registry.registerTypeface('Inter', latinBytes, { script: 'latin', weight: 400 });
    const cjk = registry.registerTypeface('Noto Sans CJK', cjkBytes, { script: 'cjk' });
    const emoji = registry.registerTypeface('Noto Color Emoji', externalEmojiFace, { script: 'emoji', byteSize: 64 });

    expect(latin.owned).toBe(true);
    expect(emoji.owned).toBe(false);
    expect(registry.totalBytes).toBe(6 + 10 + 64);
    expect(ledger.buckets.preparedScene.totalBytes).toBe(80);

    // Fallback chains deduplicate and preserve requested -> named -> default -> script order
    registry.registerFontFallbackChain({ name: 'mono', families: ['JetBrains Mono', 'Inter'] });
    expect(registry.resolveFontFamilies(['Custom UI'], { fallbackChain: 'mono' })).toStrictEqual([
      'Custom UI', 'JetBrains Mono', 'Inter', 'Noto Sans CJK', 'Noto Color Emoji',
    ]);

    // Provider builds lazily and caches until mutated
    const p1 = registry.getFontProvider();
    expect(p1).toBeDefined();
    expect(registry.getFontProvider()).toBe(p1);
    expect(skiaMocks.registeredFonts.filter((r) => r.providerId === 1)).toHaveLength(3);

    // Unregistering CJK disposes owned CJK typeface and invalidates cached provider on rebuild
    expect(registry.unregisterTypeface('Noto Sans CJK', cjk.id)).toBe(true);
    expect(registry.totalBytes).toBe(70);
    expect(skiaMocks.disposedTypefaces).toContain('decoded-2');

    const p2 = registry.getFontProvider();
    expect(p2).not.toBe(p1);
    expect(skiaMocks.disposedProviders).toContain(1);

    const snapshot = registry.getSnapshot();
    expect(snapshot.familyCount).toBe(2);
    expect(snapshot.typefaceCount).toBe(2);
    expect(snapshot.totalBytes).toBe(70);

    // Disposing registry disposes owned Latin typeface + provider, NOT caller-owned emoji face, and zeroes ledger
    registry.dispose();
    expect(skiaMocks.disposedTypefaces).toContain('decoded-1');
    expect(skiaMocks.disposedTypefaces).not.toContain('caller-owned-emoji');
    expect(skiaMocks.disposedProviders).toContain(2);
    expect(registry.totalBytes).toBe(0);
    expect(registry.getFontProvider()).toBeUndefined();
    expect(ledger.buckets.preparedScene.live).toBe(0);
  });

  it('wires CanvasFontRegistry into paintCanvasParagraph and applies rich-text span styles accurately', () => {
    const registry = new CanvasFontRegistry({ defaultFallbackChain: ['Inter', 'Noto Sans CJK'] });
    registry.registerTypeface('Inter', new Uint8Array([1, 2, 3]), { script: 'latin' });
    registry.registerTypeface('Noto Sans CJK', new Uint8Array([1, 2, 3, 4]), { script: 'cjk' });

    const mockCanvas = {
      save: vi.fn(),
      restore: vi.fn(),
      clipRect: vi.fn(),
    } as never;

    paintCanvasParagraph(
      mockCanvas,
      {
        kind: 'text',
        at: [0, 0],
        text: 'Hello 中文',
        color: '#111111',
        size: 16,
        paragraph: { width: 200, height: 60, align: 'left', lineHeight: 24 },
        spans: [
          {
            start: 0,
            end: 5,
            style: { color: '#2563eb', size: 20, fontWeight: 700, fontSlant: 'italic', decoration: 'underline' },
          },
        ],
      },
      [0, 0, 200, 60],
      { fontRegistry: registry },
    );

    expect(skiaMocks.addedTexts).toStrictEqual(['Hello', ' 中文']);
    expect(skiaMocks.pushedStyles[0]).toMatchObject({
      color: 'color:#2563eb',
      fontSize: 20,
      fontFamilies: ['Inter', 'Noto Sans CJK'],
      fontStyle: { weight: 700, slant: 1 },
      decoration: 1,
      decorationColor: 'color:#2563eb',
    });
    expect(skiaMocks.pushedStyles[1]).toMatchObject({
      color: 'color:#111111',
      fontSize: 16,
      fontFamilies: ['Inter', 'Noto Sans CJK'],
    });
    expect(skiaMocks.disposedBuilders).toBe(1);
    registry.dispose();
  });

  it('bridges canvas text selection formatting through Engine Command Dispatcher and rejects stale layouts', () => {
    const engine = new CanvasEngine('selection-format');
    engine.add('text', {
      id: 'para',
      x: 10,
      y: 10,
      width: 220,
      height: 60,
      label: 'Format this range',
      paragraph: { align: 'left', lineHeight: 24 },
    });

    const layout: CanvasTextSelectionLayout = {
      stamp: engine.scene.stamp,
      elementId: 'para',
      elementGeneration: engine.scene.elements.para.elementGeneration,
      nodeIndex: 0,
      text: 'Format this range',
      bounds: [0, 0, 220, 60],
      lines: [],
    };

    const commit = formatCanvasTextSelection(engine, layout, { start: 7, end: 11 }, { bold: true, underline: true });
    expect(commit?.changed).toStrictEqual(['para']);
    expect(engine.scene.elements.para.draw[0]).toMatchObject({
      spans: [{ start: 7, end: 11, style: { fontWeight: 700, decoration: 'underline' } }],
    });

    // Old layout is now stale after the commit
    expect(() => clearCanvasTextSelectionFormat(engine, layout, { start: 7, end: 11 }))
      .toThrow(expect.objectContaining({ constructor: CanvasError, code: 'STALE_TEXT_SELECTION' }));

    // Fresh layout clears formatting cleanly
    const freshLayout: CanvasTextSelectionLayout = {
      ...layout,
      stamp: engine.scene.stamp,
      elementGeneration: engine.scene.elements.para.elementGeneration,
    };
    const cleared = clearCanvasTextSelectionFormat(engine, freshLayout, { start: 7, end: 11 });
    expect(cleared?.changed).toStrictEqual(['para']);
    expect(engine.scene.elements.para.draw[0].spans).toBeUndefined();
  });
});

describe('iOS input parity: 2nd-finger drag->pinch takeover, hover, mouse buttons, and Apple Pencil normalization', () => {
  const contact = (id: number, x: number, y = 0): CanvasContact => ({ id, x, y, absoluteX: x + 10, absoluteY: y + 20 });
  const packet = (
    kind: CanvasTouchPacket['kind'],
    allTouches: readonly CanvasContact[],
    changedTouches: readonly CanvasContact[] = allTouches,
    timestamp = 0,
  ): CanvasTouchPacket => ({ kind, allTouches, changedTouches, timestamp });

  it('handles 2nd-finger drag->pinch takeover deterministically on iOS (reversed contacts & incremental down) without ghost drags', () => {
    const f1Start = contact(1, 10, 10);
    const f1Moved = contact(1, 30, 10);
    const f2Down = contact(2, 90, 10);

    // 1. Start drag with finger 1
    let step = advanceCanvasDragPinch(createCanvasDragPinchState(), packet('down', [f1Start], [f1Start], 10));
    expect(step.state.mode).toBe('pending');
    expect(step.cancelDrag).toBe(false);

    step = advanceCanvasDragPinch(step.state, packet('move', [f1Moved], [f1Moved], 20));
    expect(step.state.mode).toBe('dragging');
    expect(step.state.lastDragDelta).toStrictEqual([20, 0]);

    // 2. 2nd finger lands mid-drag with iOS reversed contact ordering ([f2, f1])
    step = advanceCanvasDragPinch(step.state, packet('down', [f2Down, f1Moved], [f2Down], 30));
    expect(step.state.mode).toBe('pinch');
    expect(step.cancelDrag).toBe(true);
    expect(step.pinchTakeover).toBe(true);
    expect(step.effect).toStrictEqual({ kind: 'pinch-start', ids: [1, 2], interrupted: 'motion' });
    expect(step.state.pinchIds).toStrictEqual([1, 2]);

    // 3. Pinch spreads smoothly
    const f2Wide = contact(2, 150, 10);
    step = advanceCanvasDragPinch(step.state, packet('move', [f1Moved, f2Wide], [f2Wide], 40));
    expect(step.state.mode).toBe('pinch');
    expect(step.effect).toStrictEqual({ kind: 'pinch', previous: [60, 10], focus: [90, 10], ratio: 2 });

    // 4. Lift finger 2 -> enters draining; moving surviving finger 1 NEVER resurrects ghost drag or tap
    step = advanceCanvasDragPinch(step.state, packet('up', [f1Moved, f2Wide], [f2Wide], 50));
    expect(step.state.mode).toBe('draining');
    expect(step.effect).toStrictEqual({ kind: 'pinch-end' });

    step = advanceCanvasDragPinch(step.state, packet('move', [contact(1, 200, 10)], [contact(1, 200, 10)], 60));
    expect(step.state.mode).toBe('draining');
    expect(step.effect).toBeUndefined();

    step = advanceCanvasDragPinch(step.state, packet('up', [], [contact(1, 200, 10)], 70));
    expect(step.state.mode).toBe('idle');
    expect(step.effect).toBeUndefined();

    // 5. Incremental iOS 2nd-touch down packet (allTouches contains ONLY the new 2nd finger)
    let inc = advanceCanvasTouch(null, packet('down', [f1Start], [f1Start], 100));
    inc = advanceCanvasTouch(inc.session, packet('move', [f1Moved], [f1Moved], 110));
    inc = advanceCanvasTouch(inc.session, packet('down', [f2Down], [f2Down], 120));
    expect(inc.effect).toStrictEqual({ kind: 'pinch-start', ids: [1, 2], interrupted: 'motion' });
    expect(inc.session).toMatchObject({ owner: 'pinch', ids: [1, 2], focus: [60, 10], span: 60 });

    // 6. System cancel mid-drag emits cancelDrag=true and resets to idle
    let dragged = advanceCanvasDragPinch(null, packet('down', [f1Start], [f1Start], 200));
    dragged = advanceCanvasDragPinch(dragged.state, packet('move', [f1Moved], [f1Moved], 210));
    const cancelled = advanceCanvasDragPinch(dragged.state, packet('cancel', [], [f1Moved], 220));
    expect(cancelled.cancelDrag).toBe(true);
    expect(cancelled.state.mode).toBe('idle');
  });

  it('normalizes mouse buttons, Apple Pencil pressure/force, spherical/Cartesian tilt, and hover lifecycle', () => {
    // PointerType normalization (strings + RNGH enums)
    expect(normalizeCanvasPointerType('touch')).toBe('touch');
    expect(normalizeCanvasPointerType('stylus')).toBe('pen');
    expect(normalizeCanvasPointerType(1)).toBe('pen');
    expect(normalizeCanvasPointerType(2)).toBe('mouse');

    // Pressure from Android pressure or iOS UITouch force/maximumPossibleForce
    expect(normalizeCanvasPressure(0.65)).toBeCloseTo(0.65, 6);
    expect(normalizeCanvasPressure(undefined, 2.5, 5)).toBeCloseTo(0.5, 6);
    expect(normalizeCanvasPressure(undefined, 10, 6.666)).toBe(1);
    expect(normalizeCanvasPressure(undefined, undefined)).toBeNull();

    // Apple Pencil spherical altitude/azimuth <-> Cartesian tiltX/tiltY
    const tilted = normalizeStylusTilt({ altitudeAngle: Math.PI / 4, azimuthAngle: 0 });
    expect(tilted.tiltX).toBeCloseTo(45, 4);
    expect(tilted.tiltY).toBeCloseTo(0, 4);
    const roundTripped = normalizeStylusTilt({ tiltX: tilted.tiltX, tiltY: tilted.tiltY });
    expect(roundTripped.altitudeAngle).toBeCloseTo(Math.PI / 4, 4);
    expect(roundTripped.azimuthAngle).toBeCloseTo(0, 4);

    // Mouse buttons
    expect(normalizeMouseButton(2)).toStrictEqual({ buttons: 2, primaryButton: 'secondary' });
    expect(normalizeMouseButton(undefined, 0)).toStrictEqual({ buttons: 1, primaryButton: 'primary' });
    expect(normalizeMouseButton(undefined, 1)).toStrictEqual({ buttons: 4, primaryButton: 'auxiliary' });

    // Full DTO normalization for Apple Pencil
    const pencil = normalizeCanvasPointer({
      pointerId: 9,
      x: 120,
      y: 240,
      pointerType: 1,
      force: 3.2,
      maximumPossibleForce: 6.4,
      altitudeAngle: Math.PI / 3,
      azimuthAngle: Math.PI / 2,
      timestamp: 42,
    });
    expect(pencil).toMatchObject({
      id: 9,
      x: 120,
      y: 240,
      pointerType: 'pen',
      pressure: 0.5,
      timestamp: 42,
    });
    expect(pencil.tiltX).toBeCloseTo(0, 4);
    expect(pencil.tiltY).toBeCloseTo(30, 4);

    // Hover lifecycle: mouse & pen activate hover; touch ignored; down/leave/cancel clear hover
    const touchHover = advanceCanvasHover(null, { kind: 'move', pointer: { x: 10, y: 10, pointerType: 'touch' } });
    expect(touchHover.state.active).toBe(false);

    const mouseEnter = advanceCanvasHover(null, { kind: 'enter', pointer: { id: 1, x: 50, y: 60, pointerType: 'mouse' } });
    expect(mouseEnter.changed).toBe(true);
    expect(mouseEnter.state.active).toBe(true);
    expect(mouseEnter.state.pointer?.pointerType).toBe('mouse');

    const penHover = advanceCanvasHover(mouseEnter.state, {
      kind: 'move', pointer: { id: 2, x: 80, y: 90, pointerType: 'pen', altitudeAngle: Math.PI / 4, azimuthAngle: 0 },
    });
    expect(penHover.changed).toBe(true);
    expect(penHover.state.pointer?.pointerType).toBe('pen');

    const clearedByDown = advanceCanvasHover(penHover.state, { kind: 'down', pointer: { id: 2, x: 80, y: 90, pointerType: 'pen' } });
    expect(clearedByDown.changed).toBe(true);
    expect(clearedByDown.state).toStrictEqual({ active: false, pointer: null });
  });
});
