import { getCanvasAudioTarget, type CanvasAudioTarget, type CanvasEngine } from '@canvexa/core';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useRef, useState, type ComponentType } from 'react';
import { useCanvasMediaActivity, useCanvasMediaRoute } from './media-playback.js';

export interface CanvasAudioPlayback {
  readonly time: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly ready: boolean;
  readonly foreground: boolean;
  readonly error: string | null;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
}

export interface CanvasAudioPlayerProps {
  readonly engine: CanvasEngine;
  readonly target: CanvasAudioTarget;
  readonly controls: ComponentType<{ playback: CanvasAudioPlayback }>;
  readonly onInvalidated?: () => void;
}

function NativeCanvasAudio({ engine, target, controls: Controls }: CanvasAudioPlayerProps) {
  const player = useAudioPlayer({ uri: target.asset.uri }, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const command = useRef(0);
  const [commandError, setCommandError] = useState<string | null>(null);
  const pause = useCallback(() => {
    command.current += 1;
    player.pause();
  }, [player]);
  const { canControl, foreground, isMounted } = useCanvasMediaActivity(engine, target, getCanvasAudioTarget, pause);
  const seek = (seconds: number, resume = false) => {
    if (!canControl() || !status.isLoaded || !Number.isFinite(seconds) || !Number.isFinite(status.duration) || status.duration <= 0) return;
    const sequence = ++command.current;
    setCommandError(null);
    void player.seekTo(Math.max(0, Math.min(seconds, status.duration))).then(() => {
      if (resume && sequence === command.current && canControl()) player.play();
    }).catch((failure: unknown) => {
      if (sequence === command.current && canControl()) setCommandError(String(failure));
    });
  };
  const playback: CanvasAudioPlayback = {
    time: status.currentTime, duration: status.duration, playing: status.playing,
    ready: status.isLoaded, foreground, error: status.error ?? commandError,
    play: () => {
      if (!canControl() || !status.isLoaded) return;
      if (status.duration > 0 && (status.didJustFinish || status.currentTime >= status.duration)) seek(0, true);
      else player.play();
    },
    pause: () => {
      if (isMounted()) pause();
    },
    seek,
  };
  return <Controls playback={playback} />;
}

function CanvasAudioRoute(props: CanvasAudioPlayerProps) {
  const { engine, target, onInvalidated } = props;
  return useCanvasMediaRoute(engine, target, getCanvasAudioTarget, onInvalidated) ? <NativeCanvasAudio {...props} /> : null;
}

/** Mounts one player for an explicitly opened audio target. */
export function CanvasAudioPlayer(props: CanvasAudioPlayerProps) {
  return <CanvasAudioRoute key={props.target.key} {...props} />;
}
