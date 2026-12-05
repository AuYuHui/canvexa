import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import {
  CanvasExporter, captureCanvasFragment, encodeCanvasPackage, getSceneBounds, importCanvasPackage,
  type CanvasEngine, type CanvasPackageStorage, type Rect,
} from '@canvexa/core';
import { exportCanvasSvg } from '@canvexa/core/svg';
import { createSkiaExportRenderer } from '@canvexa/react-native';
import { getStringAsync, setStringAsync } from 'expo-clipboard';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import {
  exportBoardPdf, exportBoardVectorPdfBase64, exportScenesVectorPdfBase64,
  saveExportedPdfFile, shareExportedFile,
  type BoardMeta, type BoardRepository, type BoardScene, type PdfScenePage,
} from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { BOARD_VISUAL_TOKENS } from './ui/motion-tokens';
import { CANVAS_PRESETS, type BoardsTheme } from './ui/theme';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += i + 1 < len ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < len ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return out;
}

const EMPTY_CLIPBOARD_STORAGE: CanvasPackageStorage = {
  digest: (base64) => digestStringAsync(CryptoDigestAlgorithm.SHA256, base64),
  async read() {
    throw new Error('Local image assets are not available for clipboard fragments');
  },
  async stage() {
    return { uris: Object.freeze({}), keep: () => {}, discard: async () => {} };
  },
};

function sanitizeFileBase(title: string): string {
  const cleaned = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 40) : 'canvexa-board';
}

function resolveExportRegion(engine: CanvasEngine): Rect {
  const bounds = getSceneBounds(engine.scene);
  if (!bounds) return [0, 0, 1200, 800];
  const pad = 48;
  return [
    bounds[0] - pad,
    bounds[1] - pad,
    Math.max(200, bounds[2] + pad * 2),
    Math.max(200, bounds[3] + pad * 2),
  ];
}

function resolveSceneRegion(scene: BoardScene, viewport: readonly [number, number]): Rect {
  if (scene.region) return scene.region;
  const safeZoom = Math.max(0.05, scene.camera.zoom);
  const w = Math.max(320, viewport[0] > 10 ? viewport[0] : 1024);
  const h = Math.max(240, viewport[1] > 10 ? viewport[1] : 768);
  return [-scene.camera.x / safeZoom, -scene.camera.y / safeZoom, w / safeZoom, h / safeZoom];
}

export async function copySelectionToClipboard(engine: CanvasEngine, ids: readonly string[]): Promise<string> {
  const roots = ids.length > 0
    ? ids
    : Object.values(engine.document.elements)
      .filter((el) => el.parentId === null)
      .map((el) => el.id);
  if (roots.length === 0) {
    return 'Nothing to copy on this board';
  }
  const fragment = captureCanvasFragment(engine, roots);
  const encoded = await encodeCanvasPackage(fragment, EMPTY_CLIPBOARD_STORAGE, { clipboard: true });
  await setStringAsync(encoded);
  return `Copied ${roots.length} item${roots.length === 1 ? '' : 's'} to clipboard`;
}

export async function pasteFromClipboardToCanvas(engine: CanvasEngine): Promise<{ readonly message: string; readonly roots: readonly string[] }> {
  const text = await getStringAsync();
  if (!text.trim()) {
    return { message: 'Clipboard is empty', roots: [] };
  }
  const expected = engine.captureDocument();
  const result = await importCanvasPackage(engine, text, EMPTY_CLIPBOARD_STORAGE, { clipboard: true, expected });
  const roots = result.kind === 'selection' ? result.roots : [];
  return {
    message: roots.length > 0 ? `Pasted ${roots.length} item${roots.length === 1 ? '' : 's'}` : 'Pasted board content',
    roots,
  };
}

interface ExportedArtifact {
  readonly uri: string;
  readonly label: string;
  readonly mimeType: string;
  readonly UTI?: string;
}

export interface ExportModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly board: BoardMeta;
  readonly engine: CanvasEngine;
  readonly repository: BoardRepository;
  readonly selectedIds: readonly string[];
  readonly viewportSize?: readonly [number, number];
  readonly onSelectImportedRoots: (ids: readonly string[]) => void;
  readonly onOpenImportedBoard: (meta: BoardMeta) => void;
}

