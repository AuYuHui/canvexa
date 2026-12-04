import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AppState,
  findNodeHandle,
  ScrollView,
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
import arabicAsset from '../assets/b11/b11-arabic.ttf';
import devanagariAsset from '../assets/b11/b11-devanagari.ttf';
import emojiAsset from '../assets/b11/b11-emoji.ttf';
import { Control } from './control';
import { MediaBenchmark } from './media/media-benchmark';
import { MediaElementBenchmark, type MediaElementKind } from './media/media-element-benchmark';
import { AnimatedImageBenchmark } from './media/animated-image-benchmark';
import { prepareB11RichTextScene } from './fixtures/b11-rich-scene';
import { disposeScene, EDITOR, prepareScene, WORLD_HEIGHT, WORLD_WIDTH, type Fixture, type Scene } from './fixtures/scene';
import { prepareTextScene } from './fixtures/text-scene';
import type { VectorLoad } from './fixtures/vector-load';
import { CanvasHost } from './hosts/canvas-host';
import { GraphiteHost, type ProducerStats, type RecordingStage } from './hosts/graphite-host';
import { LodBenchmark } from './lod-benchmark';
import { RasterBenchmark } from './raster-benchmark';
import { AdaptiveImageBenchmark } from './adaptive-image-benchmark';
import { useBenchmarkCamera } from './probes/camera';
import { armHostReplay, b05EditorHandoffAtLaunch, b10AtLaunch, drawableProbeAtLaunch, editorHandoffProbeAtLaunch, finishHostReplay, hostReplayAtLaunch, vectorReplayAtLaunch } from './probes/presentation-probe';
import { useReplayCadence, type ReplayCadence } from './probes/replay-cadence';
import { SdkBenchmark, type SdkMode } from './sdk-benchmark';
import { Stage4ProbesScreen } from './stage4-probes-screen';

type Host = 'canvas' | 'graphite';
type BenchmarkFixture = Fixture | 'b11-text' | 'b11-rich-text';
type BenchmarkDemo = MediaElementKind | 'animated-images' | 'custom-lod' | 'custom-raster' | 'adaptive-images' | 'b07-mixed' | 'b07-native' | 'stage4-probes';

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
  onRebuildText?: () => void;
}

