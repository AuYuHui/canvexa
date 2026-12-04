import { useMemo, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import {
  getCanvasAudioTarget, getCanvasVideoTarget, isJsonObject,
  type CanvasEngine, type ElementRecord,
} from '@canvexa/core';
import { CanvasAudioPlayer, type CanvasAudioPlayback } from '@canvexa/react-native/audio';
import { CanvasVideoPlayer, type CanvasVideoPlayback } from '@canvexa/react-native/video';
import { setStringAsync } from 'expo-clipboard';
import { BOARD_ELEMENT_TYPES } from '../elements';
import { shareExportedFile } from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export interface MediaPreviewModalProps {
  readonly record: ElementRecord | null;
  readonly engine: CanvasEngine;
  readonly theme: BoardsTheme;
  readonly onClose: () => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaPreviewModal({ record, engine, theme, onClose }: MediaPreviewModalProps) {
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const props = useMemo(
    () => (record && isJsonObject(record.props) ? record.props : {}),
    [record],
  );

  const videoTarget = useMemo(
    () => (record && record.type === 'video' ? getCanvasVideoTarget(engine, record.id) : null),
    [engine, record],
  );

  const audioTarget = useMemo(
    () => (record && record.type === 'audio' ? getCanvasAudioTarget(engine, record.id) : null),
    [engine, record],
  );

  const VideoControls = useMemo(() => function VideoControlsView({ playback }: { readonly playback: CanvasVideoPlayback }) {
    return (
      <View style={styles.controlsBar}>
        <AnimatedPillButton
          onPress={() => playback.seek(Math.max(0, playback.time - 5))}
          style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>−5s</Text>
        </AnimatedPillButton>
        <AnimatedPillButton
          onPress={() => (playback.playing ? playback.pause() : playback.play())}
          style={[styles.ctrlPrimary, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>
            {playback.playing ? 'Pause' : 'Play'}
          </Text>
        </AnimatedPillButton>
        <AnimatedPillButton
          onPress={() => playback.seek(playback.time + 5)}
          style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>+5s</Text>
        </AnimatedPillButton>
        <Text style={[styles.timeText, { color: theme.textMuted }]}>
          {formatTime(playback.time)} / {formatTime(playback.duration)}
        </Text>
      </View>
    );
  }, [theme]);

  const AudioControls = useMemo(() => function AudioControlsView({ playback }: { readonly playback: CanvasAudioPlayback }) {
    const progress = playback.duration > 0 ? Math.min(1, playback.time / playback.duration) : 0;
    return (
      <View style={styles.audioPanel}>
        <View style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}>
          <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: theme.accent }]} />
        </View>
        <View style={styles.controlsBar}>
          <AnimatedPillButton
            onPress={() => playback.seek(Math.max(0, playback.time - 5))}
            style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>−5s</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            disabled={!playback.ready}
            onPress={() => (playback.playing ? playback.pause() : playback.play())}
            style={[styles.ctrlPrimary, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>
              {playback.playing ? 'Pause' : 'Play'}
            </Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => playback.seek(playback.time + 5)}
            style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>+5s</Text>
          </AnimatedPillButton>
          <Text style={[styles.timeText, { color: theme.textMuted }]}>
            {formatTime(playback.time)} / {formatTime(playback.duration)}
          </Text>
        </View>
        {playback.error ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>{playback.error}</Text>
        ) : null}
      </View>
    );
  }, [theme]);

  if (!record) return null;

  const modalTitle = record.type === BOARD_ELEMENT_TYPES.linkCard
    ? 'Web Link'
    : record.type === BOARD_ELEMENT_TYPES.fileCard
      ? 'File Attachment'
      : record.type === 'video'
        ? (typeof props.label === 'string' ? props.label : 'Video')
        : (typeof props.label === 'string' ? props.label : 'Audio');

  const handleOpenLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (error: unknown) {
      setStatusNote(error instanceof Error ? error.message : 'Unable to open URL');
    }
  };

  const handleCopyUrl = async (url: string) => {
    await setStringAsync(url);
    setStatusNote('Copied URL to clipboard');
  };

  const handleShareFile = async (uri: string, mimeType?: string, fileName?: string) => {
    const res = await shareExportedFile(uri, { mimeType, dialogTitle: fileName });
    if (!res.shared) {
      setStatusNote(res.reason ?? 'System sharing is unavailable on this device');
    }
  };

  return (
    <AdaptiveSheet visible onClose={() => { setStatusNote(null); onClose(); }} theme={theme} title={modalTitle} maxWidth={440}>
      {record.type === 'video' ? (
        videoTarget ? (
          <View style={styles.mediaCol}>
            <CanvasVideoPlayer
              engine={engine}
              target={videoTarget}
              style={[styles.videoBox, { backgroundColor: '#0B1120' }]}
              controls={VideoControls}
              onInvalidated={onClose}
            />
          </View>
        ) : (
          <Text style={[styles.bodyText, { color: theme.textMuted }]}>Video asset is no longer available.</Text>
        )
      ) : null}

      {record.type === 'audio' ? (
        audioTarget ? (
          <CanvasAudioPlayer
            engine={engine}
            target={audioTarget}
            controls={AudioControls}
            onInvalidated={onClose}
          />
        ) : (
          <Text style={[styles.bodyText, { color: theme.textMuted }]}>Audio asset is no longer available.</Text>
        )
      ) : null}

      {record.type === BOARD_ELEMENT_TYPES.linkCard ? (
        <View style={styles.cardCol}>
          <Text style={[styles.domainBadge, { color: theme.accent }]}>
            {typeof props.domain === 'string' ? props.domain : 'Web'}
          </Text>
          <Text style={[styles.headline, { color: theme.textPrimary }]}>
            {typeof props.title === 'string' ? props.title : 'Web Link'}
          </Text>
          {typeof props.description === 'string' && props.description ? (
            <Text style={[styles.bodyText, { color: theme.textSecondary }]}>{props.description}</Text>
          ) : null}
          {typeof props.url === 'string' ? (
            <>
              <Text style={[styles.urlText, { color: theme.textMuted }]} numberOfLines={2}>{props.url}</Text>
              <View style={styles.actionRow}>
                <AnimatedPillButton
                  onPress={() => { void handleOpenLink(props.url as string); }}
                  style={[styles.actionPrimary, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Open in Browser</Text>
                </AnimatedPillButton>
                <AnimatedPillButton
                  onPress={() => { void handleCopyUrl(props.url as string); }}
                  style={[styles.actionSecondary, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>Copy Link</Text>
                </AnimatedPillButton>
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      {record.type === BOARD_ELEMENT_TYPES.fileCard ? (
        <View style={styles.cardCol}>
          <Text style={[styles.headline, { color: theme.textPrimary }]}>
            {typeof props.fileName === 'string' ? props.fileName : 'Attachment'}
          </Text>
          <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
            {typeof props.mimeType === 'string' ? props.mimeType : 'Document'}
            {typeof props.fileSizeBytes === 'number' ? ` · ${formatBytes(props.fileSizeBytes)}` : ''}
            {typeof props.pageCount === 'number' ? ` · ${props.pageCount} pages` : ''}
          </Text>
          {typeof props.uri === 'string' ? (
            <AnimatedPillButton
              onPress={() => {
                void handleShareFile(
                  props.uri as string,
                  typeof props.mimeType === 'string' ? props.mimeType : undefined,
                  typeof props.fileName === 'string' ? props.fileName : undefined,
                );
              }}
              style={[styles.actionPrimary, { backgroundColor: theme.accent, marginTop: 6 }]}
            >
              <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Open / Share File</Text>
            </AnimatedPillButton>
          ) : null}
        </View>
      ) : null}

      {statusNote ? (
        <Text style={[styles.noteText, { color: theme.textSecondary }]}>{statusNote}</Text>
      ) : null}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  mediaCol: {
    gap: 12,
  },
  videoBox: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: 'hidden',
  },
  audioPanel: {
    gap: 12,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ctrlChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  ctrlPrimary: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 10,
  },
  ctrlLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  ctrlPrimaryLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  timeText: {
    marginLeft: 'auto',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  cardCol: {
    gap: 8,
  },
  domainBadge: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  headline: {
    fontSize: 17,
    fontWeight: '700',
  },
  bodyText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  urlText: {
    fontSize: 12,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  actionPrimary: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  actionSecondary: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  noteText: {
    fontSize: 12.5,
    marginTop: 10,
  },
});
