import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import {
  CanvasEngine, screenToWorld,
  type CameraPose, type ElementRecord, type JsonObject, type Point, type SelectionArrangement,
} from '@canvexa/core';
import {
  Background, CanvasAnchoredOverlay, CanvasMiniMap, CanvasProvider, CanvasView,
  useCanvas, useCommand, useHistory, useSelection, useViewport,
  type CanvasConnectBlankSource, type CanvasCursorKind, type CanvasFlipAxis,
  type CanvasPenStrokeMeta, type CanvasReorderOperation, type CanvasRuntimeTool,
  type CanvasTransformPreview,
} from '@canvexa/react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resetCanvasPointerCursor, setCanvasPointerCursor } from '../../modules/canvas-pointer-cursor';
import { BOARD_ELEMENT_TYPES, boardsPlugin, recognizeDrawnShape, type BoardShapeKind } from '../elements';
import {
  createBoardAutosave,
  type BoardBackgroundPreset, type BoardGridVariant, type BoardMeta, type BoardRepository,
  type BoardScene,
} from '../storage';
import {
  buildDefaultConnectorStyle, buildElementHandleModes, buildShapeInsertProps,
  buildStickyInsertProps, buildTextBoxInsertProps, buildTextEditorDraft, buildTextSaveProps,
  commitShapeCornerRadius, commitTextBoxProportionalScale, computeSelectionWorldBounds,
  createQuickConnectedNode, nextFrontOrder, nudgeSelectedElements, pickAndReplacePhotoAsset,
  recognizedShapeLabel, replacePenStrokeWithRecognized, resolveFacingEndpoints,
  resolveSelectedCornerRadiusInfo, toggleSelectionTypography,
  type NudgeCoalesceState,
} from '../components/BoardHelpers';
import { BoardKeyboardShortcuts, type BoardShortcutAction } from '../components/BoardKeyboardShortcuts';
import { BoardSearchBar } from '../components/BoardSearchBar';
import {
  CanvasEdgeScrollbars, QuickCanvasToggles, TransformHudPill,
} from '../components/CanvasEdgeScrollbars';
import { ContextActionBar } from '../components/ContextActionBar';
import { CreationPill } from '../components/CreationPill';
import { DrawToolbar, resolveCanvasPenStyle, type DrawState } from '../components/DrawToolbar';
import {
  copySelectionToClipboard, ExportModal, pasteFromClipboardToCanvas,
} from '../components/ExportModal';
import { InsertMediaSheet } from '../components/InsertMediaSheet';
import { MediaPreviewModal } from '../components/MediaPreviewModal';
import {
  QuickConnectPopover, type QuickConnectNodeKind, type QuickConnectRequest,
} from '../components/QuickConnectPopover';
import { ScenesNavigator } from '../components/ScenesNavigator';
import { ShapePickerSheet, type QuickLineKind } from '../components/ShapePickerSheet';
import {
  buildStylePatchForRecord, extractElementStyle,
  type CopiedElementStyle, type StyleSourceKind,
} from '../components/StyleClipboard';
import { TextEditorModal, type TextEditorDraft, type TextEditorResult } from '../components/TextEditorModal';
import {
  captureAndPersistBoardThumbnail, captureAndPersistSceneThumbnail,
} from '../components/ThumbnailCapture';
import { TopChrome } from '../components/TopChrome';
import { AnimatedPillButton, FadeSlideOverlay, UndoToast } from '../components/ui/MotionPrimitives';
import { FREEFORM_VISUAL_TOKENS } from '../components/ui/motion-tokens';
import { CANVAS_PRESETS, getBoardTheme, useBoardLayout } from '../components/ui/theme';

export interface BoardScreenProps {
  readonly board: BoardMeta;
  readonly repository: BoardRepository;
  readonly onBack: () => void;
  readonly onBoardUpdated: (meta: BoardMeta) => void;
  readonly onOpenBoard: (meta: BoardMeta) => void;
}

type BoardSessionState =
  | { readonly boardId: string; readonly status: 'ready'; readonly engine: CanvasEngine }
  | { readonly boardId: string; readonly status: 'error'; readonly message: string };

