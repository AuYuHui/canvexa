import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';
import {
  CanvasEngine, screenToWorld,
  type CameraPose, type ElementRecord, type JsonObject, type SelectionArrangement,
} from '@canvexa/core';
import {
  Background, CanvasAnchoredOverlay, CanvasMiniMap, CanvasProvider, CanvasView,
  useCanvas, useCommand, useHistory, useSelection, useViewport,
  type CanvasFlipAxis, type CanvasReorderOperation, type CanvasRuntimeTool,
} from '@canvexa/react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BOARD_ELEMENT_TYPES, boardsPlugin, type BoardShapeKind,
} from '../elements';
import {
  createBoardAutosave,
  type BoardBackgroundPreset, type BoardGridVariant, type BoardMeta, type BoardRepository,
  type BoardScene,
} from '../storage';
import {
  buildDefaultConnectorStyle, buildShapeInsertProps, buildStickyInsertProps,
  buildTextBoxInsertProps, buildTextEditorDraft, buildTextSaveProps, computeSelectionWorldBounds,
  nextFrontOrder, resolveFacingEndpoints,
} from '../components/BoardHelpers';
import { ContextActionBar } from '../components/ContextActionBar';
import { CreationPill } from '../components/CreationPill';
import { DrawToolbar, resolveCanvasPenStyle, type DrawState } from '../components/DrawToolbar';
import {
  copySelectionToClipboard, ExportModal, pasteFromClipboardToCanvas,
} from '../components/ExportModal';
import { InsertMediaSheet } from '../components/InsertMediaSheet';
import { MediaPreviewModal } from '../components/MediaPreviewModal';
import { ScenesNavigator } from '../components/ScenesNavigator';
import { ShapePickerSheet, type QuickLineKind } from '../components/ShapePickerSheet';
import { type CopiedElementStyle, type StyleSourceKind } from '../components/StyleClipboard';
import { TextEditorModal, type TextEditorDraft, type TextEditorResult } from '../components/TextEditorModal';
import { TopChrome } from '../components/TopChrome';
import { AnimatedPillButton, FadeSlideOverlay, UndoToast } from '../components/ui/MotionPrimitives';
import { ConnectIcon, DotsGridIcon } from '../components/ui/icons';
import { CANVAS_PRESETS, getBoardTheme, glassPillStyle, useBoardLayout } from '../components/ui/theme';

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
  board,
  repository,
  onBack,
  onBoardUpdated,
  onOpenBoard,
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
      if (state !== 'active') {
        void autosaveRef.current?.flush().catch(() => undefined);
      }
    });

    return () => {
      active = false;
      appSub.remove();
      const ctrl = autosaveRef.current;
      autosaveRef.current = null;
      if (ctrl) {
        void ctrl.flush().catch(() => undefined).finally(() => ctrl.dispose());
      }
    };
  }, [board.id, onBoardUpdated, repository]);

  const handleBack = useCallback(() => {
    const ctrl = autosaveRef.current;
    if (ctrl) {
      void ctrl.flush().catch(() => undefined).finally(() => onBack());
    } else {
      onBack();
    }
  }, [onBack]);

  const updateMeta = useCallback((patch: Parameters<BoardRepository['updateBoardMeta']>[1]) => {
    setSaveIndicator('Saving...');
    void repository.updateBoardMeta(board.id, patch).then((updated) => {
      onBoardUpdated(updated);
      setSaveIndicator('Saved');
    }).catch(() => {
      setSaveIndicator('Sync error');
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
  readonly onUpdateMeta: (patch: Parameters<BoardRepository['updateBoardMeta']>[1]) => void;
  readonly onOpenBoard: (meta: BoardMeta) => void;
}

function BoardWorkspace({
  board,
  repository,
  saveIndicator,
  onBack,
  onUpdateMeta,
  onOpenBoard,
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
  const [drawState, setDrawState] = useState<DrawState>({
    brush: 'pen',
    color: '#1E293B',
    widthIndex: 1,
  });
  const [toast, setToast] = useState<{ readonly message: string; readonly allowUndo?: boolean } | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insertOffsetRef = useRef(0);

  const showToast = useCallback((message: string, allowUndo = false) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, allowUndo });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const theme = getBoardTheme(board.backgroundPreset);
  const preset = CANVAS_PRESETS[board.backgroundPreset];
  const activeTool: CanvasRuntimeTool = toolSnap.activeTool;
  const isDrawMode = activeTool === 'pen' || activeTool === 'eraser';
  const marqueeActive = activeTool === 'marquee';
  const activeCropId = cropElementId && selection.count === 1 && selection.primaryId === cropElementId
    ? cropElementId
    : null;
  const penStyle = useMemo(() => resolveCanvasPenStyle(drawState), [drawState]);
  const zoomPercent = Math.max(10, Math.round(viewport.camera.zoom * 100));
  const selectionBounds = selection.hasSelection
    ? computeSelectionWorldBounds(engine, selection.ids)
    : null;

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
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast('Added sticky note', true);
    }
  }, [engine, insertStyles.sticky, nextInsertionPoint, select, setTool, showToast]);

  const handleAddShape = useCallback((kind: BoardShapeKind) => {
    const props = buildShapeInsertProps(kind, insertStyles.shape);
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add shape', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.shape, { x, y, order, props });
    });
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast('Added shape', true);
    }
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
        props: {
          source,
          target,
          route: saved?.connectorRoute ?? 'bezier',
          style,
        } as JsonObject,
      });
    });
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast('Connected elements', true);
    }
  }, [engine, insertStyles.connector, preset.isDark, select, selection.ids, setTool, showToast]);

  const handleAddTextBox = useCallback(() => {
    const props = buildTextBoxInsertProps(preset.isDark, insertStyles.textbox);
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add text box', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.textbox, { x, y, order, props });
    });
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast('Added text box', true);
    }
  }, [engine, insertStyles.textbox, nextInsertionPoint, preset.isDark, select, setTool, showToast]);

  const handleToggleDraw = useCallback(() => {
    if (isDrawMode) {
      setTool('select');
      return;
    }
    clearSelection();
    setTool(drawState.brush === 'eraser' ? 'eraser' : 'pen');
  }, [clearSelection, drawState.brush, isDrawMode, setTool]);

  const handleDrawStateChange = useCallback((next: DrawState) => {
    setDrawState(next);
    setTool(next.brush === 'eraser' ? 'eraser' : 'pen');
  }, [setTool]);

  const handleToggleConnect = useCallback(() => {
    if (activeTool === 'connect') {
      setTool('select');
      return;
    }
    setInsertMediaOpen(true);
  }, [activeTool, setTool]);

  const handleEnableConnectMode = useCallback(() => {
    setTool('connect');
    showToast('Drag from one element to another to connect');
  }, [setTool, showToast]);

  const handleInsertedMedia = useCallback((elementId: string, label: string) => {
    setTool('select');
    select([elementId]);
    showToast(label, true);
  }, [select, setTool, showToast]);

  const handleToggleMarquee = useCallback(() => {
    if (marqueeActive) {
      setTool('select');
      return;
    }
    setTool('marquee');
    showToast('Drag to box-select or tap items to multi-select');
  }, [marqueeActive, setTool, showToast]);

  const handleOpenTextEditor = useCallback((record: ElementRecord) => {
    setTextDraft(buildTextEditorDraft(record));
  }, []);

  const handleTextEditFallback = useCallback((elementId: string) => {
    const record = engine.document.elements[elementId];
    if (record) handleOpenTextEditor(record);
  }, [engine, handleOpenTextEditor]);

  const handleConnectorDoubleTap = useCallback((connectorId: string) => {
    const record = engine.document.elements[connectorId];
    if (record) handleOpenTextEditor(record);
  }, [engine, handleOpenTextEditor]);

  const handleToggleGridQuick = useCallback(() => {
    const nextGrid: BoardGridVariant = board.gridVariant === 'none' ? 'dots' : 'none';
    onUpdateMeta({ gridVariant: nextGrid });
    showToast(nextGrid === 'none' ? 'Grid hidden' : 'Dot grid enabled');
  }, [board.gridVariant, onUpdateMeta, showToast]);

  const handleToggleConnectorsQuick = useCallback(() => {
    setShowConnectors((prev) => {
      const next = !prev;
      showToast(next ? 'Connector handles shown on selection' : 'Connector handles hidden');
      return next;
    });
  }, [showToast]);

  const handleSaveTextEditor = useCallback((elementId: string, result: TextEditorResult) => {
    const record = engine.document.elements[elementId];
    if (!record) return;
    engine.transaction('Edit text', (tx) => {
      tx.setProps(elementId, buildTextSaveProps(record, result, preset.isDark));
    });
  }, [engine, preset.isDark]);

  const handleAddScene = useCallback(() => {
    const nextScene: BoardScene = {
      id: `scene-${Date.now()}`,
      name: `Scene ${board.scenes.length + 1}`,
      camera: { ...viewport.camera },
      createdAt: Date.now(),
    };
    onUpdateMeta({ scenes: [...board.scenes, nextScene] });
    showToast(`Saved "${nextScene.name}"`);
  }, [board.scenes, onUpdateMeta, showToast, viewport.camera]);

  const handleSelectScene = useCallback((scene: BoardScene) => {
    viewport.setCamera(scene.camera, { immediate: true });
  }, [viewport]);

  const handleRenameScene = useCallback((sceneId: string, name: string) => {
    onUpdateMeta({
      scenes: board.scenes.map((scene) => (scene.id === sceneId ? { ...scene, name } : scene)),
    });
  }, [board.scenes, onUpdateMeta]);

  const handleReorderScene = useCallback((sceneId: string, direction: 'up' | 'down') => {
    const idx = board.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (target < 0 || target >= board.scenes.length) return;
    const copy = [...board.scenes];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onUpdateMeta({ scenes: copy });
  }, [board.scenes, onUpdateMeta]);

  const handleDeleteScene = useCallback((sceneId: string) => {
    onUpdateMeta({ scenes: board.scenes.filter((s) => s.id !== sceneId) });
    setPresentingIndex(null);
  }, [board.scenes, onUpdateMeta]);

  const handleStartPresentation = useCallback((index: number) => {
    const scene = board.scenes[index];
    if (!scene) return;
    setPresentingIndex(index);
    viewport.setCamera(scene.camera, { immediate: true });
  }, [board.scenes, viewport]);

  const handleCopySelection = useCallback(() => {
    void copySelectionToClipboard(engine, selection.ids)
      .then((msg) => showToast(msg))
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Copy failed'));
  }, [engine, selection.ids, showToast]);

  const handlePasteClipboard = useCallback(() => {
    void pasteFromClipboardToCanvas(engine)
      .then(({ message, roots }) => {
        if (roots.length > 0) select(roots);
        showToast(message, true);
      })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Paste failed'));
  }, [engine, select, showToast]);

  const handleDuplicateBoard = useCallback(() => {
    void repository.duplicateBoard(board.id)
      .then((copy) => {
        showToast(`Duplicated as "${copy.title}"`);
        onOpenBoard(copy);
      })
      .catch(() => showToast('Could not duplicate board'));
  }, [board.id, onOpenBoard, repository, showToast]);

  const topPadding = Math.max(12, insets.top + 8);
  const bottomPadding = Math.max(14, insets.bottom + 10);
  const portsVisible = showConnectors || activeTool === 'connect';

  return (
    <View style={[styles.root, { backgroundColor: preset.canvasBg }]}>
      <CanvasView
        engine={engine}
        background={preset.canvasBg}
        enableInPlaceEditing
        allowMultilineInPlace
        onTextEditFallback={handleTextEditFallback}
        onConnectorDoubleTap={handleConnectorDoubleTap}
        selectionStyle="freeform"
        showRotationHandle={false}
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
          gap={24}
          dotRadius={1.05}
        />
      </CanvasView>

      <View pointerEvents="box-none" style={[styles.topChromeLayer, { top: topPadding }]}>
        <TopChrome
          board={board}
          theme={theme}
          compact={layout.isCompact}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          marqueeActive={marqueeActive}
          miniMapVisible={miniMapVisible}
          saveIndicator={saveIndicator}
          onBack={onBack}
          onUndo={() => { history.undo(); }}
          onRedo={() => { history.redo(); }}
          onToggleMarquee={handleToggleMarquee}
          onToggleMiniMap={() => setMiniMapVisible((v) => !v)}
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

      <CanvasAnchoredOverlay
        bounds={selectionBounds}
        visible={!isInteracting && !isDrawMode && selection.hasSelection && !editingSnap.active}
        clearanceTop={portsVisible ? 48 : 16}
        topSafeInset={topPadding + 52}
        testID="boards-context-overlay"
      >
        <ContextActionBar
          visible={!isInteracting && !isDrawMode && selection.hasSelection && !editingSnap.active}
          theme={theme}
          engine={engine}
          selectedIds={selection.ids}
          croppingElementId={activeCropId}
          copiedStyle={copiedStyle}
          constrainProportions={constrainProportions}
          onCopyStyle={(style) => {
            setCopiedStyle(style);
            showToast('Style copied');
          }}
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

      <UndoToast
        message={toast?.message ?? null}
        theme={theme}
        topOffset={topPadding + 56}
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
          onSelectScene={handleSelectScene}
          onRenameScene={handleRenameScene}
          onReorderScene={handleReorderScene}
          onDeleteScene={handleDeleteScene}
          onStartPresentation={handleStartPresentation}
          onStopPresentation={() => setPresentingIndex(null)}
          onZoomIn={() => { viewport.zoomIn(1.25); }}
          onZoomOut={() => { viewport.zoomOut(0.8); }}
          onZoomReset={() => {
            viewport.setCamera({ ...viewport.camera, zoom: 1 }, { immediate: true });
          }}
          onSetZoom={(zoom) => {
            viewport.setCamera({ ...viewport.camera, zoom }, { immediate: true });
          }}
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
            style={[
              styles.miniMapFrame,
              { backgroundColor: theme.pillBg, borderColor: theme.pillBorder },
            ]}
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
        <View style={[glassPillStyle(theme), styles.quickTogglePill]}>
          <AnimatedPillButton
            active={showConnectors}
            theme={theme}
            onPress={handleToggleConnectorsQuick}
            accessibilityLabel="Toggle connector handles"
            testID="quick-toggle-connectors"
            style={styles.quickToggleBtn}
          >
            <ConnectIcon size={16} color={showConnectors ? theme.accent : theme.textPrimary} />
          </AnimatedPillButton>

          <View style={[styles.quickDivider, { backgroundColor: theme.divider }]} />

          <AnimatedPillButton
            active={board.gridVariant !== 'none'}
            theme={theme}
            onPress={handleToggleGridQuick}
            accessibilityLabel="Toggle canvas dot grid"
            testID="quick-toggle-grid"
            style={styles.quickToggleBtn}
          >
            <DotsGridIcon
              size={15}
              color={board.gridVariant !== 'none' ? theme.accent : theme.textPrimary}
            />
          </AnimatedPillButton>
        </View>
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
        onEnableConnectMode={handleEnableConnectMode}
        onInserted={handleInsertedMedia}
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
  root: {
    flex: 1,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  loadingLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  errorBody: {
    fontSize: 14,
    textAlign: 'center',
  },
  topChromeLayer: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 20,
  },
  tabletCreationOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    alignItems: 'center',
  },
  bottomCenter: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 22,
  },
  bottomLeft: {
    position: 'absolute',
    left: 14,
    zIndex: 20,
  },
  bottomRight: {
    position: 'absolute',
    right: 14,
    zIndex: 19,
  },
  miniMapFrame: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  quickTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    paddingHorizontal: 5,
  },
  quickToggleBtn: {
    width: 34,
    height: 32,
  },
  quickDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  cropDonePill: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 999,
  },
  cropDoneText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
