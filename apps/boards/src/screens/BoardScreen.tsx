import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import {
  CanvasEngine, screenToWorld,
  type CameraConstraints, type CameraPose, type ElementRecord, type Point,
  type SelectionArrangement, type SnapOptions,
} from '@canvexa/core';
import {
  Background, CanvasAnchoredOverlay, CanvasMiniMap, CanvasProvider, CanvasView,
  EMPTY_GESTURE_MODIFIERS, useCanvas, useCommand, useHistory, useSelection, useViewport,
  type CanvasConnectBlankSource, type CanvasContextMenuEvent, type CanvasCursorKind,
  type CanvasFlipAxis, type CanvasGestureModifiers, type CanvasReorderOperation,
  type CanvasRulerState, type CanvasRuntimeTool, type CanvasSnapFeedbackKind,
  type CanvasTransformPreview, type UseCanvasImagesOptions,
} from '@canvexa/react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  triggerNativeHaptic,
  type NativeModifiersEvent,
} from '../../modules/canvas-native-bridge';
import { resetCanvasPointerCursor, setCanvasPointerCursor } from '../../modules/canvas-pointer-cursor';
import {
  BOARD_ELEMENT_TYPES, boardsPlugin, canBreakApartElement, getShapeParametricHandles,
  isBooleanEligibleElement,
} from '../elements';
import {
  createBoardAutosave, DEFAULT_BOARD_GUIDE_SETTINGS,
  type BoardBackgroundPreset, type BoardGridVariant, type BoardMeta, type BoardRepository,
} from '../storage';
import {
  buildElementHandleModes, commitShapeCornerRadius, commitTextBoxProportionalScale,
  computeSelectionWorldBounds, isQuickLookAttachment, resolveSelectedCornerRadiusInfo,
} from '../components/BoardHelpers';
import { createBoardCanvasImageLoader } from '../components/BoardImageLoader';
import { getPhotoCropZoomPercent, readPhotoMaskKind } from '../components/BoardVectorHelpers';
import { BoardKeyboardShortcuts } from '../components/BoardKeyboardShortcuts';
import { BoardSearchBar } from '../components/BoardSearchBar';
import { useBoardWorkspaceActions, type ToastExtraOptions } from '../components/BoardWorkspaceActions';
import { BoardWorkspaceOverlays } from '../components/BoardWorkspaceOverlays';
import type { BoardContextMenuRequest } from '../components/CanvasContextMenu';
import {
  CanvasEdgeScrollbars, QuickCanvasToggles, TransformHudPill,
} from '../components/CanvasEdgeScrollbars';
import { ContextActionBar } from '../components/ContextActionBar';
import { CreationPill } from '../components/CreationPill';
import {
  DEFAULT_DRAW_STATE, DrawToolbar, resolveCanvasPenStyle,
  type DrawState,
} from '../components/DrawToolbar';
import { ImageMaskBar } from '../components/ImageMaskBar';
import {
  PathEditStatusPill, PenPathCanvasOverlay, PenPathToolbar,
} from '../components/PenPathOverlay';
import { RulerControlsPill } from '../components/RulerControlsPill';
import type { QuickConnectRequest } from '../components/QuickConnectPopover';
import { ScenesNavigator } from '../components/ScenesNavigator';
import type { CopiedElementStyle, StyleSourceKind } from '../components/StyleClipboard';
import type { TextEditorDraft } from '../components/TextEditorModal';
import { captureAndPersistBoardThumbnail } from '../components/ThumbnailCapture';
import { TopChrome } from '../components/TopChrome';
import { FadeSlideOverlay, UndoToast } from '../components/ui/MotionPrimitives';
import { BOARD_VISUAL_TOKENS } from '../components/ui/motion-tokens';
import { CANVAS_PRESETS, getBoardTheme, useBoardLayout } from '../components/ui/theme';

