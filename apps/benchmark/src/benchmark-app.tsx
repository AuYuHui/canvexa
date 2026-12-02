import { useCallback, useMemo, useState } from 'react';
import {
  AppState,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, useFont, useImage } from 'react-native-skia';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import tileAsset from '../assets/fixture-tile.png';
import latinAsset from '../assets/noto-sans-latin.ttf';
import chineseAsset from '../assets/noto-sans-sc-fixture.ttf';
import { Control } from './control';
import { MediaBenchmark } from './media/media-benchmark';
import { EDITOR, prepareScene, WORLD_HEIGHT, WORLD_WIDTH, type Fixture, type Scene } from './fixtures/scene';
import { prepareTextScene } from './fixtures/text-scene';
import { CanvasHost } from './hosts/canvas-host';
import { GraphiteHost, type ProducerStats, type RecordingStage } from './hosts/graphite-host';
import { useBenchmarkCamera } from './probes/camera';
import { drawableProbeAtLaunch } from './probes/presentation-probe';
import { useReplayCadence, type ReplayCadence } from './probes/replay-cadence';
import { SdkBenchmark } from './sdk-benchmark';

type Host = 'canvas' | 'graphite';
type BenchmarkFixture = Fixture | 'b11-text';

const faultControls: readonly { stage: RecordingStage; label: string; testID: string }[] = [
  { stage: 'beginRecording', label: 'Fail begin', testID: 'inject-fault-begin' },
  { stage: 'draw', label: 'Fail next draw', testID: 'inject-fault' },
  { stage: 'finishRecording', label: 'Fail finish', testID: 'inject-fault-finish' },
  { stage: 'submit', label: 'Fail submit', testID: 'inject-fault-submit' },
];

interface StageProps {
  scene: Scene;
  width: number;
  host: Host;
  fixture: BenchmarkFixture;
  draft: string;
  onChangeDraft: (value: string) => void;
}

