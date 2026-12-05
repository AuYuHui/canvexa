import { useCallback, useEffect, useRef } from 'react';
import {
  isJsonObject, screenToWorld,
  type BooleanPathOperation, type CameraPose, type CanvasEngine, type ElementRecord,
  type JsonObject, type Point,
} from '@canvexa/core';
import {
  resolveCascadedInsertPosition,
  type CanvasCascadeState, type CanvasCommandInput, type CanvasConnectBlankSource,
  type CanvasExternalDropEvent, type CanvasPenStrokeMeta, type CanvasRuntimeTool,
  type UseHistoryResult, type UseSelectionResult, type UseViewportResult,
} from '@canvexa/react-native';
import { subscribeExternalDrop } from '../../modules/canvas-native-bridge';
import {
  BOARD_ELEMENT_TYPES, createDefaultTableProps, distributeTableColsEvenly,
  distributeTableRowsEvenly, isTableElementProps, recognizeDrawnShape,
  resizeTableToFitContent, solveShapeParametricKnobPatch,
  type BoardShapeKind, type PhotoMaskShapeKind,
} from '../elements';
import type { BoardMeta, BoardRepository, BoardScene } from '../storage';
import {
  buildDefaultConnectorStyle, buildShapeInsertProps, buildStickyInsertProps,
  buildTextBoxInsertProps, buildTextEditorDraft, buildTextSaveProps, collectAllElementBounds,
  createQuickConnectedNode, duplicateSelectionByOffset, isQuickLookAttachment, nextFrontOrder,
  nudgeSelectedElements, pickAndReplaceFileAsset, pickAndReplacePhotoAsset, recognizedShapeLabel,
  replacePenStrokeWithRecognized, resetPhotoToOriginalSize, resolveFacingEndpoints,
  spawnConnectedSiblingOnPortTap, toggleSelectionTypography,
  type NudgeCoalesceState,
} from './BoardHelpers';
import {
  applyPhotoMaskShape, breakApartSelectedPath, combineSelectionWithBoolean,
  convertSelectionToEditablePath, createPenPathElement, resetPhotoMaskAndCrop,
  resetSelectedShapeHandles, zoomPhotoInsideMask,
} from './BoardVectorHelpers';
import type { BoardShortcutAction } from './BoardKeyboardShortcuts';
import type { BoardContextMenuRequest, CanvasContextMenuActionId } from './CanvasContextMenu';
import { copySelectionToClipboard } from './ExportModal';
import type { QuickConnectNodeKind, QuickConnectRequest } from './QuickConnectPopover';
import type { QuickLineKind } from './ShapePickerSheet';
import { insertExternalDropItems, smartPasteFromClipboard } from './SmartClipboard';
import {
  buildStylePatchForRecord, extractElementStyle,
  type CopiedElementStyle, type StyleSourceKind,
} from './StyleClipboard';
import type { TextEditorDraft, TextEditorResult } from './TextEditorModal';
import { captureAndPersistSceneThumbnail } from './ThumbnailCapture';

export interface ToastExtraOptions {
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly durationMs?: number;
}

