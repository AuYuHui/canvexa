import { getCanvasAudioTarget, type CanvasAudioTarget, type CanvasEngine } from '@canvexa/core';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { bindCanvasAudioSource } from './audio-source.js';
import { useOptionalCanvasContext } from './canvas-provider.js';
import { useCanvasMediaActivity, useCanvasMediaRoute } from './media-playback.js';
import type { CanvasResourceLedger, CanvasResourceLease } from './resource-ledger.js';

export const ESTIMATED_AUDIO_BUFFER_BYTES = 512 * 1024;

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
  readonly resourceLedger?: CanvasResourceLedger;
  readonly estimatedBufferBytes?: number;
  readonly onInvalidated?: () => void;
}

function NativeCanvasAudio({
  engine, target, controls: Controls, resourceLedger, estimatedBufferBytes = ESTIMATED_AUDIO_BUFFER_BYTES,
}: CanvasAudioPlayerProps) {
  const ctx = useOptionalCanvasContext();
  const ledger = resourceLedger ?? ctx?.runtime.resourceLedger;
  const leaseRef = useRef<CanvasResourceLease | null>(null);
  const player = useAudioPlayer(null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const command = useRef(0);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const pause = useCallback(() => {
    command.current += 1;
    player.pause();
  }, [player]);
  const { canControl, foreground, isMounted } = useCanvasMediaActivity(engine, target, getCanvasAudioTarget, pause);

  const documentGeneration = engine.scene.stamp.documentGeneration;
  useEffect(() => {
    if (!ledger) return;
    const identity = { kind: 'audio', key: target.key };
    const lease = ledger.retain(
      identity,
      {
        kind: 'media-buffer',
        bucket: 'mediaBuffer',
        owner: 'media',
        documentGeneration,
        size: { bytes: Math.max(0, estimatedBufferBytes), source: 'estimated' },
      },
      {
        runtime: 'media',
        stage: 'preparing',
        purpose: `audio:${target.elementId}`,
        documentGeneration,
      },
    );
    leaseRef.current = lease;
    return () => {
      lease.release('audio player unmounted');
      if (leaseRef.current === lease) leaseRef.current = null;
    };
  }, [documentGeneration, estimatedBufferBytes, ledger, target.elementId, target.key]);

  useEffect(() => bindCanvasAudioSource(player, target.asset.uri, setSourceError), [player, target.asset.uri]);
  const error = sourceError ?? status.error ?? commandError;
  const ready = status.isLoaded && !sourceError && !status.error;

  useEffect(() => {
    if (!leaseRef.current || !ready) return;
    leaseRef.current.move({
      runtime: 'media',
      stage: 'active',
      purpose: `audio:${target.elementId}`,
      documentGeneration,
    });
  }, [documentGeneration, ready, target.elementId]);

  const seek = (seconds: number, resume = false) => {
    if (!canControl() || !ready || !Number.isFinite(seconds) || !Number.isFinite(status.duration) || status.duration <= 0) return;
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
    ready, foreground, error,
    play: () => {
      if (!canControl() || !ready) return;
      if (status.duration > 0 && (status.didJustFinish || status.currentTime >= status.duration)) seek(0, true);
      else player.play();
    },
    pause: () => {
      if (isMounted()) pause();
    },
    seek: (seconds) => seek(seconds),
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