const BOARD_CAMERA_CONSTRAINTS: Partial<CameraConstraints> = Object.freeze({
  minZoom: 0.1,
  maxZoom: 4.0,
});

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
  const [tableEditRecord, setTableEditRecord] = useState<ElementRecord | null>(null);
  const [descriptionRecord, setDescriptionRecord] = useState<ElementRecord | null>(null);
  const [inlineSelection, setInlineSelection] = useState<{
    readonly elementId: string;
    readonly start: number;
    readonly end: number;
  } | null>(null);
  const [cropElementId, setCropElementId] = useState<string | null>(null);
  const [pathEditElementId, setPathEditElementId] = useState<string | null>(null);
  const [penPathActive, setPenPathActive] = useState(false);
  const [penPathPoints, setPenPathPoints] = useState<readonly Point[]>([]);
  const [parametricHudLabel, setParametricHudLabel] = useState<string | null>(null);
  const [presentingIndex, setPresentingIndex] = useState<number | null>(null);
  const [copiedStyle, setCopiedStyle] = useState<CopiedElementStyle | null>(null);
  const [insertStyles, setInsertStyles] = useState<Partial<Record<StyleSourceKind, CopiedElementStyle>>>({});
  const [constrainProportions, setConstrainProportions] = useState(false);
  const [transformPreview, setTransformPreview] = useState<CanvasTransformPreview | null>(null);
  const [quickConnectReq, setQuickConnectReq] = useState<QuickConnectRequest | null>(null);
  const [contextMenuReq, setContextMenuReq] = useState<BoardContextMenuRequest | null>(null);
  const [gestureModifiers, setGestureModifiers] = useState<CanvasGestureModifiers>(EMPTY_GESTURE_MODIFIERS);
  const [drawState, setDrawState] = useState<DrawState>(DEFAULT_DRAW_STATE);
  const [rulerState, setRulerState] = useState<CanvasRulerState>({
    visible: false,
    center: [360, 320],
    angleDeg: 0,
  });
  const [toast, setToast] = useState<{
    readonly message: string;
    readonly allowUndo?: boolean;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
  } | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, allowUndo = false, extra?: ToastExtraOptions) => {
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
  const activeCropRecord = activeCropId ? engine.document.elements[activeCropId] : undefined;
  const activePathEditId = pathEditElementId && engine.document.elements[pathEditElementId]
    ? pathEditElementId
    : null;
  const penStyle = useMemo(() => resolveCanvasPenStyle(drawState), [drawState]);
  const zoomPercent = Math.max(10, Math.round(viewport.camera.zoom * 100));
  const selectionBounds = selection.hasSelection ? computeSelectionWorldBounds(engine, selection.ids) : null;
  const elementHandleModes = buildElementHandleModes(engine);
  const cornerRadiusInfo = resolveSelectedCornerRadiusInfo(engine, selection.ids);
  const primaryRecord = selection.count === 1 && selection.primaryId
    ? engine.document.elements[selection.primaryId]
    : undefined;
  const parametricHandles = !activePathEditId && !activeCropId && !penPathActive
    && primaryRecord && !primaryRecord.locked
    ? getShapeParametricHandles(primaryRecord, engine.scene.elements[primaryRecord.id]?.worldMatrix)
    : [];
  const snapOptions = useMemo<SnapOptions>(() => ({
    grid: board.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid,
    centers: board.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides,
    edges: board.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides,
    spacing: board.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides,
    sizes: board.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides,
  }), [board.centerGuides, board.edgeGuides, board.relativeSizeGuides, board.snapToGrid, board.spacingGuides]);
  const handleSnapFeedback = useCallback((kind: CanvasSnapFeedbackKind) => {
    if (board.hapticFeedback === false) return;
    triggerNativeHaptic(kind === 'angle' || kind === 'size' ? 'light' : 'selection');
  }, [board.hapticFeedback]);
  const imageOptions = useMemo<UseCanvasImagesOptions>(
    () => ({ loader: createBoardCanvasImageLoader() }),
    [],
  );

  const handleSaveInsertStyle = useCallback((style: CopiedElementStyle) => {
    setInsertStyles((prev) => ({ ...prev, [style.sourceType]: style }));
    showToast(`Saved default ${style.sourceType} style`);
  }, [showToast]);

  const handleCancelPenPath = useCallback(() => {
    setPenPathActive(false);
    setPenPathPoints([]);
  }, []);

  const handleStartPenPath = useCallback(() => {
    clearSelection();
    setCropElementId(null);
    setPathEditElementId(null);
    setTool('select');
    setPenPathPoints([]);
    setPenPathActive(true);
    showToast('Tap canvas to place path vertices');
  }, [clearSelection, setTool, showToast]);

  const actions = useBoardWorkspaceActions({
    board,
    repository,
    engine,
    isDark: preset.isDark,
    selection,
    viewport,
    history,
    dispatch,
    setTool,
    select,
    clearSelection,
    copiedStyle,
    insertStyles,
    quickConnectReq,
    contextMenuReq,
    searchOpen,
    pathEditElementId: activePathEditId,
    penPathActive,
    presentingIndex,
    onSetPresentingIndex: setPresentingIndex,
    onSetCopiedStyle: setCopiedStyle,
    onSaveInsertStyle: handleSaveInsertStyle,
    onSetQuickConnectReq: setQuickConnectReq,
    onSetContextMenuReq: setContextMenuReq,
    onSetSearchOpen: setSearchOpen,
    onSetTextDraft: setTextDraft,
    onSetPreviewRecord: setPreviewRecord,
    onSetTableEditRecord: setTableEditRecord,
    onSetDescriptionRecord: setDescriptionRecord,
    onSetCropElementId: setCropElementId,
    onSetPathEditElementId: setPathEditElementId,
    onSetParametricHudLabel: setParametricHudLabel,
    onCancelPenPath: handleCancelPenPath,
    onUpdateMeta,
    onBoardUpdated,
    onOpenBoard,
    showToast,
  });

  const handleConnectToBlank = useCallback(
    (source: CanvasConnectBlankSource, worldPoint: Point, screenPoint: Point) => {
      setQuickConnectReq({ source, worldPoint, screenPoint });
    },
    [],
  );

  const handleContextMenu = useCallback((event: CanvasContextMenuEvent) => {
    if (event.elementId && !selection.ids.includes(event.elementId)) {
      select([event.elementId]);
    }
    setContextMenuReq({
      screenPoint: event.screenPoint,
      worldPoint: event.worldPoint,
      target: event.target,
      elementId: event.elementId,
    });
  }, [select, selection.ids]);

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

  const handleToggleRuler = useCallback(() => {
    setRulerState((prev) => {
      if (prev.visible) return { ...prev, visible: false };
      const cx = Math.max(180, Math.round(viewport.viewport[0] * 0.5));
      const cy = Math.max(160, Math.round(viewport.viewport[1] * 0.48));
      return { visible: true, center: [cx, cy], angleDeg: prev.angleDeg };
    });
  }, [viewport.viewport]);

  const handleModifiersChange = useCallback((mods: NativeModifiersEvent) => {
    setGestureModifiers(mods);
  }, []);

  const anySelectedLocked = selection.ids.some((id) => engine.document.elements[id]?.locked === true);
  const canCopyPrimaryStyle = Boolean(
    primaryRecord
    && (primaryRecord.type === BOARD_ELEMENT_TYPES.sticky
      || primaryRecord.type === BOARD_ELEMENT_TYPES.shape
      || primaryRecord.type === BOARD_ELEMENT_TYPES.textbox
      || primaryRecord.type === 'connector'),
  );
  const canMakePrimaryEditable = Boolean(primaryRecord && !primaryRecord.locked && isBooleanEligibleElement(primaryRecord));
  const canBreakPrimaryApart = Boolean(primaryRecord && !primaryRecord.locked && canBreakApartElement(primaryRecord));
  const isPrimaryTable = Boolean(primaryRecord && primaryRecord.type === BOARD_ELEMENT_TYPES.table);
  const hasInlineTextRange = Boolean(
    inlineSelection && primaryRecord && inlineSelection.elementId === primaryRecord.id
    && inlineSelection.start < inlineSelection.end,
  );

  const isPresenting = presentingIndex !== null && board.scenes.length > 0;
  const topPadding = Math.max(12, insets.top + 8);
  const bottomPadding = Math.max(14, insets.bottom + 10);
  const portsVisible = !isPresenting && (showConnectors || activeTool === 'connect');
  const anyModalOpen = Boolean(
    shapePickerOpen || insertMediaOpen || exportOpen || textDraft || previewRecord || tableEditRecord
    || descriptionRecord || quickConnectReq || contextMenuReq,
  );
  const contextVisible = !isPresenting && !isInteracting && !isActivelyInking && selection.hasSelection
    && !anySelectedLocked && (!editingSnap.active || hasInlineTextRange) && !quickConnectReq && !contextMenuReq
    && !activePathEditId && !penPathActive;
  const shortcutsEnabled = !editingSnap.active && !textDraft && !descriptionRecord && !tableEditRecord
    && !searchOpen && !shapePickerOpen && !insertMediaOpen && !exportOpen && !previewRecord;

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
        imageOptions={imageOptions}
        enableInPlaceEditing
        allowMultilineInPlace
        onTextEditFallback={actions.handleTextEditFallback}
        onConnectorDoubleTap={actions.handleTextEditFallback}
        onElementDoubleTap={actions.handleElementDoubleTap}
        selectionStyle="freeform"
        showRotationHandle={false}
        constrainProportions={constrainProportions}
        marqueeMode="intersect"
        elementHandleModes={elementHandleModes}
        cornerRadiusInfo={parametricHandles.length > 0 ? null : cornerRadiusInfo}
        parametricHandles={parametricHandles}
        onParametricHandlePreview={actions.handleParametricHandlePreview}
        onParametricHandleCommit={actions.handleParametricHandleCommit}
        pathEditElementId={activePathEditId}
        onPathEditExit={() => setPathEditElementId(null)}
        onCornerRadiusChange={(id, nextRadius) => commitShapeCornerRadius(engine, id, nextRadius)}
        onTextBoxScaleCommit={(id, scale) => commitTextBoxProportionalScale(engine, id, scale)}
        onTransformPreview={setTransformPreview}
        onPortTap={actions.handlePortTap}
        onConnectToBlank={handleConnectToBlank}
        onContextMenu={handleContextMenu}
        onExternalDrop={actions.handleExternalDrop}
        gestureModifiers={gestureModifiers}
        onOptionDragDuplicate={actions.handleOptionDragDuplicate}
        onPenStrokeCommitted={actions.handlePenStrokeCommitted}
        onCursorChange={handleCursorChange}
        renderCustomHoverCursor={Platform.OS === 'ios'}
        showPorts={portsVisible ? 'selected' : 'connect-only'}
        enableSnap={board.snapEnabled}
        snapOptions={snapOptions}
        onSnapFeedback={handleSnapFeedback}
        cameraConstraints={BOARD_CAMERA_CONSTRAINTS}
        enableInertia
        animateCamera
        enableConnectorControls
        cropElementId={activeCropId}
        penStyle={penStyle}
        stylusOnlyDraw={drawState.stylusOnlyDraw}
        eraserMode={drawState.eraserMode}
        eraserRadius={18}
        rulerState={isDrawMode && rulerState.visible ? rulerState : null}
        onRulerChange={setRulerState}
        onInPlaceSelectionChange={setInlineSelection}
        multiSelectMode={marqueeActive}
        onInteractionChange={setIsInteracting}
        style={StyleSheet.absoluteFill}
        testID="boards-canvas-view"
      >
        <Background
          variant={board.gridVariant}
          color={preset.gridColor}
          majorColor={preset.gridMajorColor}
          gap={BOARD_VISUAL_TOKENS.canvas.dotSpacingDp}
          dotRadius={BOARD_VISUAL_TOKENS.canvas.dotRadiusDp}
        />
      </CanvasView>

      <PenPathCanvasOverlay
        active={penPathActive}
        points={penPathPoints}
        camera={viewport.camera}
        onAddScreenPoint={(pt) => {
          setPenPathPoints((prev) => [...prev, screenToWorld(viewport.camera, pt)]);
        }}
      />

      {!isPresenting ? (
        <CanvasEdgeScrollbars
          engine={engine}
          viewportBounds={viewport.bounds}
          viewportSize={viewport.viewport}
          viewportVersion={viewport.version}
          isDark={preset.isDark}
          topInset={topPadding + 54}
          bottomInset={bottomPadding + 54}
        />
      ) : null}

      <BoardKeyboardShortcuts
        enabled={shortcutsEnabled}
        onAction={actions.handleKeyboardAction}
        onModifiersChange={handleModifiersChange}
      />

      {!isPresenting ? (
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
            onUpdateGuideSettings={(patch) => { void onUpdateMeta(patch); }}
            onSelectAll={() => selection.selectAll()}
            onCopySelection={actions.handleCopySelection}
            onPasteClipboard={() => actions.handlePasteClipboard()}
            onDuplicateBoard={actions.handleDuplicateBoard}
          />

          {layout.isRegular && !isDrawMode ? (
            <View pointerEvents="box-none" style={styles.tabletCreationOverlay}>
              <CreationPill
                theme={theme}
                activeTool={activeTool}
                compact={false}
                onAddSticky={() => actions.handleAddSticky()}
                onOpenShapes={() => setShapePickerOpen(true)}
                onAddTextBox={() => actions.handleAddTextBox()}
                onAddTable={actions.handleAddTable}
                onToggleDraw={handleToggleDraw}
                onToggleConnect={handleToggleConnect}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <BoardSearchBar
        visible={!isPresenting && searchOpen}
        theme={theme}
        engine={engine}
        topOffset={topPadding + 52}
        onNavigateToElement={(elementId, [cx, cy]) => {
          viewport.navigateToCenter([cx, cy]);
          select([elementId]);
        }}
        onReplaced={(count) => showToast(`Replaced ${count} match${count === 1 ? '' : 'es'}`, true)}
        onClose={() => setSearchOpen(false)}
      />

      <TransformHudPill
        preview={transformPreview}
        overrideLabel={parametricHudLabel}
        topOffset={topPadding + 56}
      />

      <RulerControlsPill
        visible={isDrawMode && rulerState.visible}
        angleDeg={rulerState.angleDeg}
        theme={theme}
        topOffset={topPadding + 54}
        onAdjustAngle={(delta) => setRulerState((prev) => ({ ...prev, angleDeg: prev.angleDeg + delta }))}
        onSetAngle={(angleDeg) => setRulerState((prev) => ({ ...prev, angleDeg }))}
        onHide={() => setRulerState((prev) => ({ ...prev, visible: false }))}
      />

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
          inlineSelection={inlineSelection}
          copiedStyle={copiedStyle}
          constrainProportions={constrainProportions}
          onCopyStyle={(style) => { setCopiedStyle(style); showToast('Style copied'); }}
          onSaveInsertStyle={handleSaveInsertStyle}
          onToggleConstrainProportions={(next) => {
            setConstrainProportions(next);
            showToast(next ? 'Proportions constrained' : 'Free proportions');
          }}
          onToggleCrop={(id) => {
            setCropElementId(id);
            if (id) showToast('Drag crop handles to frame image');
          }}
          onReplaceImage={actions.handleReplaceImage}
          onReplaceFile={actions.handleReplaceFile}
          onResetOriginalSize={actions.handleResetOriginalSize}
          onSelectPhotoMask={actions.handleSelectPhotoMask}
          onMakeEditable={actions.handleMakeEditable}
          onBreakApart={actions.handleBreakApart}
          onResetShapeHandles={actions.handleResetShapeHandles}
          onBooleanCombine={actions.handleBooleanCombine}
          onEditTableCells={(record) => setTableEditRecord(record)}
          onSelectIds={select}
          onOpenMedia={(record) => setPreviewRecord(record)}
          onEditText={actions.handleOpenTextEditor}
          onAddConnectionLine={actions.handleConnectSelection}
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
        topOffset={topPadding + (searchOpen ? 104 : 56)}
        actionLabel={toast?.actionLabel}
        onAction={toast?.onAction}
        onUndo={toast?.allowUndo && history.canUndo ? () => { history.undo(); setToast(null); } : undefined}
      />

      {isPresenting ? null : penPathActive ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <PenPathToolbar
            theme={theme}
            pointCount={penPathPoints.length}
            onUndoPoint={() => setPenPathPoints((prev) => prev.slice(0, -1))}
            onFinish={(closed) => actions.handleFinishPenPath(penPathPoints, closed)}
            onCancel={handleCancelPenPath}
          />
        </View>
      ) : activePathEditId ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <PathEditStatusPill
            theme={theme}
            onDone={() => setPathEditElementId(null)}
          />
        </View>
      ) : activeCropId && activeCropRecord ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <ImageMaskBar
            theme={theme}
            currentMask={readPhotoMaskKind(activeCropRecord)}
            zoomPercent={getPhotoCropZoomPercent(activeCropRecord)}
            onSelectMask={(maskKind) => actions.handleSelectPhotoMask(activeCropRecord, maskKind)}
            onResetMask={() => actions.handleResetPhotoMask(activeCropRecord)}
            onZoomStep={(direction) => actions.handleZoomPhotoMask(activeCropRecord, direction)}
            onDone={() => setCropElementId(null)}
          />
        </View>
      ) : isDrawMode ? (
        <View pointerEvents="box-none" style={[styles.bottomCenter, { bottom: bottomPadding }]}>
          <DrawToolbar
            state={drawState}
            theme={theme}
            compact={layout.isCompact}
            rulerVisible={rulerState.visible}
            onToggleRuler={handleToggleRuler}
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
            onAddSticky={() => actions.handleAddSticky()}
            onOpenShapes={() => setShapePickerOpen(true)}
            onAddTextBox={() => actions.handleAddTextBox()}
            onAddTable={actions.handleAddTable}
            onToggleDraw={handleToggleDraw}
            onToggleConnect={handleToggleConnect}
          />
        </FadeSlideOverlay>
      ) : null}

      <FadeSlideOverlay
        visible={isPresenting || !isDrawMode || layout.isRegular}
        offsetY={10}
        style={[
          isPresenting ? styles.bottomCenter : styles.bottomLeft,
          { bottom: !isPresenting && layout.isCompact && !isDrawMode ? bottomPadding + 58 : bottomPadding },
        ]}
      >
        <ScenesNavigator
          theme={theme}
          scenes={board.scenes}
          zoomPercent={zoomPercent}
          hasSelection={selection.hasSelection}
          presentingIndex={presentingIndex}
          onAddScene={actions.handleAddScene}
          onSelectScene={(scene) => { viewport.setCamera(scene.camera); }}
          onUpdateSceneView={actions.handleUpdateSceneView}
          onRenameScene={(sceneId, name) => {
            onUpdateMeta({ scenes: board.scenes.map((s) => (s.id === sceneId ? { ...s, name } : s)) });
          }}
          onDuplicateScene={actions.handleDuplicateScene}
          onReorderScene={actions.handleReorderScene}
          onDeleteScene={(sceneId) => {
            onUpdateMeta({ scenes: board.scenes.filter((s) => s.id !== sceneId) });
            setPresentingIndex(null);
          }}
          onStartPresentation={(index) => {
            const scene = board.scenes[index];
            if (!scene) return;
            clearSelection();
            setSearchOpen(false);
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

      {!isPresenting && miniMapVisible && !isDrawMode ? (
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

      {!isPresenting ? (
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
      ) : null}

      <BoardWorkspaceOverlays
        theme={theme}
        board={board}
        repository={repository}
        engine={engine}
        selectedIds={selection.ids}
        viewportSize={viewport.viewport}
        quickConnectReq={quickConnectReq}
        contextMenuReq={contextMenuReq}
        contextMenuLocked={anySelectedLocked}
        contextMenuSingleGroup={Boolean(primaryRecord?.type === 'group')}
        contextMenuAttachment={isQuickLookAttachment(primaryRecord)}
        contextMenuCanMakeEditable={canMakePrimaryEditable}
        contextMenuCanBreakApart={canBreakPrimaryApart}
        contextMenuIsTable={isPrimaryTable}
        contextMenuCanCopyStyle={canCopyPrimaryStyle}
        hasCopiedStyle={copiedStyle !== null}
        shapePickerOpen={shapePickerOpen}
        insertMediaOpen={insertMediaOpen}
        exportOpen={exportOpen}
        textDraft={textDraft}
        previewRecord={previewRecord}
        tableEditRecord={tableEditRecord}
        descriptionRecord={descriptionRecord}
        nextPosition={actions.nextInsertionPoint}
        onPickQuickConnect={actions.handlePickQuickConnect}
        onDismissQuickConnect={() => setQuickConnectReq(null)}
        onContextMenuAction={actions.handleContextMenuAction}
        onDismissContextMenu={() => setContextMenuReq(null)}
        onCloseShapePicker={() => setShapePickerOpen(false)}
        onSelectShape={actions.handleAddShape}
        onSelectLine={actions.handleAddLine}
        onStartPenPath={handleStartPenPath}
        onCloseInsertMedia={() => setInsertMediaOpen(false)}
        onEnableConnectMode={() => { setTool('connect'); showToast('Drag from one element to another to connect'); }}
        onMediaInserted={(ids, label) => { setTool('select'); select(ids); showToast(label, true); }}
        onClosePreview={() => setPreviewRecord(null)}
        onReplacePhoto={actions.handleReplaceImage}
        onReplaceFile={actions.handleReplaceFile}
        onResetOriginalSize={actions.handleResetOriginalSize}
        onCloseTextEditor={() => setTextDraft(null)}
        onSaveTextEditor={actions.handleSaveTextEditor}
        onCloseExport={() => setExportOpen(false)}
        onSelectImportedRoots={(roots) => select(roots)}
        onOpenImportedBoard={onOpenBoard}
        onCloseDescription={() => setDescriptionRecord(null)}
        onCloseTableEditor={() => setTableEditRecord(null)}
        onStatusMessage={(msg) => showToast(msg)}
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
});
