import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View,
} from 'react-native';
import { CanvasEngine } from '@canvexa/core';
import { getStringAsync, setStringAsync } from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { boardsPlugin } from '../elements';
import {
  BOARD_TEMPLATES,
  type BoardFolder, type BoardMeta, type BoardRepository, type BoardTemplateId,
} from '../storage';
import { GalleryModals } from '../components/GalleryModals';
import {
  GALLERY_PRIMARY_SECTIONS, GallerySidebar,
  type GalleryFolderLike, type GallerySection,
} from '../components/GallerySidebar';
import { AnimatedPillButton, StarBounce, UndoToast } from '../components/ui/MotionPrimitives';
import {
  CheckIcon, GridViewIcon, ListViewIcon, MoreDotsIcon, PlusIcon, SearchIcon, SidebarIcon, StarIcon,
} from '../components/ui/icons';
import {
  CANVAS_PRESETS, DARK_THEME, glassPillStyle, LIGHT_THEME, useBoardLayout,
} from '../components/ui/theme';

type SortMode = 'recent' | 'name';
type ViewMode = 'grid' | 'list';

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export interface GalleryScreenProps {
  readonly boards: readonly BoardMeta[];
  readonly repository: BoardRepository;
  readonly onOpenBoard: (meta: BoardMeta) => void;
  readonly onBoardsChanged: () => Promise<void>;
}

