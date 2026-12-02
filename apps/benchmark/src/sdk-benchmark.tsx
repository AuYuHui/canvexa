import { CanvasEngine } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, useFont, useImage, type SkFont, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import latinAsset from '../assets/noto-sans-latin.ttf';
import tileAsset from '../assets/fixture-tile.png';
import { Control } from './control';
import { BACKGROUND, WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import { GraphiteHost } from './hosts/graphite-host';
import { useSdkInteraction } from './sdk-interaction';
import { useSdkStall } from './sdk-stall';

function makeDocument() {
  const engine = new CanvasEngine('m1-graphite');
  engine.register(exampleCard);
  engine.transaction('Seed M1 fixture', (tx) => {
    tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });
    tx.create({ id: 'cards', type: 'group' });
    tx.create({ id: 'source', type: exampleCard.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 76, 156] }, props: { label: 'Source card', allowOutput: true } });
    tx.create({ id: 'target', type: exampleCard.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 388, 274] }, props: { label: 'Target card', allowOutput: false } });
    tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
      props: { assetId: 'tile', width: 80, height: 80 } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire');
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function SdkStage({ width, font, tile }: { width: number; font: SkFont; tile: SkImage }) {
  const [engine] = useState(makeDocument);
  const { frame, gesture, document, status, zoom, changeHistory } = useSdkInteraction(engine, width, font, tile);
  const { stall, armed, report, onSubmit } = useSdkStall();
  const injectFailure = useSharedValue(false);
  const [failure, setFailure] = useState('');
  const onFault = useCallback((stage: string, detail: string) => setFailure(stage + ' · ' + detail), []);
  const onStats = useCallback(() => {}, []);
  const source = document.elements.source?.transform.matrix;
  return (
    <>
      <View style={styles.controls}>
        <Control label="Undo" testID="sdk-undo" disabled={!engine.canUndo} onPress={() => changeHistory('undo')} />
        <Control label="Redo" testID="sdk-redo" disabled={!engine.canRedo} onPress={() => changeHistory('redo')} />
        <Control label="Stall JS 8 s" testID="sdk-stall" disabled={armed} onPress={stall} />
      </View>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={[styles.stage, { width, height: width * WORLD_HEIGHT / WORLD_WIDTH }]} testID="sdk-stage">
          <GraphiteHost frame={frame} injectFailure={injectFailure} onFault={onFault} onStats={onStats} onSdkSubmit={onSubmit} />
        </View>
      </GestureDetector>
      <Text style={styles.text} testID="sdk-position">
        Revision {document.documentRevision}{source ? ' · Source ' + Math.round(source[4]) + ', ' + Math.round(source[5]) : ''}
      </Text>
      <Text style={styles.text} testID="sdk-zoom">Zoom {zoom.toFixed(2)}×</Text>
      {report ? <Text style={styles.text} testID="sdk-stall-result">{report}</Text> : null}
      {failure || status ? <Text style={styles.text} accessibilityRole="alert">{failure || status}</Text> : null}
    </>
  );
}

export function SdkBenchmark({ onBack }: { onBack: () => void }) {
  const { width } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const font = useFont(latinAsset, 16);
  const tile = useImage(tileAsset);
  const available = Skia.gpu.isAvailable;
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID="sdk-back" onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title}>M1 SDK · GraphiteView</Text>
      </View>
      {available && font && tile ? (
        <SdkStage key={stageWidth} width={stageWidth} font={font} tile={tile} />
      ) : (
        <Text style={styles.text}>{available ? 'Loading benchmark assets' : 'Graphite GPU unavailable'}</Text>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  controls: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  stage: { backgroundColor: BACKGROUND, overflow: 'hidden' },
  title: { color: '#f1f5fa', fontSize: 20, fontWeight: '700' },
  text: { color: '#d3e0ef' },
});
