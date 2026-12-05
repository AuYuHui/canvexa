import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SkImage } from 'react-native-skia';
import type { WorkletRuntime } from 'react-native-worklets';

const { skiaHarness } = vi.hoisted(() => {
  const ColorType = {
    Unknown: 0,
    Alpha_8: 1,
    RGB_565: 2,
    ARGB_4444: 3,
    RGBA_8888: 4,
    RGB_888x: 5,
    BGRA_8888: 6,
    RGBA_1010102: 7,
    BGRA_1010102: 8,
    RGB_101010x: 9,
    BGR_101010x: 10,
    Gray_8: 11,
    RGBA_F16Norm: 12,
    RGBA_F16: 13,
    RGBA_F32: 14,
    BGRA_10101010_XR: 15,
    RGBA_10x6: 16,
  } as const;

  const FilterMode = { Nearest: 0, Linear: 1 } as const;
  const MipmapMode = { None: 0, Nearest: 1, Linear: 2 } as const;

  interface FakeResource {
    readonly kind: string;
    readonly id: string;
    disposed: boolean;
  }

  let nextId = 1;
  const resources: FakeResource[] = [];
  const surfaceCalls: Array<{ width: number; height: number; src: number[]; dst: number[]; mode: string }> = [];
  let nextSpec: {
    encodedW: number;
    encodedH: number;
    decodedW?: number;
    decodedH?: number;
    colorType?: number;
  } = { encodedW: 800, encodedH: 600, colorType: ColorType.RGBA_8888 };

  function track(kind: string): FakeResource {
    const res: FakeResource = { kind, id: `${kind}#${nextId++}`, disposed: false };
    resources.push(res);
    return res;
  }

  function makeImage(
    kind: string,
    width: number,
    height: number,
    colorType: number,
    onRasterize?: () => FakeImageHandle,
  ) {
    const res = track(kind);
    const handle = {
      __res: res,
      width: () => width,
      height: () => height,
      getImageInfo: () => ({ width, height, colorType, alphaType: 1 }),
      makeRasterImage: vi.fn(async () => (onRasterize ? onRasterize() : handle)),
      dispose: vi.fn(() => {
        res.disposed = true;
      }),
    };
    return handle;
  }

  type FakeImageHandle = ReturnType<typeof makeImage>;

  const Skia = {
    Data: {
      fromBase64: vi.fn(() => {
        const res = track('data');
        return { dispose: vi.fn(() => { res.disposed = true; }) };
      }),
      fromBytes: vi.fn(() => {
        const res = track('data');
        return { dispose: vi.fn(() => { res.disposed = true; }) };
      }),
    },
    Image: {
      MakeFromEncoded: vi.fn(() => {
        const spec = nextSpec;
        const ct = spec.colorType ?? ColorType.RGBA_8888;
        return makeImage('encoded', spec.encodedW, spec.encodedH, ct, () =>
          makeImage('decoded', spec.decodedW ?? spec.encodedW, spec.decodedH ?? spec.encodedH, ct),
        );
      }),
    },
    Surface: {
      MakeRaster: vi.fn((width: number, height: number) => {
        const res = track('surface');
        return {
          width: () => width,
          height: () => height,
          getCanvas: () => ({
            drawImageRectCubic: vi.fn((_img: unknown, src: number[], dst: number[]) => {
              surfaceCalls.push({ width, height, src, dst, mode: 'cubic' });
            }),
            drawImageRectOptions: vi.fn((_img: unknown, src: number[], dst: number[]) => {
              surfaceCalls.push({ width, height, src, dst, mode: 'options' });
            }),
          }),
          makeImageSnapshot: vi.fn(() => makeImage('snapshot', width, height, ColorType.RGBA_8888)),
          dispose: vi.fn(() => {
            res.disposed = true;
          }),
        };
      }),
    },
    XYWHRect: (x: number, y: number, w: number, h: number) => [x, y, w, h],
    Paint: () => {
      const res = track('paint');
      return { dispose: vi.fn(() => { res.disposed = true; }) };
    },
  };

  return {
    skiaHarness: {
      ColorType,
      FilterMode,
      MipmapMode,
      Skia,
      resources,
      surfaceCalls,
      setSpec(spec: typeof nextSpec) {
        nextSpec = spec;
      },
      reset() {
        nextId = 1;
        resources.length = 0;
        surfaceCalls.length = 0;
        nextSpec = { encodedW: 800, encodedH: 600, colorType: ColorType.RGBA_8888 };
        Skia.Data.fromBase64.mockClear();
        Skia.Data.fromBytes.mockClear();
        Skia.Image.MakeFromEncoded.mockClear();
        Skia.Surface.MakeRaster.mockClear();
      },
      undisposed(exclude?: Set<string>) {
        return resources.filter((r) => !r.disposed && !exclude?.has(r.id));
      },
    },
  };
});

vi.mock('react-native-skia', () => ({
  ColorType: skiaHarness.ColorType,
  FilterMode: skiaHarness.FilterMode,
  MipmapMode: skiaHarness.MipmapMode,
  Skia: skiaHarness.Skia,
}));

vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: (_rt: unknown, fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    void fn(...args);
  },
}));

import { decodeCanvasImage } from '../src/image-decode.js';

const fakeRuntime = {} as WorkletRuntime;

afterEach(() => {
  skiaHarness.reset();
});

