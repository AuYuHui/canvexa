import { getCanvasVideoTarget, type CanvasEngine, type CanvasVideoTarget } from '@canvexa/core';
import { useVideoPlayer, VideoView, type VideoPlayer, type VideoPlayerStatus } from 'expo-video';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import { useCanvasMediaActivity, useCanvasMediaRoute } from './media-playback.js';

export interface CanvasVideoPlayback {
  readonly status: VideoPlayerStatus;
  readonly time: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly firstFrame: boolean;
  readonly foreground: boolean;
  readonly error?: string;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
}

export interface CanvasVideoPlayerProps {
  readonly engine: CanvasEngine;
  readonly target: CanvasVideoTarget;
  readonly style: StyleProp<ViewStyle>;
  readonly muted?: boolean;
  readonly controls: ComponentType<{ playback: CanvasVideoPlayback }>;
  readonly onInvalidated?: () => void;
}

function readPlayback(player: VideoPlayer) {
  return { status: player.status, time: player.currentTime, duration: player.duration, playing: player.playing };
}

function seekPlayer(player: VideoPlayer, seconds: number) {
  player.currentTime = Math.max(0, Math.min(seconds, player.duration));
}

function setPlayerMuted(player: VideoPlayer, muted: boolean) {
  player.muted = muted;
}

function NativeCanvasVideo({ engine, target, style, muted = false, controls: Controls }: CanvasVideoPlayerProps) {
  const player = useVideoPlayer({ uri: target.asset.uri }, (video) => {
    video.loop = false;
    video.staysActiveInBackground = false;
    video.showNowPlayingNotification = false;
    video.timeUpdateEventInterval = 0.2;
    setPlayerMuted(video, muted);
  });
  const [playback, setPlayback] = useState(() => readPlayback(player));
  const [firstFrame, setFirstFrame] = useState(false);
  const [error, setError] = useState<string>();
  const pause = useCallback(() => player.pause(), [player]);
  const { canControl, foreground, isMounted } = useCanvasMediaActivity(engine, target, getCanvasVideoTarget, pause);
  useEffect(() => { setPlayerMuted(player, muted); }, [muted, player]);
  useEffect(() => {
    const refresh = () => setPlayback(readPlayback(player));
    const listeners = [
      player.addListener('statusChange', ({ error: failure }) => {
        setError(failure?.message);
        refresh();
      }),
      player.addListener('sourceLoad', refresh),
      player.addListener('playingChange', refresh),
      player.addListener('timeUpdate', refresh),
    ];
    refresh();
    return () => {
      for (const listener of listeners) listener.remove();
    };
  }, [player]);

  const transport: CanvasVideoPlayback = {
    ...playback, firstFrame, foreground, error,
    play: () => {
      if (canControl() && player.status === 'readyToPlay') player.play();
    },
    pause: () => {
      if (isMounted()) pause();
    },
    seek: (seconds) => {
      if (!canControl() || !Number.isFinite(seconds) || player.status !== 'readyToPlay'
        || !Number.isFinite(player.duration) || player.duration <= 0) return;
      seekPlayer(player, seconds);
    },
  };
  return (
    <>
      <VideoView player={player} style={style} testID="canvas-video-surface" surfaceType="textureView"
        contentFit="contain" nativeControls={false} fullscreenOptions={{ enable: false }} allowsPictureInPicture={false}
        allowsVideoFrameAnalysis={false}
        onFirstFrameRender={() => setFirstFrame(true)} />
      <Controls playback={transport} />
    </>
  );
}

function CanvasVideoRoute(props: CanvasVideoPlayerProps) {
  const { engine, target, onInvalidated } = props;
  return useCanvasMediaRoute(engine, target, getCanvasVideoTarget, onInvalidated) ? <NativeCanvasVideo {...props} /> : null;
}

/** Mounts one screen player for an explicitly opened document target. */
export function CanvasVideoPlayer(props: CanvasVideoPlayerProps) {
  return <CanvasVideoRoute key={props.target.key} {...props} />;
}
