import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { BoardMeta } from '../storage';
import type { GalleryFolderLike } from './GallerySidebar';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export interface GalleryModalsProps {
  readonly theme: BoardsTheme;
  readonly folders: readonly GalleryFolderLike[];
  readonly templateSheetOpen: boolean;
  readonly renderTemplatesGrid: () => React.ReactNode;
  readonly onCloseTemplates: () => void;
  readonly menuBoard: BoardMeta | null;
  readonly menuBoardIsTrash: boolean;
  readonly onCloseMenuBoard: () => void;
  readonly onStartRenameBoard: (board: BoardMeta) => void;
  readonly onDuplicateBoard: (board: BoardMeta) => void;
  readonly onOpenMoveBoard: (boardIds: readonly string[]) => void;
  readonly onExportTboard: (board: BoardMeta) => void;
  readonly onSoftDeleteBoard: (board: BoardMeta) => void;
  readonly onRestoreBoard: (board: BoardMeta) => void;
  readonly onDeleteForeverBoard: (board: BoardMeta) => void;
  readonly renameTarget: BoardMeta | null;
  readonly renameValue: string;
  readonly onChangeRenameValue: (v: string) => void;
  readonly onCommitRename: () => void;
  readonly onCloseRename: () => void;
  readonly folderModalMode: 'create' | 'rename' | null;
  readonly folderDraftName: string;
  readonly onChangeFolderDraft: (v: string) => void;
  readonly onCommitFolder: () => void;
  readonly onCloseFolderModal: () => void;
  readonly folderMenuTarget: GalleryFolderLike | null;
  readonly onCloseFolderMenu: () => void;
  readonly onStartRenameFolder: (folder: GalleryFolderLike) => void;
  readonly onDeleteFolder: (folder: GalleryFolderLike) => void;
  readonly moveTargetBoardIds: readonly string[] | null;
  readonly onCloseMoveModal: () => void;
  readonly onMoveToFolder: (folderId: string | null) => void;
}

