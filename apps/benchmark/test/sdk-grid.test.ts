import { expect, test, vi } from 'vitest';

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
  scheduleOnRuntime: () => {},
}));

vi.mock('react-native-skia', () => ({
  BlendMode: { SrcOver: 3, DstIn: 6, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17, ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, Multiply: 24 },
  ClipOp: { Intersect: 1, Difference: 2 },
  ColorType: { Alpha_8: 1, RGBA_F32: 18 },
  FillType: { Winding: 0, EvenOdd: 1 },
  FilterMode: { Nearest: 0 },
  FontSlant: { Upright: 0, Italic: 1 },
  ImageFormat: { PNG: 4, JPEG: 3, WEBP: 6 },
  MipmapMode: { None: 0 },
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
    Paint: () => ({
      setAntiAlias: () => {},
      setColor: () => {},
      setStyle: () => {},
      setStrokeCap: () => {},
      setStrokeJoin: () => {},
      setStrokeWidth: () => {},
      setAlphaf: () => {},
      copy: () => ({ setAntiAlias: () => {}, setColor: () => {}, setAlphaf: () => {} }),
      dispose: () => {},
    }),
    XYWHRect: (x: number, y: number, w: number, h: number) => [x, y, w, h],
  },
}));

vi.mock('expo-video', () => ({ useVideoPlayer: () => null, VideoView: 'VideoView' }));
vi.mock('expo-audio', () => ({ useAudioPlayer: () => null, useAudioPlayerStatus: () => ({}) }));

import { GRID_DWELL_MS, gridLevel, projectGrid } from '../src/sdk-grid';

test('grid level keeps the world spacing through threshold reversals and changes after dwell', () => {
  const initial = gridLevel(null, 1, 0);
  expect(initial.worldSpacing).toBe(32);
  let pending = gridLevel(initial, 2.3, 100);
  expect(gridLevel(pending, 2.3, 100 + GRID_DWELL_MS - 1)).toBe(pending);
  pending = gridLevel(pending, 2.1, 180);
  expect(pending.pendingSince).toBeNull();
  pending = gridLevel(pending, 2.3, 200);
  const denser = gridLevel(pending, 2.3, 200 + GRID_DWELL_MS);
  expect(denser.worldSpacing).toBe(16);
  pending = gridLevel(denser, 1.4, 500);
  expect(gridLevel(pending, 1.4, 500 + GRID_DWELL_MS).worldSpacing).toBe(32);
});

test('grid projects a world-anchored phase at far coordinates and bounds drawing during zoom jumps', () => {
  const zoom = 32;
  const x = -999_999.25 * zoom;
  const y = 999_999.25 * zoom;
  const a = projectGrid({ x, y, zoom }, 1, 400, 300);
  expect(a).toStrictEqual({ step: 32, left: 24, top: 8 });
  expect(projectGrid({ x: x + 32, y: y - 32, zoom }, 1, 400, 300)).toStrictEqual(a);
  const jump = projectGrid({ x, y, zoom: 1 / 64 }, 1, 430, 384);
  expect(jump.step).toBeGreaterThanOrEqual(12);
  expect(Math.ceil(430 / jump.step) + Math.ceil(384 / jump.step)).toBeLessThan(100);
});
