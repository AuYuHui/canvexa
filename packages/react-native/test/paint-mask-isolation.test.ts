import { describe, expect, it, vi } from 'vitest';
import { CanvasEngine } from '../../core/src/engine.ts';
import type { BlendMode as CoreBlendMode, ExportSnapshot } from '../../core/src/types.ts';

const tracker = vi.hoisted(() => ({
  paints: { created: 0, disposed: 0 },
  colorFilters: { created: 0, disposed: 0 },
  imageFilters: { created: 0, disposed: 0 },
  paths: { created: 0, disposed: 0 },
  builders: { created: 0, disposed: 0 },
  pictures: { created: 0, disposed: 0 },
  recorders: { created: 0, disposed: 0 },
  reset() {
    this.paints = { created: 0, disposed: 0 };
    this.colorFilters = { created: 0, disposed: 0 };
    this.imageFilters = { created: 0, disposed: 0 };
    this.paths = { created: 0, disposed: 0 };
    this.builders = { created: 0, disposed: 0 };
    this.pictures = { created: 0, disposed: 0 };
    this.recorders = { created: 0, disposed: 0 };
  },
}));

const SKIA_BLEND_MODE = vi.hoisted(() => ({
  SrcOver: 3,
  DstIn: 6,
  Screen: 14,
  Overlay: 15,
  Darken: 16,
  Lighten: 17,
  ColorDodge: 18,
  ColorBurn: 19,
  HardLight: 20,
  SoftLight: 21,
  Difference: 22,
  Exclusion: 23,
  Multiply: 24,
}));

function makeTrackedPaint() {
  tracker.paints.created += 1;
  let disposed = false;
  const state: {
    alphaf: number;
    blendMode: number;
    color?: string;
    colorFilter?: unknown;
    imageFilter?: unknown;
  } = { alphaf: 1, blendMode: SKIA_BLEND_MODE.SrcOver };
  return {
    state,
    setAntiAlias: () => {},
    setColor: (c: string) => { state.color = c; },
    setStyle: () => {},
    setStrokeCap: () => {},
    setStrokeJoin: () => {},
    setStrokeWidth: () => {},
    setStrokeMiter: () => {},
    setAlphaf: (a: number) => { state.alphaf = a; },
    setBlendMode: (b: number) => { state.blendMode = b; },
    setColorFilter: (cf: unknown) => { state.colorFilter = cf; },
    setImageFilter: (imf: unknown) => { state.imageFilter = imf; },
    setShader: () => {},
    copy: () => makeTrackedPaint(),
    dispose: () => {
      if (disposed) throw new Error('Double paint dispose');
      disposed = true;
      tracker.paints.disposed += 1;
    },
  };
}

vi.mock('react-native', () => ({
  PixelRatio: { get: () => 2 },
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: () => {},
}));

