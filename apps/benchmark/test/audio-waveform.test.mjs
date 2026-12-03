import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { prepareCanvasAudioWaveform } from '@canvexa/core';

const directory = new URL('../assets/media/', import.meta.url);
const expected = JSON.parse(readFileSync(new URL('audio-waveforms.json', directory), 'utf8'));

test('published waveform fixtures represent the exact samples of both native playback tracks', () => {
  for (const [index, channels] of [1, 2].entries()) {
    const bytes = readFileSync(new URL(`tone-${index + 1}.wav`, directory));
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
    expect(bytes.toString('ascii', 36, 40)).toBe('data');
    expect(bytes.readUInt16LE(20)).toBe(1);
    expect(bytes.readUInt16LE(22)).toBe(channels);
    expect(bytes.readUInt32LE(24)).toBe(16000);
    expect(bytes.readUInt16LE(34)).toBe(16);
    const length = bytes.readUInt32LE(40) / 2;
    expect(length).toBe(8 * 16000 * channels);
    const samples = Float32Array.from({ length }, (_, i) => bytes.readInt16LE(44 + 2 * i) / 32768);
    expect(prepareCanvasAudioWaveform(samples, channels, 96)).toEqual(expected[index]);
  }
  expect(expected[0]).not.toEqual(expected[1]);
});