function Stage({ scene, width, host, fixture, draft, onChangeDraft, onRebuildText }: StageProps) {
  const [editing, setEditing] = useState(false);
  const [inkMode, setInkMode] = useState(false);
  const [cadence, setCadence] = useState<ReplayCadence | null>(null);
  const [running, setRunning] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [message, setMessage] = useState('Ready');
  const [faulted, setFaulted] = useState(false);
  const surface = useRef<ComponentRef<typeof View>>(null);
  const replayCapture = useRef<{ tag: number; armRoundTripMs: number } | null>(null);
  const injectFailure = useSharedValue<RecordingStage | null>(null);
  const scale = width / WORLD_WIDTH;

  const report = useCallback((event: string, fields: Record<string, unknown> = {}) => {
    console.info('[Canvexa M0]', JSON.stringify({ event, host, fixture, generation, ...fields }));
  }, [host, fixture, generation]);

  const onRunEnd = useCallback((completed: boolean) => {
    setRunning(false);
    setMessage(completed ? 'Replay complete' : 'Replay stopped');
    report(completed ? 'replay-complete' : 'replay-stopped');
    const capture = replayCapture.current;
    replayCapture.current = null;
    const finish = finishHostReplay;
    if (capture && finish) {
      setTimeout(() => {
        void finish(capture.tag, completed, capture.armRoundTripMs).then((recorded) => {
          if (!recorded) report('replay-capture-unavailable');
        }).catch(() => report('replay-capture-unavailable'));
      }, 150);
    }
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

  const startRecordedReplay = useEffectEvent((tag: number, armRoundTripMs: number) => {
    replayCapture.current = { tag, armRoundTripMs };
    startReplay();
  });
  useEffect(() => {
    if (hostReplayAtLaunch !== host || fixture !== 'basic' || !armHostReplay) return;
    let canceled = false;
    const arm = armHostReplay;
    const deadline = performance.now() + 2500;
    void (async () => {
      while (!canceled && performance.now() < deadline) {
        const tag = findNodeHandle(surface.current);
        if (tag != null) {
          const started = performance.now();
          const status = await arm(tag);
          if (canceled) return;
          if (status === 'armed') {
            startRecordedReplay(tag, performance.now() - started);
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!canceled) report('replay-arm-timeout');
    })().catch(() => { if (!canceled) report('replay-capture-unavailable'); });
    return () => { canceled = true; };
  }, [fixture, host, report]);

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
        {onRebuildText && (
          <Control label="Rebuild text" testID="b11-p1-rebuild" onPress={onRebuildText} disabled={running} />
        )}
      </View>
      <GestureDetector gesture={gesture}>
        <View ref={surface} collapsable={false} style={[styles.stage, { width, height: WORLD_HEIGHT * scale }]} testID="scene">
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

function BenchmarkScreen({ onMedia, onMediaElement, onSdk, onTopology, onShapes, onContainers, onPaint, onImages, onVectorLoad, onB03, onB04, onB05, onB10, onRasterPressure, onLayout, onFlow, onExport, onText, onTimeline, onAppearance, onVector, onAdvancedPaint, onP1PaintIsolation, onFloatingOrigin, onContainerClips, onCameraWidgets, onSmartGuides, onPersistence, onTransfer, onSvg, onPathEdit, onGroupEdit, onImageCrop, onPathExtension, onInspector }: {
  onMedia: () => void; onSdk: () => void; onTopology: () => void; onShapes: () => void; onContainers: () => void;
  onMediaElement: (kind: BenchmarkDemo) => void;
  onVectorLoad: (kind: VectorLoad) => void;
  onInspector: () => void;
  onAppearance: () => void;
  onB10: () => void;
  onPaint: () => void; onImages: () => void; onB03: () => void; onB04: () => void; onB05: () => void; onRasterPressure: () => void;
  onLayout: () => void; onFlow: () => void; onExport: () => void;
  onText: () => void; onTimeline: () => void; onVector: () => void; onAdvancedPaint: () => void;
  onP1PaintIsolation: () => void; onFloatingOrigin: () => void;
  onContainerClips: () => void; onCameraWidgets: () => void; onSmartGuides: () => void; onPersistence: () => void; onTransfer: () => void;
  onSvg: () => void;
  onPathEdit: () => void;
  onPathExtension: () => void;
  onGroupEdit: () => void;
  onImageCrop: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const [host, setHost] = useState<Host>(hostReplayAtLaunch ?? 'graphite');
  const [fixture, setFixture] = useState<BenchmarkFixture>(hostReplayAtLaunch ? 'basic' : 'mixed');
  const [draft, setDraft] = useState('');
  const [richBuild, setRichBuild] = useState(0);
  const rich = fixture === 'b11-rich-text';
  const textBenchmark = fixture === 'b11-text' || rich;
  const latin = useFont(latinAsset, 10);
  const chinese = useFont(chineseAsset, 10);
  const arabic = useFont(rich ? arabicAsset : null, 10);
  const devanagari = useFont(rich ? devanagariAsset : null, 10);
  const emoji = useFont(rich ? emojiAsset : null, 10);
  const tile = useImage(tileAsset);
  const richResult = useMemo(() => {
    if (!rich || !latin || !chinese || !arabic || !devanagari || !emoji) return null;
    return { build: richBuild, ...prepareB11RichTextScene([latin, chinese, arabic, devanagari, emoji]) };
  }, [rich, latin, chinese, arabic, devanagari, emoji, richBuild]);
  useEffect(() => {
    if (!richResult) return;
    const { build, report: { paragraphs, ...recording } } = richResult;
    for (const paragraph of paragraphs) {
      console.info('[Canvexa B11 P1]', JSON.stringify({ event: 'paragraph', build, ...paragraph }));
    }
    console.info('[Canvexa B11 P1]', JSON.stringify({ event: 'picture-recorded', build, paragraphs: paragraphs.length, ...recording }));
  }, [richResult]);
  const scene = useMemo(
    () => {
      if (fixture === 'b11-rich-text') return richResult?.scene ?? null;
      if (!latin || !chinese) return null;
      if (fixture === 'b11-text') return prepareTextScene(latin, chinese);
      return tile ? prepareScene(fixture, latin, chinese, tile) : null;
    },
    [fixture, latin, chinese, tile, richResult],
  );
  useEffect(() => () => {
    disposeScene(scene);
  }, [scene]);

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
        <Control label="B11 P1" testID="fixture-b11-p1" selected={rich}
          onPress={() => setFixture('b11-rich-text')} />
        <Control label="2,000 shapes" testID="fixture-vector-2000" selected={fixture === 'vector-2000'}
          onPress={() => setFixture('vector-2000')} />
        <Control label="5,000 shapes" testID="fixture-vector-5000" selected={fixture === 'vector-5000'}
          onPress={() => setFixture('vector-5000')} />
      </View>
      {!textBenchmark && <ScrollView style={[styles.destinations, { maxHeight: height * 0.22 }]}
        contentContainerStyle={styles.controls}>
        <Control label="M1 SDK" testID="open-sdk" onPress={onSdk} />
        <Control label="B09 Topology" testID="open-b09" onPress={onTopology} />
        <Control label="Standard shapes" testID="open-shapes" onPress={onShapes} />
        <Control label="Containers" testID="open-containers" onPress={onContainers} />
        <Control label="Paint styles" testID="open-paint" onPress={onPaint} />
        <Control label="Image assets" testID="open-images" onPress={onImages} />
        <Control label="Video element" testID="open-video-element" onPress={() => onMediaElement('video')} />
        <Control label="Audio element" testID="open-audio-element" onPress={() => onMediaElement('audio')} />
        <Control label="Animated images" testID="open-animated-images" onPress={() => onMediaElement('animated-images')} />
        <Control label="B02 Standard" testID="open-b02" onPress={() => onVectorLoad('b02')} />
        <Control label="B03 Images" testID="open-b03" onPress={onB03} />
        <Control label="B04 Editor" testID="open-b04" onPress={onB04} />
        <Control label="B05 Native" testID="open-b05" onPress={onB05} />
        <Control label="B06 High Refresh" testID="open-b06" onPress={() => onVectorLoad('b06')} />
        <Control label="B07 Raster pressure" testID="open-raster-pressure" onPress={onRasterPressure} />
        <Control label="B10 Cold" testID="open-b10" onPress={onB10} />
        <Control label="Layout" testID="open-layout" onPress={onLayout} />
        <Control label="Flow layout" testID="open-flow" onPress={onFlow} />
        <Control label="Export" testID="open-export" onPress={onExport} />
        <Control label="SVG exchange" testID="open-svg" onPress={onSvg} />
        <Control label="Text paragraphs" testID="open-sdk-text" onPress={onText} />
        <Control label="Transform timeline" testID="open-timeline" onPress={onTimeline} />
        <Control label="Appearance timeline" testID="open-appearance" onPress={onAppearance} />
        <Control label="Vector elements" testID="open-vector" onPress={onVector} />
        <Control label="Path editing" testID="open-path-edit" onPress={onPathEdit} />
        <Control label="Custom control points" testID="open-path-extension" onPress={onPathExtension} />
        <Control label="Group editing" testID="open-group-edit" onPress={onGroupEdit} />
        <Control label="Image cropping" testID="open-image-crop" onPress={onImageCrop} />
        <Control label="Advanced paint" testID="open-advanced-paint" onPress={onAdvancedPaint} />
        <Control label="P1 Paint & Masks" testID="open-p1-paint-isolation" onPress={onP1PaintIsolation} />
        <Control label="Floating Origin ±1M" testID="open-floating-origin" onPress={onFloatingOrigin} />
        <Control label="Stage 4 Probes" testID="open-stage4-probes" onPress={() => onMediaElement('stage4-probes')} />
        <Control label="Custom LOD" testID="open-custom-lod" onPress={() => onMediaElement('custom-lod')} />
        <Control label="Raster cache" testID="open-custom-raster" onPress={() => onMediaElement('custom-raster')} />
        <Control label="Adaptive images" testID="open-adaptive-images" onPress={() => onMediaElement('adaptive-images')} />
        <Control label="B07 mixed pressure" testID="open-b07-mixed" onPress={() => onMediaElement('b07-mixed')} />
        <Control label="B07 native media" testID="open-b07-native" onPress={() => onMediaElement('b07-native')} />
        <Control label="Inspector" testID="open-custom-inspector" onPress={onInspector} />
        <Control label="Container clips" testID="open-container-clips" onPress={onContainerClips} />
        <Control label="Camera widgets" testID="open-camera-widgets" onPress={onCameraWidgets} />
        <Control label="Smart guides" testID="open-smart-guides" onPress={onSmartGuides} />
        <Control label="Autosave" testID="open-persistence" onPress={onPersistence} />
        <Control label="Clipboard & package" testID="open-transfer" onPress={onTransfer} />
      </ScrollView>}
      {!Skia.gpu.isAvailable ? (
        <Text accessibilityRole="alert" style={styles.message} testID="gpu-unavailable">
          Graphite GPU unavailable on this device.
        </Text>
      ) : scene ? (
        <Stage key={`${host}-${fixture}`} scene={scene} width={stageWidth}
          host={host} fixture={fixture} draft={draft} onChangeDraft={setDraft}
          onRebuildText={rich ? () => setRichBuild((build) => build + 1) : undefined} />
      ) : (
        <Text style={styles.message}>Loading benchmark assets</Text>
      )}
    </SafeAreaView>
  );
}

export function BenchmarkApp() {
  const [screen, setScreen] = useState<'benchmark' | 'media' | BenchmarkDemo | SdkMode>(
    b10AtLaunch ? 'b10' : b05EditorHandoffAtLaunch ? 'b05' : vectorReplayAtLaunch ?? (drawableProbeAtLaunch || editorHandoffProbeAtLaunch ? 'sdk' : 'benchmark'),
  );
  const goBack = () => setScreen('benchmark');
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" />
        {screen === 'media' && <MediaBenchmark onBack={goBack} />}
        {(screen === 'video' || screen === 'audio') && <MediaElementBenchmark key={screen} kind={screen} onBack={goBack} />}
        {screen === 'animated-images' && <AnimatedImageBenchmark onBack={goBack} />}
        {screen === 'custom-lod' && <LodBenchmark onBack={goBack} />}
        {screen === 'custom-raster' && <RasterBenchmark onBack={goBack} />}
        {screen === 'adaptive-images' && <AdaptiveImageBenchmark onBack={goBack} />}
        {screen === 'b07-mixed' && <AdaptiveImageBenchmark onBack={goBack} mixed />}
        {screen === 'b07-native' && <AdaptiveImageBenchmark onBack={goBack} mixed nativeMedia />}
        {screen === 'stage4-probes' && <Stage4ProbesScreen onBack={goBack} />}
        {screen !== 'benchmark' && screen !== 'media' && screen !== 'video' && screen !== 'audio' && screen !== 'animated-images'
          && screen !== 'custom-lod' && screen !== 'custom-raster' && screen !== 'adaptive-images'
          && screen !== 'b07-mixed' && screen !== 'b07-native' && screen !== 'stage4-probes' && (
          <SdkBenchmark key={screen} onBack={goBack} mode={screen} />
        )}
        {screen === 'benchmark' && <BenchmarkScreen onMedia={() => setScreen('media')} onMediaElement={setScreen} onSdk={() => setScreen('sdk')}
          onTopology={() => setScreen('topology')} onShapes={() => setScreen('shapes')} onContainers={() => setScreen('containers')}
          onPaint={() => setScreen('paint')} onImages={() => setScreen('images')} onVectorLoad={setScreen} onB03={() => setScreen('b03')}
          onB04={() => setScreen('b04')} onB05={() => setScreen('b05')} onRasterPressure={() => setScreen('raster-pressure')}
          onB10={() => setScreen('b10')}
          onLayout={() => setScreen('layout')} onFlow={() => setScreen('flow')}
          onExport={() => setScreen('export')} onText={() => setScreen('text')} onTimeline={() => setScreen('timeline')}
          onAppearance={() => setScreen('appearance')}
          onVector={() => setScreen('vector')} onAdvancedPaint={() => setScreen('advanced-paint')}
          onP1PaintIsolation={() => setScreen('p1-paint-isolation')} onFloatingOrigin={() => setScreen('floating-origin')}
          onContainerClips={() => setScreen('container-clips')} onCameraWidgets={() => setScreen('camera-widgets')}
          onSmartGuides={() => setScreen('smart-guides')} onPersistence={() => setScreen('persistence')}
          onTransfer={() => setScreen('transfer')} onSvg={() => setScreen('svg')} onPathEdit={() => setScreen('path-edit')}
          onGroupEdit={() => setScreen('group-edit')} onImageCrop={() => setScreen('image-crop')}
          onInspector={() => setScreen('inspector')}
          onPathExtension={() => setScreen('path-extension')} />}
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
  destinations: { alignSelf: 'stretch', flexGrow: 0 },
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