export function GalleryScreen({
  boards,
  repository,
  onOpenBoard,
  onBoardsChanged,
}: GalleryScreenProps) {
  const insets = useSafeAreaInsets();
  const layout = useBoardLayout();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? DARK_THEME : LIGHT_THEME;

  const [section, setSection] = useState<GallerySection>('all');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  const [folders, setFolders] = useState<readonly BoardFolder[]>([]);
  const [deletedBoards, setDeletedBoards] = useState<readonly BoardMeta[]>([]);
  const [templateSheetOpen, setTemplateSheetOpen] = useState(false);
  const [menuBoard, setMenuBoard] = useState<BoardMeta | null>(null);
  const [renameTarget, setRenameTarget] = useState<BoardMeta | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [folderModalMode, setFolderModalMode] = useState<'create' | 'rename' | null>(null);
  const [editingFolder, setEditingFolder] = useState<GalleryFolderLike | null>(null);
  const [folderDraftName, setFolderDraftName] = useState('');
  const [folderMenuTarget, setFolderMenuTarget] = useState<GalleryFolderLike | null>(null);
  const [moveTargetBoardIds, setMoveTargetBoardIds] = useState<readonly string[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const refreshAuxLists = useCallback(async () => {
    const [nextFolders, nextDeleted] = await Promise.all([
      repository.listFolders(),
      repository.listDeletedBoards(),
    ]);
    setFolders(nextFolders);
    setDeletedBoards(nextDeleted);
  }, [repository]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      repository.listFolders(),
      repository.listDeletedBoards(),
    ]).then(([nextFolders, nextDeleted]) => {
      if (!active) return;
      setFolders(nextFolders);
      setDeletedBoards(nextDeleted);
    });
    return () => { active = false; };
  }, [boards, repository]);

  const refreshAll = useCallback(async () => {
    await onBoardsChanged();
    await refreshAuxLists();
  }, [onBoardsChanged, refreshAuxLists]);

  const isTrashSection = section === 'trash';
  const activeFolderId = section.startsWith('folder:') ? section.slice('folder:'.length) : null;

  const filteredBoards = useMemo(() => {
    const q = query.trim().toLowerCase();
    const source = isTrashSection ? deletedBoards : boards;
    const list = source.filter((board) => {
      if (section === 'starred' && !board.starred) return false;
      if (activeFolderId && board.folderId !== activeFolderId) return false;
      if (q && !board.title.toLowerCase().includes(q)) return false;
      return true;
    });
    const sorted = [...list].sort((a, b) => (
      sortMode === 'name' ? a.title.localeCompare(b.title) : b.updatedAt - a.updatedAt
    ));
    return section === 'recent' ? sorted.slice(0, 8) : sorted;
  }, [activeFolderId, boards, deletedBoards, isTrashSection, query, section, sortMode]);

  const activeSectionTitle = useMemo(() => {
    if (activeFolderId) {
      return folders.find((f) => f.id === activeFolderId)?.name ?? 'Folder';
    }
    return GALLERY_PRIMARY_SECTIONS.find((s) => s.id === section)?.label ?? 'All Boards';
  }, [activeFolderId, folders, section]);

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleCreateBoard = async (templateId: BoardTemplateId = 'blank') => {
    const template = BOARD_TEMPLATES.find((t) => t.id === templateId);
    const title = templateId === 'blank' ? 'Untitled Board' : `${template?.name ?? 'New'} Board`;
    const created = await repository.createBoard({ title, templateId });
    if (activeFolderId) {
      await repository.moveBoardToFolder(created.id, activeFolderId);
    }
    await refreshAll();
    setTemplateSheetOpen(false);
    onOpenBoard(created);
  };

  const handleToggleStar = async (board: BoardMeta) => {
    await repository.updateBoardMeta(board.id, { starred: !board.starred });
    await refreshAll();
  };

  const handleCommitRename = async () => {
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== renameTarget.title) {
      await repository.updateBoardMeta(renameTarget.id, { title: trimmed });
      await refreshAll();
      showToast(`Renamed to "${trimmed}"`);
    }
    setRenameTarget(null);
  };

  const handleDuplicate = async (board: BoardMeta) => {
    const copy = await repository.duplicateBoard(board.id);
    await refreshAll();
    setMenuBoard(null);
    showToast(`Duplicated "${copy.title}"`);
  };

  const handleExportTboard = async (board: BoardMeta) => {
    try {
      const serialized = await repository.loadBoardDocument(board.id);
      const tempEngine = new CanvasEngine({ id: board.id, plugins: [boardsPlugin], document: serialized });
      const pkg = await repository.exportTboardPackage(board.id, tempEngine);
      const safeName = board.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'board';
      const file = new File(Paths.cache, `${safeName}.tboard`);
      if (!file.exists) file.create();
      await file.write(pkg);
      await setStringAsync(pkg);
      setMenuBoard(null);
      showToast(`Exported ${safeName}.tboard & copied to clipboard`);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Export failed');
    }
  };

  const handleImportTboard = async () => {
    try {
      let raw = '';
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true }).catch(() => null);
      if (picked && !picked.canceled && picked.assets[0]?.uri) {
        raw = await new File(picked.assets[0].uri).text();
      } else {
        raw = await getStringAsync();
      }
      if (!raw.trim()) {
        showToast('Pick a .tboard file or copy .tboard JSON to clipboard');
        return;
      }
      const imported = await repository.importTboardPackage(raw);
      await refreshAll();
      showToast(`Imported "${imported.title}"`);
      onOpenBoard(imported);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Invalid .tboard package');
    }
  };

  const handleSoftDeleteBoard = async (board: BoardMeta) => {
    await repository.softDeleteBoard(board.id);
    await refreshAll();
    showToast(`Moved "${board.title}" to Recently Deleted`);
  };

  const handleRestoreBoard = async (board: BoardMeta) => {
    await repository.restoreBoard(board.id);
    await refreshAll();
    showToast(`Restored "${board.title}"`);
  };

  const confirmDeleteForever = (board: BoardMeta) => {
    Alert.alert(
      'Delete Forever?',
      `"${board.title}" will be permanently removed and cannot be recovered.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Forever',
          style: 'destructive',
          onPress: () => {
            void repository.deleteBoard(board.id).then(async () => {
              await refreshAll();
              showToast(`Deleted "${board.title}"`);
            });
          },
        },
      ],
    );
  };

  const confirmEmptyTrash = () => {
    const count = deletedBoards.length;
    if (count === 0) return;
    Alert.alert(
      'Empty Trash?',
      `Permanently delete ${count} board${count === 1 ? '' : 's'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Empty Trash',
          style: 'destructive',
          onPress: () => {
            void repository.emptyTrash().then(async () => {
              await refreshAll();
              showToast(`Deleted ${count} board${count === 1 ? '' : 's'}`);
            });
          },
        },
      ],
    );
  };

  const handleCommitFolder = async () => {
    const trimmed = folderDraftName.trim();
    if (!trimmed) { setFolderModalMode(null); return; }
    if (folderModalMode === 'create') {
      const created = await repository.createFolder(trimmed);
      await refreshAuxLists();
      setSection(`folder:${created.id}`);
      showToast(`Created folder "${created.name}"`);
    } else if (folderModalMode === 'rename' && editingFolder) {
      await repository.renameFolder(editingFolder.id, trimmed);
      await refreshAuxLists();
      showToast(`Renamed folder to "${trimmed}"`);
    }
    setFolderModalMode(null);
    setEditingFolder(null);
    setFolderDraftName('');
  };

  const handleDeleteFolder = async (folder: GalleryFolderLike) => {
    await repository.deleteFolder(folder.id);
    if (section === `folder:${folder.id}`) setSection('all');
    await refreshAll();
    showToast(`Deleted folder "${folder.name}"`);
  };

  const handleMoveBoardsToFolder = async (folderId: string | null) => {
    const targets = moveTargetBoardIds ?? [];
    setMoveTargetBoardIds(null);
    if (targets.length === 0) return;
    for (const id of targets) {
      await repository.moveBoardToFolder(id, folderId);
    }
    setSelectedIds([]);
    setSelectMode(false);
    await refreshAll();
    const targetName = folderId ? (folders.find((f) => f.id === folderId)?.name ?? 'folder') : 'All Boards';
    showToast(`Moved ${targets.length} board${targets.length === 1 ? '' : 's'} to ${targetName}`);
  };

  const handleBatchStar = async () => {
    if (selectedIds.length === 0) return;
    for (const id of selectedIds) {
      const rec = boards.find((b) => b.id === id);
      if (rec) await repository.updateBoardMeta(id, { starred: !rec.starred });
    }
    setSelectedIds([]);
    setSelectMode(false);
    await refreshAll();
    showToast('Updated starred boards');
  };

  const handleBatchTrash = async () => {
    if (selectedIds.length === 0) return;
    for (const id of selectedIds) {
      if (isTrashSection) await repository.deleteBoard(id);
      else await repository.softDeleteBoard(id);
    }
    const count = selectedIds.length;
    setSelectedIds([]);
    setSelectMode(false);
    await refreshAll();
    showToast(isTrashSection ? `Deleted ${count} forever` : `Moved ${count} to Trash`);
  };

  const handleBatchRestore = async () => {
    if (selectedIds.length === 0) return;
    for (const id of selectedIds) await repository.restoreBoard(id);
    const count = selectedIds.length;
    setSelectedIds([]);
    setSelectMode(false);
    await refreshAll();
    showToast(`Restored ${count} board${count === 1 ? '' : 's'}`);
  };

  const showSidebar = layout.isRegular && sidebarOpen;
  const cardGap = 14;
  const contentWidth = layout.width - (showSidebar ? layout.sidebarWidth : 0) - 32;
  const cardWidth = Math.max(150, Math.floor((contentWidth - cardGap * (layout.galleryColumns - 1)) / layout.galleryColumns));

  const renderBoardPreview = (board: BoardMeta, selected: boolean) => {
    const preset = CANVAS_PRESETS[board.backgroundPreset];
    return (
      <View style={[styles.cardPreview, { backgroundColor: preset.canvasBg, borderBottomColor: theme.cardBorder }]}>
        {board.thumbnailUri ? (
          <Image
            source={{ uri: board.thumbnailUri }}
            resizeMode="cover"
            style={StyleSheet.absoluteFill}
            testID={`board-thumb-${board.id}`}
          />
        ) : (
          <View style={styles.previewDotsRow}>
            <View style={[styles.miniCard, { backgroundColor: '#FEDC60', borderColor: '#CA8A0455' }]} />
            <View style={[styles.miniCardAlt, { backgroundColor: '#DBEAFE', borderColor: '#2563EB55' }]} />
            <View style={[styles.miniPill, { backgroundColor: '#D1FAE5', borderColor: '#05966955' }]} />
          </View>
        )}
        <View style={styles.previewBottomRow}>
          <View style={[styles.previewBadge, { backgroundColor: preset.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.88)' }]}>
            <Text style={[styles.previewBadgeText, { color: preset.isDark ? '#E2E8F0' : '#334155' }]}>
              {board.elementCount} {board.elementCount === 1 ? 'item' : 'items'}
            </Text>
          </View>
          {selectMode ? (
            <View
              style={[
                styles.selectCheck,
                {
                  backgroundColor: selected ? theme.accent : 'rgba(255,255,255,0.85)',
                  borderColor: selected ? theme.accent : theme.cardBorder,
                },
              ]}
            >
              {selected ? <CheckIcon size={12} color={theme.textOnAccent} /> : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const renderTemplatesGrid = () => (
    <View style={styles.templatesWrap}>
      {BOARD_TEMPLATES.map((tpl) => (
        <Pressable
          key={tpl.id}
          onPress={() => { void handleCreateBoard(tpl.id); }}
          style={[
            styles.templateCard,
            {
              width: layout.isCompact ? '47.5%' : Math.min(260, cardWidth),
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
            },
          ]}
        >
          <View style={[styles.templateBanner, { backgroundColor: `${tpl.accent}18` }]}>
            <View style={[styles.templateDot, { backgroundColor: tpl.accent }]} />
            <View style={[styles.templateLine, { backgroundColor: `${tpl.accent}55` }]} />
          </View>
          <View style={styles.templateMeta}>
            <Text style={[styles.templateName, { color: theme.textPrimary }]}>{tpl.name}</Text>
            <Text style={[styles.templateSub, { color: theme.textMuted }]} numberOfLines={2}>
              {tpl.subtitle}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.screenBg, paddingTop: insets.top }]}>
      <UndoToast message={toast} theme={theme} topOffset={insets.top + 12} />

      <View style={styles.shell}>
        {showSidebar ? (
          <GallerySidebar
            theme={theme}
            width={layout.sidebarWidth}
            section={section}
            boards={boards}
            deletedCount={deletedBoards.length}
            folders={folders}
            onSelectSection={(next) => { setSection(next); setSelectMode(false); setSelectedIds([]); }}
            onNewFolder={() => { setFolderDraftName(''); setEditingFolder(null); setFolderModalMode('create'); }}
            onFolderOptions={(folder) => setFolderMenuTarget(folder)}
            onImportTboard={() => { void handleImportTboard(); }}
          />
        ) : null}

        <View style={styles.main}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              {layout.isRegular ? (
                <AnimatedPillButton
                  onPress={() => setSidebarOpen((v) => !v)}
                  accessibilityLabel="Toggle sidebar"
                  style={[styles.iconCircle, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
                >
                  <SidebarIcon size={17} color={theme.textPrimary} />
                </AnimatedPillButton>
              ) : null}
              <Text style={[layout.isCompact ? styles.largeTitle : styles.regularTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                {layout.isCompact && section === 'all' ? 'Boards' : activeSectionTitle}
              </Text>
            </View>

            <View style={styles.headerRight}>
              {section !== 'templates' ? (
                <AnimatedPillButton
                  active={selectMode}
                  theme={theme}
                  onPress={() => { setSelectMode((v) => !v); setSelectedIds([]); }}
                  testID="gallery-select-toggle"
                  style={[
                    styles.secondaryBtn,
                    {
                      backgroundColor: selectMode ? theme.accentSoft : theme.cardBg,
                      borderColor: selectMode ? theme.accent : theme.cardBorder,
                    },
                  ]}
                >
                  <Text style={[styles.secondaryBtnText, { color: selectMode ? theme.accent : theme.textPrimary }]}>
                    {selectMode ? 'Done' : 'Select'}
                  </Text>
                </AnimatedPillButton>
              ) : null}

              {isTrashSection ? (
                <AnimatedPillButton
                  disabled={deletedBoards.length === 0}
                  onPress={confirmEmptyTrash}
                  testID="gallery-empty-trash"
                  style={[styles.secondaryBtn, { backgroundColor: theme.dangerSoft, borderColor: theme.danger }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: theme.danger }]}>Empty Trash</Text>
                </AnimatedPillButton>
              ) : (
                <>
                  {!layout.isCompact ? (
                    <AnimatedPillButton
                      onPress={() => setTemplateSheetOpen(true)}
                      style={[styles.secondaryBtn, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
                    >
                      <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>Templates</Text>
                    </AnimatedPillButton>
                  ) : null}
                  <AnimatedPillButton
                    onPress={() => { void handleCreateBoard('blank'); }}
                    testID="gallery-new-board"
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                  >
                    <PlusIcon size={15} color={theme.textOnAccent} />
                    <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>New Board</Text>
                  </AnimatedPillButton>
                </>
              )}
            </View>
          </View>

          {layout.isCompact ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterPillsRow}
              style={styles.filterPillsScroll}
            >
              {GALLERY_PRIMARY_SECTIONS.map((item) => {
                const active = section === item.id;
                const badge = item.id === 'trash' && deletedBoards.length > 0 ? ` (${deletedBoards.length})` : '';
                return (
                  <AnimatedPillButton
                    key={item.id}
                    active={active}
                    theme={theme}
                    onPress={() => { setSection(item.id); setSelectMode(false); setSelectedIds([]); }}
                    testID={`gallery-section-${item.id}`}
                    style={[
                      styles.filterPill,
                      { backgroundColor: active ? theme.accent : theme.cardBg, borderColor: active ? theme.accent : theme.cardBorder },
                    ]}
                  >
                    <Text style={[styles.filterPillText, { color: active ? theme.textOnAccent : theme.textSecondary }]}>
                      {item.label}{badge}
                    </Text>
                  </AnimatedPillButton>
                );
              })}
              {folders.map((folder) => {
                const folderSec: GallerySection = `folder:${folder.id}`;
                const active = section === folderSec;
                return (
                  <AnimatedPillButton
                    key={folder.id}
                    active={active}
                    theme={theme}
                    onPress={() => { setSection(folderSec); setSelectMode(false); setSelectedIds([]); }}
                    testID={`gallery-folder-${folder.id}`}
                    style={[
                      styles.filterPill,
                      { backgroundColor: active ? theme.accent : theme.cardBg, borderColor: active ? theme.accent : theme.cardBorder },
                    ]}
                  >
                    <Text style={[styles.filterPillText, { color: active ? theme.textOnAccent : theme.textSecondary }]}>
                      {folder.name}
                    </Text>
                  </AnimatedPillButton>
                );
              })}
              <AnimatedPillButton
                onPress={() => { setFolderDraftName(''); setEditingFolder(null); setFolderModalMode('create'); }}
                testID="gallery-new-folder"
                style={[styles.filterPill, { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder }]}
              >
                <Text style={[styles.filterPillText, { color: theme.accent }]}>+ Folder</Text>
              </AnimatedPillButton>
            </ScrollView>
          ) : null}

          {section !== 'templates' ? (
            <View style={styles.controlsRow}>
              <View style={[styles.searchBox, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
                <SearchIcon size={15} color={theme.textMuted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={isTrashSection ? 'Search deleted boards...' : 'Search boards...'}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.searchInput, { color: theme.textPrimary }]}
                />
              </View>
              <AnimatedPillButton
                onPress={() => setSortMode((m) => (m === 'recent' ? 'name' : 'recent'))}
                style={[styles.controlChip, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
              >
                <Text style={[styles.controlChipText, { color: theme.textSecondary }]}>
                  {sortMode === 'recent' ? 'Recent' : 'A–Z'}
                </Text>
              </AnimatedPillButton>
              <AnimatedPillButton
                onPress={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                accessibilityLabel="Toggle grid or list view"
                style={[styles.iconCircle, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
              >
                {viewMode === 'grid' ? <ListViewIcon size={16} color={theme.textPrimary} /> : <GridViewIcon size={16} color={theme.textPrimary} />}
              </AnimatedPillButton>
            </View>
          ) : null}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + (selectMode ? 84 : 28) }]}
            showsVerticalScrollIndicator={false}
          >
            {section === 'templates' ? (
              renderTemplatesGrid()
            ) : filteredBoards.length === 0 ? (
              <View style={[styles.emptyCard, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
                <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                  {query
                    ? 'No matching boards'
                    : isTrashSection
                      ? 'Recently Deleted is empty'
                      : activeFolderId
                        ? 'No boards in this folder'
                        : section === 'starred'
                          ? 'No starred boards yet'
                          : 'Create your first board'}
                </Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  {isTrashSection
                    ? 'Deleted boards remain here for 30 days before automatic removal.'
                    : 'Start with an infinite blank canvas or jump straight into a template.'}
                </Text>
                {!isTrashSection ? (
                  <View style={styles.emptyActions}>
                    <AnimatedPillButton
                      onPress={() => { void handleCreateBoard('blank'); }}
                      style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    >
                      <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>New Blank Board</Text>
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      onPress={() => { void handleCreateBoard('brainstorm'); }}
                      style={[styles.secondaryBtn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
                    >
                      <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>Try Brainstorm</Text>
                    </AnimatedPillButton>
                  </View>
                ) : null}
              </View>
            ) : viewMode === 'grid' ? (
              <View style={[styles.cardsGrid, { gap: cardGap }]}>
                {filteredBoards.map((board) => {
                  const isSelected = selectedIds.includes(board.id);
                  return (
                    <Pressable
                      key={board.id}
                      onPress={() => {
                        if (selectMode) { toggleSelectId(board.id); return; }
                        if (isTrashSection) { setMenuBoard(board); return; }
                        onOpenBoard(board);
                      }}
                      style={[
                        styles.boardCard,
                        {
                          width: cardWidth,
                          backgroundColor: theme.cardBg,
                          borderColor: isSelected ? theme.accent : theme.cardBorder,
                          borderWidth: isSelected ? 2 : 1,
                        },
                      ]}
                      testID={`board-card-${board.id}`}
                    >
                      {renderBoardPreview(board, isSelected)}
                      <View style={styles.cardFooter}>
                        <View style={styles.cardTextCol}>
                          <Text style={[styles.cardTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                            {board.title}
                          </Text>
                          <Text style={[styles.cardSubtitle, { color: theme.textMuted }]} numberOfLines={1}>
                            {formatRelativeTime(board.updatedAt)}
                            {board.scenes.length > 0 ? ` · ${board.scenes.length} scenes` : ''}
                          </Text>
                        </View>
                        {!selectMode ? (
                          <View style={styles.cardActions}>
                            {!isTrashSection ? (
                              <AnimatedPillButton
                                onPress={() => { void handleToggleStar(board); }}
                                accessibilityLabel={board.starred ? 'Unstar board' : 'Star board'}
                                style={styles.cardActionBtn}
                              >
                                <StarBounce starred={board.starred}>
                                  <StarIcon size={16} color={board.starred ? theme.star : theme.textMuted} filled={board.starred} />
                                </StarBounce>
                              </AnimatedPillButton>
                            ) : null}
                            <AnimatedPillButton
                              onPress={() => setMenuBoard(board)}
                              accessibilityLabel={`More options for ${board.title}`}
                              testID={`board-more-${board.id}`}
                              style={styles.cardActionBtn}
                            >
                              <MoreDotsIcon size={15} color={theme.textSecondary} />
                            </AnimatedPillButton>
                          </View>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={styles.listWrap}>
                {filteredBoards.map((board) => {
                  const preset = CANVAS_PRESETS[board.backgroundPreset];
                  const isSelected = selectedIds.includes(board.id);
                  return (
                    <Pressable
                      key={board.id}
                      onPress={() => {
                        if (selectMode) { toggleSelectId(board.id); return; }
                        if (isTrashSection) { setMenuBoard(board); return; }
                        onOpenBoard(board);
                      }}
                      style={[
                        styles.listRow,
                        { backgroundColor: theme.cardBg, borderColor: isSelected ? theme.accent : theme.cardBorder },
                      ]}
                    >
                      <View style={[styles.listThumb, { backgroundColor: preset.canvasBg, borderColor: theme.cardBorder }]} />
                      <View style={styles.cardTextCol}>
                        <Text style={[styles.cardTitle, { color: theme.textPrimary }]} numberOfLines={1}>{board.title}</Text>
                        <Text style={[styles.cardSubtitle, { color: theme.textMuted }]}>
                          {formatRelativeTime(board.updatedAt)} · {board.elementCount} items
                        </Text>
                      </View>
                      {!selectMode && !isTrashSection ? (
                        <AnimatedPillButton onPress={() => { void handleToggleStar(board); }} style={styles.cardActionBtn}>
                          <StarBounce starred={board.starred}>
                            <StarIcon size={16} color={board.starred ? theme.star : theme.textMuted} filled={board.starred} />
                          </StarBounce>
                        </AnimatedPillButton>
                      ) : null}
                      {!selectMode ? (
                        <AnimatedPillButton onPress={() => setMenuBoard(board)} style={styles.cardActionBtn}>
                          <MoreDotsIcon size={16} color={theme.textSecondary} />
                        </AnimatedPillButton>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </ScrollView>

          {selectMode ? (
            <View pointerEvents="box-none" style={[styles.batchAnchor, { bottom: Math.max(14, insets.bottom + 10) }]}>
              <View style={[glassPillStyle(theme), styles.batchBar]} testID="gallery-batch-bar">
                <Text style={[styles.batchCount, { color: theme.textPrimary }]}>{selectedIds.length} selected</Text>
                {isTrashSection ? (
                  <>
                    <AnimatedPillButton
                      disabled={selectedIds.length === 0}
                      onPress={() => { void handleBatchRestore(); }}
                      testID="gallery-batch-restore"
                      style={[styles.batchBtn, { backgroundColor: theme.accentSoft }]}
                    >
                      <Text style={[styles.batchBtnText, { color: theme.accent }]}>Restore</Text>
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      disabled={selectedIds.length === 0}
                      onPress={() => { void handleBatchTrash(); }}
                      testID="gallery-batch-delete"
                      style={[styles.batchBtn, { backgroundColor: theme.dangerSoft }]}
                    >
                      <Text style={[styles.batchBtnText, { color: theme.danger }]}>Delete</Text>
                    </AnimatedPillButton>
                  </>
                ) : (
                  <>
                    <AnimatedPillButton
                      disabled={selectedIds.length === 0}
                      onPress={() => { void handleBatchStar(); }}
                      testID="gallery-batch-star"
                      style={[styles.batchBtn, { backgroundColor: theme.surfaceMuted }]}
                    >
                      <Text style={[styles.batchBtnText, { color: theme.textPrimary }]}>Star</Text>
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      disabled={selectedIds.length === 0}
                      onPress={() => setMoveTargetBoardIds(selectedIds)}
                      testID="gallery-batch-move"
                      style={[styles.batchBtn, { backgroundColor: theme.accentSoft }]}
                    >
                      <Text style={[styles.batchBtnText, { color: theme.accent }]}>Move</Text>
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      disabled={selectedIds.length === 0}
                      onPress={() => { void handleBatchTrash(); }}
                      testID="gallery-batch-trash"
                      style={[styles.batchBtn, { backgroundColor: theme.dangerSoft }]}
                    >
                      <Text style={[styles.batchBtnText, { color: theme.danger }]}>Trash</Text>
                    </AnimatedPillButton>
                  </>
                )}
              </View>
            </View>
          ) : null}
        </View>
      </View>

      <GalleryModals
        theme={theme}
        folders={folders}
        templateSheetOpen={templateSheetOpen}
        renderTemplatesGrid={renderTemplatesGrid}
        onCloseTemplates={() => setTemplateSheetOpen(false)}
        menuBoard={menuBoard}
        menuBoardIsTrash={isTrashSection}
        onCloseMenuBoard={() => setMenuBoard(null)}
        onStartRenameBoard={(target) => { setRenameTarget(target); setRenameValue(target.title); }}
        onDuplicateBoard={(board) => { void handleDuplicate(board); }}
        onOpenMoveBoard={(ids) => setMoveTargetBoardIds(ids)}
        onExportTboard={(board) => { void handleExportTboard(board); }}
        onSoftDeleteBoard={(board) => { void handleSoftDeleteBoard(board); }}
        onRestoreBoard={(board) => { void handleRestoreBoard(board); }}
        onDeleteForeverBoard={confirmDeleteForever}
        renameTarget={renameTarget}
        renameValue={renameValue}
        onChangeRenameValue={setRenameValue}
        onCommitRename={() => { void handleCommitRename(); }}
        onCloseRename={() => setRenameTarget(null)}
        folderModalMode={folderModalMode}
        folderDraftName={folderDraftName}
        onChangeFolderDraft={setFolderDraftName}
        onCommitFolder={() => { void handleCommitFolder(); }}
        onCloseFolderModal={() => setFolderModalMode(null)}
        folderMenuTarget={folderMenuTarget}
        onCloseFolderMenu={() => setFolderMenuTarget(null)}
        onStartRenameFolder={(folder) => { setEditingFolder(folder); setFolderDraftName(folder.name); setFolderModalMode('rename'); }}
        onDeleteFolder={(folder) => { void handleDeleteFolder(folder); }}
        moveTargetBoardIds={moveTargetBoardIds}
        onCloseMoveModal={() => setMoveTargetBoardIds(null)}
        onMoveToFolder={(folderId) => { void handleMoveBoardsToFolder(folderId); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  shell: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, gap: 10 },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  largeTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6 },
  regularTitle: { fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999 },
  primaryBtnText: { fontSize: 13.5, fontWeight: '700' },
  secondaryBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  secondaryBtnText: { fontSize: 13, fontWeight: '600' },
  iconCircle: { width: 38, height: 38, borderWidth: 1 },
  filterPillsScroll: { maxHeight: 46, marginBottom: 4 },
  filterPillsRow: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  filterPill: { paddingHorizontal: 13, paddingVertical: 7, borderWidth: 1 },
  filterPillText: { fontSize: 13, fontWeight: '600' },
  controlsRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1 },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  controlChip: { height: 38, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1 },
  controlChipText: { fontSize: 12.5, fontWeight: '600' },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 8 },
  cardsGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  boardCard: { borderRadius: 16, overflow: 'hidden' },
  cardPreview: { aspectRatio: 16 / 10, borderBottomWidth: StyleSheet.hairlineWidth, padding: 12, justifyContent: 'space-between' },
  previewDotsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewBottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  selectCheck: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  miniCard: { width: 34, height: 28, borderRadius: 6, borderWidth: 1 },
  miniCardAlt: { width: 40, height: 24, borderRadius: 8, borderWidth: 1 },
  miniPill: { width: 24, height: 24, borderRadius: 12, borderWidth: 1 },
  previewBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  previewBadgeText: { fontSize: 11, fontWeight: '600' },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  cardTextCol: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700', letterSpacing: -0.2 },
  cardSubtitle: { fontSize: 11.5, marginTop: 2 },
  cardActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  cardActionBtn: { width: 28, height: 28 },
  listWrap: { gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1 },
  listThumb: { width: 56, height: 36, borderRadius: 8, borderWidth: 1 },
  templatesWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  templateCard: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  templateBanner: { height: 76, padding: 12, justifyContent: 'space-between' },
  templateDot: { width: 24, height: 24, borderRadius: 8 },
  templateLine: { width: '62%', height: 6, borderRadius: 3 },
  templateMeta: { padding: 12, gap: 4 },
  templateName: { fontSize: 14.5, fontWeight: '700' },
  templateSub: { fontSize: 12, lineHeight: 16 },
  emptyCard: { borderRadius: 20, borderWidth: 1, padding: 28, alignItems: 'center', gap: 8, marginTop: 18 },
  emptyTitle: { fontSize: 17, fontWeight: '700' },
  emptySub: { fontSize: 13.5, textAlign: 'center', lineHeight: 19 },
  emptyActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  batchAnchor: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 24 },
  batchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  batchCount: { fontSize: 13, fontWeight: '700', paddingHorizontal: 4 },
  batchBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14 },
  batchBtnText: { fontSize: 12.5, fontWeight: '700' },
});
