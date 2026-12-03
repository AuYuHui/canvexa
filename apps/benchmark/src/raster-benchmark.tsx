import { CanvasEngine, type CameraPose } from '@canvexa/core';
import { rasterCard } from '@canvexa/example-card/raster';
import { GraphiteCanvas, prepareCanvasScene, type CanvasGraphiteFrame, type CanvasRasterReport } from '@canvexa/react-native';
import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PixelRatio, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Control } from './control';

const height = 160;
const center = 138;
const pendingStatus = { ready: 0, bytes: 0, built: 0, reused: 0, elapsedMs: 0 };

function setup() {
  const engine = new CanvasEngine('custom-raster');
  engine.register(rasterCard);
  engine.transaction('Create raster cards', (tx) => {
    tx.create({ id: 'clip', type: 'frame', order: 'a', props: { width: 264, height: 92, fill: '#1d304a' } });
    tx.create({ id: 'a', type: rasterCard.type, parentId: 'clip', transform: { matrix: [1, 0, 0, 1, 8, 8] } });
    tx.create({ id: 'b', type: rasterCard.type, parentId: 'clip', transform: { matrix: [1, 0, 0, 1, 144, 8] } });
    tx.create({ id: 'cover', type: 'rect', order: 'b', transform: { matrix: [1, 0, 0, 1, 112, 24] },
      props: { width: 44, height: 20, fill: '#dca64f' } });
  });
  return engine;
}

export function RasterBenchmark({ onBack }: { onBack: () => void }) {
  const [engine] = useState(setup);
  const [mode, setMode] = useState<'picture' | 'raster' | 'tight' | 'budget'>('picture');
  const [pan, setPan] = useState(false);
  const [subpixel, setSubpixel] = useState(false);
  const [prepared, setPrepared] = useState(pendingStatus);
  const [painted, setPainted] = useState(0);
  const [fault, setFault] = useState('');
  const [mount, setMount] = useState(0);
  const { width } = useWindowDimensions();
  const stageWidth = Math.min(width - 32, 440);
  const ratio = PixelRatio.get();
  const subscribe = useCallback((change: () => void) => engine.subscribeDocument(change), [engine]);
  const snapshot = useSyncExternalStore(subscribe, () => engine.scene);
  const scene = useMemo(() => prepareCanvasScene(snapshot === engine.scene ? engine : { document: engine.document, scene: snapshot },
    { indexViewport: true }), [engine, snapshot]);
  const cameraX = (Math.round((stageWidth / 2 - center + (pan ? 16 : 0)) * ratio) + (subpixel ? 0.5 : 0)) / ratio;
  const view = useMemo((): CanvasGraphiteFrame => ({
    camera: { x: cameraX, y: 32, zoom: 1 } satisfies CameraPose,
    content: { scene, zoom: 1, revision: scene.stamp.sceneRevision, moved: [], movedIndices: [], delta: [0, 0],
      dragActive: false, selectedConnection: null, reconnect: null },
  }), [cameraX, scene]);
  const frame = useSharedValue(view);
  useLayoutEffect(() => frame.set(view), [frame, view]);
  const onFault = useCallback((stage: string, message: string) => setFault(`${stage} · ${message}`), []);
  const report = useCallback((event: CanvasRasterReport) => {
    if (event.kind === 'prepared') setPrepared(event);
    else setPainted(event.rasters);
    console.info('[Canvexa raster]', JSON.stringify(event));
  }, []);
  const singleCard = (Math.ceil(124 * ratio) + 4) * (Math.ceil(88 * ratio) + 4) * 4;
  const rasterCache = useMemo(() => ({ bytes: mode === 'picture' ? 0 : mode === 'tight' ? singleCard : mode === 'budget' ? 4096 : undefined,
    onReport: report }), [mode, report, singleCard]);
  const choose = (next: typeof mode) => {
    if (mode === next) return;
    setPrepared(pendingStatus);
    setMode(next);
  };

  return <SafeAreaView style={styles.screen}>
    <View style={styles.controls}>
      <Control label="Back" testID="raster-back" onPress={onBack} />
      <Text style={styles.title} accessibilityRole="header">Raster cache</Text>
    </View>
    <View testID="raster-canvas" collapsable={false} style={{ width: stageWidth, height }}>
      <GraphiteCanvas key={mount} frame={frame} onFault={onFault} rasterCache={rasterCache} />
    </View>
    <Text testID="raster-draws" style={styles.text}>{`Raster draws ${painted}`}</Text>
    <Text testID="raster-builds" style={styles.text}>{`Ready ${prepared.ready} · Built ${prepared.built} · Reused ${prepared.reused} · ${prepared.bytes} bytes`}</Text>
    <Text testID="raster-time" style={styles.text}>{`Worker ${prepared.elapsedMs.toFixed(2)} ms`}</Text>
    <View style={styles.controls}>
      <Control label="Picture" testID="raster-off" selected={mode === 'picture'} onPress={() => choose('picture')} />
      <Control label="Raster" testID="raster-on" selected={mode === 'raster'} onPress={() => choose('raster')} />
      <Control label="One card" testID="raster-tight" selected={mode === 'tight'} onPress={() => choose('tight')} />
      <Control label="Below budget" testID="raster-budget" selected={mode === 'budget'} onPress={() => choose('budget')} />
      <Control label="Pan" testID="raster-pan" selected={pan} onPress={() => setPan(!pan)} />
      <Control label="Half pixel" testID="raster-fractional" selected={subpixel} onPress={() => setSubpixel(!subpixel)} />
      <Control label="Recolor" testID="raster-edit" onPress={() => engine.transaction('Recolor raster card', (tx) => tx.setProps('a', { accent: '#f16a8c' }))} />
      <Control label="Reload" testID="raster-reload" onPress={() => engine.replaceDocument(engine.save())} />
      <Control label="Remount" testID="raster-remount" onPress={() => setMount(mount + 1)} />
    </View>
    {!!fault && <Text accessibilityRole="alert" style={styles.text}>{fault}</Text>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#141e2c', padding: 16, gap: 10 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { color: '#f4f8ff', fontWeight: '700', fontSize: 20 },
  text: { color: '#eef5ff' },
});
