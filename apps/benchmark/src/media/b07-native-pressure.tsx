import { CanvasError, CanvasExporter, getCanvasAudioTarget, getCanvasVideoTarget, type CanvasEngine,
  type CanvasMediaTarget, type ExportJob, type ExportSnapshot } from '@canvexa/core';
import { createSkiaExportRenderer, type SkiaExportRendererOptions } from '@canvexa/react-native';
import { CanvasAudioPlayer, type CanvasAudioPlayback } from '@canvexa/react-native/audio';
import { CanvasVideoPlayer, type CanvasVideoPlayback } from '@canvexa/react-native/video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Control } from '../control';

export function useB07PressureExport(engine: CanvasEngine, pinImages: SkiaExportRendererOptions['pinImages'],
  elementIds: readonly string[], enabled: boolean) {
  const exporter = useMemo(() => enabled ? new CanvasExporter(createSkiaExportRenderer({ pinImages })) : null, [enabled, pinImages]);
  const active = useRef<{ snapshot: ExportSnapshot; job: ExportJob } | null>(null);
  const [status, setStatus] = useState('Export idle');
  const [admission, setAdmission] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => () => {
    const current = active.current;
    active.current = null;
    current?.job.cancel();
  }, [exporter]);

  const start = () => {
    if (!exporter) return;
    const busy = active.current;
    try {
      const snapshot = busy?.snapshot ?? exporter.capture(engine, { format: 'png', target: { elementIds } });
      const job = exporter.start(snapshot);
      const revision = snapshot.stamp.documentRevision;
      active.current = { snapshot, job };
      setStatus(`Exporting Revision ${revision}`);
      setAdmission('');
      setPending(true);
      console.info('[Canvexa B07 native]', JSON.stringify({ event: 'export-started', revision, at: performance.now() }));
      void job.result.then(({ bytes, placeholderAssetIds }) => {
        if (active.current?.job !== job) return;
        setStatus(`PNG ready · Revision ${revision} · ${snapshot.width} × ${snapshot.height}`);
        console.info('[Canvexa B07 native]', JSON.stringify({ event: 'export-completed', revision,
          size: [snapshot.width, snapshot.height], bytes: bytes.length, signature: [...bytes.subarray(0, 8)],
          placeholders: placeholderAssetIds.length, at: performance.now() }));
      }).catch((failure: unknown) => {
        if (active.current?.job !== job) return;
        const code = failure instanceof CanvasError ? failure.code : 'EXPORT_FAILED';
        setStatus(code);
        console.info('[Canvexa B07 native]', JSON.stringify({ event: 'export-ended', code, revision, at: performance.now() }));
      }).finally(() => {
        if (active.current?.job !== job) return;
        active.current = null;
        setPending(false);
      });
    } catch (failure) {
      const code = failure instanceof CanvasError ? failure.code : 'EXPORT_FAILED';
      if (busy) setAdmission(code);
      else setStatus(code);
      console.info('[Canvexa B07 native]', JSON.stringify({ event: 'export-refused', code, at: performance.now() }));
    }
  };
  return { start, cancel: () => active.current?.job.cancel(), status, admission, pending, visible: !!exporter };
}

type Transport = Pick<CanvasAudioPlayback, 'time' | 'duration' | 'playing' | 'play' | 'pause'>;

function NativeTransport({ kind, playback, ready, firstFrame, error }: {
  kind: 'video' | 'audio'; playback: Transport; ready: boolean; firstFrame?: boolean; error?: string | null;
}) {
  const { time, duration, playing } = playback;
  useEffect(() => {
    console.info('[Canvexa B07 native]', JSON.stringify({ event: 'playback', kind, time, duration, playing, ready,
      firstFrame, error: !!error, at: performance.now() }));
  }, [kind, time, duration, playing, ready, firstFrame, error]);
  return <View style={styles.transport}>
    <Control testID={`b07-${kind}-play`} label={`${playing ? 'Pause' : 'Play'} ${kind}`} disabled={!playing && !ready}
      onPress={playing ? playback.pause : playback.play} />
    <Text style={styles.text} testID={`b07-${kind}-status`}>
      {`${playing ? 'Playing' : 'Paused'} · ${error ? 'Error' : ready ? 'Ready' : 'Loading'}${firstFrame ? ' · First frame' : ''}`}
    </Text>
    <Text style={styles.text} testID={`b07-${kind}-time`}>{`${time.toFixed(2)} / ${duration.toFixed(2)} s`}</Text>
  </View>;
}

function VideoControls({ playback }: { playback: CanvasVideoPlayback }) {
  return <NativeTransport kind="video" playback={playback} ready={playback.status === 'readyToPlay'}
    firstFrame={playback.firstFrame} error={playback.error} />;
}

function AudioControls({ playback }: { playback: CanvasAudioPlayback }) {
  return <NativeTransport kind="audio" playback={playback} ready={playback.ready} error={playback.error} />;
}

export function B07NativeMedia({ engine }: { engine: CanvasEngine }) {
  const [targets, setTargets] = useState<{ video: CanvasMediaTarget; audio: CanvasMediaTarget } | null>(null);
  const [closed, setClosed] = useState(false);
  const onInvalidated = useCallback(() => {
    setTargets(null);
    setClosed(true);
    console.info('[Canvexa B07 native]', JSON.stringify({ event: 'routes-retired', at: performance.now() }));
  }, []);
  const toggle = () => {
    setClosed(false);
    if (targets) {
      setTargets(null);
      return;
    }
    const video = getCanvasVideoTarget(engine, 'b07-video');
    const audio = getCanvasAudioTarget(engine, 'b07-audio');
    if (video && audio) setTargets({ video, audio });
  };
  return <View style={styles.panel}>
    <View style={styles.row}>
      <Control testID="b07-native-open" label={targets ? 'Close players' : 'Open players'} onPress={toggle} />
      {closed && <Text style={styles.text} testID="b07-native-retired">Players closed after reload</Text>}
    </View>
    {targets && <View style={styles.row}>
      <CanvasVideoPlayer engine={engine} target={targets.video} style={styles.video} muted controls={VideoControls} onInvalidated={onInvalidated} />
      <CanvasAudioPlayer engine={engine} target={targets.audio} controls={AudioControls} onInvalidated={onInvalidated} />
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: 5 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  video: { width: 112, height: 63, backgroundColor: '#101722' },
  transport: { gap: 2, alignItems: 'flex-start' },
  text: { color: '#eef5ff' },
});
