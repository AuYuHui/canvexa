import { CanvasEngine, isJsonObject } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, useImage, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import tileAsset from '../assets/fixture-tile.png';
import { Control } from './control';
import { BACKGROUND, WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import { createTopologyEngine, topologyTitle, TOPOLOGY_PROFILES, type TopologyProfile } from './fixtures/topology';
import { GraphiteHost, type RecordingStage } from './hosts/graphite-host';
import { drawableProbeAtLaunch, usePresentationProbe } from './probes/presentation-probe';
import { useTopologyProbe } from './probes/topology';
import { useSdkInteraction } from './sdk-interaction';
import { useSdkStall } from './sdk-stall';
import { SdkTextEditor } from './sdk-text-editor';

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
    tx.create({ id: 'other-group', type: 'group', transform: { matrix: [1, 0, 0, 1, 388, 395] } });
    tx.create({ id: 'alternate', type: exampleCard.type, parentId: 'other-group',
      props: { label: 'Alternate card', allowOutput: true } });
    tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
      props: { assetId: 'tile', width: 80, height: 80 } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire', {
      label: 'Depends on', style: { arrowheads: 'target' },
    });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function SdkStage({ width, tile, onBack, profile, onNextProfile }: {
  width: number; tile: SkImage; onBack: () => void; profile?: TopologyProfile; onNextProfile: () => void;
}) {
  const [engine] = useState(() => profile ? createTopologyEngine(profile) : makeDocument());
  const probe = usePresentationProbe();
  const {
    frame, gesture, document, status, zoom, editor, requestAction, requestEdit, commitEdit, cancelEdit,
    onEditorActivationFailure, onEditorSceneObserved,
  } = useSdkInteraction(engine, width, tile, probe.available, profile !== undefined);
  const { stall, armed, report, onSubmit } = useSdkStall();
  const { onFrame: onTopologyFrame, summary } = useTopologyProbe(profile?.id);
  const injectFailure = useSharedValue<RecordingStage | null>(null);
  const [failure, setFailure] = useState('');
  const onFault = useCallback((stage: string, detail: string) => setFailure(stage + ' · ' + detail), []);
  const onStats = useCallback(() => {}, []);
  const source = document.elements.source;
  const matrix = source?.transform.matrix;
  const label = source && isJsonObject(source.props) ? source.props.label : null;
  const wire = document.elements.wire;
  const connectorRoute = wire && isJsonObject(wire.props) ? wire.props.route : null;
  const editing = editor !== null;
  const retiringTo = editor?.retiringTo;
  const routeEpoch = editor?.session.snapshot.routeEpoch;
  const retiring = retiringTo != null;
  const sample = probe.sample;
  useEffect(() => {
    if (drawableProbeAtLaunch) sample(undefined, 'drawable');
  }, [sample]);
  const checkEditorWindow = useCallback(() => {
    if (!retiringTo || routeEpoch === undefined) return;
    sample({ stamp: retiringTo, routeEpoch, onObserved: onEditorSceneObserved });
  }, [onEditorSceneObserved, retiringTo, routeEpoch, sample]);
  useEffect(checkEditorWindow, [checkEditorWindow]);
  return (
    <>
      <View style={styles.controls}>
        <Control label="Back" testID="sdk-back" disabled={editing} onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title} testID={profile ? 'b09-profile' : undefined}>
          {profile ? 'B09 · ' + topologyTitle(profile) : 'M1 SDK · GraphiteView'}
        </Text>
      </View>
      <View style={styles.controls}>
        <Control label="Undo" testID="sdk-undo" disabled={editing || !engine.canUndo} onPress={() => requestAction('undo')} />
        <Control label="Redo" testID="sdk-redo" disabled={editing || !engine.canRedo} onPress={() => requestAction('redo')} />
        <Control label="Stall JS 8 s" testID="sdk-stall" disabled={editing || armed} onPress={stall} />
      </View>
      <View style={styles.controls}>
        {profile ? <Control label="Next load" testID="b09-next" disabled={armed} onPress={onNextProfile} />
          : editing ? <Control label="Cancel edit" testID="sdk-cancel-text" disabled={retiring} onPress={cancelEdit} />
            : <Control label="Edit source label" testID="sdk-edit-text" disabled={armed} onPress={() => requestEdit('source')} />}
        <Control label="Save & reload" testID="sdk-reload" disabled={editing || armed} onPress={() => requestAction('reload')} />
      </View>
      {probe.available && (
        retiring
          ? <Control label="Retry window check" testID="sdk-retry-window"
              disabled={probe.sampling} onPress={checkEditorWindow} />
          : <Control label="Sample window scene" testID="sdk-sample-scene"
              disabled={probe.sampling || editing || armed} onPress={() => sample()} />
      )}
      <View style={[styles.stage, { width, height: width * WORLD_HEIGHT / WORLD_WIDTH }]} testID="sdk-stage">
        <GestureDetector gesture={gesture}>
          <View ref={probe.parent} collapsable={false} style={StyleSheet.absoluteFill}>
            <GraphiteHost frame={frame} injectFailure={injectFailure} onFault={onFault} onStats={onStats} onSdkSubmit={onSubmit}
              onTopologyFrame={profile ? onTopologyFrame : undefined}
              probeTarget={probe.target} onProbeSubmitted={probe.onSubmitted} />
          </View>
        </GestureDetector>
        {editor && <SdkTextEditor key={editor.session.snapshot.routeEpoch} session={editor.session} placement={editor.placement}
          retiring={retiring} onCommit={commitEdit} onActivationFailure={onEditorActivationFailure} />}
      </View>
      <Text style={styles.text} testID="sdk-position">
        Revision {document.documentRevision}{matrix ? ' · Source ' + Math.round(matrix[4]) + ', ' + Math.round(matrix[5]) : ''}
      </Text>
      {typeof label === 'string' && <Text style={styles.text} testID="sdk-committed-label">Label · {label}</Text>}
      <Text style={styles.text} testID="sdk-zoom">Zoom {zoom.toFixed(2)}×</Text>
      <View style={styles.controls}>
        {typeof connectorRoute === 'string' && <Control label={'Route · ' + connectorRoute} testID="sdk-connector-route"
          disabled={editing || armed} onPress={() => requestAction('cycle-connector-route')} />}
        {probe.drawableAvailable && <Control label="Sample Metal drawable" testID="sdk-sample-drawable"
          disabled={probe.sampling || editing || armed} onPress={() => probe.sample(undefined, 'drawable')} />}
      </View>
      {probe.result ? <Text style={styles.text} testID="sdk-sample-result">{probe.result}</Text> : null}
      {report ? <Text style={styles.text} testID="sdk-stall-result">{report}</Text> : null}
      {summary ? <Text style={styles.text} testID="b09-result" accessibilityLiveRegion="polite">{summary}</Text> : null}
      {failure || status ? <Text style={styles.text} testID="sdk-status" accessibilityLiveRegion="polite">{failure || status}</Text> : null}
    </>
  );
}

export function SdkBenchmark({ onBack, topology = false }: { onBack: () => void; topology?: boolean }) {
  const { width } = useWindowDimensions();
  const [profileIndex, setProfileIndex] = useState(0);
  const profile = topology ? TOPOLOGY_PROFILES[profileIndex] : undefined;
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const tile = useImage(tileAsset);
  const available = Skia.gpu.isAvailable;
  return (
    <SafeAreaView style={styles.screen}>
      {available && tile ? <SdkStage key={profile?.id ?? 'm1'} width={stageWidth} tile={tile} onBack={onBack} profile={profile}
          onNextProfile={() => setProfileIndex((index) => (index + 1) % TOPOLOGY_PROFILES.length)} />
        : <>
            <Control label="Back" testID="sdk-back" onPress={onBack} />
            <Text style={styles.text}>{available ? 'Loading benchmark assets' : 'Graphite GPU unavailable'}</Text>
          </>}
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
