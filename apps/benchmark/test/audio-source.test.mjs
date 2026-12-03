import { expect, test } from 'vitest';
import { bindCanvasAudioSource } from '../../../packages/react-native/dist/audio-source.js';

test('audio subscription catches synchronous source errors and retains them across idle status ticks', () => {
  const reports = [];
  let emit;
  const player = {
    addListener(event, listener) {
      expect(event).toBe('playbackStatusUpdate');
      emit = listener;
      return { remove() { emit = undefined; } };
    },
    replace(source) {
      expect(source.uri).toBe('file:///missing.wav');
      emit?.({ error: 'Source error', isLoaded: false });
      emit?.({ error: null, isLoaded: false });
    },
  };
  const dispose = bindCanvasAudioSource(player, 'file:///missing.wav', (error) => reports.push(error));
  expect(reports).toEqual(['Source error']);
  emit({ error: null, isLoaded: false });
  expect(reports).toEqual(['Source error']);
  emit({ error: null, isLoaded: true });
  expect(reports).toEqual(['Source error', null]);
  dispose();
  expect(emit).toBeUndefined();
});