export function ExportModal({
  visible,
  onClose,
  theme,
  board,
  engine,
  repository,
  selectedIds,
  viewportSize = [1024, 768],
  onSelectImportedRoots,
  onOpenImportedBoard,
}: ExportModalProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<ExportedArtifact | null>(null);
  const [includeGrid, setIncludeGrid] = useState(board.gridVariant !== 'none');
  const [pdfScope, setPdfScope] = useState<'full' | 'scenes'>(board.scenes.length > 0 ? 'scenes' : 'full');

  const exporter = useMemo(
    () => new CanvasExporter(createSkiaExportRenderer({
      pinImages: () => null,
    })),
    [],
  );

  const runAction = async (label: string, task: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setStatus(`${label}...`);
    try {
      const result = await task();
      setStatus(result);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`Failed: ${detail}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportPng = () => runAction('Rendering PNG', async () => {
    const region = resolveExportRegion(engine);
    const snapshot = exporter.capture(engine, {
      format: 'png',
      target: { region },
      scale: 2,
      assetPolicy: 'placeholder',
    });
    const { bytes } = await exporter.start(snapshot).result;
    const fileName = `${sanitizeFileBase(board.title)}.png`;
    const file = new File(Paths.cache, fileName);
    if (!file.exists) file.create();
    await file.write(bytes);
    setLastExport({ uri: file.uri, label: fileName, mimeType: 'image/png', UTI: 'public.png' });
    return `Saved PNG (${snapshot.width}×${snapshot.height}px, ${Math.round(bytes.byteLength / 1024)} KB) to cache/${fileName}`;
  });

  const handleExportSvg = () => runAction('Exporting SVG', async () => {
    const region = resolveExportRegion(engine);
    const { source } = exportCanvasSvg(engine, { region });
    const fileName = `${sanitizeFileBase(board.title)}.svg`;
    const file = new File(Paths.cache, fileName);
    if (!file.exists) file.create();
    await file.write(source);
    await setStringAsync(source);
    setLastExport({ uri: file.uri, label: fileName, mimeType: 'image/svg+xml', UTI: 'public.svg-image' });
    return `Saved SVG (${source.length.toLocaleString()} chars) to cache/${fileName} & copied to clipboard`;
  });

  const handleExportVectorPdf = () => runAction('Exporting Vector PDF', async () => {
    const preset = CANVAS_PRESETS[board.backgroundPreset];
    const pdfOptions = {
      title: board.title,
      backgroundColor: preset.canvasBg,
      showGrid: includeGrid,
      gridGap: BOARD_VISUAL_TOKENS.canvas.dotSpacingDp,
      gridColor: preset.gridColor,
    };
    const useScenes = pdfScope === 'scenes' && board.scenes.length > 0;
    const base64 = useScenes
      ? exportScenesVectorPdfBase64(engine.scene, board.scenes, viewportSize, pdfOptions)
      : exportBoardVectorPdfBase64(engine.scene, { ...pdfOptions, bounds: resolveExportRegion(engine) });
    const fileName = `${sanitizeFileBase(board.title)}-vector.pdf`;
    const saved = await saveExportedPdfFile(repository, board.id, base64, fileName);
    setLastExport({ uri: saved.uri, label: fileName, mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    const pageCount = useScenes ? board.scenes.length : 1;
    return `Exported Vector PDF (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}, ${Math.max(1, Math.round((base64.length * 3) / 4 / 1024))} KB) · ${fileName}`;
  });

  const handleExportPdf = () => runAction('Generating PDF', async () => {
    const targets: readonly { readonly title: string; readonly region: Rect }[] = board.scenes.length > 0
      ? board.scenes.map((scene) => ({ title: scene.name, region: resolveSceneRegion(scene, viewportSize) }))
      : [{ title: board.title, region: resolveExportRegion(engine) }];

    const pages: PdfScenePage[] = [];
    for (const target of targets) {
      const snapshot = exporter.capture(engine, {
        format: 'png',
        target: { region: target.region },
        scale: 1.5,
        assetPolicy: 'placeholder',
      });
      const { bytes } = await exporter.start(snapshot).result;
      pages.push({
        title: target.title,
        pngBase64: uint8ArrayToBase64(bytes),
        width: snapshot.width,
        height: snapshot.height,
      });
    }
    const { uri, pageCount } = await exportBoardPdf(board.title, pages);
    const label = `${sanitizeFileBase(board.title)}.pdf`;
    setLastExport({ uri, label, mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    return `Exported PDF (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}) · ${uri.split('/').pop() ?? label}`;
  });

  const handleExportTboard = () => runAction('Packaging .tboard', async () => {
    const serialized = await repository.exportTboardPackage(board.id, engine);
    const fileName = `${sanitizeFileBase(board.title)}.tboard`;
    const file = new File(Paths.cache, fileName);
    if (!file.exists) file.create();
    await file.write(serialized);
    await setStringAsync(serialized);
    setLastExport({ uri: file.uri, label: fileName, mimeType: 'application/json', UTI: 'public.json' });
    return `Exported ${fileName} (${Math.round(serialized.length / 1024)} KB) to cache & clipboard`;
  });

  const handleImportTboard = () => runAction('Importing .tboard', async () => {
    const raw = await getStringAsync();
    if (!raw.trim()) throw new Error('Copy a .tboard package JSON to the clipboard first');
    const created = await repository.importTboardPackage(raw);
    onClose();
    onOpenImportedBoard(created);
    return `Imported "${created.title}"`;
  });

  const handleShareLatest = () => {
    if (!lastExport) return;
    void runAction('Opening Share Sheet', async () => {
      const res = await shareExportedFile(lastExport.uri, {
        mimeType: lastExport.mimeType,
        dialogTitle: `Share ${lastExport.label}`,
        UTI: lastExport.UTI,
      });
      return res.shared ? `Shared ${lastExport.label}` : (res.reason ?? 'Sharing is unavailable');
    });
  };

  const handleCopyFragment = () => runAction('Copying selection', () => copySelectionToClipboard(engine, selectedIds));

  const handlePasteFragment = () => runAction('Pasting fragment', async () => {
    const { message, roots } = await pasteFromClipboardToCanvas(engine);
    if (roots.length > 0) onSelectImportedRoots(roots);
    return message;
  });

  const sceneCount = board.scenes.length;

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Export & Transfer" maxWidth={420}>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollBody}>
      <View style={styles.group}>
        <Text style={[styles.groupTitle, { color: theme.textMuted }]}>IMAGE, VECTOR & PDF</Text>
        <View style={styles.row}>
          <AnimatedPillButton
            disabled={busy}
            onPress={handleExportPng}
            testID="export-png"
            style={[styles.cardBtn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Export PNG</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>2× Skia raster image</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={handleExportSvg}
            testID="export-svg"
            style={[styles.cardBtn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Export SVG</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>Vector file + copy</Text>
          </AnimatedPillButton>
        </View>

        <View style={[styles.vectorPdfCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}>
          <View style={styles.vectorPdfHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Vector PDF 1.4</Text>
              <Text style={[styles.cardSub, { color: theme.textMuted }]}>Crisp offline vector paths & text</Text>
            </View>
            <AnimatedPillButton
              disabled={busy}
              onPress={handleExportVectorPdf}
              testID="export-vector-pdf"
              style={[styles.vectorPdfBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.vectorPdfBtnText, { color: theme.textOnAccent }]}>Export Vector PDF</Text>
            </AnimatedPillButton>
          </View>
          <View style={styles.vectorPdfOpts}>
            <View style={styles.scopeRow}>
              <AnimatedPillButton
                active={pdfScope === 'full'}
                theme={theme}
                onPress={() => setPdfScope('full')}
                testID="export-pdf-mode-full"
                style={[styles.scopeChip, { backgroundColor: pdfScope === 'full' ? theme.accentSoft : theme.cardBg }]}
              >
                <Text style={[styles.scopeText, { color: pdfScope === 'full' ? theme.accent : theme.textSecondary }]}>Full Board</Text>
              </AnimatedPillButton>
              <AnimatedPillButton
                disabled={sceneCount === 0}
                active={pdfScope === 'scenes' && sceneCount > 0}
                theme={theme}
                onPress={() => setPdfScope('scenes')}
                testID="export-pdf-mode-scenes"
                style={[styles.scopeChip, { backgroundColor: pdfScope === 'scenes' && sceneCount > 0 ? theme.accentSoft : theme.cardBg }]}
              >
                <Text style={[styles.scopeText, { color: pdfScope === 'scenes' && sceneCount > 0 ? theme.accent : theme.textSecondary }]}>
                  Scenes ({sceneCount})
                </Text>
              </AnimatedPillButton>
            </View>
            <View style={styles.gridToggleRow}>
              <Text style={[styles.scopeText, { color: theme.textSecondary }]}>Include Dot Grid</Text>
              <Switch
                value={includeGrid}
                onValueChange={setIncludeGrid}
                testID="export-pdf-grid-toggle"
                trackColor={{ false: theme.cardBorder, true: theme.accent }}
              />
            </View>
          </View>
        </View>

        <AnimatedPillButton
          disabled={busy}
          onPress={handleExportPdf}
          testID="export-pdf-scenes"
          style={[styles.fullCardBtn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
        >
          <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Print / Raster PDF</Text>
          <Text style={[styles.cardSub, { color: theme.textMuted }]}>
            {sceneCount > 0 ? `${sceneCount} scene pages formatted for print` : 'Full board single-page print PDF'}
          </Text>
        </AnimatedPillButton>
      </View>

      <View style={styles.group}>
        <Text style={[styles.groupTitle, { color: theme.textMuted }]}>OFFLINE BOARD PACKAGE (.TBOARD)</Text>
        <View style={styles.row}>
          <AnimatedPillButton
            disabled={busy}
            onPress={handleExportTboard}
            testID="export-tboard"
            style={[styles.cardBtn, { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.accent }]}>Export .tboard</Text>
            <Text style={[styles.cardSub, { color: theme.textSecondary }]}>Full board + scenes</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={handleImportTboard}
            testID="import-tboard"
            style={[styles.cardBtn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Import .tboard</Text>
            <Text style={[styles.cardSub, { color: theme.textMuted }]}>From clipboard JSON</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.group}>
        <Text style={[styles.groupTitle, { color: theme.textMuted }]}>CLIPBOARD FRAGMENTS</Text>
        <View style={styles.row}>
          <AnimatedPillButton
            disabled={busy}
            onPress={handleCopyFragment}
            style={[styles.chipBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>
              Copy {selectedIds.length > 0 ? `Selection (${selectedIds.length})` : 'Board'}
            </Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={busy}
            onPress={handlePasteFragment}
            style={[styles.chipBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>Paste Fragment</Text>
          </AnimatedPillButton>
        </View>
      </View>

      {lastExport ? (
        <AnimatedPillButton
          disabled={busy}
          onPress={handleShareLatest}
          testID="export-share-latest"
          style={[styles.shareBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.shareBtnText, { color: theme.textOnAccent }]}>
            Share {lastExport.label}
          </Text>
        </AnimatedPillButton>
      ) : null}

      {status ? (
        <View style={[styles.statusBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}>
          <Text style={[styles.statusText, { color: theme.textSecondary }]}>{status}</Text>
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
  group: {
    marginBottom: 14,
    gap: 8,
  },
  groupTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
  },
  cardBtn: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    alignItems: 'flex-start',
    gap: 3,
  },
  fullCardBtn: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    alignItems: 'flex-start',
    gap: 3,
  },
  vectorPdfCard: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  vectorPdfHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  vectorPdfBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  vectorPdfBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  vectorPdfOpts: {
    gap: 8,
  },
  scopeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  scopeChip: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 9,
  },
  scopeText: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  gridToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 11.5,
  },
  chipBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 10,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  shareBtn: {
    width: '100%',
    borderRadius: 12,
    paddingVertical: 12,
    marginBottom: 10,
  },
  shareBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  statusBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  statusText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
});
