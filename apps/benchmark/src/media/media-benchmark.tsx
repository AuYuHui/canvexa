import { useCallback, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Control } from '../control';
import { useMediaCamera } from './camera';
import { MediaRenderer, type Sample } from './renderer';
import { useThumbnailLoader } from './thumbnail-loader';
import { probeTextureHandles, useVideoTextures, type VideoFrames, type VideoStatus } from './video-textures';

const photoOptions = [200, 350, 500];
const videoOptions = [0, 2, 4];

function MediaStage({ count, videoCount }: { count: number; videoCount: number }) {
  const { width, height } = useWindowDimensions();
  const sceneWidth = Math.max(1, Math.min(460, width - 32));
  const sceneHeight = Math.max(170, Math.min(440, height - 335));
  const photos = useSharedValue<SkImage[]>([]);
  const videos = useSharedValue<VideoFrames>({ revision: 0, images: [] });
  const sampleActive = useSharedValue(false);
  const [ready, setReady] = useState(0);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [sample, setSample] = useState<Sample | null>(null);
  const [videoStatus, setVideoStatus] = useState<VideoStatus>({ copies: [], errors: [] });
  const [error, setError] = useState('');
  const camera = useMediaCamera(sceneWidth, sceneHeight, count);

  const onLoaded = useCallback((total: number, elapsedMs: number) => {
    setReady(total);
    if (total === count) {
      setLoadMs(elapsedMs);
      console.info('[Canvexa media]', JSON.stringify({ event: 'textures-ready', total, elapsedMs }));
    }
  }, [count]);

  const onError = useCallback((message: string) => {
    setError(message);
    setRunning(false);
  }, []);

  const onSample = useCallback((result: Sample) => {
    setSample(result);
    setRunning(false);
    console.info('[Canvexa media]', JSON.stringify({ event: 'sample', count, videoCount, ...result }));
  }, [count, videoCount]);

  useThumbnailLoader(count, photos, onLoaded, onError);
  useVideoTextures(videoCount, videos, setVideoStatus);

  return (
    <>
      <View style={styles.controls}>
        <Control label={running ? 'Sampling…' : 'Sample 20 s'} testID="media-sample" disabled={running}
          onPress={() => { setSample(null); setRunning(true); sampleActive.set(true); }} />
        <Control label="Reset camera" testID="media-reset" onPress={camera.reset} />
      </View>
      <GestureDetector gesture={camera.gesture}>
        <View testID="media-scene" collapsable={false} style={[styles.scene, { width: sceneWidth, height: sceneHeight }]}>
          <MediaRenderer photos={photos} videos={videos}
            x={camera.x} y={camera.y} zoom={camera.zoom}
            sampleActive={sampleActive} onSample={onSample} onError={onError} />
        </View>
      </GestureDetector>
      <Text testID="media-photos" style={styles.status}>
        {ready}/{count} mipmapped photos{loadMs === null ? '' : ` · ${Math.round(loadMs)} ms to prepare`}
      </Text>
      {videoCount > 0 && (
        <Text testID="media-video" style={styles.status}>
          GPU video copies · {videoStatus.copies.length ? videoStatus.copies.join(' / ') : 'opening clips'}
        </Text>
      )}
      {[error, ...videoStatus.errors].filter(Boolean).map((message) => (
        <Text key={message} accessibilityRole="alert" style={styles.error}>{message}</Text>
      ))}
      {sample && (
        <Text testID="media-sample-result" style={styles.status}>
          {sample.submissions} submissions · {sample.queueSkips} queue skips · {sample.maxPhotos} photos / {sample.maxVideos} videos visible
          {'\n'}UI frame callbacks {sample.callbacks} · gaps &gt;25 ms {sample.gapsOver25Ms}
        </Text>
      )}
    </>
  );
}

export function MediaBenchmark({ onBack }: { onBack: () => void }) {
  const [count, setCount] = useState(200);
  const [videos, setVideos] = useState(2);
  const [probe, setProbe] = useState('');
  const [probing, setProbing] = useState(false);

  const runProbe = async () => {
    setProbing(true);
    try {
      await probeTextureHandles();
      setProbe('GPUTexture + raw WGPUTexture verified');
    } catch (error) {
      setProbe(String(error));
    } finally {
      setProbing(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID="media-back" onPress={onBack} />
        <Text style={styles.title}>Media stress</Text>
        <Control label="Probe handles" testID="media-probe" disabled={probing} onPress={runProbe} />
      </View>
      <View style={styles.controls}>
        {photoOptions.map((value) => (
          <Control key={value} label={`${value} photos`} testID={`media-photos-${value}`}
            selected={count === value} onPress={() => setCount(value)} />
        ))}
      </View>
      <View style={styles.controls}>
        {videoOptions.map((value) => (
          <Control key={value} label={`${value} videos`} testID={`media-videos-${value}`}
            selected={videos === value} onPress={() => setVideos(value)} />
        ))}
      </View>
      {Skia.gpu.isAvailable ? (
        <MediaStage key={`${count}-${videos}`} count={count} videoCount={videos} />
      ) : (
        <Text accessibilityRole="alert" style={styles.error}>Graphite GPU unavailable.</Text>
      )}
      {probe !== '' && <Text testID="media-probe-result" style={styles.status}>{probe}</Text>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 16, alignItems: 'center', gap: 5 },
  controls: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '700', color: '#f1f5fa' },
  scene: { overflow: 'hidden', backgroundColor: '#111a28' },
  status: { color: '#d3e0ef', fontSize: 13, textAlign: 'center' },
  error: { color: '#ffc2be', fontSize: 13, textAlign: 'center' },
});