export interface BoardWorkspaceActionsInput {
  readonly board: BoardMeta;
  readonly repository: BoardRepository;
  readonly engine: CanvasEngine;
  readonly isDark: boolean;
  readonly selection: UseSelectionResult;
  readonly viewport: UseViewportResult;
  readonly history: UseHistoryResult;
  readonly dispatch: (command: CanvasCommandInput) => unknown;
  readonly setTool: (tool: CanvasRuntimeTool) => void;
  readonly select: (ids: readonly string[]) => void;
  readonly clearSelection: () => void;
  readonly copiedStyle: CopiedElementStyle | null;
  readonly insertStyles: Partial<Record<StyleSourceKind, CopiedElementStyle>>;
  readonly quickConnectReq: QuickConnectRequest | null;
  readonly contextMenuReq: BoardContextMenuRequest | null;
  readonly searchOpen: boolean;
  readonly pathEditElementId: string | null;
  readonly penPathActive: boolean;
  readonly presentingIndex: number | null;
  readonly onSetPresentingIndex: (index: number | null) => void;
  readonly onSetCopiedStyle: (style: CopiedElementStyle | null) => void;
  readonly onSaveInsertStyle: (style: CopiedElementStyle) => void;
  readonly onSetQuickConnectReq: (req: QuickConnectRequest | null) => void;
  readonly onSetContextMenuReq: (req: BoardContextMenuRequest | null) => void;
  readonly onSetSearchOpen: (open: boolean) => void;
  readonly onSetTextDraft: (draft: TextEditorDraft | null) => void;
  readonly onSetPreviewRecord: (record: ElementRecord | null) => void;
  readonly onSetTableEditRecord: (record: ElementRecord | null) => void;
  readonly onSetDescriptionRecord: (record: ElementRecord | null) => void;
  readonly onSetCropElementId: (id: string | null) => void;
  readonly onSetPathEditElementId: (id: string | null) => void;
  readonly onSetParametricHudLabel: (label: string | null) => void;
  readonly onCancelPenPath: () => void;
  readonly onUpdateMeta: (patch: Parameters<BoardRepository['updateBoardMeta']>[1]) => Promise<BoardMeta | null>;
  readonly onBoardUpdated: (meta: BoardMeta) => void;
  readonly onOpenBoard: (meta: BoardMeta) => void;
  readonly showToast: (message: string, allowUndo?: boolean, extra?: ToastExtraOptions) => void;
}

