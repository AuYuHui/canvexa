import { CanvasEngine, isJsonObject, type AssetRecord, type CanvasAudioPeak } from '@canvexa/core';
import { disposeCanvasScene, GraphiteCanvas, prepareCanvasScene, type CanvasAnimatedImageOptions, type CanvasAnimatedImageStatus,
  type CanvasGraphiteFrame, type CanvasImageDemand, type CanvasImageDrawTier } from '@canvexa/react-native';
import { emptyCanvasScene, imageKey, type ImagePin } from '@canvexa/react-native/interaction';
import { Asset } from 'expo-asset';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Easing, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useImage, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';
import tileAsset from '../assets/fixture-tile.png';
import gifAsset from '../assets/media/canvas-loop.gif';
import gifPoster from '../assets/media/canvas-gif-poster.png';
import webpAsset from '../assets/media/canvas-repeat.webp';
import webpPoster from '../assets/media/canvas-webp-poster.png';
import videoAsset from '../assets/media/clip-1.mp4';
import videoPoster from '../assets/media/clip-1-poster.jpg';
import audioAsset from '../assets/media/tone-1.wav';
import waveforms from '../assets/media/audio-waveforms.json';
import { loadBundledAssetFile } from './bundled-asset-file';
import { Control } from './control';
import { B07NativeMedia, useB07PressureExport } from './media/b07-native-pressure';
import { readLocalAnimation } from './media/read-local-animation';
import { useSdkImages } from './sdk-images';

const height = 166;
const scale = 2;
const pressureIds = ['20', '24', '93'];
const pressureElements = pressureIds.map((suffix) => 'pressure-' + suffix);
const imageBudgets = { bytes: 24 * 1024 * 1024, encodedBytes: 144 * 1024 };
const mediaIds = ['gif', 'webp', 'gif-poster', 'webp-poster'] as const;
const nativeIds = ['b07-clip-source', 'b07-clip-poster', 'b07-tone-source'] as const;
const effectLayers = 8;
const marker = { label: 'Mark A', width: 80, height: 10, size: 9, color: '#def0ef' };
type MediaSources = readonly NonNullable<Awaited<ReturnType<typeof loadBundledAssetFile>>>[];

