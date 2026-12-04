import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CanvasEngine } from '@canvexa/core';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import {
  BOARD_ELEMENT_TYPES, createFileCardProps, createLinkCardProps, createPhotoRectProps,
} from '../elements';
import { fetchLinkMetadata, importLocalMediaAsset } from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { ConnectIcon } from './ui/icons';
import type { BoardsTheme } from './ui/theme';

export interface InsertMediaSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly boardId: string;
  readonly engine: CanvasEngine;
  readonly nextOrder: () => string;
  readonly nextPosition: (width: number, height: number) => readonly [number, number];
  readonly onEnableConnectMode: () => void;
  readonly onInserted: (elementId: string, label: string) => void;
}

function fitDimensions(width?: number | null, height?: number | null, maxSide = 320): readonly [number, number] {
  if (!width || !height || width <= 0 || height <= 0) return [280, 200];
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return [Math.max(120, Math.round(width * scale)), Math.max(96, Math.round(height * scale))];
}

export function InsertMediaSheet({
  visible,
  onClose,
  theme,
  boardId,
  engine,
  nextOrder,
  nextPosition,
  onEnableConnectMode,
  onInserted,
}: InsertMediaSheetProps) {
  const [urlInput, setUrlInput] = useState('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const runTask = async (label: string, fn: () => Promise<void>) => {
    if (busyLabel) return;
    setBusyLabel(label);
    setErrorText(null);
    try {
      await fn();
    } catch (error: unknown) {
      setErrorText(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyLabel(null);
    }
  };

  const insertPickedImage = async (uri: string, mimeType?: string | null, rawWidth?: number, rawHeight?: number) => {
    const { asset } = await importLocalMediaAsset(boardId, uri, { mimeType: mimeType ?? undefined });
    const [width, height] = fitDimensions(rawWidth, rawHeight, 320);
    const [x, y] = nextPosition(width, height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Insert photo', (tx) => {
      tx.putAsset(asset);
      createdId = tx.create('rect', {
        x,
        y,
        order,
        props: createPhotoRectProps(asset.id, { width, height, fit: 'cover' }),
      });
    });
    if (createdId) {
      onInserted(createdId, 'Inserted photo');
      onClose();
    }
  };

  const handlePhotoLibrary = () => runTask('Importing photo...', async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) throw new Error('Photo library permission was denied');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (result.canceled || !result.assets[0]) return;
    const item = result.assets[0];
    await insertPickedImage(item.uri, item.mimeType, item.width, item.height);
  });

  const handleCamera = () => runTask('Opening camera...', async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Camera permission was denied');
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (result.canceled || !result.assets[0]) return;
    const item = result.assets[0];
    await insertPickedImage(item.uri, item.mimeType, item.width, item.height);
  });

  const handleInsertLink = () => runTask('Fetching link preview...', async () => {
    const raw = urlInput.trim();
    if (!raw) throw new Error('Enter a web URL first');
    const meta = await fetchLinkMetadata(raw, { timeoutMs: 4500 });
    const props = createLinkCardProps(meta.url, {
      title: meta.title,
      ...(meta.description ? { description: meta.description } : {}),
      domain: meta.domain,
    });
    const [x, y] = nextPosition(props.width, props.height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Insert web link', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.linkCard, { x, y, order, props });
    });
    if (createdId) {
      setUrlInput('');
      onInserted(createdId, `Added link: ${meta.domain}`);
      onClose();
    }
  });

  const handleInsertFile = () => runTask('Importing file...', async () => {
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (result.canceled || !result.assets[0]) return;
    const file = result.assets[0];
    const { localUri } = await importLocalMediaAsset(boardId, file.uri, {
      mimeType: file.mimeType ?? undefined,
    });
    const props = createFileCardProps(file.name, localUri, {
      ...(file.mimeType ? { mimeType: file.mimeType } : {}),
      ...(typeof file.size === 'number' ? { fileSizeBytes: file.size } : {}),
    });
    const [x, y] = nextPosition(props.width, props.height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Insert file card', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.fileCard, { x, y, order, props });
    });
    if (createdId) {
      onInserted(createdId, `Added file: ${file.name}`);
      onClose();
    }
  });

  const handleInsertVideo = () => runTask('Importing video...', async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'video/*',
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets[0]) return;
    const file = result.assets[0];
    const { asset } = await importLocalMediaAsset(boardId, file.uri, {
      mimeType: file.mimeType ?? 'video/mp4',
    });
    const [width, height] = [280, 168];
    const [x, y] = nextPosition(width, height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Insert video card', (tx) => {
      tx.putAsset(asset);
      createdId = tx.create('video', {
        x,
        y,
        order,
        props: { width, height, assetId: asset.id, label: file.name || 'Video' },
      });
    });
    if (createdId) {
      onInserted(createdId, 'Added video card');
      onClose();
    }
  });

  const handleInsertAudio = () => runTask('Importing audio...', async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'audio/*',
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets[0]) return;
    const file = result.assets[0];
    const { asset } = await importLocalMediaAsset(boardId, file.uri, {
      mimeType: file.mimeType ?? 'audio/mpeg',
    });
    const [width, height] = [264, 84];
    const [x, y] = nextPosition(width, height);
    const order = nextOrder();
    let createdId = '';
    engine.transaction('Insert audio card', (tx) => {
      tx.putAsset(asset);
      createdId = tx.create('audio', {
        x,
        y,
        order,
        props: { width, height, assetId: asset.id, label: file.name || 'Audio' },
      });
    });
    if (createdId) {
      onInserted(createdId, 'Added audio card');
      onClose();
    }
  });

  const busy = busyLabel !== null;

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Insert & Connect" maxWidth={420}>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollBody}>
      <AnimatedPillButton
        disabled={busy}
        onPress={() => {
          onClose();
          onEnableConnectMode();
        }}
        testID="insert-connect-mode"
        style={[styles.connectBanner, { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder }]}
      >
        <ConnectIcon size={18} color={theme.accent} />
        <View style={styles.connectTextCol}>
          <Text style={[styles.cardTitle, { color: theme.accent }]}>Connect Elements</Text>
          <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
            Drag between element ports to draw curved arrows
          </Text>
        </View>
      </AnimatedPillButton>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>WEB LINK CARD</Text>
        <View style={styles.linkRow}>
          <TextInput
            value={urlInput}
            onChangeText={setUrlInput}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={() => { void handleInsertLink(); }}
            placeholder="https://example.com"
            placeholderTextColor={theme.textMuted}
            testID="insert-link-input"
            style={[
              styles.linkInput,
              { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
            ]}
          />
          <AnimatedPillButton
            disabled={busy || !urlInput.trim()}
            onPress={() => { void handleInsertLink(); }}
            testID="insert-link-submit"
            style={[styles.linkBtn, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.linkBtnText, { color: theme.textOnAccent }]}>Add</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>MEDIA & FILES</Text>
        <View style={styles.grid}>
          <AnimatedPillButton
            disabled={busy}
            onPress={() => { void handlePhotoLibrary(); }}
            testID="insert-photo-library"
            style={[styles.gridCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Photo Library</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>Insert & crop photos</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={() => { void handleCamera(); }}
            testID="insert-camera"
            style={[styles.gridCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Take Photo</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>Capture via camera</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={() => { void handleInsertFile(); }}
            testID="insert-file-card"
            style={[styles.gridCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>File / PDF</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>Document attachment</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={() => { void handleInsertVideo(); }}
            testID="insert-video-card"
            style={[styles.gridCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Video Card</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>Embedded video clip</Text>
          </AnimatedPillButton>
        </View>

        <AnimatedPillButton
          disabled={busy}
          onPress={() => { void handleInsertAudio(); }}
          testID="insert-audio-card"
          style={[styles.fullCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
        >
          <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Audio Clip Card</Text>
          <Text style={[styles.cardSub, { color: theme.textMuted }]}>Import audio with waveform playback</Text>
        </AnimatedPillButton>
      </View>

      {busyLabel ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.statusText, { color: theme.textSecondary }]}>{busyLabel}</Text>
        </View>
      ) : null}

      {errorText ? (
        <View style={[styles.errorBox, { backgroundColor: theme.dangerSoft }]}>
          <Text style={[styles.errorText, { color: theme.danger }]}>{errorText}</Text>
        </View>
      ) : null}
      </ScrollView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  scrollBody: {
    maxHeight: 520,
  },
  connectBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 14,
  },
  connectTextCol: {
    flex: 1,
    gap: 2,
  },
  section: {
    marginBottom: 14,
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  linkInput: {
    flex: 1,
    height: 40,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  linkBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  linkBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  gridCard: {
    width: '48%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    alignItems: 'flex-start',
    gap: 3,
  },
  fullCard: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    alignItems: 'flex-start',
    gap: 3,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 11.5,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  errorBox: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