export function GalleryModals({
  theme,
  folders,
  templateSheetOpen,
  renderTemplatesGrid,
  onCloseTemplates,
  menuBoard,
  menuBoardIsTrash,
  onCloseMenuBoard,
  onStartRenameBoard,
  onDuplicateBoard,
  onOpenMoveBoard,
  onExportTboard,
  onSoftDeleteBoard,
  onRestoreBoard,
  onDeleteForeverBoard,
  renameTarget,
  renameValue,
  onChangeRenameValue,
  onCommitRename,
  onCloseRename,
  folderModalMode,
  folderDraftName,
  onChangeFolderDraft,
  onCommitFolder,
  onCloseFolderModal,
  folderMenuTarget,
  onCloseFolderMenu,
  onStartRenameFolder,
  onDeleteFolder,
  moveTargetBoardIds,
  onCloseMoveModal,
  onMoveToFolder,
}: GalleryModalsProps) {
  return (
    <>
      <AdaptiveSheet
        visible={templateSheetOpen}
        onClose={onCloseTemplates}
        theme={theme}
        title="Start from Template"
        maxWidth={480}
      >
        {renderTemplatesGrid()}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={menuBoard !== null}
        onClose={onCloseMenuBoard}
        theme={theme}
        title={menuBoard?.title ?? 'Board'}
        maxWidth={320}
      >
        {menuBoard ? (
          menuBoardIsTrash ? (
            <View style={styles.menuList}>
              <Pressable
                onPress={() => { onCloseMenuBoard(); onRestoreBoard(menuBoard); }}
                testID="board-menu-restore"
                style={[styles.menuItem, { borderBottomColor: theme.divider }]}
              >
                <Text style={[styles.menuItemText, { color: theme.accent }]}>Restore Board</Text>
              </Pressable>
              <Pressable
                onPress={() => { onCloseMenuBoard(); onDeleteForeverBoard(menuBoard); }}
                testID="board-menu-delete-forever"
                style={styles.menuItem}
              >
                <Text style={[styles.menuItemText, { color: theme.danger }]}>Delete Forever</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.menuList}>
              <Pressable
                onPress={() => {
                  const target = menuBoard;
                  onCloseMenuBoard();
                  onStartRenameBoard(target);
                }}
                testID="board-menu-rename"
                style={[styles.menuItem, { borderBottomColor: theme.divider }]}
              >
                <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Rename Board</Text>
              </Pressable>
              <Pressable
                onPress={() => onDuplicateBoard(menuBoard)}
                testID="board-menu-duplicate"
                style={[styles.menuItem, { borderBottomColor: theme.divider }]}
              >
                <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Duplicate</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const id = menuBoard.id;
                  onCloseMenuBoard();
                  onOpenMoveBoard([id]);
                }}
                testID="board-menu-move-folder"
                style={[styles.menuItem, { borderBottomColor: theme.divider }]}
              >
                <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Move to Folder…</Text>
              </Pressable>
              <Pressable
                onPress={() => onExportTboard(menuBoard)}
                testID="board-menu-export"
                style={[styles.menuItem, { borderBottomColor: theme.divider }]}
              >
                <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Export .tboard</Text>
              </Pressable>
              <Pressable
                onPress={() => { onCloseMenuBoard(); onSoftDeleteBoard(menuBoard); }}
                testID="board-menu-trash"
                style={styles.menuItem}
              >
                <Text style={[styles.menuItemText, { color: theme.danger }]}>Move to Trash</Text>
              </Pressable>
            </View>
          )
        ) : null}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={renameTarget !== null}
        onClose={onCloseRename}
        theme={theme}
        title="Rename Board"
        maxWidth={360}
      >
        <View style={styles.formBody}>
          <TextInput
            autoFocus
            value={renameValue}
            onChangeText={onChangeRenameValue}
            onSubmitEditing={onCommitRename}
            testID="rename-board-input"
            style={[styles.input, { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
            placeholder="Board name"
            placeholderTextColor={theme.textMuted}
          />
          <AnimatedPillButton
            onPress={onCommitRename}
            testID="rename-board-save"
            style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: 'flex-end' }]}
          >
            <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>Save Name</Text>
          </AnimatedPillButton>
        </View>
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={folderModalMode !== null}
        onClose={onCloseFolderModal}
        theme={theme}
        title={folderModalMode === 'rename' ? 'Rename Folder' : 'New Folder'}
        maxWidth={360}
      >
        <View style={styles.formBody}>
          <TextInput
            autoFocus
            value={folderDraftName}
            onChangeText={onChangeFolderDraft}
            onSubmitEditing={onCommitFolder}
            testID="folder-name-input"
            style={[styles.input, { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
            placeholder="Folder name"
            placeholderTextColor={theme.textMuted}
          />
          <AnimatedPillButton
            onPress={onCommitFolder}
            testID="folder-name-save"
            style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: 'flex-end' }]}
          >
            <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>
              {folderModalMode === 'rename' ? 'Save Folder' : 'Create Folder'}
            </Text>
          </AnimatedPillButton>
        </View>
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={folderMenuTarget !== null}
        onClose={onCloseFolderMenu}
        theme={theme}
        title={folderMenuTarget?.name ?? 'Folder'}
        maxWidth={300}
      >
        {folderMenuTarget ? (
          <View style={styles.menuList}>
            <Pressable
              onPress={() => {
                const target = folderMenuTarget;
                onCloseFolderMenu();
                onStartRenameFolder(target);
              }}
              testID="folder-menu-rename"
              style={[styles.menuItem, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Rename Folder</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                const target = folderMenuTarget;
                onCloseFolderMenu();
                onDeleteFolder(target);
              }}
              testID="folder-menu-delete"
              style={styles.menuItem}
            >
              <Text style={[styles.menuItemText, { color: theme.danger }]}>Delete Folder</Text>
            </Pressable>
          </View>
        ) : null}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={moveTargetBoardIds !== null && moveTargetBoardIds.length > 0}
        onClose={onCloseMoveModal}
        theme={theme}
        title="Move to Folder"
        maxWidth={340}
      >
        <ScrollView showsVerticalScrollIndicator={false} style={styles.moveScroll}>
          <Pressable
            onPress={() => onMoveToFolder(null)}
            testID="move-folder-none"
            style={[styles.menuItem, { borderBottomColor: theme.divider }]}
          >
            <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>All Boards (No Folder)</Text>
          </Pressable>
          {folders.map((folder) => (
            <Pressable
              key={folder.id}
              onPress={() => onMoveToFolder(folder.id)}
              testID={`move-folder-option-${folder.id}`}
              style={[styles.menuItem, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>{folder.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </AdaptiveSheet>
    </>
  );
}

const styles = StyleSheet.create({
  menuList: { gap: 2 },
  menuItem: { paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth },
  menuItemText: { fontSize: 15, fontWeight: '600' },
  formBody: { gap: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontWeight: '600' },
  primaryBtn: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999 },
  primaryBtnText: { fontSize: 13.5, fontWeight: '700' },
  moveScroll: { maxHeight: 320 },
});