describe('decodeCanvasImage high-resolution photo downsampling (re #196)', () => {
  it('takes the zero-copy fast path for standard images within the 4MP raster cap', async () => {
    skiaHarness.setSpec({ encodedW: 800, encodedH: 600 });
    const admitted: number[] = [];

    const loaded = await decodeCanvasImage(fakeRuntime, 'base64-payload', async (bytes, decode) => {
      admitted.push(bytes);
      return decode();
    });

    expect(loaded).not.toBeNull();
    expect(admitted).toEqual([800 * 600 * 4]);
    expect(loaded!.bytes).toBe(800 * 600 * 4);
    expect(loaded!.image.width()).toBe(800);
    expect(loaded!.image.height()).toBe(600);
    expect(skiaHarness.Skia.Surface.MakeRaster).not.toHaveBeenCalled();

    loaded!.discard();
    expect(skiaHarness.undisposed()).toEqual([]);
  });

  it('downsamples 12MP iOS camera photos (4032x3024) to <= 4MP via CPU MakeRaster with zero leaks', async () => {
    skiaHarness.setSpec({ encodedW: 4032, encodedH: 3024 });
    const admitted: number[] = [];

    const loaded = await decodeCanvasImage(fakeRuntime, new Uint8Array([1, 2, 3]), async (bytes, decode) => {
      admitted.push(bytes);
      return decode();
    });

    expect(loaded).not.toBeNull();
    const w = loaded!.image.width();
    const h = loaded!.image.height();
    expect(w).toBe(2364);
    expect(h).toBe(1773);
    expect(w * h).toBeLessThanOrEqual(4_194_304);
    expect(Math.abs(w / h - 4032 / 3024)).toBeLessThan(0.002);
    expect(admitted).toEqual([w * h * 4]);
    expect(loaded!.bytes).toBe(w * h * 4);
    expect(skiaHarness.surfaceCalls).toHaveLength(1);
    expect(skiaHarness.surfaceCalls[0]).toEqual({
      width: 2364,
      height: 1773,
      src: [0, 0, 4032, 3024],
      dst: [0, 0, 2364, 1773],
      mode: 'cubic',
    });

    // Encoded handle, temporary full-res decoded image, data, and raster surface must ALL be disposed.
    const returnedId = (loaded!.image as unknown as { __res: { id: string } }).__res.id;
    expect(skiaHarness.undisposed(new Set([returnedId]))).toEqual([]);

    loaded!.discard();
    expect(skiaHarness.undisposed()).toEqual([]);
  });

  it('downsamples 48MP photos (8064x6048) and preserves post-EXIF portrait orientation (3024x4032)', async () => {
    skiaHarness.setSpec({ encodedW: 8064, encodedH: 6048 });
    const pro48 = await decodeCanvasImage(fakeRuntime, '48mp', async (_bytes, decode) => decode());
    expect(pro48).not.toBeNull();
    expect(pro48!.image.width()).toBe(2364);
    expect(pro48!.image.height()).toBe(1773);
    pro48!.discard();
    expect(skiaHarness.undisposed()).toEqual([]);

    // Simulate EXIF orientation swap between encoded header (4032x3024) and decoded pixels (3024x4032).
    skiaHarness.reset();
    skiaHarness.setSpec({ encodedW: 4032, encodedH: 3024, decodedW: 3024, decodedH: 4032 });
    const portrait = await decodeCanvasImage(fakeRuntime, 'exif-portrait', async (_bytes, decode) => decode());
    expect(portrait).not.toBeNull();
    expect(portrait!.image.width()).toBe(1773);
    expect(portrait!.image.height()).toBe(2364);
    expect(skiaHarness.surfaceCalls[0].src).toEqual([0, 0, 3024, 4032]);
    expect(skiaHarness.surfaceCalls[0].dst).toEqual([0, 0, 1773, 2364]);
    portrait!.discard();
    expect(skiaHarness.undisposed()).toEqual([]);
  });

  it('clamps wide panoramas (> 4096px edge) and rejects > 64MP pixel bombs before admission', async () => {
    skiaHarness.setSpec({ encodedW: 8000, encodedH: 1000 });
    const pano = await decodeCanvasImage(fakeRuntime, 'pano', async (_bytes, decode) => decode());
    expect(pano).not.toBeNull();
    expect(pano!.image.width()).toBe(4096);
    expect(pano!.image.height()).toBe(512);
    pano!.discard();
    expect(skiaHarness.undisposed()).toEqual([]);

    skiaHarness.reset();
    skiaHarness.setSpec({ encodedW: 20000, encodedH: 20000 });
    const admitBomb = vi.fn(async (_bytes: number, decode: () => Promise<SkImage | null>) => decode() as never);
    const bomb = await decodeCanvasImage(fakeRuntime, 'bomb', admitBomb);
    expect(bomb).toBeNull();
    expect(admitBomb).not.toHaveBeenCalled();
    expect(skiaHarness.undisposed()).toEqual([]);
  });

  it('releases the deferred encoded handle cleanly when raster admission refuses', async () => {
    skiaHarness.setSpec({ encodedW: 4032, encodedH: 3024 });
    const refused = await decodeCanvasImage(fakeRuntime, 'refused', async () => null);
    expect(refused).toBeNull();
    expect(skiaHarness.undisposed()).toEqual([]);
  });
});
