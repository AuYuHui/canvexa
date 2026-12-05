import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Image, Linking, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import {
  getCanvasAudioTarget, getCanvasVideoTarget, isJsonObject,
  type CanvasEngine, type ElementRecord, type JsonObject,
} from '@canvexa/core';
import { CanvasAudioPlayer, type CanvasAudioPlayback } from '@canvexa/react-native/audio';
import { CanvasVideoPlayer, type CanvasVideoPlayback } from '@canvexa/react-native/video';
import { setStringAsync } from 'expo-clipboard';
import { renderPdfPageAsync } from '../../modules/canvas-native-bridge';
import {
  BOARD_ELEMENT_TYPES, createLinkCardProps, getPhotoStyle, isPhotoElement,
} from '../elements';
import {
  downloadRemoteImageAsset, fetchLinkMetadata, shareExportedFile,
  type BoardRepository,
} from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export interface MediaPreviewModalProps {
  readonly record: ElementRecord | null;
  readonly boardId: string;
  readonly repository: BoardRepository;
  readonly engine: CanvasEngine;
  readonly theme: BoardsTheme;
  readonly onReplacePhoto?: (record: ElementRecord) => void;
  readonly onReplaceFile?: (record: ElementRecord) => void;
  readonly onResetOriginalSize?: (record: ElementRecord) => void;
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

function resolveAssetUri(engine: CanvasEngine, assetId: unknown): string | null {
  if (typeof assetId !== 'string' || !assetId) return null;
  const asset = engine.document.assets[assetId];
  return asset && typeof asset.uri === 'string' && asset.uri.length > 0 ? asset.uri : null;
}

function isPdfRecord(props: JsonObject): boolean {
  const mime = typeof props.mimeType === 'string' ? props.mimeType.toLowerCase() : '';
  const name = typeof props.fileName === 'string' ? props.fileName.toLowerCase() : '';
  return mime.includes('pdf') || name.endsWith('.pdf');
}

export function MediaPreviewModal({
  record,
  boardId,
  repository,
  engine,
  theme,
  onReplacePhoto,
  onReplaceFile,
  onResetOriginalSize,
  onClose,
}: MediaPreviewModalProps) {
  const recordId = record?.id ?? '';
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // PDF multi-page viewer state keyed by recordId so switching records resets cleanly without effect setState.
  const [pdfState, setPdfState] = useState<{
    readonly recordId: string;
    readonly pageIndex: number;
    readonly pageCount: number;
    readonly dataUri: string | null;
    readonly loading: boolean;
  }>({ recordId: '', pageIndex: 0, pageCount: 1, dataUri: null, loading: false });

  // Inline URL editor state keyed by recordId.
  const [urlEditor, setUrlEditor] = useState<{
    readonly recordId: string;
    readonly open: boolean;
    readonly draft: string;
  }>({ recordId: '', open: false, draft: '' });

  const props = useMemo(
    () => (record && isJsonObject(record.props) ? record.props : {}),
    [record],
  );

  const isPhoto = isPhotoElement(record ?? undefined);
  const isPdf = record?.type === BOARD_ELEMENT_TYPES.fileCard && isPdfRecord(props);
  const fileUri = typeof props.uri === 'string' ? props.uri : '';
  const activePageIndex = pdfState.recordId === recordId ? pdfState.pageIndex : 0;
  const storedPageCount = typeof props.pageCount === 'number' && props.pageCount > 0 ? props.pageCount : 1;
  const pdfPageCount = pdfState.recordId === recordId ? Math.max(storedPageCount, pdfState.pageCount) : storedPageCount;

  useEffect(() => {
    if (!record || !isPdf || !fileUri) return;
    let active = true;
    void renderPdfPageAsync(fileUri, activePageIndex, 760).then((rendered) => {
      if (!active || !rendered) return;
      setPdfState({
        recordId: record.id,
        pageIndex: activePageIndex,
        pageCount: rendered.pageCount,
        dataUri: `data:image/png;base64,${rendered.base64Png}`,
        loading: false,
      });
    });
    return () => {
      active = false;
    };
  }, [activePageIndex, fileUri, isPdf, record]);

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

  const photoStyle = isPhoto ? getPhotoStyle(record) : null;
  const photoUri = photoStyle ? resolveAssetUri(engine, photoStyle.assetId) : null;
  const linkCoverUri = record.type === BOARD_ELEMENT_TYPES.linkCard
    ? resolveAssetUri(engine, props.imageAssetId)
    : null;
  const fileFallbackPreviewUri = record.type === BOARD_ELEMENT_TYPES.fileCard
    ? resolveAssetUri(engine, props.previewAssetId)
    : null;
  const pdfDisplayUri = (pdfState.recordId === recordId && pdfState.dataUri)
    ? pdfState.dataUri
    : (activePageIndex === 0 ? fileFallbackPreviewUri : null);

  const modalTitle = isPhoto
    ? 'Quick Look — Photo'
    : record.type === BOARD_ELEMENT_TYPES.linkCard
      ? 'Quick Look — Web Link'
      : record.type === BOARD_ELEMENT_TYPES.fileCard
        ? (typeof props.fileName === 'string' ? props.fileName : 'File Attachment')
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

  const handleRefreshLink = async (targetUrl: string) => {
    if (busy) return;
    setBusy(true);
    setStatusNote('Refreshing preview...');
    try {
      const meta = await fetchLinkMetadata(targetUrl, { timeoutMs: 4500 });
      const downloaded = meta.imageUrl
        ? await downloadRemoteImageAsset(repository, boardId, meta.imageUrl, 4500)
        : null;
      const nextProps = createLinkCardProps(meta.url, {
        ...props,
        url: meta.url,
        title: meta.title,
        domain: meta.domain,
        ...(meta.description ? { description: meta.description } : {}),
        ...(downloaded ? { imageAssetId: downloaded.assetId } : {}),
      });
      engine.transaction('Refresh link preview', (tx) => {
        if (downloaded) tx.putAsset(downloaded.asset);
        tx.setProps(record.id, nextProps);
      });
      setUrlEditor({ recordId, open: false, draft: meta.url });
      setStatusNote(downloaded ? 'Updated preview with cover artwork' : 'Updated link metadata');
    } catch (error: unknown) {
      setStatusNote(error instanceof Error ? error.message : 'Unable to refresh link preview');
    } finally {
      setBusy(false);
    }
  };

  const handleShareFile = async (uri: string, mimeType?: string, fileName?: string) => {
    const res = await shareExportedFile(uri, { mimeType, dialogTitle: fileName });
    if (!res.shared) {
      setStatusNote(res.reason ?? 'System sharing is unavailable on this device');
    }
  };

  const jumpPdfPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(pdfPageCount - 1, nextPage));
    setPdfState((prev) => ({
      recordId,
      pageIndex: clamped,
      pageCount: pdfPageCount,
      dataUri: prev.recordId === recordId && prev.pageIndex === clamped ? prev.dataUri : null,
      loading: true,
    }));
  };

  const isEditingUrl = urlEditor.recordId === recordId && urlEditor.open;
  const currentUrl = typeof props.url === 'string' ? props.url : '';

  return (
    <AdaptiveSheet
      visible
      onClose={() => { setStatusNote(null); onClose(); }}
      theme={theme}
      title={modalTitle}
      maxWidth={520}
    >
      <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollWrap}>
        {isPhoto ? (
          <View style={styles.cardCol}>
            {photoUri ? (
              <View style={[styles.photoFrame, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}>
                <Image source={{ uri: photoUri }} style={styles.photoImage} resizeMode="contain" />
              </View>
            ) : (
              <Text style={[styles.bodyText, { color: theme.textMuted }]}>Photo asset is unavailable.</Text>
            )}
            {photoStyle?.description ? (
              <Text style={[styles.bodyText, { color: theme.textSecondary }]}>{photoStyle.description}</Text>
            ) : null}
            <View style={styles.actionRow}>
              {onReplacePhoto ? (
                <AnimatedPillButton
                  onPress={() => { onClose(); onReplacePhoto(record); }}
                  testID="quick-look-replace-photo"
                  style={[styles.actionPrimary, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Replace Photo</Text>
                </AnimatedPillButton>
              ) : null}
              {onResetOriginalSize ? (
                <AnimatedPillButton
                  onPress={() => { onResetOriginalSize(record); setStatusNote('Restored original dimensions'); }}
                  testID="quick-look-original-size"
                  style={[styles.actionSecondary, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>Original Size</Text>
                </AnimatedPillButton>
              ) : null}
            </View>
          </View>
        ) : null}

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
            {linkCoverUri ? (
              <View style={[styles.coverFrame, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}>
                <Image source={{ uri: linkCoverUri }} style={styles.coverImage} resizeMode="cover" />
              </View>
            ) : null}
            <Text style={[styles.domainBadge, { color: theme.accent }]}>
              {typeof props.domain === 'string' ? props.domain : 'Web'}
            </Text>
            <Text style={[styles.headline, { color: theme.textPrimary }]}>
              {typeof props.title === 'string' ? props.title : 'Web Link'}
            </Text>
            {typeof props.description === 'string' && props.description ? (
              <Text style={[styles.bodyText, { color: theme.textSecondary }]}>{props.description}</Text>
            ) : null}

            {isEditingUrl ? (
              <View style={styles.urlEditRow}>
                <TextInput
                  value={urlEditor.draft}
                  onChangeText={(draft) => setUrlEditor({ recordId, open: true, draft })}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="https://example.com"
                  placeholderTextColor={theme.textMuted}
                  testID="quick-look-url-input"
                  style={[
                    styles.urlInput,
                    { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
                  ]}
                />
                <AnimatedPillButton
                  disabled={busy || !urlEditor.draft.trim()}
                  onPress={() => { void handleRefreshLink(urlEditor.draft.trim()); }}
                  testID="quick-look-url-save"
                  style={[styles.ctrlPrimary, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Save</Text>
                </AnimatedPillButton>
              </View>
            ) : currentUrl ? (
              <Text style={[styles.urlText, { color: theme.textMuted }]} numberOfLines={2}>{currentUrl}</Text>
            ) : null}

            {currentUrl ? (
              <>
                <View style={styles.actionRow}>
                  <AnimatedPillButton
                    onPress={() => { void handleOpenLink(currentUrl); }}
                    testID="quick-look-open-link"
                    style={[styles.actionPrimary, { backgroundColor: theme.accent }]}
                  >
                    <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Open in Browser</Text>
                  </AnimatedPillButton>
                  <AnimatedPillButton
                    onPress={() => { void handleCopyUrl(currentUrl); }}
                    style={[styles.actionSecondary, { backgroundColor: theme.surfaceMuted }]}
                  >
                    <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>Copy Link</Text>
                  </AnimatedPillButton>
                </View>
                <View style={styles.actionRow}>
                  <AnimatedPillButton
                    disabled={busy}
                    onPress={() => { void handleRefreshLink(currentUrl); }}
                    testID="quick-look-refresh-link"
                    style={[styles.actionSecondary, { flex: 1, backgroundColor: theme.surfaceMuted }]}
                  >
                    <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>
                      {busy ? 'Refreshing...' : 'Refresh Preview'}
                    </Text>
                  </AnimatedPillButton>
                  <AnimatedPillButton
                    onPress={() => setUrlEditor({ recordId, open: !isEditingUrl, draft: currentUrl })}
                    testID="quick-look-edit-url"
                    style={[styles.actionSecondary, { flex: 1, backgroundColor: theme.surfaceMuted }]}
                  >
                    <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>
                      {isEditingUrl ? 'Cancel Edit' : 'Edit URL'}
                    </Text>
                  </AnimatedPillButton>
                </View>
              </>
            ) : null}
          </View>
        ) : null}

        {record.type === BOARD_ELEMENT_TYPES.fileCard ? (
          <View style={styles.cardCol}>
            {isPdf ? (
              <View style={[styles.pdfFrame, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}>
                {pdfDisplayUri ? (
                  <Image source={{ uri: pdfDisplayUri }} style={styles.pdfImage} resizeMode="contain" />
                ) : pdfState.loading ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <Text style={[styles.bodyText, { color: theme.textMuted }]}>PDF preview unavailable on this runtime</Text>
                )}
              </View>
            ) : null}

            {isPdf && pdfPageCount > 1 ? (
              <View style={styles.pagerRow} testID="quick-look-pdf-pager">
                <AnimatedPillButton
                  disabled={activePageIndex <= 0}
                  onPress={() => jumpPdfPage(activePageIndex - 1)}
                  testID="quick-look-pdf-prev"
                  style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>‹ Prev</Text>
                </AnimatedPillButton>
                <Text style={[styles.pagerLabel, { color: theme.textPrimary }]}>
                  {activePageIndex + 1} / {pdfPageCount}
                </Text>
                <AnimatedPillButton
                  disabled={activePageIndex >= pdfPageCount - 1}
                  onPress={() => jumpPdfPage(activePageIndex + 1)}
                  testID="quick-look-pdf-next"
                  style={[styles.ctrlChip, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>Next ›</Text>
                </AnimatedPillButton>
              </View>
            ) : null}

            <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
              {typeof props.mimeType === 'string' ? props.mimeType : 'Document'}
              {typeof props.fileSizeBytes === 'number' ? ` · ${formatBytes(props.fileSizeBytes)}` : ''}
              {pdfPageCount > 1 ? ` · ${pdfPageCount} pages` : ''}
            </Text>

            <View style={styles.actionRow}>
              {fileUri ? (
                <AnimatedPillButton
                  onPress={() => {
                    void handleShareFile(
                      fileUri,
                      typeof props.mimeType === 'string' ? props.mimeType : undefined,
                      typeof props.fileName === 'string' ? props.fileName : undefined,
                    );
                  }}
                  style={[styles.actionPrimary, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.ctrlPrimaryLabel, { color: theme.textOnAccent }]}>Open / Share File</Text>
                </AnimatedPillButton>
              ) : null}
              {onReplaceFile ? (
                <AnimatedPillButton
                  onPress={() => { onClose(); onReplaceFile(record); }}
                  testID="quick-look-replace-file"
                  style={[styles.actionSecondary, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.ctrlLabel, { color: theme.textPrimary }]}>Replace</Text>
                </AnimatedPillButton>
              ) : null}
            </View>
          </View>
        ) : null}

        {statusNote ? (
          <Text style={[styles.noteText, { color: theme.textSecondary }]}>{statusNote}</Text>
        ) : null}
      </ScrollView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  scrollWrap: {
    maxHeight: 560,
  },
  mediaCol: {
    gap: 12,
  },
  photoFrame: {
    width: '100%',
    height: 300,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoImage: {
    width: '100%',
    height: '100%',
  },
  coverFrame: {
    width: '100%',
    height: 170,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  pdfFrame: {
    width: '100%',
    height: 320,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfImage: {
    width: '100%',
    height: '100%',
  },
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  pagerLabel: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
  urlEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  urlInput: {
    flex: 1,
    height: 38,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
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
