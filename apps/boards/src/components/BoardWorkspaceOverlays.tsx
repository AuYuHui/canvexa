import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { isJsonObject, type CanvasEngine, type ElementRecord, type JsonObject } from '@canvexa/core';
import {
  applyPhotoStylePatch, BOARD_ELEMENT_TYPES, isPhotoElement,
  type BoardShapeKind,
} from '../elements';
import type { BoardMeta, BoardRepository } from '../storage';
import { nextFrontOrder } from './BoardHelpers';
import {
  CanvasContextMenu,
  type BoardContextMenuRequest, type CanvasContextMenuActionId,
} from './CanvasContextMenu';
import { ExportModal } from './ExportModal';
import { InsertMediaSheet } from './InsertMediaSheet';
import { MediaPreviewModal } from './MediaPreviewModal';
import {
  QuickConnectPopover,
  type QuickConnectNodeKind, type QuickConnectRequest,
} from './QuickConnectPopover';
import { ShapePickerSheet, type QuickLineKind } from './ShapePickerSheet';
import { TableCellEditorModal } from './TablePopovers';
import { TextEditorModal, type TextEditorDraft, type TextEditorResult } from './TextEditorModal';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export interface BoardWorkspaceOverlaysProps {
  readonly theme: BoardsTheme;
  readonly board: BoardMeta;
  readonly repository: BoardRepository;
  readonly engine: CanvasEngine;
  readonly selectedIds: readonly string[];
  readonly viewportSize: readonly [number, number];
  readonly quickConnectReq: QuickConnectRequest | null;
  readonly contextMenuReq: BoardContextMenuRequest | null;
  readonly contextMenuLocked: boolean;
  readonly contextMenuSingleGroup: boolean;
  readonly contextMenuAttachment: boolean;
  readonly contextMenuCanMakeEditable: boolean;
  readonly contextMenuCanBreakApart: boolean;
  readonly contextMenuIsTable: boolean;
  readonly contextMenuCanCopyStyle: boolean;
  readonly hasCopiedStyle: boolean;
  readonly shapePickerOpen: boolean;
  readonly insertMediaOpen: boolean;
  readonly exportOpen: boolean;
  readonly textDraft: TextEditorDraft | null;
  readonly previewRecord: ElementRecord | null;
  readonly tableEditRecord: ElementRecord | null;
  readonly descriptionRecord: ElementRecord | null;
  readonly nextPosition: (width: number, height: number) => readonly [number, number];
  readonly onPickQuickConnect: (kind: QuickConnectNodeKind, req: QuickConnectRequest) => void;
  readonly onDismissQuickConnect: () => void;
  readonly onContextMenuAction: (action: CanvasContextMenuActionId, req: BoardContextMenuRequest) => void;
  readonly onDismissContextMenu: () => void;
  readonly onCloseShapePicker: () => void;
  readonly onSelectShape: (kind: BoardShapeKind) => void;
  readonly onSelectLine: (kind: QuickLineKind) => void;
  readonly onStartPenPath: () => void;
  readonly onCloseInsertMedia: () => void;
  readonly onEnableConnectMode: () => void;
  readonly onMediaInserted: (elementIds: readonly string[], label: string) => void;
  readonly onClosePreview: () => void;
  readonly onReplacePhoto: (record: ElementRecord) => void;
  readonly onReplaceFile: (record: ElementRecord) => void;
  readonly onResetOriginalSize: (record: ElementRecord) => void;
  readonly onCloseTextEditor: () => void;
  readonly onSaveTextEditor: (elementId: string, result: TextEditorResult) => void;
  readonly onCloseExport: () => void;
  readonly onSelectImportedRoots: (ids: readonly string[]) => void;
  readonly onOpenImportedBoard: (meta: BoardMeta) => void;
  readonly onCloseDescription: () => void;
  readonly onCloseTableEditor: () => void;
  readonly onStatusMessage: (message: string) => void;
}

function readElementDescription(record: ElementRecord | null): string {
  if (!record || !isJsonObject(record.props)) return '';
  if (record.type === BOARD_ELEMENT_TYPES.linkCard) {
    return typeof record.props.altText === 'string' ? record.props.altText : '';
  }
  return typeof record.props.description === 'string' ? record.props.description : '';
}