export function BoardScreen({
  board, repository, onBack, onBoardUpdated, onOpenBoard,
}: BoardScreenProps) {
  const [session, setSession] = useState<BoardSessionState | null>(null);
  const [saveIndicator, setSaveIndicator] = useState('Saved');
  const autosaveRef = useRef<ReturnType<typeof createBoardAutosave> | null>(null);

  useEffect(() => {
    let active = true;
    void repository.loadBoardDocument(board.id)
      .then((serialized) => {
        if (!active) return;
        const nextEngine = new CanvasEngine({ id: board.id, plugins: [boardsPlugin], document: serialized });
        const autosave = createBoardAutosave(nextEngine, board.id, repository, (savedMeta) => {
          if (!active) return;
          onBoardUpdated(savedMeta);
          setSaveIndicator('Saved');
        });
        autosave.start();
        autosaveRef.current = autosave;
        setSession({ boardId: board.id, status: 'ready', engine: nextEngine });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSession({
          boardId: board.id,
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });

    const appSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void autosaveRef.current?.flush().catch(() => undefined);
    });

    return () => {
      active = false;
      appSub.remove();
      const ctrl = autosaveRef.current;
      autosaveRef.current = null;
      if (ctrl) void ctrl.flush().catch(() => undefined).finally(() => ctrl.dispose());
    };
  }, [board.id, onBoardUpdated, repository]);

  const handleBack = useCallback(() => {
    const ctrl = autosaveRef.current;
    const engineToSnap = session && session.boardId === board.id && session.status === 'ready'
      ? session.engine
      : null;
    const thumbWork = engineToSnap
      ? captureAndPersistBoardThumbnail(engineToSnap, repository, board.id, onBoardUpdated)
      : Promise.resolve();
    const flushWork = ctrl ? ctrl.flush().catch(() => undefined) : Promise.resolve();
    void Promise.all([flushWork, thumbWork]).finally(() => onBack());
  }, [board.id, onBack, onBoardUpdated, repository, session]);

  const updateMeta = useCallback((patch: Parameters<BoardRepository['updateBoardMeta']>[1]): Promise<BoardMeta | null> => {
    setSaveIndicator('Saving...');
    return repository.updateBoardMeta(board.id, patch).then((updated) => {
      onBoardUpdated(updated);
      setSaveIndicator('Saved');
      return updated;
    }).catch(() => {
      setSaveIndicator('Sync error');
      return null;
    });
  }, [board.id, onBoardUpdated, repository]);

  const theme = getBoardTheme(board.backgroundPreset);
  const preset = CANVAS_PRESETS[board.backgroundPreset];
  const currentSession = session && session.boardId === board.id ? session : null;

  if (currentSession?.status === 'error') {
    return (
      <View style={[styles.centerState, { backgroundColor: preset.canvasBg }]}>
        <Text style={[styles.errorTitle, { color: theme.textPrimary }]}>Unable to Open Board</Text>
        <Text style={[styles.errorBody, { color: theme.textMuted }]}>{currentSession.message}</Text>
      </View>
    );
  }
  if (!currentSession) {
    return (
      <View style={[styles.centerState, { backgroundColor: preset.canvasBg }]}>
        <ActivityIndicator size="large" color={theme.accent} />
        <Text style={[styles.loadingLabel, { color: theme.textSecondary }]}>Opening {board.title}...</Text>
      </View>
    );
  }

  const initialCamera: CameraPose = board.scenes[0]?.camera ?? { x: 0, y: 0, zoom: 1 };
  return (
    <CanvasProvider key={board.id} engine={currentSession.engine} initialCamera={initialCamera}>
      <BoardWorkspace
        board={board}
        repository={repository}
        saveIndicator={saveIndicator}
        onBack={handleBack}
        onUpdateMeta={updateMeta}
        onBoardUpdated={onBoardUpdated}
        onOpenBoard={onOpenBoard}
      />
    </CanvasProvider>
  );
}

interface BoardWorkspaceProps {
  readonly board: BoardMeta;
  readonly repository: BoardRepository;
  readonly saveIndicator: string;
  readonly onBack: () => void;
  readonly onUpdateMeta: (patch: Parameters<BoardRepository['updateBoardMeta']>[1]) => Promise<BoardMeta | null>;
  readonly onBoardUpdated: (meta: BoardMeta) => void;
  readonly onOpenBoard: (meta: BoardMeta) => void;
}