function makeAdaptiveDocument(media?: MediaSources, native?: readonly Asset[]) {
  const engine = new CanvasEngine('adaptive-image-quality');
  engine.transaction('Create adaptive image workload', (tx) => {
    for (let index = 0; index < 12; index += 1) {
      const suffix = String(index).padStart(2, '0');
      const id = `image-${suffix}`;
      const x = 8 + index * 112;
      tx.putAsset({ id, contentId: id, version: 1,
        uri: 'asset:adaptive-original/' + suffix, thumbnailUri: 'asset:adaptive-thumbnail/' + suffix });
      tx.create({ id, type: 'image', transform: { matrix: [1, 0, 0, 1, x, 12] },
        props: { assetId: id, width: 88, height: 49.5, placeholder: '#674774' } });
      tx.create({ id: 'label-' + suffix, type: 'text', transform: { matrix: [1, 0, 0, 1, x, 66] },
        props: { label: 'Photo ' + suffix, width: 80, height: 10, size: 9, color: '#c8dae8' } });
    }
    for (const [index, suffix] of pressureIds.entries()) {
      const id = 'pressure-' + suffix;
      tx.putAsset({ id, contentId: id, version: 1, uri: 'asset:adaptive-pressure/' + suffix });
      tx.create({ id, type: 'image', transform: { matrix: [1, 0, 0, 1, 2040 + index * 112, 240] },
        props: { assetId: id, width: 86, height: 48 } });
    }
    if (media) {
      media.forEach(({ uri, hash }, index) => {
        const id = mediaIds[index];
        tx.putAsset({ id, contentId: hash ?? id, version: 1, uri });
      });
      for (let index = 0; index < effectLayers; index += 1) {
        tx.create({ id: 'effect-' + index, type: 'rect', order: 'a' + index,
          transform: { matrix: [1, 0, 0, 1, 12 + index * 15, 110 + (index % 2) * 7] },
          props: { width: 40, height: 24, fill: index % 2 ? '#4276a9' : '#984ec1',
            effects: { blur: 12, shadow: { offset: [3, 1], sigma: 16, color: '#5142b5' }, blend: 'screen' } } });
      }
      tx.create({ id: 'media-clip', type: 'frame', order: 'b', transform: { matrix: [1, 0, 0, 1, 12, 82] },
        props: { width: 158, height: 46 } });
      for (const [index, assetId] of mediaIds.slice(0, 2).entries()) {
        tx.create({ id: 'animation-' + assetId, type: 'animated-image', parentId: 'media-clip',
          transform: { matrix: [1, 0, 0, 1, index * 87 - 6, 0] },
          props: { assetId, posterAssetId: assetId + '-poster', width: 83, height: 52, fit: 'stretch' } });
      }
      tx.create({ id: 'mixed-marker', type: 'text', order: 'c', transform: { matrix: [1, 0, 0, 1, 12, 139] }, props: marker });
    }
    if (native) {
      native.forEach((asset, index) => {
        const id = nativeIds[index];
        if (!asset.localUri) throw Error('Missing native playback fixture');
        tx.putAsset({ id, uri: asset.localUri, version: 1, contentId: asset.hash ?? id,
          ...(id === 'b07-tone-source' ? { audioWaveform: waveforms[0].map(([min, max]): CanvasAudioPeak => [min, max]) } : {}) });
      });
      tx.create({ id: 'b07-video', type: 'video', transform: { matrix: [1, 0, 0, 1, 12, 152] },
        props: { width: 48, height: 27, assetId: 'b07-clip-source', posterAssetId: 'b07-clip-poster', label: 'H.264 clip' } });
      tx.create({ id: 'b07-audio', type: 'audio', transform: { matrix: [1, 0, 0, 1, 68, 152] },
        props: { width: 104, height: 27, assetId: 'b07-tone-source', label: 'PCM tone' } });
    }
    const backgroundCount = 9973 - (media ? effectLayers + 4 : 0) - (native ? 2 : 0);
    for (let index = 0; index < backgroundCount; index += 1) {
      tx.create({ id: 'tile-' + index, type: 'rect', transform: { matrix: [1, 0, 0, 1, 1800 + (index % 100) * 53, 380 + Math.floor(index / 100) * 31] },
        props: { width: 41, height: 22, fill: '#283952' } });
    }
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function AdaptiveImageStage({ tile, media, gif, webp, native, poster }: {
  tile: SkImage; media?: MediaSources; gif?: SkImage; webp?: SkImage; native?: readonly Asset[]; poster?: SkImage;
}) {
  const [engine] = useState(() => makeAdaptiveDocument(media, native));
  const subscribe = useCallback((notify: () => void) => engine.subscribeDocument(notify), [engine]);
  const snapshot = useSyncExternalStore(subscribe, () => engine.scene);
  const scene = useMemo(() => prepareCanvasScene({ document: engine.document, scene: snapshot }, { indexViewport: true,
    bootstrapImage: ({ id }) => id === 'gif-poster' ? gif ?? null : id === 'webp-poster' ? webp ?? null
      : id === 'b07-clip-poster' ? poster ?? null : null }), [engine, snapshot, gif, webp, poster]);
  const { atlas, status, requestViewportImages, pinImages } = useSdkImages(engine, engine.document, tile, imageBudgets, true);
  const exports = useB07PressureExport(engine, pinImages, pressureElements, !!native);
  const [mode, setMode] = useState<CanvasImageDemand['quality']>('normal');
  const [draw, setDraw] = useState<CanvasImageDrawTier>({ imageDraws: 0, originalDraws: 0, placeholderDraws: 0 });
  const [fault, setFault] = useState('');
  const [pinned, setPinned] = useState(false);
  const [stage, setStage] = useState<'start' | 'forward'>('start');
  const [mediaStatus, setMediaStatus] = useState<Readonly<Record<string, CanvasAnimatedImageStatus>>>({});
  const pin = useRef<ImagePin<SkImage> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { width } = useWindowDimensions();
  const stageWidth = Math.min(440, width - 32);
  const x = useSharedValue(0);
  const frame = useDerivedValue<CanvasGraphiteFrame>(() => ({
    camera: { x: x.get(), y: 0, zoom: scale },
    content: { scene, revision: scene.stamp.sceneRevision, zoom: scale, imageAtlas: atlas.get(), moved: [], movedIndices: [],
      delta: [0, 0], dragActive: false, selectedConnection: null, reconnect: null },
  }));
  const onFault = useCallback((phase: string, message: string) => setFault(`${phase} · ${message}`), []);
  const onDemand = useCallback((change: CanvasImageDemand) => {
    requestViewportImages(change);
    setMode(change.quality);
    console.info('[Canvexa adaptive]', JSON.stringify({ event: 'demand', quality: change.quality, required: change.required.length,
      prefetch: change.prefetch.length, originals: change.originals.length, pressure: change.pressure, sampledAt: change.sampledAt }));
  }, [requestViewportImages]);
  const onDrawTier = useCallback((next: CanvasImageDrawTier) => {
    setDraw(next);
    console.info('[Canvexa adaptive]', JSON.stringify({ event: 'draw', ...next }));
  }, []);
  const imageDemand = useMemo(() => ({ onDemand, onDrawTier }), [onDemand, onDrawTier]);
  const animatedImages = useMemo<CanvasAnimatedImageOptions | undefined>(() => media && ({ load: readLocalAnimation,
    onStatus: (asset: AssetRecord, status: CanvasAnimatedImageStatus) => {
      setMediaStatus((previous) => ({ ...previous, [asset.id]: status }));
      console.info('[Canvexa mixed]', JSON.stringify({ event: 'media-status', asset: asset.id, status }));
    },
    onFrame: (sample) => console.info('[Canvexa mixed]', JSON.stringify({ event: 'media-frame', ...sample, at: performance.now() })),
  }), [media]);
  useEffect(() => () => {
    disposeCanvasScene(scene);
  }, [scene]);
  const lifetime = useRef({ epoch: 0 });
  useEffect(() => {
    const scope = lifetime.current;
    const epoch = ++scope.epoch;
    return () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
      pin.current?.release();
      queueMicrotask(() => {
        if (epoch !== scope.epoch) return;
        if (typeof frame.set === 'function') {
          (frame as SharedValue<CanvasGraphiteFrame>).set({
            camera: { x: 0, y: 0, zoom: 1 },
            ready: false,
            content: {
              scene: emptyCanvasScene(engine.scene.stamp), revision: 0, zoom: 1, moved: [], movedIndices: [],
              delta: [0, 0], dragActive: false, selectedConnection: null, reconnect: null,
            },
          });
        }
      });
    };
  }, [engine, frame]);

  const stress = () => {
    if (pin.current) return;
    const requests = pressureIds.map((suffix) => {
      const asset = engine.document.assets['pressure-' + suffix];
      return { key: imageKey(scene.stamp, asset), asset };
    });
    const reading = pinImages(requests);
    if (!reading) return;
    pin.current = reading;
    setPinned(true);
    timer.current = setTimeout(() => {
      reading.release();
      pin.current = null;
      setPinned(false);
    }, 3000);
  };
  const markerProps = engine.document.elements['mixed-marker']?.props ?? null;
  const markerLabel = isJsonObject(markerProps) ? markerProps.label : null;

  return <>
    <View testID="adaptive-canvas" collapsable={false} style={{ width: stageWidth, height: native ? 366 : media ? 318 : height }}>
      <GraphiteCanvas frame={frame} onFault={onFault} imageDemand={imageDemand} animatedImages={animatedImages} />
    </View>
    <Text testID="adaptive-mode" style={styles.text} accessibilityLiveRegion="polite">{`Quality ${mode}`}</Text>
    <Text testID="adaptive-tier" style={styles.text}>{`Images ${draw.imageDraws} · Originals ${draw.originalDraws} · Placeholders ${draw.placeholderDraws}`}</Text>
    <Text testID="adaptive-prefetch" style={styles.text}>{`Ahead ${status.prefetch.requested} · Warm hits ${status.prefetch.hits} · Cancelled ${status.prefetch.cancelled}`}</Text>
    {media && <>
      <Text testID="mixed-media-status" style={styles.text}>{`GIF ${mediaStatus.gif ?? 'waiting'} · WebP ${mediaStatus.webp ?? 'waiting'}`}</Text>
      <Text testID="mixed-author" style={styles.text}>{`${markerLabel} · Revision ${snapshot.stamp.documentRevision}`}</Text>
    </>}
    {native && <B07NativeMedia engine={engine} />}
    <View style={styles.controls}>
      <Control label="Pan ahead" testID="adaptive-pan" selected={stage === 'forward'} onPress={() => {
        setStage('forward');
        x.set(withTiming(-240, { duration: 1650, easing: Easing.linear }));
      }} />
      <Control label="Return" testID="adaptive-return" onPress={() => {
        setStage('start');
        x.set(withTiming(0, { duration: 1650, easing: Easing.linear }));
      }} />
      {native ? <>
        <Control label="Export PNG" testID="adaptive-pressure" onPress={exports.start} />
        <Control label="Cancel export" testID="b07-cancel-export" disabled={!exports.pending} onPress={exports.cancel} />
      </> : <Control label="Load export images" testID="adaptive-pressure" disabled={pinned} onPress={stress} />}
      {media && <>
        <Control label="Change mark" testID="mixed-edit" onPress={() => {
          const label = markerLabel === 'Mark A' ? 'Mark B' : 'Mark A';
          engine.transaction('Change mark', (tx) => tx.setProps('mixed-marker', { ...marker, label }));
          console.info('[Canvexa mixed]', JSON.stringify({ event: 'author-edit', label, quality: mode,
            revision: engine.scene.stamp.documentRevision, at: performance.now() }));
        }} />
        <Control label="Undo" testID="mixed-undo" onPress={() => engine.undo()} />
        <Control label="Reload" testID="mixed-reload" onPress={() => engine.replaceDocument(engine.save())} />
      </>}
    </View>
    {exports.visible && <>
      <Text testID="b07-export-status" style={styles.text}>{exports.status}</Text>
      {!!exports.admission && <Text testID="b07-export-admission" style={styles.text}>{exports.admission}</Text>}
    </>}
    {!!fault && <Text style={styles.text} accessibilityRole="alert">{fault}</Text>}
  </>;
}

export function AdaptiveImageBenchmark({ onBack, mixed = false, nativeMedia = false }: {
  onBack: () => void; mixed?: boolean; nativeMedia?: boolean;
}) {
  const tile = useImage(tileAsset);
  const gif = useImage(mixed ? gifPoster : null);
  const webp = useImage(mixed ? webpPoster : null);
  const poster = useImage(nativeMedia ? videoPoster : null);
  const [media, setMedia] = useState<MediaSources>();
  const [native, setNative] = useState<readonly Asset[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!mixed) return;
    let mounted = true;
    void Promise.all([Promise.all([gifAsset, webpAsset, gifPoster, webpPoster].map(loadBundledAssetFile)),
      nativeMedia ? Asset.loadAsync([videoAsset, videoPoster, audioAsset]) : undefined]).then(([sources, nativeSources]) => {
      if (!sources.every((source) => source !== null)) throw Error('Missing local animation fixture');
      if (mounted) {
        setMedia(sources);
        setNative(nativeSources);
      }
    }).catch((failure: unknown) => { if (mounted) setError(String(failure)); });
    return () => { mounted = false; };
  }, [mixed, nativeMedia]);
  const content = <>
    <View style={styles.controls}>
      <Control label="Back" testID="adaptive-back" onPress={onBack} />
      <Text style={styles.title} accessibilityRole="header">{nativeMedia ? 'B07 native media' : mixed ? 'B07 mixed pressure' : 'Adaptive images'}</Text>
    </View>
    {!!error && <Text style={styles.text} accessibilityRole="alert">{error}</Text>}
    {tile && (!mixed || (media && gif && webp)) && (!nativeMedia || (native && poster)) && <AdaptiveImageStage
      tile={tile} media={media} gif={gif ?? undefined} webp={webp ?? undefined} native={native} poster={poster ?? undefined} />}
  </>;
  return <SafeAreaView style={styles.screen}>
    {nativeMedia ? <ScrollView testID="b07-native-scroll" contentContainerStyle={styles.nativeContent}>{content}</ScrollView> : content}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#141e2c', padding: 16, gap: 10 },
  title: { color: '#f4f8ff', fontWeight: '700', fontSize: 20 },
  text: { color: '#eef5ff' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  nativeContent: { gap: 8, paddingBottom: 12 },
});