export function BoardWorkspaceOverlays({
  theme,
  board,
  repository,
  engine,
  selectedIds,
  viewportSize,
  quickConnectReq,
  contextMenuReq,
  contextMenuLocked,
  contextMenuSingleGroup,
  contextMenuAttachment,
  contextMenuCanMakeEditable,
  contextMenuCanBreakApart,
  contextMenuIsTable,
  contextMenuCanCopyStyle,
  hasCopiedStyle,
  shapePickerOpen,
  insertMediaOpen,
  exportOpen,
  textDraft,
  previewRecord,
  tableEditRecord,
  descriptionRecord,
  nextPosition,
  onPickQuickConnect,
  onDismissQuickConnect,
  onContextMenuAction,
  onDismissContextMenu,
  onCloseShapePicker,
  onSelectShape,
  onSelectLine,
  onStartPenPath,
  onCloseInsertMedia,
  onEnableConnectMode,
  onMediaInserted,
  onClosePreview,
  onReplacePhoto,
  onReplaceFile,
  onResetOriginalSize,
  onCloseTextEditor,
  onSaveTextEditor,
  onCloseExport,
  onSelectImportedRoots,
  onOpenImportedBoard,
  onCloseDescription,
  onCloseTableEditor,
  onStatusMessage,
}: BoardWorkspaceOverlaysProps) {
  const descKey = descriptionRecord?.id ?? '';
  const [descDraftState, setDescDraftState] = useState<{ readonly id: string; readonly text: string }>({
    id: '',
    text: '',
  });
  const descText = descDraftState.id === descKey
    ? descDraftState.text
    : readElementDescription(descriptionRecord);

  const handleSaveDescription = () => {
    if (!descriptionRecord) return;
    const trimmed = descText.trim();
    if (isPhotoElement(descriptionRecord)) {
      const patched = applyPhotoStylePatch(descriptionRecord, { description: trimmed });
      if (patched && !patched.convertedToRect) {
        engine.transaction('Update description', (tx) => {
          tx.setProps(descriptionRecord.id, patched.props);
        });
      }
    } else {
      const cur = isJsonObject(descriptionRecord.props) ? descriptionRecord.props : {};
      const key = descriptionRecord.type === BOARD_ELEMENT_TYPES.linkCard ? 'altText' : 'description';
      engine.transaction('Update description', (tx) => {
        tx.setProps(descriptionRecord.id, { ...cur, [key]: trimmed } as JsonObject);
      });
    }
    onStatusMessage('Saved description');
    onCloseDescription();
  };

  return (
    <>
      <QuickConnectPopover
        request={quickConnectReq}
        theme={theme}
        onPick={onPickQuickConnect}
        onDismiss={onDismissQuickConnect}
      />
      <CanvasContextMenu
        request={contextMenuReq}
        theme={theme}
        selectedCount={selectedIds.length}
        anyLocked={contextMenuLocked}
        isSingleGroup={contextMenuSingleGroup}
        isAttachment={contextMenuAttachment}
        canMakeEditable={contextMenuCanMakeEditable}
        canBreakApart={contextMenuCanBreakApart}
        isTable={contextMenuIsTable}
        canCopyStyle={contextMenuCanCopyStyle}
        hasCopiedStyle={hasCopiedStyle}
        onAction={onContextMenuAction}
        onDismiss={onDismissContextMenu}
      />
      <ShapePickerSheet
        visible={shapePickerOpen}
        onClose={onCloseShapePicker}
        onSelectShape={onSelectShape}
        onSelectLine={onSelectLine}
        onStartPenPath={onStartPenPath}
        theme={theme}
      />
      <InsertMediaSheet
        visible={insertMediaOpen}
        onClose={onCloseInsertMedia}
        theme={theme}
        boardId={board.id}
        repository={repository}
        engine={engine}
        nextOrder={() => nextFrontOrder(engine)}
        nextPosition={nextPosition}
        onEnableConnectMode={onEnableConnectMode}
        onInserted={onMediaInserted}
      />
      <MediaPreviewModal
        record={previewRecord}
        boardId={board.id}
        repository={repository}
        engine={engine}
        theme={theme}
        onReplacePhoto={onReplacePhoto}
        onReplaceFile={onReplaceFile}
        onResetOriginalSize={onResetOriginalSize}
        onClose={onClosePreview}
      />
      <TextEditorModal
        draft={textDraft}
        theme={theme}
        onClose={onCloseTextEditor}
        onSave={onSaveTextEditor}
      />
      <TableCellEditorModal
        record={tableEditRecord}
        engine={engine}
        theme={theme}
        onClose={onCloseTableEditor}
        onSaved={() => onStatusMessage('Updated table cells')}
      />
      <ExportModal
        visible={exportOpen}
        onClose={onCloseExport}
        theme={theme}
        board={board}
        engine={engine}
        repository={repository}
        selectedIds={selectedIds}
        viewportSize={viewportSize}
        onSelectImportedRoots={onSelectImportedRoots}
        onOpenImportedBoard={onOpenImportedBoard}
      />
      <AdaptiveSheet
        visible={descriptionRecord !== null}
        onClose={onCloseDescription}
        theme={theme}
        title="Description"
        maxWidth={360}
      >
        <View style={styles.descWrap}>
          <Text style={[styles.descHint, { color: theme.textMuted }]}>
            Accessibility & VoiceOver description for this object
          </Text>
          <TextInput
            value={descText}
            onChangeText={(text) => setDescDraftState({ id: descKey, text })}
            multiline
            placeholder="Add an image or object description..."
            placeholderTextColor={theme.textMuted}
            testID="description-modal-input"
            style={[
              styles.descInput,
              { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
            ]}
          />
          <AnimatedPillButton
            onPress={handleSaveDescription}
            testID="description-modal-save"
            style={[styles.saveBtn, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.saveLabel, { color: theme.textOnAccent }]}>Save Description</Text>
          </AnimatedPillButton>
        </View>
      </AdaptiveSheet>
    </>
  );
}

const styles = StyleSheet.create({
  descWrap: {
    gap: 10,
  },
  descHint: {
    fontSize: 12.5,
  },
  descInput: {
    minHeight: 84,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  saveBtn: {
    paddingVertical: 11,
    borderRadius: 12,
  },
  saveLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
});
