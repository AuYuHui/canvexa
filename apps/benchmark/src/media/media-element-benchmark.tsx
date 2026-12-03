import { CanvasEngine, getCanvasAudioTarget, getCanvasVideoTarget, hitTest, type CanvasAudioPeak,
  type CanvasMediaTarget } from '@canvexa/core';
import { GraphiteCanvas, prepareCanvasScene, type CanvasGraphiteFrame } from '@canvexa/react-native';
import { CanvasAudioPlayer, type CanvasAudioPlayback } from '@canvexa/react-native/audio';
import { CanvasVideoPlayer, type CanvasVideoPlayback } from '@canvexa/react-native/video';
import { Asset } from 'expo-asset';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useImage, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import clipOne from '../../assets/media/clip-1.mp4';
import clipTwo from '../../assets/media/clip-2.mp4';
import firstPoster from '../../assets/media/clip-1-poster.jpg';
import secondPoster from '../../assets/media/clip-2-poster.jpg';
import toneOne from '../../assets/media/tone-1.wav';
import toneTwo from '../../assets/media/tone-2.wav';
import waveforms from '../../assets/media/audio-waveforms.json';
import { Control } from '../control';

const worldWidth = 320;
const worldHeight = 188;
export type MediaElementKind = 'audio' | 'video';

const fixtures = {
  video: { files: [clipOne, clipTwo, firstPoster, secondPoster], ids: ['clip-one', 'clip-two', 'poster-one', 'poster-two'],
    labels: ['Clip one', 'Clip two'], resolve: getCanvasVideoTarget, extension: 'mp4' },
  audio: { files: [toneOne, toneTwo], ids: ['tone-one', 'tone-two'],
    labels: ['Tone one', 'Tone two'], resolve: getCanvasAudioTarget, extension: 'wav' },
} as const;

function elementProps(kind: MediaElementKind, index: number, missing = false) {
  const { ids, labels } = fixtures[kind];
  return { width: 256, height: 144, assetId: missing ? 'missing-source' : ids[index], label: labels[index],
    ...(kind === 'video' ? { posterAssetId: fixtures.video.ids[index + 2] } : {}) };
}

