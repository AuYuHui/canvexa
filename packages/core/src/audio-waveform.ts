import type { DrawInstruction, Rect, ShapeContour } from './types.js';
import { check } from './validation.js';

export type CanvasAudioPeak = readonly [minimum: number, maximum: number];
export const MAX_CANVAS_AUDIO_PEAKS = 128;

/** Summarizes normalized interleaved PCM into extrema across all channels. */
export function prepareCanvasAudioWaveform(samples: ArrayLike<number>, channels = 1, peakCount = 64): readonly CanvasAudioPeak[] {
  check(Number.isSafeInteger(channels) && channels > 0 && Number.isSafeInteger(samples.length)
    && samples.length >= channels && samples.length % channels === 0, 'INVALID_WAVEFORM', 'Expected complete interleaved PCM frames');
  check(Number.isSafeInteger(peakCount) && peakCount >= 1 && peakCount <= MAX_CANVAS_AUDIO_PEAKS,
    'INVALID_WAVEFORM', 'Invalid waveform peak count');
  const frames = samples.length / channels;
  const count = Math.min(peakCount, frames);
  return Object.freeze(Array.from({ length: count }, (_, bucket): CanvasAudioPeak => {
    const start = Math.floor(bucket * frames / count) * channels;
    const end = Math.floor((bucket + 1) * frames / count) * channels;
    let minimum = 0;
    let maximum = 0;
    for (let index = start; index < end; index += 1) {
      const sample = samples[index];
      check(Number.isFinite(sample) && sample >= -1 && sample <= 1, 'INVALID_WAVEFORM', 'PCM must be normalized to −1 to 1');
      minimum = Math.min(minimum, sample);
      maximum = Math.max(maximum, sample);
    }
    return Object.freeze([minimum, maximum]);
  }));
}

export function readCanvasAudioWaveform(value: unknown): readonly CanvasAudioPeak[] {
  check(Array.isArray(value) && value.length >= 1 && value.length <= MAX_CANVAS_AUDIO_PEAKS,
    'INVALID_WAVEFORM', 'Invalid waveform peak count');
  return Object.freeze(Array.from(value, (item: unknown): CanvasAudioPeak => {
    check(Array.isArray(item) && item.length === 2, 'INVALID_WAVEFORM', 'Expected a minimum and maximum amplitude');
    const [minimum, maximum] = item;
    check(typeof minimum === 'number' && minimum >= -1 && minimum <= 0 && typeof maximum === 'number'
      && maximum >= 0 && maximum <= 1, 'INVALID_WAVEFORM', 'Invalid waveform amplitude');
    return Object.freeze([minimum, maximum]);
  }));
}

export function canvasAudioWaveformDraw([x, y, width, height]: Rect, peaks: readonly CanvasAudioPeak[], fill: string): readonly DrawInstruction[] {
  const center = y + height * 0.5;
  const amplitude = height * 0.4;
  const minimumBar = height * 0.015;
  const stride = width / peaks.length;
  const contours = peaks.map(([minimum, maximum], index): ShapeContour => {
    const left = x + (index + 0.16) * stride;
    const right = left + stride * 0.68;
    const top = center - Math.max(maximum * amplitude, minimumBar / 2);
    const bottom = center + Math.max(-minimum * amplitude, minimumBar / 2);
    return Object.freeze({ from: Object.freeze([left, top] as const), closed: true, segments: Object.freeze([
      Object.freeze({ kind: 'line', to: Object.freeze([right, top] as const) }),
      Object.freeze({ kind: 'line', to: Object.freeze([right, bottom] as const) }),
      Object.freeze({ kind: 'line', to: Object.freeze([left, bottom] as const) }),
    ]) });
  });
  return Object.freeze(Array.from({ length: Math.ceil(contours.length / 16) }, (_, index): DrawInstruction =>
    Object.freeze({ kind: 'shape', fill, fillRule: 'nonzero', contours: Object.freeze(contours.slice(index * 16, (index + 1) * 16)) })));
}