vi.mock('react-native-skia', () => ({
  BlendMode: SKIA_BLEND_MODE,
  ClipOp: { Intersect: 1, Difference: 2 },
  FillType: { Winding: 0, EvenOdd: 1 },
  FilterMode: { Nearest: 0 },
  ImageFormat: { PNG: 4, JPEG: 3, WEBP: 6 },
  MipmapMode: { None: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  TileMode: { Clamp: 0, Decal: 3 },
  FontSlant: { Upright: 0, Italic: 1 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
  Skia: {
    Color: (hex: string) => hex,
    XYWHRect: (x: number, y: number, w: number, h: number) => [x, y, w, h],
    Point: (x: number, y: number) => [x, y],
    Paint: () => makeTrackedPaint(),
    ColorFilter: {
      MakeMatrix: (matrix: readonly number[]) => {
        tracker.colorFilters.created += 1;
        let disposed = false;
        return {
          kind: 'color-matrix',
          matrix,
          dispose: () => {
            if (disposed) throw new Error('Double colorFilter dispose');
            disposed = true;
            tracker.colorFilters.disposed += 1;
          },
        };
      },
    },
    ImageFilter: {
      MakeBlur: (sx: number, sy: number) => {
        tracker.imageFilters.created += 1;
        let disposed = false;
        return {
          kind: 'blur',
          sx,
          sy,
          dispose: () => {
            if (disposed) throw new Error('Double imageFilter dispose');
            disposed = true;
            tracker.imageFilters.disposed += 1;
          },
        };
      },
      MakeDropShadow: (dx: number, dy: number, sx: number, sy: number) => {
        tracker.imageFilters.created += 1;
        let disposed = false;
        return {
          kind: 'shadow',
          dx,
          dy,
          sx,
          sy,
          dispose: () => {
            if (disposed) throw new Error('Double imageFilter dispose');
            disposed = true;
            tracker.imageFilters.disposed += 1;
          },
        };
      },
      MakeColorFilter: (cf: unknown) => {
        tracker.imageFilters.created += 1;
        let disposed = false;
        return {
          kind: 'color-filter',
          cf,
          dispose: () => {
            if (disposed) throw new Error('Double imageFilter dispose');
            disposed = true;
            tracker.imageFilters.disposed += 1;
          },
        };
      },
    },
    PathBuilder: {
      Make: () => {
        tracker.builders.created += 1;
        let builderDisposed = false;
        return {
          setFillType: () => {},
          moveTo: () => {},
          lineTo: () => {},
          quadTo: () => {},
          cubicTo: () => {},
          close: () => {},
          transform: () => {},
          detach: () => {
            tracker.paths.created += 1;
            let pathDisposed = false;
            return {
              kind: 'path',
              dispose: () => {
                if (pathDisposed) throw new Error('Double path dispose');
                pathDisposed = true;
                tracker.paths.disposed += 1;
              },
            };
          },
          dispose: () => {
            if (builderDisposed) throw new Error('Double builder dispose');
            builderDisposed = true;
            tracker.builders.disposed += 1;
          },
        };
      },
    },
    PictureRecorder: () => {
      tracker.recorders.created += 1;
      let recorderDisposed = false;
      const recordedOps: string[] = [];
      const recCanvas = {
        translate: () => {},
        clipRect: () => {},
        clipPath: () => {},
        save: () => {},
        saveLayer: () => {},
        restore: () => {},
        drawRect: () => recordedOps.push('rect'),
        drawLine: () => recordedOps.push('line'),
        drawPath: () => recordedOps.push('path'),
        drawPicture: () => recordedOps.push('picture'),
        concat: () => {},
      };
      return {
        beginRecording: () => recCanvas,
        finishRecordingAsPicture: () => {
          tracker.pictures.created += 1;
          let picDisposed = false;
          return {
            kind: 'picture',
            ops: recordedOps,
            dispose: () => {
              if (picDisposed) throw new Error('Double picture dispose');
              picDisposed = true;
              tracker.pictures.disposed += 1;
            },
          };
        },
        dispose: () => {
          if (recorderDisposed) throw new Error('Double recorder dispose');
          recorderDisposed = true;
          tracker.recorders.disposed += 1;
        },
      };
    },
  },
}));

import {
  applyBitmapMask,
  createSdkPaints,
  luminanceToAlphaMatrix,
  toSkiaBlendMode,
  type PreparedPaintNode,
} from '../src/sdk-scene-paint.js';
import { disposeCanvasScene, prepareCanvasScene } from '../src/sdk-scene-prepare.js';
import { drawSdkScene } from '../src/sdk-scene-draw.js';
import { collectExportAssets, prepareExportScene } from '../src/sdk-export.js';
import { imageKey } from '../src/sdk-image-cache.js';
import type { SdkRenderFrame } from '../src/sdk-scene-types.js';

interface RecordedOp {
  readonly op: string;
  readonly blendMode?: number;
  readonly alphaf?: number;
  readonly colorFilter?: unknown;
  readonly imageFilter?: unknown;
  readonly bounds?: unknown;
  readonly matrix?: readonly number[];
  readonly imageId?: string;
}

function createMockCanvas() {
  const ops: RecordedOp[] = [];
  let depth = 0;
  return {
    ops,
    get depth() { return depth; },
    canvas: {
      save: () => { depth += 1; ops.push({ op: 'save' }); },
      saveLayer: (paint?: { state?: { blendMode?: number; alphaf?: number; imageFilter?: unknown } }, bounds?: unknown) => {
        depth += 1;
        ops.push({
          op: 'saveLayer',
          blendMode: paint?.state?.blendMode,
          alphaf: paint?.state?.alphaf,
          imageFilter: paint?.state?.imageFilter,
          bounds,
        });
      },
      restore: () => { depth -= 1; ops.push({ op: 'restore' }); },
      concat: (matrix: readonly number[]) => { ops.push({ op: 'concat', matrix }); },
      translate: (x?: number, y?: number) => {
        ops.push({ op: 'translate', ...(x !== undefined && y !== undefined ? { matrix: [1, 0, x, 0, 1, y, 0, 0, 1] } : {}) });
      },
      clipPath: () => { ops.push({ op: 'clipPath' }); },
      clipRect: (bounds: unknown) => { ops.push({ op: 'clipRect', bounds }); },
      drawPicture: () => { ops.push({ op: 'drawPicture' }); },
      drawRect: () => { ops.push({ op: 'drawRect' }); },
      drawLine: () => { ops.push({ op: 'drawLine' }); },
      drawCircle: () => { ops.push({ op: 'drawCircle' }); },
      drawPath: () => { ops.push({ op: 'drawPath' }); },
      drawImageRect: (img: { id?: string }, _src: unknown, dst: unknown, paint?: { state?: { colorFilter?: unknown; blendMode?: number } }) => {
        ops.push({
          op: 'drawImageRect',
          imageId: img?.id,
          bounds: dst,
          colorFilter: paint?.state?.colorFilter,
          blendMode: paint?.state?.blendMode,
        });
      },
    },
  };
}

function makeMockImage(id: string, width = 100, height = 80) {
  return { id, width: () => width, height: () => height, dispose: () => {} };
}

function makeRenderFrame(scene: ReturnType<typeof prepareCanvasScene>, images: Record<string, unknown> = {}): SdkRenderFrame {
  return {
    scene,
    moved: scene.nodes.map(() => false),
    movedIndices: [],
    delta: [0, 0],
    dragActive: false,
    selectedConnection: null,
    reconnect: null,
    zoom: 1,
    revision: 1,
    imageAtlas: {
      revision: 1,
      images: images as never,
      thumbnails: {},
      pending: 0,
      failed: 0,
      residentBytes: 0,
      peakInFlight: 0,
      elapsedMs: 0,
      maxDecodeMs: 0,
    },
  };
}

describe('Skia V3 P1 Paint: BlendMode mapping, bitmap masks, group isolation & export parity', () => {
  it('maps all 12 standard blend modes accurately to Skia BlendMode enums', () => {
    const expected: ReadonlyArray<readonly [CoreBlendMode, number]> = [
      ['normal', SKIA_BLEND_MODE.SrcOver],
      ['multiply', SKIA_BLEND_MODE.Multiply],
      ['screen', SKIA_BLEND_MODE.Screen],
      ['overlay', SKIA_BLEND_MODE.Overlay],
      ['darken', SKIA_BLEND_MODE.Darken],
      ['lighten', SKIA_BLEND_MODE.Lighten],
      ['color-dodge', SKIA_BLEND_MODE.ColorDodge],
      ['color-burn', SKIA_BLEND_MODE.ColorBurn],
      ['hard-light', SKIA_BLEND_MODE.HardLight],
      ['soft-light', SKIA_BLEND_MODE.SoftLight],
      ['difference', SKIA_BLEND_MODE.Difference],
      ['exclusion', SKIA_BLEND_MODE.Exclusion],
    ];
    for (const [mode, skiaMode] of expected) {
      expect(toSkiaBlendMode(mode)).toBe(skiaMode);
    }
    expect(toSkiaBlendMode(undefined)).toBe(SKIA_BLEND_MODE.SrcOver);
  });

  it('renders alpha & luminance bitmap masks via saveLayer + DstIn, handles missing assets cleanly, and leaks 0 Skia objects', () => {
    tracker.reset();
    const mock = createMockCanvas();
    const maskImg = makeMockImage('mask-alpha', 64, 64);

    // 1. Alpha bitmap mask
    const alphaApplied = applyBitmapMask(
      mock.canvas as never,
      { key: 'k-alpha', bootstrap: maskImg as never, mode: 'alpha', bounds: [0, 0, 100, 80] },
      undefined,
    );
    expect(alphaApplied).toBe(true);
    expect(mock.depth).toBe(0);
    const dstInLayer = mock.ops.find((o) => o.op === 'saveLayer' && o.blendMode === SKIA_BLEND_MODE.DstIn);
    expect(dstInLayer).toBeDefined();
    const maskDraw = mock.ops.find((o) => o.op === 'drawImageRect' && o.imageId === 'mask-alpha');
    expect(maskDraw).toBeDefined();
    expect(maskDraw?.colorFilter).toBeUndefined();
    expect(tracker.paints.created).toBe(tracker.paints.disposed);
    expect(tracker.colorFilters.created).toBe(0);

    // 2. Luminance bitmap mask attaches luminance-to-alpha ColorFilter and disposes it
    mock.ops.length = 0;
    const lumaImg = makeMockImage('mask-luma', 64, 64);
    const lumaApplied = applyBitmapMask(
      mock.canvas as never,
      { key: 'k-luma', bootstrap: null, mode: 'luminance', bounds: [5, 5, 90, 70] },
      {
        revision: 1,
        images: { 'k-luma': lumaImg as never },
        thumbnails: {},
        pending: 0,
        failed: 0,
        residentBytes: 0,
        peakInFlight: 0,
        elapsedMs: 0,
        maxDecodeMs: 0,
      },
    );
    expect(lumaApplied).toBe(true);
    expect(mock.depth).toBe(0);
    const lumaDraw = mock.ops.find((o) => o.op === 'drawImageRect' && o.imageId === 'mask-luma');
    expect(lumaDraw?.colorFilter).toMatchObject({ kind: 'color-matrix', matrix: luminanceToAlphaMatrix });
    expect(tracker.paints.created).toBe(tracker.paints.disposed);
    expect(tracker.colorFilters.created).toBe(1);
    expect(tracker.colorFilters.disposed).toBe(1);

    // 3. Pending / missing bitmap mask degrades gracefully without DstIn wipe or leaks
    mock.ops.length = 0;
    const missingApplied = applyBitmapMask(
      mock.canvas as never,
      { key: 'k-missing', bootstrap: null, mode: 'alpha', bounds: [0, 0, 50, 50] },
      undefined,
    );
    expect(missingApplied).toBe(false);
    expect(mock.ops).toHaveLength(0);
    expect(tracker.paints.created).toBe(tracker.paints.disposed);
  });

  it('renders cross-element group isolation, expanded blend, container bitmap mask, and imageFill+effects with floating origin and 0 leaks', () => {
    tracker.reset();
    const engine = new CanvasEngine('isolation-draw');
    engine.transaction('Build isolated group scene', (tx) => {
      tx.putAsset({ id: 'photo', contentId: 'photo-c', uri: 'file:///photo.jpg', version: 1 });
      tx.putAsset({ id: 'grp-mask', contentId: 'gm-c', uri: 'file:///grp-mask.png', version: 1 });
      tx.putAsset({ id: 'card-mask', contentId: 'cm-c', uri: 'file:///card-mask.png', version: 1 });
      tx.create({
        id: 'iso-group',
        type: 'group',
        transform: { matrix: [1, 0, 0, 1, 999_000, -999_000] },
        props: {
          isolation: 'isolate',
          blend: 'overlay',
          opacity: 0.6,
          mask: { kind: 'bitmap', assetId: 'grp-mask', mode: 'alpha', bounds: [0, 0, 200, 150] },
        },
      });
      tx.create({
        id: 'child-1',
        type: 'rect',
        parentId: 'iso-group',
        transform: { matrix: [1, 0, 0, 1, 20, 15] },
        props: {
          width: 100,
          height: 80,
          fill: '#4488ff',
          effects: { blend: 'color-dodge' },
        },
      });
      tx.create({
        id: 'child-2',
        type: 'rect',
        parentId: 'iso-group',
        transform: { matrix: [1, 0, 0, 1, 50, 30] },
        props: {
          width: 120,
          height: 90,
          imageFill: { assetId: 'photo', fit: 'cover' },
          mask: { kind: 'bitmap', assetId: 'card-mask', mode: 'luminance', bounds: [0, 0, 120, 90] },
          effects: { blur: 3, filter: 'invert', blend: 'exclusion' },
        },
      });
    });

    const scene = prepareCanvasScene(engine);
    const groupNode = scene.nodes[0] as PreparedPaintNode;
    const child1 = scene.nodes[1] as PreparedPaintNode;
    const child2 = scene.nodes[2] as PreparedPaintNode;

    expect(groupNode.containerLayer?.isolated).toBe(true);
    expect(groupNode.containerLayer?.blend).toBe('overlay');
    expect(groupNode.containerLayer?.opacity).toBe(0.6);
    expect(groupNode.containerLayer?.bitmapMask?.mode).toBe('alpha');
    // Children inside isolated group have layerOpacity=1 (no double alpha!).
    expect(child1.layerOpacity).toBe(1);
    expect(child2.layerOpacity).toBe(1);
    expect(child2.shapeBitmapMask?.mode).toBe('luminance');
    expect(child2.shapeEffects?.blur).toBe(3);

    const photoKey = imageKey(engine.scene.stamp, engine.document.assets.photo);
    const grpMaskKey = imageKey(engine.scene.stamp, engine.document.assets['grp-mask']);
    const cardMaskKey = imageKey(engine.scene.stamp, engine.document.assets['card-mask']);

    const paints = createSdkPaints({
      Paint: () => makeTrackedPaint(),
      Color: (c: string) => c,
    } as never);
    const mock = createMockCanvas();

    drawSdkScene(
      mock.canvas as never,
      makeRenderFrame(scene, {
        [photoKey]: makeMockImage('photo-img', 200, 150),
        [grpMaskKey]: makeMockImage('grp-mask-img', 200, 150),
        [cardMaskKey]: makeMockImage('card-mask-img', 120, 90),
      }),
      false,
      paints,
      [999_000, -999_000],
    );

    // Strictly balanced save/saveLayer/restore depth!
    expect(mock.depth).toBe(0);
    // Group isolation layer uses Overlay + 0.6 opacity.
    expect(mock.ops.some((o) => o.op === 'saveLayer' && o.blendMode === SKIA_BLEND_MODE.Overlay && o.alphaf === 0.6)).toBe(true);
    // Child-1 uses ColorDodge at full layerOpacity (1.0).
    expect(mock.ops.some((o) => o.op === 'saveLayer' && o.blendMode === SKIA_BLEND_MODE.ColorDodge && o.alphaf === 1)).toBe(true);
    // Child-2 uses Exclusion + imageFilter blur/colorFilter + luminance DstIn mask.
    expect(mock.ops.some((o) => o.op === 'saveLayer' && o.blendMode === SKIA_BLEND_MODE.Exclusion)).toBe(true);
    expect(mock.ops.some((o) => o.op === 'drawImageRect' && o.imageId === 'card-mask-img')).toBe(true);
    // Container bitmap mask applied before closing group layer.
    expect(mock.ops.some((o) => o.op === 'drawImageRect' && o.imageId === 'grp-mask-img')).toBe(true);
    // Floating origin relocated child-1 transform to small coordinates [20, 15] instead of ±1,000,000.
    expect(mock.ops.some((o) => (o.op === 'translate' || o.op === 'concat') && o.matrix?.[2] === 20 && o.matrix?.[5] === 15)).toBe(true);

    // Dispose scene & shared paints -> ZERO leaked Skia objects!
    for (const paint of Object.values(paints)) paint.dispose();
    disposeCanvasScene(scene);

    expect(tracker.paints.disposed).toBe(tracker.paints.created);
    expect(tracker.colorFilters.disposed).toBe(tracker.colorFilters.created);
    expect(tracker.imageFilters.disposed).toBe(tracker.imageFilters.created);
    expect(tracker.paths.disposed).toBe(tracker.paths.created);
    expect(tracker.builders.disposed).toBe(tracker.builders.created);
    expect(tracker.pictures.disposed).toBe(tracker.pictures.created);
    expect(tracker.recorders.disposed).toBe(tracker.recorders.created);
  });

  it('maintains viewport/export parity for isolation ancestors and bitmap mask assets in sdk-export', () => {
    tracker.reset();
    const engine = new CanvasEngine('export-parity');
    engine.transaction('Build export scene', (tx) => {
      tx.putAsset({ id: 'grp-mask', contentId: 'gm', uri: 'file:///gm.png', version: 1 });
      tx.putAsset({ id: 'el-mask', contentId: 'em', uri: 'file:///em.png', version: 1 });
      tx.create({
        id: 'iso-frame',
        type: 'frame',
        props: {
          width: 240,
          height: 160,
          fill: '#112233',
          isolation: 'isolate',
          blend: 'soft-light',
          mask: { kind: 'bitmap', assetId: 'grp-mask', mode: 'alpha', bounds: [0, 0, 240, 160] },
        },
      });
      tx.create({
        id: 'leaf',
        type: 'rect',
        parentId: 'iso-frame',
        props: {
          width: 100,
          height: 80,
          fill: '#ff9900',
          mask: { kind: 'bitmap', assetId: 'el-mask', mode: 'luminance', bounds: [0, 0, 100, 80] },
          effects: { blend: 'difference' },
        },
      });
    });

    // Export ONLY the leaf element: export pipeline must preserve its isolated ancestor and discover both mask assets!
    const snapshot = {
      stamp: engine.scene.stamp,
      document: engine.document,
      scene: engine.scene,
      elementIds: ['leaf'],
      clipIds: [],
      assets: [],
      width: 240,
      height: 160,
      region: [0, 0, 240, 160],
      scale: 1,
      format: 'png',
      jpegQuality: 92,
      webpQuality: 90,
      assetPolicy: 'placeholder',
      assetWaitMs: 1000,
    } as unknown as ExportSnapshot;

    const exportAssets = collectExportAssets(snapshot);
    expect(exportAssets.map((a) => a.id).sort()).toEqual(['el-mask', 'grp-mask']);

    const exportScene = prepareExportScene(snapshot, () => null);
    expect(exportScene.nodes.map((n) => n.id)).toEqual(['iso-frame', 'leaf']);
    const frameNode = exportScene.nodes[0] as PreparedPaintNode;
    const leafNode = exportScene.nodes[1] as PreparedPaintNode;
    expect(frameNode.containerLayer?.isolated).toBe(true);
    expect(frameNode.containerLayer?.blend).toBe('soft-light');
    expect(frameNode.containerLayer?.bitmapMask?.mode).toBe('alpha');
    expect(leafNode.blend).toBe('difference');
    expect(leafNode.shapeBitmapMask?.mode).toBe('luminance');

    disposeCanvasScene(exportScene);
    expect(tracker.pictures.disposed).toBe(tracker.pictures.created);
    expect(tracker.paths.disposed).toBe(tracker.paths.created);
    expect(tracker.paints.disposed).toBe(tracker.paints.created);
  });
});