function BoardWorkspace({
  board, repository, saveIndicator, onBack, onUpdateMeta, onBoardUpdated, onOpenBoard,
}: BoardWorkspaceProps) {
  const insets = useSafeAreaInsets();
  const layout = useBoardLayout();
  const { engine, runtime, setTool, select, clearSelection } = useCanvas();
  const selection = useSelection();
  const viewport = useViewport();
  const history = useHistory();
  const { dispatch } = useCommand();

  const toolSnap = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeTool(listener), [runtime]),
    useCallback(() => runtime.getTool(), [runtime]),
    useCallback(() => runtime.getTool(), [runtime]),
  );
  const editingSnap = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeEditing(listener), [runtime]),
    useCallback(() => runtime.getEditing(), [runtime]),
    useCallback(() => runtime.getEditing(), [runtime]),
  );

  const [isInteracting, setIsInteracting] = useState(false);
  const [miniMapVisible, setMiniMapVisible] = useState(false);
  const [showConnectors, setShowConnectors] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shapePickerOpen, setShapePickerOpen] = useState(false);
  const [insertMediaOpen, setInsertMediaOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [textDraft, setTextDraft] = useState<TextEditorDraft | null>(null);
  const [previewRecord, setPreviewRecord] = useState<ElementRecord | null>(null);
  const [cropElementId, setCropElementId] = useState<string | null>(null);
  const [presentingIndex, setPresentingIndex] = useState<number | null>(null);
  const [copiedStyle, setCopiedStyle] = useState<CopiedElementStyle | null>(null);
  const [insertStyles, setInsertStyles] = useState<Partial<Record<StyleSourceKind, CopiedElementStyle>>>({});
  const [constrainProportions, setConstrainProportions] = useState(false);
  const [transformPreview, setTransformPreview] = useState<CanvasTransformPreview | null>(null);
  const [quickConnectReq, setQuickConnectReq] = useState<QuickConnectRequest | null>(null);
  const [drawState, setDrawState] = useState<DrawState>({ brush: 'pen', color: '#1E293B', widthIndex: 1 });
  const [toast, setToast] = useState<{
    readonly message: string;
    readonly allowUndo?: boolean;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
  } | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insertOffsetRef = useRef(0);
  const nudgeCoalesceRef = useRef<NudgeCoalesceState | null>(null);

  const showToast = useCallback((
    message: string,
    allowUndo = false,
    extra?: { readonly actionLabel: string; readonly onAction: () => void; readonly durationMs?: number },
  ) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({
      message,
      allowUndo,
      ...(extra ? { actionLabel: extra.actionLabel, onAction: extra.onAction } : {}),
    });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, extra?.durationMs ?? 2400);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const theme = getBoardTheme(board.backgroundPreset);
  const preset = CANVAS_PRESETS[board.backgroundPreset];
  const activeTool: CanvasRuntimeTool = toolSnap.activeTool;
  const isDrawMode = activeTool === 'pen' || activeTool === 'eraser' || activeTool === 'lasso';
  const isActivelyInking = activeTool === 'pen' || activeTool === 'eraser';
  const marqueeActive = activeTool === 'marquee';
  const activeCropId = cropElementId && selection.count === 1 && selection.primaryId === cropElementId
    ? cropElementId
    : null;
  const penStyle = useMemo(() => resolveCanvasPenStyle(drawState), [drawState]);
  const zoomPercent = Math.max(10, Math.round(viewport.camera.zoom * 100));
  const selectionBounds = selection.hasSelection ? computeSelectionWorldBounds(engine, selection.ids) : null;
  const elementHandleModes = buildElementHandleModes(engine);
  const cornerRadiusInfo = resolveSelectedCornerRadiusInfo(engine, selection.ids);

  const nextInsertionPoint = useCallback((width: number, height: number): readonly [number, number] => {
    const centerScreen: readonly [number, number] = [viewport.viewport[0] / 2, viewport.viewport[1] / 2];
    const [wx, wy] = screenToWorld(viewport.camera, centerScreen);
    const step = (insertOffsetRef.current % 6) * 22;
    insertOffsetRef.current += 1;
    return [Math.round(wx - width / 2 + step), Math.round(wy - height / 2 + step)];
  }, [viewport.camera, viewport.viewport]);

  const handleAddSticky = useCallback(() => {
    const props = buildStickyInsertProps(insertStyles.sticky);
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add sticky note', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.sticky, { x, y, order, props });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Added sticky note', true); }
  }, [engine, insertStyles.sticky, nextInsertionPoint, select, setTool, showToast]);

  const handleAddShape = useCallback((kind: BoardShapeKind) => {
    const props = buildShapeInsertProps(kind, insertStyles.shape);
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add shape', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.shape, { x, y, order, props });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Added shape', true); }
  }, [engine, insertStyles.shape, nextInsertionPoint, select, setTool, showToast]);

  const handleAddLine = useCallback((kind: QuickLineKind) => {
    const [x, y] = nextInsertionPoint(180, 72);
    const order = nextFrontOrder(engine);
    const route = kind === 'connection' ? 'bezier' : 'straight';
    const saved = insertStyles.connector;
    const style = saved?.connectorStyle
      ? { ...buildDefaultConnectorStyle(preset.isDark, kind), ...saved.connectorStyle }
      : buildDefaultConnectorStyle(preset.isDark, kind);
    let createdId = '';
    engine.transaction(`Add ${kind}`, (tx) => {
      createdId = tx.create('connector', {
        order,
        props: {
          source: { point: [x, y + 60] },
          target: { point: [x + 180, y] },
          route: saved?.connectorRoute ?? route,
          style,
        } as JsonObject,
      });
    });
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast(kind === 'line' ? 'Added line' : kind === 'arrow' ? 'Added arrow' : 'Added connector', true);
    }
  }, [engine, insertStyles.connector, nextInsertionPoint, preset.isDark, select, setTool, showToast]);

  const handleConnectSelection = useCallback(() => {
    if (selection.ids.length < 2) return;
    const [sourceId, targetId] = selection.ids;
    if (!sourceId || !targetId) return;
    const [source, target] = resolveFacingEndpoints(engine, sourceId, targetId);
    const order = nextFrontOrder(engine);
    const saved = insertStyles.connector;
    const style = saved?.connectorStyle
      ? { ...buildDefaultConnectorStyle(preset.isDark, 'connection'), ...saved.connectorStyle }
      : buildDefaultConnectorStyle(preset.isDark, 'connection');
    let createdId = '';
    engine.transaction('Add connection line', (tx) => {
      createdId = tx.create('connector', {
        order,
        props: { source, target, route: saved?.connectorRoute ?? 'bezier', style } as JsonObject,
      });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Connected elements', true); }
  }, [engine, insertStyles.connector, preset.isDark, select, selection.ids, setTool, showToast]);

  const handleConnectToBlank = useCallback(
    (source: CanvasConnectBlankSource, worldPoint: Point, screenPoint: Point) => {
      setQuickConnectReq({ source, worldPoint, screenPoint });
    },
    [],
  );

  const handlePickQuickConnect = useCallback((kind: QuickConnectNodeKind, req: QuickConnectRequest) => {
    const createdId = createQuickConnectedNode(
      engine, kind, req.source, req.worldPoint, preset.isDark, insertStyles,
    );
    setQuickConnectReq(null);
    if (createdId) { setTool('select'); select([createdId]); showToast('Connected new item', true); }
  }, [engine, insertStyles, preset.isDark, select, setTool, showToast]);

  const handleAddTextBox = useCallback(() => {
    const props = buildTextBoxInsertProps(preset.isDark, insertStyles.textbox);
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add text box', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.textbox, { x, y, order, props });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Added text box', true); }
  }, [engine, insertStyles.textbox, nextInsertionPoint, preset.isDark, select, setTool, showToast]);

  const handleToggleDraw = useCallback(() => {
    if (isDrawMode) { setTool('select'); return; }
    clearSelection();
    setTool(drawState.brush === 'eraser' ? 'eraser' : drawState.brush === 'lasso' ? 'lasso' : 'pen');
  }, [clearSelection, drawState.brush, isDrawMode, setTool]);

  const handleDrawStateChange = useCallback((next: DrawState) => {
    setDrawState(next);
    setTool(next.brush === 'eraser' ? 'eraser' : next.brush === 'lasso' ? 'lasso' : 'pen');
  }, [setTool]);

  const handleToggleConnect = useCallback(() => {
    if (activeTool === 'connect') { setTool('select'); return; }
    setInsertMediaOpen(true);
  }, [activeTool, setTool]);

  const handleOpenTextEditor = useCallback((record: ElementRecord) => {
    setTextDraft(buildTextEditorDraft(record));
  }, []);

  const handleTextEditFallback = useCallback((elementId: string) => {
    const record = engine.document.elements[elementId];
    if (record) handleOpenTextEditor(record);
  }, [engine, handleOpenTextEditor]);

  const handleSaveTextEditor = useCallback((elementId: string, result: TextEditorResult) => {
    const record = engine.document.elements[elementId];
    if (!record) return;
    engine.transaction('Edit text', (tx) => {
      tx.setProps(elementId, buildTextSaveProps(record, result, preset.isDark));
    });
  }, [engine, preset.isDark]);

  const handleReplaceImage = useCallback((record: ElementRecord) => {
    void pickAndReplacePhotoAsset(engine, board.id, record)
      .then((nextId) => {
        if (!nextId) return;
        select([nextId]);
        setCropElementId(null);
        showToast('Replaced image', true);
      })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Replace image failed'));
  }, [board.id, engine, select, showToast]);

  const handleCopySelection = useCallback(() => {
    void copySelectionToClipboard(engine, selection.ids)
      .then((msg) => showToast(msg))
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Copy failed'));
  }, [engine, selection.ids, showToast]);

  const handlePasteClipboard = useCallback(() => {
    void pasteFromClipboardToCanvas(engine)
      .then(({ message, roots }) => { if (roots.length > 0) select(roots); showToast(message, true); })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Paste failed'));
  }, [engine, select, showToast]);

  const handleKeyboardAction = useCallback((action: BoardShortcutAction) => {
    switch (action.kind) {
      case 'undo': history.undo(); return;
      case 'redo': history.redo(); return;
      case 'copy': handleCopySelection(); return;
      case 'paste': handlePasteClipboard(); return;
      case 'copy-style': {
        const rec = selection.primaryId ? engine.document.elements[selection.primaryId] : undefined;
        const extracted = extractElementStyle(rec);
        if (extracted) { setCopiedStyle(extracted); showToast('Style copied'); }
        return;
      }
      case 'paste-style': {
        if (!copiedStyle || !selection.hasSelection) return;
        let applied = 0;
        engine.transaction('Paste style', (tx) => {
          for (const id of selection.ids) {
            const rec = engine.document.elements[id];
            const next = rec ? buildStylePatchForRecord(rec, copiedStyle) : null;
            if (rec && next) { tx.setProps(id, next as JsonObject); applied += 1; }
          }
        });
        if (applied > 0) showToast('Style pasted');
        return;
      }
      case 'duplicate': if (selection.hasSelection) { dispatch({ kind: 'duplicate' }); showToast('Duplicated', true); } return;
      case 'select-all': selection.selectAll(); return;
      case 'delete': if (selection.hasSelection) { dispatch({ kind: 'delete' }); showToast('Deleted', true); } return;
      case 'find': setSearchOpen(true); return;
      case 'format': nudgeCoalesceRef.current = null; toggleSelectionTypography(engine, selection.ids, action.style); return;
      case 'nudge':
        nudgeCoalesceRef.current = nudgeSelectedElements(
          engine, selection.ids, action.dx, action.dy, nudgeCoalesceRef.current,
        );
        return;
      case 'escape':
        if (quickConnectReq) setQuickConnectReq(null);
        else if (searchOpen) setSearchOpen(false);
        else clearSelection();
        return;
    }
  }, [clearSelection, copiedStyle, dispatch, engine, handleCopySelection, handlePasteClipboard, history, quickConnectReq, searchOpen, selection, showToast]);

  const handlePenStrokeCommitted = useCallback((elementId: string, points: readonly Point[], meta: CanvasPenStrokeMeta) => {
    const recognized = recognizeDrawnShape(points, meta.origin);
    if (!recognized) return;
    if (meta.held) {
      const createdId = replacePenStrokeWithRecognized(engine, elementId, recognized, preset.isDark);
      if (createdId) showToast('Snapped to shape', true);
      return;
    }
    showToast('Shape detected', false, {
      actionLabel: recognizedShapeLabel(recognized),
      durationMs: 3200,
      onAction: () => {
        const createdId = replacePenStrokeWithRecognized(engine, elementId, recognized, preset.isDark);
        if (createdId) showToast('Snapped to shape', true);
      },
    });
  }, [engine, preset.isDark, showToast]);

  const handleAddScene = useCallback(() => {
    const nextScene: BoardScene = { id: `scene-${Date.now()}`, name: `Scene ${board.scenes.length + 1}`, camera: { ...viewport.camera }, createdAt: Date.now() };
    const region = viewport.bounds;
    showToast(`Saved "${nextScene.name}"`);
    void onUpdateMeta({ scenes: [...board.scenes, nextScene] }).then((updated) => {
      if (updated) void captureAndPersistSceneThumbnail(engine, repository, board.id, nextScene.id, region, onBoardUpdated);
    });
  }, [board.id, board.scenes, engine, onBoardUpdated, onUpdateMeta, repository, showToast, viewport.bounds, viewport.camera]);

  const handleUpdateSceneView = useCallback((sceneId: string) => {
    const region = viewport.bounds;
    showToast('Updated scene view');
    void onUpdateMeta({ scenes: board.scenes.map((s) => (s.id === sceneId ? { ...s, camera: { ...viewport.camera } } : s)) }).then((updated) => {
      if (updated) void captureAndPersistSceneThumbnail(engine, repository, board.id, sceneId, region, onBoardUpdated);
    });
  }, [board.id, board.scenes, engine, onBoardUpdated, onUpdateMeta, repository, showToast, viewport.bounds, viewport.camera]);

  const handleReorderScene = useCallback((sceneId: string, direction: 'up' | 'down') => {
    const idx = board.scenes.findIndex((s) => s.id === sceneId);
    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || target < 0 || target >= board.scenes.length) return;
    const copy = [...board.scenes];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onUpdateMeta({ scenes: copy });
  }, [board.scenes, onUpdateMeta]);

  const handleDuplicateBoard = useCallback(() => {
    void repository.duplicateBoard(board.id)
      .then((copy) => { showToast(`Duplicated as "${copy.title}"`); onOpenBoard(copy); })
      .catch(() => showToast('Could not duplicate board'));
  }, [board.id, onOpenBoard, repository, showToast]);

  const topPadding = Math.max(12, insets.top + 8);
  const bottomPadding = Math.max(14, insets.bottom + 10);
  const portsVisible = showConnectors || activeTool === 'connect';
  const anyModalOpen = Boolean(
    shapePickerOpen || insertMediaOpen || exportOpen || textDraft || previewRecord || quickConnectReq,
  );
  const contextVisible = !isInteracting && !isActivelyInking && selection.hasSelection && !editingSnap.active && !quickConnectReq;
  const shortcutsEnabled = !editingSnap.active && !textDraft && !searchOpen && !shapePickerOpen && !insertMediaOpen && !exportOpen;

  const handleCursorChange = useCallback((cursor: CanvasCursorKind) => {
    if (anyModalOpen) {
      resetCanvasPointerCursor();
      return;
    }
    setCanvasPointerCursor(cursor);
  }, [anyModalOpen]);

  useEffect(() => {
    if (anyModalOpen) resetCanvasPointerCursor();
  }, [anyModalOpen]);

  useEffect(() => () => {
    resetCanvasPointerCursor();
  }, []);

  return (
    <View style={[styles.root, { backgroundColor: preset.canvasBg }]}>
      <CanvasView
        engine={engine}
        background={preset.canvasBg}
        enableInPlaceEditing
        allowMultilineInPlace
        onTextEditFallback={handleTextEditFallback}
        onConnectorDoubleTap={handleTextEditFallback}
        selectionStyle="freeform"
        showRotationHandle={false}
        constrainProportions={constrainProportions}
        marqueeMode="intersect"
        elementHandleModes={elementHandleModes}
        cornerRadiusInfo={cornerRadiusInfo}
        onCornerRadiusChange={(id, nextRadius) => commitShapeCornerRadius(engine, id, nextRadius)}
        onTextBoxScaleCommit={(id, scale) => commitTextBoxProportionalScale(engine, id, scale)}
        onTransformPreview={setTransformPreview}
        onConnectToBlank={handleConnectToBlank}
        onPenStrokeCommitted={handlePenStrokeCommitted}
        onCursorChange={handleCursorChange}
        renderCustomHoverCursor={Platform.OS === 'ios'}
        showPorts={portsVisible ? 'selected' : 'connect-only'}
        enableSnap={board.snapEnabled}
        enableInertia
        animateCamera
        enableConnectorControls
        cropElementId={activeCropId}
        penStyle={penStyle}
        multiSelectMode={marqueeActive}
        onInteractionChange={setIsInteracting}
        style={StyleSheet.absoluteFill}
        testID="boards-canvas-view"
      >
        <Background
          variant={board.gridVariant}
          color={preset.gridColor}
          majorColor={preset.gridMajorColor}
          gap={FREEFORM_VISUAL_TOKENS.canvas.dotSpacingDp}
          dotRadius={FREEFORM_VISUAL_TOKENS.canvas.dotRadiusDp}
        />
      </CanvasView>

      <CanvasEdgeScrollbars
        engine={engine}
        viewportBounds={viewport.bounds}
        viewportSize={viewport.viewport}
        viewportVersion={viewport.version}
        isDark={preset.isDark}
        topInset={topPadding + 54}
        bottomInset={bottomPadding + 54}
      />

      <BoardKeyboardShortcuts enabled={shortcutsEnabled} onAction={handleKeyboardAction} />

      <View pointerEvents="box-none" style={[styles.topChromeLayer, { top: topPadding }]}>
        <TopChrome
          board={board}
          theme={theme}
          compact={layout.isCompact}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          marqueeActive={marqueeActive}
          miniMapVisible={miniMapVisible}
          searchActive={searchOpen}
          saveIndicator={saveIndicator}
          onBack={onBack}
          onUndo={() => { history.undo(); }}
          onRedo={() => { history.redo(); }}
          onToggleMarquee={() => {
            if (marqueeActive) setTool('select');
            else { setTool('marquee'); showToast('Drag to box-select or tap items to multi-select'); }
          }}
          onToggleMiniMap={() => setMiniMapVisible((v) => !v)}
          onToggleSearch={() => setSearchOpen((v) => !v)}
          onOpenExport={() => setExportOpen(true)}
          onRename={(title) => onUpdateMeta({ title })}
          onChangeBackground={(backgroundPreset: BoardBackgroundPreset) => onUpdateMeta({ backgroundPreset })}
          onChangeGrid={(gridVariant: BoardGridVariant) => onUpdateMeta({ gridVariant })}
          onToggleSnap={(snapEnabled) => onUpdateMeta({ snapEnabled })}
          onSelectAll={() => selection.selectAll()}
          onCopySelection={handleCopySelection}
          onPasteClipboard={handlePasteClipboard}
          onDuplicateBoard={handleDuplicateBoard}
        />

        {layout.isRegular && !isDrawMode ? (
          <View pointerEvents="box-none" style={styles.tabletCreationOverlay}>
            <CreationPill
              theme={theme}
              activeTool={activeTool}
              compact={false}
              onAddSticky={handleAddSticky}
              onOpenShapes={() => setShapePickerOpen(true)}
              onAddTextBox={handleAddTextBox}
              onToggleDraw={handleToggleDraw}
              onToggleConnect={handleToggleConnect}
            />
          </View>
        ) : null}
      </View>

      <BoardSearchBar
        visible={searchOpen}
        theme={theme}
        engine={engine}
        topOffset={topPadding + 52}
        onNavigateToElement={(elementId, [cx, cy]) => {
          viewport.navigateToCenter([cx, cy]);
          select([elementId]);
        }}
        onClose={() => setSearchOpen(false)}
      />

      <TransformHudPill preview={transformPreview} topOffset={topPadding + 56} />

      <CanvasAnchoredOverlay
        bounds={selectionBounds}
        visible={contextVisible}
        clearanceTop={portsVisible ? 48 : 16}
        topSafeInset={topPadding + 52}
        testID="boards-context-overlay"
      >
        <ContextActionBar
          visible={contextVisible}
          theme={theme}
          engine={engine}
          selectedIds={selection.ids}
          croppingElementId={activeCropId}
          copiedStyle={copiedStyle}
          constrainProportions={constrainProportions}
          onCopyStyle={(style) => { setCopiedStyle(style); showToast('Style copied'); }}
          onSaveInsertStyle={(style) => {
            setInsertStyles((prev) => ({ ...prev, [style.sourceType]: style }));
            showToast(`Saved default ${style.sourceType} style`);
          }}
          onToggleConstrainProportions={(next) => {
            setConstrainProportions(next);
            showToast(next ? 'Proportions constrained' : 'Free proportions');
          }}
          onToggleCrop={(id) => {
            setCropElementId(id);
            if (id) showToast('Drag crop handles to frame image');
          }}
          onReplaceImage={handleReplaceImage}
          onSelectIds={select}
          onOpenMedia={(record) => setPreviewRecord(record)}
          onEditText={handleOpenTextEditor}
          onAddConnectionLine={handleConnectSelection}
          onArrange={(operation: SelectionArrangement) => { dispatch({ kind: 'arrange', operation }); }}
          onReorder={(operation: CanvasReorderOperation) => { dispatch({ kind: 'reorder', operation }); }}
          onFlip={(axis: CanvasFlipAxis) => { dispatch({ kind: 'flip', axis }); }}
          onGroup={() => { dispatch({ kind: 'group' }); showToast('Grouped items', true); }}
          onUngroup={(groupId) => { dispatch({ kind: 'ungroup', groupId }); showToast('Ungrouped items', true); }}
          onToggleLock={(locked) => { dispatch({ kind: 'lock', locked }); showToast(locked ? 'Locked' : 'Unlocked'); }}
          onDuplicate={() => { dispatch({ kind: 'duplicate' }); showToast('Duplicated', true); }}
          onDelete={() => { dispatch({ kind: 'delete' }); showToast('Deleted', true); }}
          onStatusMessage={(msg) => showToast(msg)}
        />
      </CanvasAnchoredOverlay>

      <QuickConnectPopover
        request={quickConnectReq}
        theme={theme}
        onPick={handlePickQuickConnect}
        onDismiss={() => setQuickConnectReq(null)}
      />

      <UndoToast
        message={toast?.message ?? null}
        theme={theme}
        topOffset={topPadding + (searchOpen ? 104 : 56)}
        actionLabel={toast?.actionLabel}
        onAction={toast?.onAction}
        onUndo={toast?.allowUndo && history.canUndo ? () => { history.undo(); setToast(null); } : undefined}
      />

      {activeCropId ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <AnimatedPillButton
            onPress={() => setCropElementId(null)}
            testID="done-cropping-pill"
            style={[styles.cropDonePill, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.cropDoneText, { color: theme.textOnAccent }]}>Done Cropping</Text>
          </AnimatedPillButton>
        </View>
      ) : isDrawMode ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <DrawToolbar
            state={drawState}
            theme={theme}
            compact={layout.isCompact}
            onChange={handleDrawStateChange}
            onDone={() => setTool('select')}
          />
        </View>
      ) : layout.isCompact ? (
        <FadeSlideOverlay
          visible={!isInteracting}
          offsetY={14}
          style={[styles.bottomCenter, { bottom: bottomPadding }]}
        >
          <CreationPill
            theme={theme}
            activeTool={activeTool}
            compact
            onAddSticky={handleAddSticky}
            onOpenShapes={() => setShapePickerOpen(true)}
            onAddTextBox={handleAddTextBox}
            onToggleDraw={handleToggleDraw}
            onToggleConnect={handleToggleConnect}
          />
        </FadeSlideOverlay>
      ) : null}

      <FadeSlideOverlay
        visible={!isDrawMode || layout.isRegular}
        offsetY={10}
        style={[
          styles.bottomLeft,
          { bottom: layout.isCompact && !isDrawMode ? bottomPadding + 58 : bottomPadding },
        ]}
      >
        <ScenesNavigator
          theme={theme}
          scenes={board.scenes}
          zoomPercent={zoomPercent}
          hasSelection={selection.hasSelection}
          presentingIndex={presentingIndex}
          onAddScene={handleAddScene}
          onSelectScene={(scene) => { viewport.setCamera(scene.camera); }}
          onUpdateSceneView={handleUpdateSceneView}
          onRenameScene={(sceneId, name) => {
            onUpdateMeta({ scenes: board.scenes.map((s) => (s.id === sceneId ? { ...s, name } : s)) });
          }}
          onReorderScene={handleReorderScene}
          onDeleteScene={(sceneId) => {
            onUpdateMeta({ scenes: board.scenes.filter((s) => s.id !== sceneId) });
            setPresentingIndex(null);
          }}
          onStartPresentation={(index) => {
            const scene = board.scenes[index];
            if (!scene) return;
            setPresentingIndex(index);
            viewport.setCamera(scene.camera);
          }}
          onStopPresentation={() => setPresentingIndex(null)}
          onZoomIn={() => { viewport.zoomIn(1.25); }}
          onZoomOut={() => { viewport.zoomOut(0.8); }}
          onZoomReset={() => { viewport.setCamera({ ...viewport.camera, zoom: 1 }); }}
          onSetZoom={(zoom) => { viewport.setCamera({ ...viewport.camera, zoom }); }}
          onFitAll={() => { viewport.fitAll(48); }}
          onFitSelection={() => { viewport.fitSelection(48); }}
        />
      </FadeSlideOverlay>

      {miniMapVisible && !isDrawMode ? (
        <FadeSlideOverlay
          visible={!isInteracting}
          offsetY={10}
          style={[
            styles.bottomRight,
            { bottom: (layout.isCompact ? bottomPadding + 58 : bottomPadding) + 50 },
          ]}
        >
          <CanvasMiniMap
            size={layout.isCompact ? [116, 76] : [156, 102]}
            style={[styles.miniMapFrame, { backgroundColor: theme.pillBg, borderColor: theme.pillBorder }]}
          />
        </FadeSlideOverlay>
      ) : null}

      <FadeSlideOverlay
        visible={!isDrawMode || layout.isRegular}
        offsetY={10}
        style={[
          styles.bottomRight,
          { bottom: layout.isCompact && !isDrawMode ? bottomPadding + 58 : bottomPadding },
        ]}
      >
        <QuickCanvasToggles
          theme={theme}
          showConnectors={showConnectors}
          gridEnabled={board.gridVariant !== 'none'}
          onToggleConnectors={() => {
            setShowConnectors((prev) => {
              const next = !prev;
              showToast(next ? 'Connector handles shown on selection' : 'Connector handles hidden');
              return next;
            });
          }}
          onToggleGrid={() => {
            const nextGrid: BoardGridVariant = board.gridVariant === 'none' ? 'dots' : 'none';
            void onUpdateMeta({ gridVariant: nextGrid });
            showToast(nextGrid === 'none' ? 'Grid hidden' : 'Dot grid enabled');
          }}
        />
      </FadeSlideOverlay>

      <ShapePickerSheet
        visible={shapePickerOpen}
        onClose={() => setShapePickerOpen(false)}
        onSelectShape={handleAddShape}
        onSelectLine={handleAddLine}
        theme={theme}
      />
      <InsertMediaSheet
        visible={insertMediaOpen}
        onClose={() => setInsertMediaOpen(false)}
        theme={theme}
        boardId={board.id}
        engine={engine}
        nextOrder={() => nextFrontOrder(engine)}
        nextPosition={nextInsertionPoint}
        onEnableConnectMode={() => { setTool('connect'); showToast('Drag from one element to another to connect'); }}
        onInserted={(elementId, label) => { setTool('select'); select([elementId]); showToast(label, true); }}
      />
      <MediaPreviewModal
        record={previewRecord}
        engine={engine}
        theme={theme}
        onClose={() => setPreviewRecord(null)}
      />
      <TextEditorModal
        draft={textDraft}
        theme={theme}
        onClose={() => setTextDraft(null)}
        onSave={handleSaveTextEditor}
      />
      <ExportModal
        visible={exportOpen}
        onClose={() => setExportOpen(false)}
        theme={theme}
        board={board}
        engine={engine}
        repository={repository}
        selectedIds={selection.ids}
        viewportSize={viewport.viewport}
        onSelectImportedRoots={(roots) => select(roots)}
        onOpenImportedBoard={onOpenBoard}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  loadingLabel: { fontSize: 15, fontWeight: '600' },
  errorTitle: { fontSize: 18, fontWeight: '700' },
  errorBody: { fontSize: 14, textAlign: 'center' },
  topChromeLayer: { position: 'absolute', left: 14, right: 14, zIndex: 20 },
  tabletCreationOverlay: { position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center' },
  bottomCenter: { position: 'absolute', left: 14, right: 14, alignItems: 'center', zIndex: 22 },
  bottomLeft: { position: 'absolute', left: 14, zIndex: 20 },
  bottomRight: { position: 'absolute', right: 14, zIndex: 19 },
  miniMapFrame: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  cropDonePill: { paddingHorizontal: 22, paddingVertical: 11, borderRadius: 999 },
  cropDoneText: { fontSize: 14, fontWeight: '700' },
});