function Stage({ scene, width, host, fixture, draft, onChangeDraft }: StageProps) {
  const [editing, setEditing] = useState(false);
  const [inkMode, setInkMode] = useState(false);
  const [cadence, setCadence] = useState<ReplayCadence | null>(null);
  const [running, setRunning] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [message, setMessage] = useState('Ready');
  const [faulted, setFaulted] = useState(false);
  const injectFailure = useSharedValue<RecordingStage | null>(null);
  const scale = width / WORLD_WIDTH;

  const report = useCallback((event: string, fields: Record<string, unknown> = {}) => {
    console.info('[Canvexa M0]', JSON.stringify({ event, host, fixture, generation, ...fields }));
  }, [host, fixture, generation]);

  const onRunEnd = useCallback((completed: boolean) => {
    setRunning(false);
    setMessage(completed ? 'Replay complete' : 'Replay stopped');
    report(completed ? 'replay-complete' : 'replay-stopped');
  }, [report]);

  const { frame, gesture, reset, run } = useBenchmarkCamera(width, !editing && !running, onRunEnd, scene.inkEnabled, inkMode);
  const onCadence = useCallback((result: ReplayCadence) => {
    setCadence(result);
    report('replay-ui-cadence', { ...result });
  }, [report]);
  useReplayCadence(frame, onCadence);

  const onFault = useCallback((stage: string, detail: string) => {
    setFaulted(true);
    setMessage(`Stopped at ${stage}. Remount to recover.`);
    report('recording-fault', { stage, detail });
  }, [report]);

  const onStats = useCallback((result: ProducerStats) => {
    report('producer-stats', { ...result });
  }, [report]);

  const remount = () => {
    reset();
    setRunning(false);
    setEditing(false);
    injectFailure.set(null);
    setFaulted(false);
    setGeneration((value) => value + 1);
    setMessage('Surface remounted');
    report('remount', { nextGeneration: generation + 1 });
  };

  const startReplay = () => {
    setRunning(true);
    setCadence(null);
    setMessage('Replaying · 5 s warmup, 20 s sample');
    report('replay-start', { warmupMs: 5000, sampleMs: 20000 });
    run();
  };

  const stallJS = () => {
    report('js-stall-start', { durationMs: 500 });
    const end = performance.now() + 500;
    while (performance.now() < end) {
      // Intentional, bounded fault injection for the benchmark.
    }
    report('js-stall-end');
  };

  const toggleEditor = () => {
    reset();
    setEditing(!editing);
    setMessage(editing ? 'Editor closed' : 'Editor open');
    report(editing ? 'editor-close' : 'editor-open');
  };

  const recordInput = (value: string) => {
    onChangeDraft(value);
    report('native-text-change', { length: value.length });
  };

  return (
    <>
      <View style={styles.controls}>
        <Control label={running ? 'Stop replay' : 'Run 25 s'} testID="replay"
          onPress={running ? reset : startReplay} disabled={editing} />
        {scene.inkEnabled ? (
          <Control label="Ink" testID="ink-mode" selected={inkMode}
            onPress={() => setInkMode(!inkMode)} disabled={running} />
        ) : (fixture === 'mixed' || fixture === 'text') && (
          <Control label={editing ? 'Close editor' : 'Edit in place'} testID="edit"
            onPress={toggleEditor} disabled={running} />
        )}
        <Control label="Remount" testID="remount" onPress={remount} />
      </View>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={[styles.stage, { width, height: WORLD_HEIGHT * scale }]} testID="scene">
          {host === 'canvas' ? (
            <CanvasHost key={generation} scene={scene} frame={frame} />
          ) : (
            <GraphiteHost key={generation} scene={scene} frame={frame}
              injectFailure={injectFailure} onFault={onFault} onStats={onStats} />
          )}
          {editing && (
            <TextInput
              accessibilityLabel="In-place text"
              maxLength={120}
              onBlur={() => report('native-blur')}
              onChangeText={recordInput}
              onFocus={() => report('native-focus', { appState: AppState.currentState })}
              onSubmitEditing={toggleEditor}
              placeholder="Enter text"
              returnKeyType="done"
              style={[styles.editor, {
                left: EDITOR.x * scale,
                top: EDITOR.y * scale,
                width: EDITOR.width * scale,
                height: EDITOR.height * scale,
              }]}
              testID="native-editor"
              value={draft}
            />
          )}
        </View>
      </GestureDetector>
      <View style={styles.controls}>
        <Control label="Stall JS 500 ms" testID="stall" onPress={stallJS} disabled={editing} />
        {host === 'graphite' && faultControls.map(({ stage, label, testID }) => (
          <Control key={stage} label={label} testID={testID}
            onPress={() => injectFailure.set(stage)} disabled={editing || faulted} />
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.message} testID="stage-status">{message}</Text>
      {cadence && (
        <Text testID="replay-cadence" style={styles.message}>
          UI callbacks {cadence.callbacks} · gaps &gt;25 ms {cadence.gapsOver25Ms}
        </Text>
      )}
    </>
  );
}

function BenchmarkScreen({ onMedia, onSdk, onTopology }: {
  onMedia: () => void; onSdk: () => void; onTopology: () => void;
}) {
  const { width } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const [host, setHost] = useState<Host>('graphite');
  const [fixture, setFixture] = useState<BenchmarkFixture>('mixed');
  const [draft, setDraft] = useState('');
  const latin = useFont(latinAsset, 10);
  const chinese = useFont(chineseAsset, 10);
  const tile = useImage(tileAsset);
  const scene = useMemo(
    () => {
      if (!latin || !chinese) return null;
      if (fixture === 'b11-text') return prepareTextScene(latin, chinese);
      return tile ? prepareScene(fixture, latin, chinese, tile) : null;
    },
    [fixture, latin, chinese, tile],
  );

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Canvexa Benchmark</Text>
        <Control label="Media stress" testID="open-media" onPress={onMedia} />
      </View>
      <View style={styles.controls}>
        <Control label="Canvas" testID="host-canvas" selected={host === 'canvas'}
          onPress={() => setHost('canvas')} />
        <Control label="GraphiteView" testID="host-graphite" selected={host === 'graphite'}
          onPress={() => setHost('graphite')} />
      </View>
      <View style={styles.controls}>
        <Control label="B01 Basic" testID="fixture-basic" selected={fixture === 'basic'}
          onPress={() => setFixture('basic')} />
        <Control label="Mixed scene" testID="fixture-mixed" selected={fixture === 'mixed'}
          onPress={() => setFixture('mixed')} />
        <Control label="Dense text" testID="fixture-text" selected={fixture === 'text'}
          onPress={() => setFixture('text')} />
      </View>
      <View style={styles.controls}>
        <Control label="B11 Text" testID="fixture-b11-text" selected={fixture === 'b11-text'}
          onPress={() => setFixture('b11-text')} />
        <Control label="2,000 shapes" testID="fixture-vector-2000" selected={fixture === 'vector-2000'}
          onPress={() => setFixture('vector-2000')} />
        <Control label="5,000 shapes" testID="fixture-vector-5000" selected={fixture === 'vector-5000'}
          onPress={() => setFixture('vector-5000')} />
      </View>
      <View style={styles.controls}>
        <Control label="M1 SDK" testID="open-sdk" onPress={onSdk} />
        <Control label="B09 Topology" testID="open-b09" onPress={onTopology} />
      </View>
      {!Skia.gpu.isAvailable ? (
        <Text accessibilityRole="alert" style={styles.message} testID="gpu-unavailable">
          Graphite GPU unavailable on this device.
        </Text>
      ) : scene ? (
        <Stage key={`${host}-${fixture}`} scene={scene} width={stageWidth}
          host={host} fixture={fixture} draft={draft} onChangeDraft={setDraft} />
      ) : (
        <Text style={styles.message}>Loading benchmark assets</Text>
      )}
    </SafeAreaView>
  );
}

export function BenchmarkApp() {
  const [screen, setScreen] = useState<'benchmark' | 'media' | 'sdk' | 'topology'>(drawableProbeAtLaunch ? 'sdk' : 'benchmark');
  const goBack = () => setScreen('benchmark');
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" />
        {screen === 'media' && <MediaBenchmark onBack={goBack} />}
        {screen === 'sdk' && <SdkBenchmark onBack={goBack} />}
        {screen === 'topology' && <SdkBenchmark onBack={goBack} topology />}
        {screen === 'benchmark' && <BenchmarkScreen onMedia={() => setScreen('media')} onSdk={() => setScreen('sdk')}
          onTopology={() => setScreen('topology')} />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#101722' },
  screen: { flex: 1, alignItems: 'center', gap: 6, paddingHorizontal: 16 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  title: { color: '#f1f5fa', fontSize: 23, fontWeight: '700', marginVertical: 6 },
  controls: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 5 },
  stage: { overflow: 'hidden', backgroundColor: '#101722' },
  editor: {
    position: 'absolute',
    backgroundColor: '#dce8f6',
    color: '#202f42',
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 0,
  },
  message: { color: '#d3e0ef', textAlign: 'center' },
});
