import { expect, test } from 'vitest';
import { CanvasEngine, CanvasExporter, captureCanvasFragment, getCanvasAudioTarget, getCanvasVideoTarget,
  MAX_CANVAS_AUDIO_PEAKS, prepareCanvasAudioWaveform } from '../dist/index.js';

const originalAudio = { id: 'tone', uri: 'file:///tone.wav', contentId: 'tone-v1', version: 1, audioWaveform: [[-0.3, 0.4], [-0.7, 1]] };

function createAudioCanvas() {
  const engine = new CanvasEngine('audio-test');
  engine.transaction('Create audio', (tx) => {
    tx.putAsset(originalAudio);
    tx.create({ id: 'frame', type: 'frame', props: { width: 200, height: 140 } });
    tx.create({ id: 'clip', parentId: 'frame', type: 'audio', props: { width: 160, height: 72, assetId: 'tone' } });
  });
  return engine;
}

test('audio waveform summarizes interleaved frames without cancelling opposite channels', () => {
  const stereo = Float32Array.of(-1, 1, -0.25, 0.5, -0.5, 0.75, 0, 0);
  expect(prepareCanvasAudioWaveform(stereo, 2, 2)).toEqual([[-1, 1], [-0.5, 0.75]]);
  expect(prepareCanvasAudioWaveform(Float32Array.of(0, 0))).toEqual([[0, 0], [0, 0]]);
  expect(() => prepareCanvasAudioWaveform(Float32Array.of(0, 0, 0), 2)).toThrow(/interleaved/);
  expect(() => prepareCanvasAudioWaveform([NaN])).toThrow(/normalized/);
  expect(() => prepareCanvasAudioWaveform(stereo, 2, MAX_CANVAS_AUDIO_PEAKS + 1)).toThrow(/peak count/);
});

test('audio artwork follows source version, exports without decoding audio, and copies its playable asset', () => {
  const engine = createAudioCanvas();
  const draw = () => engine.scene.elements.clip.draw;
  const oldDraw = draw();
  const opened = getCanvasAudioTarget(engine, 'clip');
  expect(opened.asset.audioWaveform).toEqual(originalAudio.audioWaveform);
  expect(getCanvasVideoTarget(engine, 'clip')).toBeNull();
  expect(oldDraw[1].contours).toHaveLength(2);
  const exporter = new CanvasExporter({ id: 'raster', fonts: [], render: async () => ({ bytes: new Uint8Array(1) }) });
  const snapshot = exporter.capture(engine, { format: 'png', target: { elementIds: ['clip'] } });
  expect(snapshot.assets).toEqual([]);
  expect(snapshot.scene.elements.clip.draw).toEqual(oldDraw);

  const fragment = captureCanvasFragment(engine, ['clip']);
  const destination = new CanvasEngine('audio-destination');
  const copy = destination.pasteDocument(JSON.stringify(fragment.document), fragment.roots);
  const copied = getCanvasAudioTarget(destination, copy.ids.clip);
  expect(copied.asset).toEqual(opened.asset);
  expect(destination.scene.elements[copy.ids.clip].draw).toEqual(oldDraw);

  engine.transaction('Replace audio without waveform', (tx) => tx.putAsset({ id: 'tone', uri: 'file:///new.wav', contentId: 'tone-v2', version: 2 }));
  expect(draw()).toEqual([{ kind: 'rect', rect: [0, 0, 160, 72], fill: '#233247' }]);
  expect(getCanvasAudioTarget(engine, 'clip').key).not.toBe(opened.key);
  engine.undo();
  expect(draw()).toEqual(oldDraw);
  engine.transaction('Hide audio', (tx) => tx.setCollapsed('frame', true));
  expect(getCanvasAudioTarget(engine, 'clip')).toBeNull();
});

test('bad waveform writes are atomic and maximum-size waveform stays within prepared shape budgets', () => {
  const engine = createAudioCanvas();
  const before = engine.document;
  expect(() => engine.transaction('Invalid amplitude', (tx) => tx.putAsset({ ...originalAudio, audioWaveform: [[1, 2]] }))).toThrow(/amplitude/);
  expect(engine.document).toBe(before);
  engine.transaction('Fill waveform budget', (tx) => tx.putAsset({ ...originalAudio, audioWaveform: Array(MAX_CANVAS_AUDIO_PEAKS).fill([-1, 1]) }));
  const paths = engine.scene.elements.clip.draw.filter(({ kind }) => kind === 'shape');
  expect(paths).toHaveLength(8);
  expect(paths.every(({ contours }) => contours.length === 16)).toBe(true);
  const saved = engine.save();
  const restored = new CanvasEngine('restore-audio');
  restored.replaceDocument(saved);
  expect(restored.scene.elements.clip.draw).toEqual(engine.scene.elements.clip.draw);
});