function createMediaDocument(kind: MediaElementKind, assets: readonly Asset[]) {
  const fixture = fixtures[kind];
  const engine = new CanvasEngine('sdk-' + kind);
  engine.transaction('Create ' + kind, (tx) => {
    assets.forEach((asset, index) => {
      if (!asset.localUri) throw new Error('Missing local fixture media');
      const id = fixture.ids[index];
      tx.putAsset({ id, version: 1, uri: asset.localUri, contentId: asset.hash ?? id,
        ...(kind === 'audio' ? { audioWaveform: waveforms[index].map(([min, max]): CanvasAudioPeak => [min, max]) } : {}) });
    });
    tx.putAsset({ id: 'missing-source', version: 1, contentId: 'missing', uri: 'file:///canvexa-missing/source.' + fixture.extension });
    tx.create({ id: kind, type: kind, order: 'a', transform: { matrix: [1, 0, 0, 1, 27, 17] }, props: elementProps(kind, 0) });
    tx.create({ id: 'overlay', type: 'rect', order: 'b', transform: { matrix: [1, 0, 0, 1, 236, 130] },
      props: { width: 60, height: 34, fill: '#40e0ad' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

type Transport = Pick<CanvasAudioPlayback, 'time' | 'duration' | 'playing' | 'play' | 'pause' | 'seek'>;

function MediaTransport({ kind, transport, ready, message, seconds }: {
  kind: MediaElementKind; transport: Transport; ready: boolean; message: string; seconds: number;
}) {
  return (
    <>
      <View style={styles.controls}>
        <Control label={transport.playing ? 'Pause' : 'Play'} testID={`${kind}-play-pause`}
          disabled={!transport.playing && !ready} onPress={transport.playing ? transport.pause : transport.play} />
        <Control label={`Seek ${seconds} s`} testID={`${kind}-seek`} disabled={!ready} onPress={() => transport.seek(seconds)} />
      </View>
      <Text style={styles.status} testID={`${kind}-playback-status`}>{message}</Text>
      <Text style={styles.status} testID={`${kind}-position`}>{transport.time.toFixed(2)} / {transport.duration.toFixed(2)} s</Text>
    </>
  );
}

function VideoTransport({ playback }: { playback: CanvasVideoPlayback }) {
  const message = playback.status === 'error' ? (playback.error ?? 'Video could not be opened')
    : `${playback.playing ? 'Playing' : 'Paused'} · ${playback.status} · ${playback.firstFrame ? 'First frame' : 'Awaiting frame'}`;
  return <MediaTransport kind="video" transport={playback} message={message} seconds={5}
    ready={playback.status === 'readyToPlay' && playback.foreground} />;
}

function AudioTransport({ playback }: { playback: CanvasAudioPlayback }) {
  const message = playback.error ? `Unable to play · ${playback.error}`
    : `${playback.playing ? 'Playing' : 'Paused'} · ${playback.ready ? 'Ready' : 'Loading'}`;
  return <MediaTransport kind="audio" transport={playback} message={message} seconds={2}
    ready={playback.ready && playback.foreground} />;
}

function MediaDocumentStage({ kind, engine, one, two }: { kind: MediaElementKind; engine: CanvasEngine; one: SkImage | null; two: SkImage | null }) {
  const { width } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(420, width - 32));
  const zoom = stageWidth / worldWidth;
  const subscribe = useCallback((changed: () => void) => engine.subscribeDocument(changed), [engine]);
  const readScene = useCallback(() => engine.scene, [engine]);
  const scene = useSyncExternalStore(subscribe, readScene);
  const [selected, setSelected] = useState<string | null>(null);
  const [target, openPlayer] = useState<CanvasMediaTarget | null>(null);
  const [notice, setNotice] = useState('');
  const onFault = useCallback((stage: string, message: string) => setNotice(`${stage} · ${message}`), []);
  const onInvalidated = useCallback(() => {
    openPlayer(null);
    setNotice(`Player closed · ${kind} target changed`);
  }, [kind]);
  const resolve = fixtures[kind].resolve;
  const candidate = selected && resolve(engine, selected);
  const currentMedia = resolve(engine, kind);
  const view = useMemo((): CanvasGraphiteFrame => ({
    camera: { x: 0, y: 0, zoom },
    content: {
      scene: prepareCanvasScene({ document: engine.document, scene }, {
        bootstrapImage: ({ id }) => id === 'poster-one' ? one : id === 'poster-two' ? two : null,
      }),
      moved: [], movedIndices: [], delta: [0, 0], dragActive: false, selectedConnection: null,
      reconnect: null, zoom, revision: scene.stamp.sceneRevision,
    },
  }), [engine, one, scene, two, zoom]);
  const frame = useSharedValue(view);
  useLayoutEffect(() => frame.set(view), [frame, view]);

  const replaceSource = (missing: boolean) => {
    if (!currentMedia) return;
    const second = fixtures[kind].labels[1];
    const index = missing ? Number(currentMedia.label === second) : Number(currentMedia.label !== second);
    engine.transaction('Replace ' + kind + ' source', (tx) => tx.setProps(kind, elementProps(kind, index, missing)));
  };
  return (
    <>
      <Pressable style={[styles.stage, { width: stageWidth, height: worldHeight * zoom }]} testID={`${kind}-document-canvas`}
        accessibilityLabel={`${kind} document canvas`} onPress={({ nativeEvent }) => {
          setSelected(hitTest(engine.scene, [nativeEvent.locationX / zoom, nativeEvent.locationY / zoom]));
        }}>
        <GraphiteCanvas frame={frame} onFault={onFault} />
      </Pressable>
      <Text style={styles.status} testID={`${kind}-document-status`}>
        {`Revision ${scene.stamp.documentRevision} · ${currentMedia?.label ?? 'No ' + kind}${candidate ? ' · Selected' : ''}`}
      </Text>
      <View style={styles.controls}>
        <Control label={target ? 'Close player' : 'Open player'} testID={`${kind}-open`} disabled={!target && !candidate}
          onPress={() => { setNotice(''); openPlayer(target ? null : candidate || null); }} />
        <Control label="Replace source" testID={`${kind}-replace`} disabled={!currentMedia} onPress={() => replaceSource(false)} />
        <Control label="Missing source" testID={`${kind}-missing`} disabled={!currentMedia} onPress={() => replaceSource(true)} />
        <Control label="Delete" testID={`${kind}-delete`} disabled={!currentMedia}
          onPress={() => engine.transaction('Delete ' + kind, (tx) => tx.remove(kind))} />
        <Control label="Undo" testID={`${kind}-undo`} onPress={() => engine.undo()} />
        <Control label="Reload" testID={`${kind}-reload`} onPress={() => engine.replaceDocument(engine.save())} />
      </View>
      {!!notice && <Text accessibilityLiveRegion="polite" style={styles.status} testID={`${kind}-route-status`}>{notice}</Text>}
      {target && kind === 'video' && <CanvasVideoPlayer engine={engine} target={target} onInvalidated={onInvalidated} controls={VideoTransport}
        style={[styles.player, { width: stageWidth, height: Math.min(192, stageWidth * 9 / 16) }]} />}
      {target && kind === 'audio' && <CanvasAudioPlayer engine={engine} target={target} onInvalidated={onInvalidated} controls={AudioTransport} />}
    </>
  );
}

export function MediaElementBenchmark({ kind, onBack }: { kind: MediaElementKind; onBack: () => void }) {
  const [engine, setEngine] = useState<CanvasEngine>();
  const [error, setError] = useState('');
  const reportAssetError = useCallback((failure: unknown) => setError(String(failure)), []);
  const one = useImage(kind === 'video' ? firstPoster : null, reportAssetError);
  const two = useImage(kind === 'video' ? secondPoster : null, reportAssetError);
  useEffect(() => {
    let disposed = false;
    void Asset.loadAsync([...fixtures[kind].files]).then((assets) => {
      if (!disposed) setEngine(createMediaDocument(kind, assets));
    }).catch((failure: unknown) => {
      if (!disposed) setError(String(failure));
    });
    return () => { disposed = true; };
  }, [kind]);
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID={`${kind}-back`} onPress={onBack} />
        <Text style={styles.title} accessibilityRole="header">{kind === 'video' ? 'Video element' : 'Audio element'}</Text>
      </View>
      {error ? <Text style={styles.status} accessibilityRole="alert">{error}</Text>
        : engine && (kind === 'audio' || (one && two)) ? <MediaDocumentStage kind={kind} engine={engine} one={one} two={two} />
          : <Text style={styles.status}>Loading local {kind} assets</Text>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', paddingHorizontal: 16, gap: 8 },
  title: { color: '#eff5ff', fontSize: 21, fontWeight: '700' },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  stage: { overflow: 'hidden', backgroundColor: '#101722' },
  player: { backgroundColor: '#000000' },
  status: { color: '#d3e0ef', textAlign: 'center' },
});
