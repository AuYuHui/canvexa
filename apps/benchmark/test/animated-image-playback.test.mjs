import { afterEach, expect, test, vi } from 'vitest';
import { AnimatedImagePlayback, CANVAS_ANIMATED_IMAGE_LIMITS, CONSTRAINED_ANIMATION_INTERVAL_MS } from '../../../packages/react-native/dist/animated-image-playback.js';

const frame = (image, durationMs) => ({ image, durationMs, discard: vi.fn() });
const source = (key) => ({ key, asset: { id: key, contentId: key, version: 1, uri: `file:///${key}.gif` } });

afterEach(() => vi.useRealTimers());

test('advances at the current frame’s own duration, pauses, and retains the final frame', async () => {
  vi.useFakeTimers();
  const decoder = {
    first: frame('first', 80),
    next: vi.fn().mockResolvedValueOnce(frame('second', 140)).mockResolvedValueOnce({ ...frame('final', 0), finished: true }),
    close: vi.fn(),
  };
  const publish = vi.fn(), report = vi.fn();
  const playback = new AnimatedImagePlayback(async () => decoder, publish, report);
  playback.retain([source('animation')]);
  expect(publish).not.toHaveBeenCalled();
  playback.setForeground(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'first' });
  await vi.advanceTimersByTimeAsync(79);
  expect(decoder.next).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'second' });
  playback.setPlaying(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(decoder.next).toHaveBeenCalledTimes(1);
  playback.setPlaying(true);
  await vi.advanceTimersByTimeAsync(139);
  expect(decoder.next).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(report.mock.lastCall[1]).toBe('finished');
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'final' });
  await vi.advanceTimersByTimeAsync(500);
  expect(decoder.next).toHaveBeenCalledTimes(2);
  playback.retain([]);
  expect(decoder.close).toHaveBeenCalledTimes(1);
  expect(publish.mock.lastCall[0].images).toEqual({});
});

test('cancels stale loads and frames when the visible source is replaced or removed', async () => {
  vi.useFakeTimers();
  let resolveFirst, resolveNext, firstSignal;
  const stale = { first: frame('stale', 50), next: vi.fn(), close: vi.fn() };
  const fresh = { first: frame('fresh', 50), next: () => new Promise((resolve) => { resolveNext = resolve; }), close: vi.fn() };
  const publish = vi.fn();
  const playback = new AnimatedImagePlayback((asset, signal) => asset.id === 'gone'
    ? new Promise((resolve) => { resolveFirst = resolve; firstSignal = signal; }) : Promise.resolve(fresh), publish);
  playback.setForeground(true);
  playback.retain([source('gone')]);
  playback.retain([source('replacement')]);
  expect(firstSignal.aborted).toBe(true);
  resolveFirst(stale);
  await vi.advanceTimersByTimeAsync(0);
  expect(stale.first.discard).toHaveBeenCalledOnce();
  expect(stale.close).toHaveBeenCalledOnce();
  expect(publish.mock.lastCall[0].images).toEqual({ replacement: 'fresh' });
  await vi.advanceTimersByTimeAsync(50);
  const late = frame('late', 30);
  playback.retain([]);
  resolveNext(late);
  await vi.advanceTimersByTimeAsync(0);
  expect(late.discard).toHaveBeenCalledOnce();
  expect(fresh.close).toHaveBeenCalledOnce();
  expect(publish.mock.lastCall[0].images).toEqual({});
  expect(fresh.first.discard).not.toHaveBeenCalled();
});

test('limits active decoders and latches an in-flight frame until foreground playback resumes', async () => {
  vi.useFakeTimers();
  const next = vi.fn();
  const open = vi.fn(async (asset) => ({ first: frame(asset.id, 35), next, close: vi.fn() }));
  const publish = vi.fn();
  const playback = new AnimatedImagePlayback(open, publish);
  playback.retain(Array.from({ length: 8 }, (_, i) => source('asset-' + i)));
  playback.setForeground(true);
  let resolve;
  next.mockImplementationOnce(() => new Promise((r) => { resolve = r; })).mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(35);
  expect(open).toHaveBeenCalledTimes(CANVAS_ANIMATED_IMAGE_LIMITS.visible);
  const earlier = publish.mock.calls.length;
  playback.setForeground(false);
  resolve(frame('resumed-frame', 90));
  await vi.advanceTimersByTimeAsync(750);
  expect(publish.mock.calls).toHaveLength(earlier);
  playback.setForeground(true);
  expect(publish.mock.lastCall[0].images['asset-0']).toBe('resumed-frame');
  playback.retain([]);
});

test('pressure limits decoder cadence, retains the current image and preserves longer authored frames', async () => {
  vi.useFakeTimers();
  const decoder = { first: frame('initial', 80), close: vi.fn(), next: vi.fn()
    .mockResolvedValueOnce(frame('constrained', 80)).mockResolvedValueOnce(frame('long', 460)).mockResolvedValueOnce(null) };
  const publish = vi.fn();
  const playback = new AnimatedImagePlayback(async () => decoder, publish);
  playback.setForeground(true);
  playback.retain([source('animation')]);
  await vi.advanceTimersByTimeAsync(60);
  playback.setConstrained(true);
  await vi.advanceTimersByTimeAsync(CONSTRAINED_ANIMATION_INTERVAL_MS - 1);
  expect(decoder.next).not.toHaveBeenCalled();
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'initial' });
  await vi.advanceTimersByTimeAsync(1);
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'constrained' });
  playback.setConstrained(false);
  await vi.advanceTimersByTimeAsync(80);
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'long' });
  playback.setConstrained(true);
  await vi.advanceTimersByTimeAsync(459);
  expect(decoder.next).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(decoder.next).toHaveBeenCalledTimes(3);
  expect(publish.mock.lastCall[0].images).toEqual({ animation: 'long' });
  playback.retain([]);
});
