import { CanvasEngine, CanvasExporter, isJsonObject, type CameraPose } from '@canvexa/core';
import { detailCard, uncachedDetailCard } from '@canvexa/example-card/lod';
import { createSkiaExportRenderer, GraphiteCanvas, hitSdkScene, prepareCanvasScene,
  type CanvasGraphiteFrame, type SdkPreparationCounts } from '@canvexa/react-native';
import { File, Paths } from 'expo-file-system';
import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Control } from './control';

const zooms = [1.2, 0.68, 0.5, 0.25] as const;
const center = 129;
const stageHeight = 182;

function makeDocument() {
  const engine = new CanvasEngine('custom-lod');
  engine.register(detailCard);
  engine.register(uncachedDetailCard);
  engine.transaction('Create detail cards', (tx) => {
    tx.create({ id: 'cached', type: detailCard.type, transform: { matrix: [1, 0, 0, 1, 8, 8] } });
    tx.create({ id: 'uncached', type: uncachedDetailCard.type, transform: { matrix: [1, 0, 0, 1, 142, 8] } });
  });
  return engine;
}

function prepareBenchmarkScene(engine: CanvasEngine) {
  let counts!: SdkPreparationCounts;
  const scene = prepareCanvasScene(engine, { indexViewport: true, selectionTools: true, report: (value) => { counts = value; } });
  return { scene, counts };
}

export function LodBenchmark({ onBack }: { onBack: () => void }) {
  const [engine] = useState(makeDocument);
  const [exporter] = useState(() => new CanvasExporter(createSkiaExportRenderer({ pinImages: () => null })));
  const [zoom, setZoom] = useState<number>(zooms[0]);
  const [pan, setPan] = useState(0);
  const [selection, setSelection] = useState({ id: '', revision: 0 });
  const [error, setError] = useState('');
  const [exportStatus, setExportStatus] = useState('');
  const { width } = useWindowDimensions();
  const stageWidth = Math.min(width - 32, 440);
  const subscribe = useCallback((change: () => void) => engine.subscribeDocument(change), [engine]);
  const readScene = useCallback(() => engine.scene, [engine]);
  const snapshot = useSyncExternalStore(subscribe, readScene);
  const { scene, counts, revision } = useMemo(() => ({ ...prepareBenchmarkScene(engine), revision: snapshot.stamp.sceneRevision }), [engine, snapshot]);
  const view = useMemo((): CanvasGraphiteFrame => ({
    camera: { x: stageWidth / 2 - center * zoom + pan, y: 38, zoom } satisfies CameraPose,
    content: { scene, zoom, revision: revision + selection.revision, moved: [], movedIndices: [], delta: [0, 0], dragActive: false,
      selectedConnection: null, selectedElements: selection.id ? { [selection.id]: true } : undefined, reconnect: null },
  }), [pan, revision, scene, selection, stageWidth, zoom]);
  const frame = useSharedValue(view);
  useLayoutEffect(() => frame.set(view), [frame, view]);
  const fault = useCallback((stage: string, message: string) => setError(`${stage} · ${message}`), []);
  const select = (id: string) => setSelection((before) => ({ id, revision: before.revision + 1 }));
  const move = () => {
    const x = engine.document.elements.cached.transform.matrix[4];
    engine.transaction('Move cached card', (tx) => tx.setTransform('cached', { matrix: [1, 0, 0, 1, x === 8 ? 22 : 8, 8] }));
  };
  const recolor = () => {
    const props = engine.document.elements.cached.props;
    const color = isJsonObject(props) && props.accent === '#f16886' ? '#63e7af' : '#f16886';
    engine.transaction('Recolor cached card', (tx) => tx.setProps('cached', { accent: color }));
  };
  const exportCard = async () => {
    setExportStatus('Exporting');
    try {
      const held = exporter.capture(engine, { format: 'png', target: { elementIds: ['cached'] } });
      const result = await exporter.start(held).result;
      const file = new File(Paths.cache, 'custom-lod-detail.png');
      await file.write(result.bytes);
      setExportStatus(`${result.snapshot.width} × ${result.snapshot.height} PNG`);
    } catch (failure) { setExportStatus(String(failure)); }
  };
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID="lod-back" onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title}>Custom LOD</Text>
      </View>
      <Pressable testID="lod-canvas" style={{ width: stageWidth, height: stageHeight }} onPress={({ nativeEvent: event }) => {
        const node = hitSdkScene(view.content, [(event.locationX - view.camera.x) / zoom, (event.locationY - view.camera.y) / zoom]);
        select(node?.id ?? '');
      }}>
        <GraphiteCanvas frame={frame} onFault={fault} />
      </Pressable>
      <Text style={styles.text} testID="lod-selection">{selection.id ? `Selected ${selection.id}` : 'No selection'}</Text>
      <Text style={styles.text} testID="lod-counts">{`Built ${counts.pictureBuilds} · Picture reuse ${counts.policyPicturesReused}`}</Text>
      <View style={styles.controls}>
        {['Near', 'Between', 'Far', 'Tiny'].map((name, index) =>
          <Control key={name} label={name} testID={`lod-${name.toLowerCase()}`} selected={zoom === zooms[index]} onPress={() => setZoom(zooms[index])} />)}
      </View>
      <View style={styles.controls}>
        <Control label="Pan" testID="lod-pan" onPress={() => setPan(pan ? 0 : 16)} />
        <Control label="Move card" testID="lod-move" onPress={move} />
        <Control label="Recolor" testID="lod-recolor" onPress={recolor} />
        <Control label="Reload" testID="lod-reload" onPress={() => engine.replaceDocument(engine.save())} />
        <Control label="Export detail" testID="lod-export" disabled={exportStatus === 'Exporting'} onPress={() => { void exportCard(); }} />
      </View>
      <Text style={styles.text} testID="lod-export-status">{exportStatus}</Text>
      {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#141e2c', padding: 16, gap: 10 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { color: '#f4f8ff', fontWeight: '700', fontSize: 20 },
  text: { color: '#eef5ff' },
});
