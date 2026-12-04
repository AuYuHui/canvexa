import { CanvasExporter, type ExportSnapshot } from '@canvexa/core';
import { describe, expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({
  AccessibilityInfo: { sendAccessibilityEvent: () => {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  Modal: 'Modal',
  PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n) },
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  SafeAreaView: 'SafeAreaView',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  findNodeHandle: () => null,
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  useCompetingGestures: () => ({}),
  useManualGesture: () => ({}),
  usePanGesture: () => ({}),
  usePinchGesture: () => ({}),
  useSimultaneousGestures: () => ({}),
  useTapGesture: () => ({}),
}));

vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  useFrameCallback: () => {},
  useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: () => {} }),
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: (_rt: unknown, fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

const canvasOps = { saveLayers: 0, drawImageRects: 0, drawPictures: 0 };

vi.mock('react-native-skia', () => {
  const makePaint = (): Record<string, unknown> => ({
    setAntiAlias: () => {},
    setColor: () => {},
    setStyle: () => {},
    setStrokeWidth: () => {},
    setStrokeCap: () => {},
    setStrokeJoin: () => {},
    setStrokeMiter: () => {},
    setAlphaf: () => {},
    setBlendMode: () => {},
    setMaskFilter: () => {},
    setImageFilter: () => {},
    setColorFilter: () => {},
    setShader: () => {},
    setPathEffect: () => {},
    copy: () => makePaint(),
    dispose: () => {},
  });
  const makePath = () => ({
    moveTo: () => {},
    lineTo: () => {},
    quadTo: () => {},
    cubicTo: () => {},
    addOval: () => {},
    addRect: () => {},
    addRRect: () => {},
    close: () => {},
    setFillType: () => {},
    transform: () => {},
    copy: () => makePath(),
    dispose: () => {},
  });
  const makeCanvas = () => ({
    save: () => 1,
    saveLayer: () => { canvasOps.saveLayers += 1; return 1; },
    restore: () => {},
    restoreToCount: () => {},
    concat: () => {},
    translate: () => {},
    scale: () => {},
    clipRect: () => {},
    clipRRect: () => {},
    clipPath: () => {},
    clear: () => {},
    drawColor: () => {},
    drawRect: () => {},
    drawRRect: () => {},
    drawOval: () => {},
    drawPath: () => {},
    drawPicture: () => { canvasOps.drawPictures += 1; },
    drawImageRect: () => { canvasOps.drawImageRects += 1; },
  });
  return {
    BlendMode: {
      SrcOver: 3, DstIn: 6, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17,
      ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, Multiply: 24,
    },
    BlurStyle: { Normal: 0 },
    ClipOp: { Intersect: 1, Difference: 2 },
    ColorType: { Alpha_8: 1, RGBA_F32: 18 },
    FillType: { Winding: 0, EvenOdd: 1 },
    FilterMode: { Nearest: 0, Linear: 1 },
    FontSlant: { Upright: 0, Italic: 1 },
    ImageFormat: { PNG: 4, JPEG: 3, WEBP: 6 },
    MipmapMode: { None: 0, Linear: 1 },
    PaintStyle: { Fill: 0, Stroke: 1 },
    SkiaGraphiteView: 'SkiaGraphiteView',
    StrokeCap: { Butt: 0, Round: 1, Square: 2 },
    StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
    TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
    TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
    TextDirection: { RTL: 0, LTR: 1 },
    TileMode: { Clamp: 0, Decal: 3 },
    useGpu: () => ({ isAvailable: false, backend: '', error: null, lost: new Promise(() => {}), foreground: true }),
    Skia: {
      Color: (hex: string) => hex,
      Paint: makePaint,
      Path: { Make: makePath },
      PathBuilder: {
        Make: () => ({
          moveTo: () => {},
          lineTo: () => {},
          quadTo: () => {},
          cubicTo: () => {},
          addOval: () => {},
          addRect: () => {},
          addRRect: () => {},
          setFillType: () => {},
          transform: () => {},
          close: () => {},
          build: makePath,
          detach: makePath,
          dispose: () => {},
        }),
      },
      Point: (x: number, y: number) => ({ x, y }),
      ColorFilter: { MakeMatrix: () => ({ dispose: () => {} }) },
      ImageFilter: {
        MakeBlur: () => ({ dispose: () => {} }),
        MakeDropShadow: () => ({ dispose: () => {} }),
        MakeDropShadowOnly: () => ({ dispose: () => {} }),
      },
      MaskFilter: { MakeBlur: () => ({ dispose: () => {} }) },
      PathEffect: { MakeDash: () => ({ dispose: () => {} }) },
      Shader: {
        MakeLinearGradient: () => ({ dispose: () => {} }),
        MakeRadialGradient: () => ({ dispose: () => {} }),
      },
      PictureRecorder: () => ({
        beginRecording: makeCanvas,
        finishRecordingAsPicture: () => ({ dispose: () => {} }),
        dispose: () => {},
      }),
      Surface: {
        MakeOffscreen: () => ({
          getCanvas: makeCanvas,
          flush: () => {},
          makeImageSnapshot: () => ({
            encodeToBytes: () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
            dispose: () => {},
          }),
          dispose: () => {},
        }),
        MakeRaster: () => ({
          getCanvas: makeCanvas,
          flush: () => {},
          makeImageSnapshot: () => ({
            encodeToBytes: () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
            dispose: () => {},
          }),
          dispose: () => {},
        }),
      },
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
      RRectXY: (rect: unknown, rx: number, ry: number) => ({ rect, rx, ry }),
      Matrix: () => ({ translate: () => {}, scale: () => {}, concat: () => {} }),
    },
  };
});

vi.mock('expo-video', () => ({ VideoView: 'VideoView', useVideoPlayer: () => ({}) }));
vi.mock('expo-audio', () => ({ useAudioPlayer: () => ({}) }));

import { CanvasResourceLedger, createSkiaExportRenderer, prepareCanvasScene } from '@canvexa/react-native';
import {
  createP1PaintIsolationEngine,
  runLedgerRemountSoakProbe,
} from '../src/fixtures/stage4-probes';

describe('Stage 4 probes: P1 paint/mask/isolation parity & 20-cycle ledger soak', () => {
  test('P1 paint fixture prepares bitmap masks (alpha & luminance) and isolated containers with offscreen export parity', async () => {
    const engine = createP1PaintIsolationEngine();
    const fakeTileImage = { width: () => 64, height: () => 64, dispose: () => {} };
    const sdkScene = prepareCanvasScene(engine, {
      bootstrapImage: () => fakeTileImage as never,
    });

    const byId = new Map(sdkScene.nodes.map((node) => [node.id, node as unknown as {
      id: string;
      blend?: string;
      opacity: number;
      shapeBitmapMask?: { mode: string; key: string; bootstrap: unknown };
      shapeEffects?: { blend?: string; blur?: number };
      containerLayer?: {
        isolated: boolean;
        blend?: string;
        opacity: number;
        bitmapMask?: { mode: string; key: string };
        vectorMask?: { path: unknown };
      };
      isolationChain?: readonly number[];
    }]));

    // Alpha & luminance bitmap masks prepared on leaf shapes
    const alphaNode = byId.get('alpha-masked');
    expect(alphaNode?.shapeBitmapMask).toMatchObject({ mode: 'alpha', bootstrap: fakeTileImage });

    const lumaNode = byId.get('luma-masked-image');
    expect(lumaNode?.shapeBitmapMask).toMatchObject({ mode: 'luminance', bootstrap: fakeTileImage });
    expect(lumaNode?.shapeEffects).toMatchObject({ blend: 'overlay', blur: 2 });

    // Cross-element container isolation + blend + opacity + bitmap/vector masks
    const isolatedGroup = byId.get('isolated-group');
    expect(isolatedGroup?.containerLayer).toMatchObject({
      isolated: true,
      blend: 'multiply',
      bitmapMask: { mode: 'alpha' },
    });
    expect(isolatedGroup?.containerLayer?.opacity).toBeCloseTo(0.78, 4);
    expect(byId.get('group-child-a')?.isolationChain?.length).toBe(1);

    const isolatedFrame = byId.get('isolated-frame');
    expect(isolatedFrame?.containerLayer).toMatchObject({
      isolated: true,
      blend: 'hard-light',
    });
    expect(isolatedFrame?.containerLayer?.vectorMask).toBeDefined();

    // Offscreen Skia export renders both full document and partial selection inside isolated group cleanly.
    const exportLedger = new CanvasResourceLedger();
    const exportRenderer = createSkiaExportRenderer({
      pinImages: () => null,
      bootstrapImage: () => fakeTileImage as never,
      resourceLedger: exportLedger,
    });
    const exporter = new CanvasExporter(exportRenderer);

    canvasOps.saveLayers = 0;
    canvasOps.drawImageRects = 0;
    const fullSnapshot: ExportSnapshot = exporter.capture(engine, {
      target: { region: [0, 0, 600, 400] },
      format: 'png',
      scale: 1,
    });
    expect(fullSnapshot.assets.some((asset) => asset.id === 'tile')).toBe(true);
    const fullResult = await exporter.start(fullSnapshot).result;
    expect(fullResult.bytes.length).toBeGreaterThan(0);
    expect(canvasOps.saveLayers).toBeGreaterThanOrEqual(4); // isolated group + isolated frame + bitmap masks
    expect(canvasOps.drawImageRects).toBeGreaterThanOrEqual(3); // tile image + bitmap masks
    expect(exporter.activePinCount).toBe(0);
    exportLedger.assertZeroLeaks('full P1 export');

    // Partial selection inside isolated-group still exports cleanly and releases all pins.
    canvasOps.saveLayers = 0;
    const partialSnapshot = exporter.capture(engine, {
      target: { elementIds: ['group-child-a'] },
      format: 'png',
      scale: 1,
    });
    const partialResult = await exporter.start(partialSnapshot).result;
    expect(partialResult.bytes.length).toBeGreaterThan(0);
    expect(canvasOps.saveLayers).toBeGreaterThanOrEqual(1); // ancestor isolated-group layer preserved
    expect(exporter.activePinCount).toBe(0);
    exportLedger.assertZeroLeaks('partial P1 export');
  });

  test('20-cycle CanvasResourceLedger remount & scene-swap soak probe completes with zero leaks', async () => {
    const report = await runLedgerRemountSoakProbe(20);
    expect(report.passed).toBe(true);
    expect(report.error).toBeUndefined();
    expect(report.cycles).toBe(20);
    expect(report.live).toBe(0);
    expect(report.references).toBe(0);
    expect(report.totalBytes).toBe(0);
    expect(report.leakedHandles).toBe(0);
    expect(report.disposedHandles).toBeGreaterThanOrEqual(80);
    expect(report.peakLive).toBeGreaterThan(0);
  });
});