export function useBoardWorkspaceActions(input: BoardWorkspaceActionsInput) {
  const {
    board, repository, engine, isDark, selection, viewport, history, dispatch, setTool, select,
    clearSelection, copiedStyle, insertStyles, quickConnectReq, contextMenuReq, searchOpen,
    pathEditElementId, penPathActive, presentingIndex, onSetPresentingIndex,
    onSetCopiedStyle, onSaveInsertStyle, onSetQuickConnectReq, onSetContextMenuReq,
    onSetSearchOpen, onSetTextDraft, onSetPreviewRecord, onSetTableEditRecord, onSetDescriptionRecord,
    onSetCropElementId, onSetPathEditElementId, onSetParametricHudLabel, onCancelPenPath,
    onUpdateMeta, onBoardUpdated, onOpenBoard, showToast,
  } = input;

  const cascadeRef = useRef<CanvasCascadeState | null>(null);
  const nudgeCoalesceRef = useRef<NudgeCoalesceState | null>(null);
  const cameraRef = useRef<CameraPose>(viewport.camera);
  const parametricDragRef = useRef<{
    readonly elementId: string;
    readonly initialProps: JsonObject;
    pushedPreview: boolean;
  } | null>(null);

  useEffect(() => {
    cameraRef.current = viewport.camera;
  }, [viewport.camera]);

  const nextInsertionPoint = useCallback((width: number, height: number): readonly [number, number] => {
    const res = resolveCascadedInsertPosition(
      viewport.bounds,
      [width, height],
      cascadeRef.current,
      [50, 50],
      collectAllElementBounds(engine),
    );
    cascadeRef.current = res.nextState;
    return [Math.round(res.position[0]), Math.round(res.position[1])];
  }, [engine, viewport.bounds]);

  const handleAddSticky = useCallback((anchor?: Point) => {
    const props = buildStickyInsertProps(insertStyles.sticky);
    const [x, y] = anchor
      ? [Math.round(anchor[0] - props.width * 0.5), Math.round(anchor[1] - props.height * 0.5)]
      : nextInsertionPoint(props.width, props.height);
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
      ? { ...buildDefaultConnectorStyle(isDark, kind), ...saved.connectorStyle }
      : buildDefaultConnectorStyle(isDark, kind);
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
  }, [engine, insertStyles.connector, isDark, nextInsertionPoint, select, setTool, showToast]);

  const handleConnectSelection = useCallback(() => {
    if (selection.ids.length < 2) return;
    const [sourceId, targetId] = selection.ids;
    if (!sourceId || !targetId) return;
    const [source, target] = resolveFacingEndpoints(engine, sourceId, targetId);
    const order = nextFrontOrder(engine);
    const saved = insertStyles.connector;
    const style = saved?.connectorStyle
      ? { ...buildDefaultConnectorStyle(isDark, 'connection'), ...saved.connectorStyle }
      : buildDefaultConnectorStyle(isDark, 'connection');
    let createdId = '';
    engine.transaction('Add connection line', (tx) => {
      createdId = tx.create('connector', {
        order,
        props: { source, target, route: saved?.connectorRoute ?? 'bezier', style } as JsonObject,
      });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Connected elements', true); }
  }, [engine, insertStyles.connector, isDark, select, selection.ids, setTool, showToast]);

  const handlePortTap = useCallback((source: CanvasConnectBlankSource) => {
    const createdId = spawnConnectedSiblingOnPortTap(engine, source, isDark, insertStyles);
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast('Added connected item', true);
    }
  }, [engine, insertStyles, isDark, select, setTool, showToast]);

  const handlePickQuickConnect = useCallback((kind: QuickConnectNodeKind, req: QuickConnectRequest) => {
    const createdId = createQuickConnectedNode(
      engine, kind, req.source, req.worldPoint, isDark, insertStyles,
    );
    onSetQuickConnectReq(null);
    if (createdId) { setTool('select'); select([createdId]); showToast('Connected new item', true); }
  }, [engine, insertStyles, isDark, onSetQuickConnectReq, select, setTool, showToast]);

  const handleAddTextBox = useCallback((anchor?: Point) => {
    const props = buildTextBoxInsertProps(isDark, insertStyles.textbox);
    const [x, y] = anchor
      ? [Math.round(anchor[0] - props.width * 0.5), Math.round(anchor[1] - props.height * 0.5)]
      : nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add text box', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.textbox, { x, y, order, props });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Added text box', true); }
  }, [engine, insertStyles.textbox, isDark, nextInsertionPoint, select, setTool, showToast]);

  const handleAddTable = useCallback(() => {
    const props = createDefaultTableProps({
      fill: isDark ? '#1E293B' : '#FFFFFF',
      textColor: isDark ? '#F8FAFC' : '#0F172A',
      borderColor: isDark ? '#475569' : '#CBD5E1',
      headerColor: isDark ? '#1E3A8A' : '#E0ECFF',
    });
    const [x, y] = nextInsertionPoint(props.width, props.height);
    const order = nextFrontOrder(engine);
    let createdId = '';
    engine.transaction('Add table', (tx) => {
      createdId = tx.create(BOARD_ELEMENT_TYPES.table, { x, y, order, props });
    });
    if (createdId) { setTool('select'); select([createdId]); showToast('Added table', true); }
  }, [engine, isDark, nextInsertionPoint, select, setTool, showToast]);

  const handleOpenTextEditor = useCallback((record: ElementRecord) => {
    onSetTextDraft(buildTextEditorDraft(record));
  }, [onSetTextDraft]);

  const handleTextEditFallback = useCallback((elementId: string) => {
    const record = engine.document.elements[elementId];
    if (record) handleOpenTextEditor(record);
  }, [engine, handleOpenTextEditor]);

  const handleElementDoubleTap = useCallback((elementId: string) => {
    const record = engine.document.elements[elementId];
    if (!record) return;
    if (record.type === BOARD_ELEMENT_TYPES.table) {
      onSetTableEditRecord(record);
      return;
    }
    if (isQuickLookAttachment(record)) onSetPreviewRecord(record);
  }, [engine, onSetPreviewRecord, onSetTableEditRecord]);

  const handleSaveTextEditor = useCallback((elementId: string, result: TextEditorResult) => {
    const record = engine.document.elements[elementId];
    if (!record) return;
    engine.transaction('Edit text', (tx) => {
      tx.setProps(elementId, buildTextSaveProps(record, result, isDark));
    });
  }, [engine, isDark]);

  const handleReplaceImage = useCallback((record: ElementRecord) => {
    void pickAndReplacePhotoAsset(engine, board.id, record)
      .then((nextId) => {
        if (!nextId) return;
        select([nextId]);
        onSetCropElementId(null);
        showToast('Replaced image', true);
      })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Replace image failed'));
  }, [board.id, engine, onSetCropElementId, select, showToast]);

  const handleReplaceFile = useCallback((record: ElementRecord) => {
    void pickAndReplaceFileAsset(engine, repository, board.id, record)
      .then((replaced) => { if (replaced) showToast('Replaced file attachment', true); })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Replace file failed'));
  }, [board.id, engine, repository, showToast]);

  const handleResetOriginalSize = useCallback((record: ElementRecord) => {
    const nextId = resetPhotoToOriginalSize(engine, record);
    if (nextId) {
      select([nextId]);
      showToast('Restored original photo size', true);
    } else {
      showToast('Original size metadata unavailable');
    }
  }, [engine, select, showToast]);

  const handleCopySelection = useCallback(() => {
    void copySelectionToClipboard(engine, selection.ids)
      .then((msg) => showToast(msg))
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Copy failed'));
  }, [engine, selection.ids, showToast]);

  const handleCutSelection = useCallback(() => {
    if (!selection.hasSelection) return;
    void copySelectionToClipboard(engine, selection.ids)
      .then(() => {
        dispatch({ kind: 'delete' });
        showToast('Cut selection', true);
      })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Cut failed'));
  }, [dispatch, engine, selection.hasSelection, selection.ids, showToast]);

  const handlePasteClipboard = useCallback((anchorWorldPoint?: Point) => {
    void smartPasteFromClipboard({
      engine,
      repository,
      boardId: board.id,
      isDark,
      nextOrder: () => nextFrontOrder(engine),
      nextPosition: nextInsertionPoint,
      anchorWorldPoint,
    })
      .then(({ message, roots }) => { if (roots.length > 0) select(roots); showToast(message, roots.length > 0); })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Paste failed'));
  }, [board.id, engine, isDark, nextInsertionPoint, repository, select, showToast]);

  const handleExternalDrop = useCallback((event: CanvasExternalDropEvent) => {
    void insertExternalDropItems({
      engine,
      repository,
      boardId: board.id,
      isDark,
      worldPoint: event.worldPoint,
      uris: event.uris,
      text: event.text,
      nextOrder: () => nextFrontOrder(engine),
    })
      .then(({ message, roots }) => { if (roots.length > 0) select(roots); showToast(message, roots.length > 0); })
      .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Drop failed'));
  }, [board.id, engine, isDark, repository, select, showToast]);

  useEffect(() => subscribeExternalDrop((nativeEvt) => {
    const worldPoint = screenToWorld(cameraRef.current, [nativeEvt.x, nativeEvt.y]);
    handleExternalDrop({
      screenPoint: [nativeEvt.x, nativeEvt.y],
      worldPoint,
      uris: nativeEvt.uris,
      text: nativeEvt.text,
    });
  }), [handleExternalDrop]);

  const handleOptionDragDuplicate = useCallback((ids: readonly string[], deltaWorld: Point) => {
    const created = duplicateSelectionByOffset(engine, ids, deltaWorld);
    if (created.length > 0) {
      select(created);
      showToast(created.length === 1 ? 'Duplicated item' : `Duplicated ${created.length} items`, true);
    }
  }, [engine, select, showToast]);

  const handlePasteStyle = useCallback(() => {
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
  }, [copiedStyle, engine, selection.hasSelection, selection.ids, showToast]);

  const handleContextMenuAction = useCallback((action: CanvasContextMenuActionId, req: BoardContextMenuRequest) => {
    onSetContextMenuReq(null);
    const primary = selection.primaryId ? engine.document.elements[selection.primaryId] : undefined;
    switch (action) {
      case 'paste-here': handlePasteClipboard(req.worldPoint); return;
      case 'new-sticky-here': handleAddSticky(req.worldPoint); return;
      case 'new-text-here': handleAddTextBox(req.worldPoint); return;
      case 'select-all': selection.selectAll(); return;
      case 'quick-look': if (primary && isQuickLookAttachment(primary)) onSetPreviewRecord(primary); return;
      case 'cut': handleCutSelection(); return;
      case 'copy': handleCopySelection(); return;
      case 'paste': handlePasteClipboard(); return;
      case 'duplicate': dispatch({ kind: 'duplicate' }); showToast('Duplicated', true); return;
      case 'copy-style': {
        const extracted = extractElementStyle(primary);
        if (extracted) { onSetCopiedStyle(extracted); showToast('Style copied'); }
        return;
      }
      case 'paste-style': handlePasteStyle(); return;
      case 'save-insert-style': {
        const extracted = extractElementStyle(primary);
        if (extracted) onSaveInsertStyle(extracted);
        return;
      }
      case 'bring-to-front': dispatch({ kind: 'reorder', operation: 'bring-to-front' }); return;
      case 'send-to-back': dispatch({ kind: 'reorder', operation: 'send-to-back' }); return;
      case 'make-editable': {
        const nextId = convertSelectionToEditablePath(engine, primary);
        if (nextId) {
          select([nextId]);
          onSetPathEditElementId(nextId);
          showToast('Editing path vertices');
        }
        return;
      }
      case 'break-apart': {
        const parts = breakApartSelectedPath(engine, primary);
        if (parts.length > 1) {
          select(parts);
          showToast(`Broke apart into ${parts.length} shapes`, true);
        }
        return;
      }
      case 'table-edit-cells':
        if (primary?.type === BOARD_ELEMENT_TYPES.table) onSetTableEditRecord(primary);
        return;
      case 'table-distribute-rows':
        if (primary?.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(primary.props)) {
          const next = distributeTableRowsEvenly(primary.props);
          engine.transaction('Distribute rows', (tx) => tx.setProps(primary.id, next as JsonObject));
          showToast('Distributed rows evenly', true);
        }
        return;
      case 'table-distribute-cols':
        if (primary?.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(primary.props)) {
          const next = distributeTableColsEvenly(primary.props);
          engine.transaction('Distribute columns', (tx) => tx.setProps(primary.id, next as JsonObject));
          showToast('Distributed columns evenly', true);
        }
        return;
      case 'table-fit-content':
        if (primary?.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(primary.props)) {
          const next = resizeTableToFitContent(primary.props);
          engine.transaction('Fit table to content', (tx) => tx.setProps(primary.id, next as JsonObject));
          showToast('Fit table to content', true);
        }
        return;
      case 'group': dispatch({ kind: 'group' }); showToast('Grouped items', true); return;
      case 'ungroup': if (primary?.type === 'group') { dispatch({ kind: 'ungroup', groupId: primary.id }); showToast('Ungrouped items', true); } return;
      case 'add-connection': handleConnectSelection(); return;
      case 'lock': dispatch({ kind: 'lock', locked: true }); showToast('Locked'); return;
      case 'unlock': dispatch({ kind: 'lock', locked: false }); showToast('Unlocked'); return;
      case 'description': if (primary) onSetDescriptionRecord(primary); return;
      case 'delete': dispatch({ kind: 'delete' }); showToast('Deleted', true); return;
    }
  }, [
    dispatch, engine, handleAddSticky, handleAddTextBox, handleConnectSelection,
    handleCopySelection, handleCutSelection, handlePasteClipboard, handlePasteStyle,
    onSaveInsertStyle, onSetContextMenuReq, onSetCopiedStyle, onSetDescriptionRecord,
    onSetPathEditElementId, onSetPreviewRecord, onSetTableEditRecord, select, selection, showToast,
  ]);

  const handleKeyboardAction = useCallback((action: BoardShortcutAction) => {
    if (presentingIndex !== null && board.scenes.length > 0) {
      if (action.kind === 'escape') {
        onSetPresentingIndex(null);
        return;
      }
      if (action.kind === 'nudge' && action.dx < 0) {
        const prev = Math.max(0, presentingIndex - 1);
        onSetPresentingIndex(prev);
        const scene = board.scenes[prev];
        if (scene) viewport.setCamera(scene.camera);
        return;
      }
      if ((action.kind === 'nudge' && action.dx > 0) || action.kind === 'quick-look') {
        const next = Math.min(board.scenes.length - 1, presentingIndex + 1);
        onSetPresentingIndex(next);
        const scene = board.scenes[next];
        if (scene) viewport.setCamera(scene.camera);
        return;
      }
      return;
    }

    const primary = selection.primaryId ? engine.document.elements[selection.primaryId] : undefined;
    switch (action.kind) {
      case 'undo': history.undo(); return;
      case 'redo': history.redo(); return;
      case 'cut': handleCutSelection(); return;
      case 'copy': handleCopySelection(); return;
      case 'paste': handlePasteClipboard(); return;
      case 'copy-style': {
        const extracted = extractElementStyle(primary);
        if (extracted) { onSetCopiedStyle(extracted); showToast('Style copied'); }
        return;
      }
      case 'paste-style': handlePasteStyle(); return;
      case 'duplicate': if (selection.hasSelection) { dispatch({ kind: 'duplicate' }); showToast('Duplicated', true); } return;
      case 'group': if (selection.count >= 2) { dispatch({ kind: 'group' }); showToast('Grouped items', true); } return;
      case 'ungroup': if (primary?.type === 'group') { dispatch({ kind: 'ungroup', groupId: primary.id }); showToast('Ungrouped items', true); } return;
      case 'lock': if (selection.hasSelection) { dispatch({ kind: 'lock', locked: action.locked }); showToast(action.locked ? 'Locked' : 'Unlocked'); } return;
      case 'zoom-in': viewport.zoomIn(1.25); return;
      case 'zoom-out': viewport.zoomOut(0.8); return;
      case 'zoom-reset': viewport.setCamera({ ...viewport.camera, zoom: 1 }); return;
      case 'reorder': if (selection.hasSelection) { dispatch({ kind: 'reorder', operation: action.operation }); } return;
      case 'quick-look': if (selection.count === 1 && primary && isQuickLookAttachment(primary)) { onSetPreviewRecord(primary); } return;
      case 'select-all': selection.selectAll(); return;
      case 'delete': if (selection.hasSelection) { dispatch({ kind: 'delete' }); showToast('Deleted', true); } return;
      case 'find': onSetSearchOpen(true); return;
      case 'format': nudgeCoalesceRef.current = null; toggleSelectionTypography(engine, selection.ids, action.style); return;
      case 'nudge':
        nudgeCoalesceRef.current = nudgeSelectedElements(
          engine, selection.ids, action.dx, action.dy, nudgeCoalesceRef.current,
        );
        return;
      case 'escape':
        if (penPathActive) onCancelPenPath();
        else if (pathEditElementId) onSetPathEditElementId(null);
        else if (contextMenuReq) onSetContextMenuReq(null);
        else if (quickConnectReq) onSetQuickConnectReq(null);
        else if (searchOpen) onSetSearchOpen(false);
        else clearSelection();
        return;
    }
  }, [
    clearSelection, contextMenuReq, dispatch, engine, handleCopySelection, handleCutSelection,
    handlePasteClipboard, handlePasteStyle, history, onCancelPenPath, onSetContextMenuReq,
    onSetCopiedStyle, onSetPathEditElementId, onSetPresentingIndex, onSetPreviewRecord,
    onSetQuickConnectReq, onSetSearchOpen, pathEditElementId, penPathActive, presentingIndex,
    quickConnectReq, searchOpen, selection, showToast, viewport, board.scenes,
  ]);

  const handleParametricHandlePreview = useCallback((knobId: string, _world: Point, localPoint: Point) => {
    const id = selection.primaryId;
    if (!id) return;
    const rec = engine.document.elements[id];
    if (!rec || !isJsonObject(rec.props)) return;
    const solved = solveShapeParametricKnobPatch(rec, knobId, localPoint);
    if (!solved) return;
    onSetParametricHudLabel(solved.hudLabel);
    if (!parametricDragRef.current || parametricDragRef.current.elementId !== id) {
      parametricDragRef.current = { elementId: id, initialProps: rec.props, pushedPreview: false };
    }
    const drag = parametricDragRef.current;
    engine.transaction('Adjust shape handle', (tx) => {
      tx.setProps(id, { ...drag.initialProps, ...solved.propsPatch } as JsonObject);
    }, { coalesceKey: `parametric:${id}:${knobId}`, coalesceWindowMs: 1200 });
    drag.pushedPreview = true;
  }, [engine, onSetParametricHudLabel, selection.primaryId]);

  const handleParametricHandleCommit = useCallback((knobId: string, _world: Point, localPoint: Point) => {
    const drag = parametricDragRef.current;
    parametricDragRef.current = null;
    onSetParametricHudLabel(null);
    const id = drag?.elementId ?? selection.primaryId;
    if (!id) return;
    const rec = engine.document.elements[id];
    if (!rec || !isJsonObject(rec.props)) return;
    const solved = solveShapeParametricKnobPatch(rec, knobId, localPoint);
    if (!solved) return;
    const baseProps = drag?.initialProps ?? rec.props;
    engine.transaction('Adjust shape handle', (tx) => {
      tx.setProps(id, { ...baseProps, ...solved.propsPatch } as JsonObject);
    }, { coalesceKey: `parametric:${id}:${knobId}`, coalesceWindowMs: 1200 });
  }, [engine, onSetParametricHudLabel, selection.primaryId]);

  const handleSelectPhotoMask = useCallback((record: ElementRecord, maskKind: PhotoMaskShapeKind) => {
    const nextId = applyPhotoMaskShape(engine, record, maskKind);
    if (nextId) {
      select([nextId]);
      showToast(maskKind === 'none' ? 'Removed shape mask' : `Masked photo (${maskKind})`, true);
    }
  }, [engine, select, showToast]);

  const handleResetPhotoMask = useCallback((record: ElementRecord) => {
    const nextId = resetPhotoMaskAndCrop(engine, record);
    if (nextId) {
      select([nextId]);
      showToast('Reset photo mask & crop', true);
    }
  }, [engine, select, showToast]);

  const handleZoomPhotoMask = useCallback((record: ElementRecord, direction: 'in' | 'out') => {
    const nextId = zoomPhotoInsideMask(engine, record, direction);
    if (nextId) select([nextId]);
  }, [engine, select]);

  const handleMakeEditable = useCallback((record: ElementRecord) => {
    const nextId = convertSelectionToEditablePath(engine, record);
    if (nextId) {
      select([nextId]);
      onSetPathEditElementId(nextId);
      showToast('Editing path vertices', true);
    }
  }, [engine, onSetPathEditElementId, select, showToast]);

  const handleBreakApart = useCallback((record: ElementRecord) => {
    const parts = breakApartSelectedPath(engine, record);
    if (parts.length > 1) {
      select(parts);
      showToast(`Broke apart into ${parts.length} shapes`, true);
    }
  }, [engine, select, showToast]);

  const handleResetShapeHandles = useCallback((record: ElementRecord) => {
    if (resetSelectedShapeHandles(engine, record)) {
      showToast('Reset shape handles', true);
    }
  }, [engine, showToast]);

  const handleBooleanCombine = useCallback((op: BooleanPathOperation) => {
    const createdId = combineSelectionWithBoolean(engine, selection.ids, op);
    if (createdId) {
      setTool('select');
      select([createdId]);
      showToast(`Combined shapes (${op})`, true);
    } else {
      showToast('Could not combine selected shapes');
    }
  }, [engine, select, selection.ids, setTool, showToast]);

  const handleFinishPenPath = useCallback((worldPoints: readonly Point[], closed: boolean) => {
    const createdId = createPenPathElement(engine, worldPoints, closed, isDark);
    onCancelPenPath();
    if (createdId) {
      setTool('select');
      select([createdId]);
      onSetPathEditElementId(createdId);
      showToast('Created editable vector path', true);
    }
  }, [engine, isDark, onCancelPenPath, onSetPathEditElementId, select, setTool, showToast]);

  const handlePenStrokeCommitted = useCallback((elementId: string, points: readonly Point[], meta: CanvasPenStrokeMeta) => {
    const recognized = recognizeDrawnShape(points, meta.origin);
    if (!recognized) return;
    if (meta.held) {
      const createdId = replacePenStrokeWithRecognized(engine, elementId, recognized, isDark);
      if (createdId) showToast('Snapped to shape', true);
      return;
    }
    showToast('Shape detected', false, {
      actionLabel: recognizedShapeLabel(recognized),
      durationMs: 3200,
      onAction: () => {
        const createdId = replacePenStrokeWithRecognized(engine, elementId, recognized, isDark);
        if (createdId) showToast('Snapped to shape', true);
      },
    });
  }, [engine, isDark, showToast]);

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
    void onUpdateMeta({ scenes: copy });
  }, [board.scenes, onUpdateMeta]);

  const handleDuplicateScene = useCallback((sceneId: string) => {
    const idx = board.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const original = board.scenes[idx];
    const copyScene: BoardScene = {
      ...original,
      id: `scene-${Date.now()}`,
      name: `${original.name} Copy`,
      camera: { ...original.camera },
      createdAt: Date.now(),
    };
    const nextScenes = [
      ...board.scenes.slice(0, idx + 1),
      copyScene,
      ...board.scenes.slice(idx + 1),
    ];
    void onUpdateMeta({ scenes: nextScenes });
    showToast(`Duplicated "${original.name}"`);
  }, [board.scenes, onUpdateMeta, showToast]);

  const handleDuplicateBoard = useCallback(() => {
    void repository.duplicateBoard(board.id)
      .then((copy) => { showToast(`Duplicated as "${copy.title}"`); onOpenBoard(copy); })
      .catch(() => showToast('Could not duplicate board'));
  }, [board.id, onOpenBoard, repository, showToast]);

  return {
    nextInsertionPoint,
    handleAddSticky,
    handleAddShape,
    handleAddLine,
    handleConnectSelection,
    handlePortTap,
    handlePickQuickConnect,
    handleAddTextBox,
    handleAddTable,
    handleOpenTextEditor,
    handleTextEditFallback,
    handleElementDoubleTap,
    handleSaveTextEditor,
    handleReplaceImage,
    handleReplaceFile,
    handleResetOriginalSize,
    handleCopySelection,
    handlePasteClipboard,
    handleExternalDrop,
    handleOptionDragDuplicate,
    handleContextMenuAction,
    handleKeyboardAction,
    handlePenStrokeCommitted,
    handleAddScene,
    handleUpdateSceneView,
    handleReorderScene,
    handleDuplicateScene,
    handleDuplicateBoard,
    handleParametricHandlePreview,
    handleParametricHandleCommit,
    handleSelectPhotoMask,
    handleResetPhotoMask,
    handleZoomPhotoMask,
    handleMakeEditable,
    handleBreakApart,
    handleResetShapeHandles,
    handleBooleanCombine,
    handleFinishPenPath,
  };
}
