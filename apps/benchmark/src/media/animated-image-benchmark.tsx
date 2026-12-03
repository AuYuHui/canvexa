import { CanvasEngine, type AssetRecord } from '@canvexa/core';
import { GraphiteCanvas, prepareCanvasScene, type CanvasAnimatedImageStatus, type CanvasGraphiteFrame } from '@canvexa/react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useImage, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import gifAsset from '../../assets/media/canvas-loop.gif';
import webpAsset from '../../assets/media/canvas-repeat.webp';
import gifPoster from '../../assets/media/canvas-gif-poster.png';
import webpPoster from '../../assets/media/canvas-webp-poster.png';
import { loadBundledAssetFile } from '../bundled-asset-file';
import { Control } from '../control';
import { readLocalAnimation } from './read-local-animation';

const ids = ['loop-gif', 'repeat-webp', 'gif-poster', 'webp-poster'] as const;
const widthUnits = 320;
const heightUnits = 182;
const gifPlacement = { width: 145, height: 108, fit: 'stretch', posterAssetId: 'gif-poster', label: 'GIF loop' };

function makeDocument(assets: readonly Awaited<ReturnType<typeof loadBundledAssetFile>>[]) {
  const engine = new CanvasEngine('animated-media');
  engine.transaction('Create animated images', (tx) => {
    assets.forEach((asset, index) => {
      if (!asset) throw new Error('Missing local animation fixture');
      const id = ids[index];
      tx.putAsset({ id, contentId: asset.hash ?? id, uri: asset.uri, version: 1 });
    });
    tx.putAsset({ id: 'missing-animation', contentId: 'missing', uri: 'file:///canvexa-missing/animation.gif', version: 1 });
    tx.create({ id: 'clip', type: 'frame', order: 'a', transform: { matrix: [1, 0, 0, 1, 20, 29] },
      props: { width: 104, height: 99, fill: '#263750' } });
    tx.create({ id: 'gif', type: 'animated-image', parentId: 'clip', transform: { matrix: [1, 0, 0, 1, -12, 0] },
      props: { ...gifPlacement, assetId: 'loop-gif' } });
    tx.create({ id: 'webp', type: 'animated-image', order: 'b', transform: { matrix: [1, 0, 0, 1, 163, 33] },
      props: { width: 134, height: 101, assetId: 'repeat-webp', posterAssetId: 'webp-poster', fit: 'stretch', label: 'WebP repeat' } });
    tx.create({ id: 'foreground', type: 'rect', order: 'c', transform: { matrix: [1, 0, 0, 1, 253, 100] },
      props: { width: 52, height: 35, fill: '#40e0ad' } });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function AnimatedStage({ engine, gif, webp }: { engine: CanvasEngine; gif: SkImage; webp: SkImage }) {
  const { width } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(width - 32, 420));
  const zoom = stageWidth / widthUnits;
  const [playing, setPlaying] = useState(true);
  const [offscreen, setOffscreen] = useState(false);
  const [statuses, setStatuses] = useState<Readonly<Record<string, CanvasAnimatedImageStatus>>>({});
  const [error, setError] = useState('');
  const subscribe = useCallback((changed: () => void) => engine.subscribeDocument(changed), [engine]);
  const readScene = useCallback(() => engine.scene, [engine]);
  const snapshot = useSyncExternalStore(subscribe, readScene);
  const content = useMemo(() => prepareCanvasScene({ document: engine.document, scene: snapshot }, {
    bootstrapImage: ({ id }) => id === 'gif-poster' ? gif : id === 'webp-poster' ? webp : null,
  }), [engine, gif, snapshot, webp]);
  const view = useMemo((): CanvasGraphiteFrame => ({
    camera: { x: offscreen ? -stageWidth : 0, y: 0, zoom },
    content: {
      scene: content, moved: [], movedIndices: [], delta: [0, 0], dragActive: false, selectedConnection: null,
      reconnect: null, zoom, revision: snapshot.stamp.sceneRevision,
    },
  }), [content, offscreen, snapshot.stamp.sceneRevision, stageWidth, zoom]);
  const frame = useSharedValue(view);
  useLayoutEffect(() => frame.set(view), [frame, view]);

  const report = useCallback((asset: AssetRecord, status: CanvasAnimatedImageStatus) => {
    setStatuses((before) => ({ ...before, [asset.id]: status }));
    console.info('[Canvexa animation]', JSON.stringify({ asset: asset.id, status }));
  }, []);
  const fault = useCallback((stage: string, message: string) => setError(`${stage} · ${message}`), []);
  const animatedImages = useMemo(() => ({ load: readLocalAnimation, playing, onStatus: report }), [playing, report]);
  const gifSource = snapshot.elements.gif?.media?.assetId ?? 'loop-gif';
  const replace = (assetId: string) => {
    engine.transaction('Replace animation source', (tx) => tx.setProps('gif', { ...gifPlacement, assetId }));
  };
  return (
    <>
      <View testID="animated-canvas" collapsable={false} style={[styles.stage, { width: stageWidth, height: heightUnits * zoom }]}>
        <GraphiteCanvas frame={frame} onFault={fault} animatedImages={animatedImages} />
      </View>
      <Text style={styles.status} testID="animated-status">
        {offscreen ? 'Offscreen' : `GIF · ${statuses[gifSource] ?? 'waiting'} | WebP · ${statuses['repeat-webp'] ?? 'waiting'}`}
      </Text>
      <View style={styles.controls}>
        <Control label={playing ? 'Pause' : 'Play'} testID="animated-play" onPress={() => setPlaying(!playing)} />
        <Control label={offscreen ? 'Reset camera' : 'Pan offscreen'} testID="animated-pan" onPress={() => setOffscreen(!offscreen)} />
        <Control label="Missing GIF" testID="animated-missing" onPress={() => replace('missing-animation')} />
        <Control label="Replace GIF" testID="animated-replace" onPress={() => replace('repeat-webp')} />
        <Control label="Undo" testID="animated-undo" onPress={() => engine.undo()} />
        <Control label="Reload" testID="animated-reload" onPress={() => engine.replaceDocument(engine.save())} />
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.status}>{error}</Text>}
    </>
  );
}

export function AnimatedImageBenchmark({ onBack }: { onBack: () => void }) {
  const [engine, setEngine] = useState<CanvasEngine>();
  const [error, setError] = useState('');
  const gif = useImage(gifPoster);
  const webp = useImage(webpPoster);
  useEffect(() => {
    let mounted = true;
    void Promise.all([gifAsset, webpAsset, gifPoster, webpPoster].map(loadBundledAssetFile)).then((assets) => {
      if (mounted) setEngine(makeDocument(assets));
    }).catch((failure: unknown) => {
      if (mounted) setError(String(failure));
    });
    return () => { mounted = false; };
  }, []);
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID="animated-back" onPress={onBack} />
        <Text style={styles.title} accessibilityRole="header">Animated images</Text>
      </View>
      {error ? <Text style={styles.status} accessibilityRole="alert">{error}</Text>
        : engine && gif && webp ? <AnimatedStage engine={engine} gif={gif} webp={webp} />
          : <Text style={styles.status}>Loading local animations</Text>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', paddingHorizontal: 16, gap: 8 },
  title: { color: '#eff5ff', fontSize: 21, fontWeight: '700' },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  stage: { overflow: 'hidden', backgroundColor: '#101722' },
  status: { color: '#d3e0ef', textAlign: 'center' },
});
