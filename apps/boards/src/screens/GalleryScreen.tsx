import { useMemo, useState } from 'react';
import {
  Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { CanvasEngine } from '@canvexa/core';
import { getStringAsync, setStringAsync } from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { boardsPlugin } from '../elements';
import {
  BOARD_TEMPLATES,
  type BoardMeta, type BoardRepository, type BoardTemplateId,
} from '../storage';
import { AdaptiveSheet, AnimatedPillButton, StarBounce, UndoToast } from '../components/ui/MotionPrimitives';
import {
  GridViewIcon, ListViewIcon, MoreDotsIcon, PlusIcon, SearchIcon, SidebarIcon, StarIcon,
} from '../components/ui/icons';
import { CANVAS_PRESETS, LIGHT_THEME, useBoardLayout } from '../components/ui/theme';

type GallerySection = 'all' | 'recent' | 'starred' | 'templates';
type SortMode = 'recent' | 'name';
type ViewMode = 'grid' | 'list';

const SECTIONS: readonly { readonly id: GallerySection; readonly label: string }[] = Object.freeze([
  { id: 'all', label: 'All Boards' },
  { id: 'recent', label: 'Recent' },
  { id: 'starred', label: 'Starred' },
  { id: 'templates', label: 'Templates' },
]);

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
  const theme = LIGHT_THEME;

  const [section, setSection] = useState<GallerySection>('all');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [templateSheetOpen, setTemplateSheetOpen] = useState(false);
  const [menuBoard, setMenuBoard] = useState<BoardMeta | null>(null);
  const [renameTarget, setRenameTarget] = useState<BoardMeta | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  const filteredBoards = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = boards.filter((board) => {
      if (section === 'starred' && !board.starred) return false;
      if (q && !board.title.toLowerCase().includes(q)) return false;
      return true;
    });
    const sorted = [...list].sort((a, b) => (
      sortMode === 'name'
        ? a.title.localeCompare(b.title)
        : b.updatedAt - a.updatedAt
    ));
    return section === 'recent' ? sorted.slice(0, 8) : sorted;
  }, [boards, query, section, sortMode]);

  const handleCreateBoard = async (templateId: BoardTemplateId = 'blank') => {
    const template = BOARD_TEMPLATES.find((t) => t.id === templateId);
    const title = templateId === 'blank' ? 'Untitled Board' : `${template?.name ?? 'New'} Board`;
    const created = await repository.createBoard({ title, templateId });
    await onBoardsChanged();
    setTemplateSheetOpen(false);
    onOpenBoard(created);
  };

  const handleToggleStar = async (board: BoardMeta) => {
    await repository.updateBoardMeta(board.id, { starred: !board.starred });
    await onBoardsChanged();
  };

  const handleCommitRename = async () => {
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== renameTarget.title) {
      await repository.updateBoardMeta(renameTarget.id, { title: trimmed });
      await onBoardsChanged();
      showToast(`Renamed to "${trimmed}"`);
    }
    setRenameTarget(null);
  };

  const handleDuplicate = async (board: BoardMeta) => {
    const copy = await repository.duplicateBoard(board.id);
    await onBoardsChanged();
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
      const raw = await getStringAsync();
      if (!raw.trim()) {
        showToast('Copy a .tboard JSON package first');
        return;
      }
      const imported = await repository.importTboardPackage(raw);
      await onBoardsChanged();
      showToast(`Imported "${imported.title}"`);
      onOpenBoard(imported);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Invalid .tboard package');
    }
  };

  const confirmDelete = (board: BoardMeta) => {
    setMenuBoard(null);
    Alert.alert(
      'Delete Board?',
      `"${board.title}" will be permanently removed from this device.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void repository.deleteBoard(board.id).then(async () => {
              await onBoardsChanged();
              showToast(`Deleted "${board.title}"`);
            });
          },
        },
      ],
    );
  };

  const showSidebar = layout.isRegular && sidebarOpen;
  const cardGap = 14;
  const contentWidth = layout.width - (showSidebar ? layout.sidebarWidth : 0) - 32;
  const cardWidth = Math.max(150, Math.floor((contentWidth - cardGap * (layout.galleryColumns - 1)) / layout.galleryColumns));

  const renderBoardPreview = (board: BoardMeta) => {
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
        <View style={[styles.previewBadge, { backgroundColor: preset.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.88)' }]}>
          <Text style={[styles.previewBadgeText, { color: preset.isDark ? '#E2E8F0' : '#334155' }]}>
            {board.elementCount} {board.elementCount === 1 ? 'item' : 'items'}
          </Text>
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
          <View style={[styles.sidebar, { width: layout.sidebarWidth, backgroundColor: theme.sidebarBg, borderRightColor: theme.divider }]}>
            <View style={styles.brandRow}>
              <View style={[styles.brandMark, { backgroundColor: theme.accent }]}>
                <Text style={styles.brandMarkText}>C</Text>
              </View>
              <View>
                <Text style={[styles.brandName, { color: theme.textPrimary }]}>Canvexa Boards</Text>
                <Text style={[styles.brandTag, { color: theme.textMuted }]}>Infinite Canvas</Text>
              </View>
            </View>

            <View style={styles.sidebarNav}>
              {SECTIONS.map((item) => {
                const active = section === item.id;
                const count = item.id === 'all'
                  ? boards.length
                  : item.id === 'starred'
                    ? boards.filter((b) => b.starred).length
                    : item.id === 'templates'
                      ? BOARD_TEMPLATES.length
                      : Math.min(8, boards.length);
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => setSection(item.id)}
                    style={[
                      styles.sidebarItem,
                      active ? { backgroundColor: theme.accentSoft } : null,
                    ]}
                  >
                    <Text style={[styles.sidebarLabel, { color: active ? theme.accent : theme.textPrimary }]}>
                      {item.label}
                    </Text>
                    <Text style={[styles.sidebarCount, { color: active ? theme.accent : theme.textMuted }]}>
                      {count}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.sidebarFooter, { borderTopColor: theme.divider }]}>
              <AnimatedPillButton
                onPress={() => { void handleImportTboard(); }}
                style={[styles.sidebarImportBtn, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
              >
                <Text style={[styles.sidebarImportText, { color: theme.textSecondary }]}>Import .tboard</Text>
              </AnimatedPillButton>
            </View>
          </View>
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
              <Text style={[layout.isCompact ? styles.largeTitle : styles.regularTitle, { color: theme.textPrimary }]}>
                {layout.isCompact ? 'Boards' : SECTIONS.find((s) => s.id === section)?.label ?? 'All Boards'}
              </Text>
            </View>

            <View style={styles.headerRight}>
              <AnimatedPillButton
                onPress={() => setTemplateSheetOpen(true)}
                style={[styles.secondaryBtn, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>Templates</Text>
              </AnimatedPillButton>

              <AnimatedPillButton
                onPress={() => { void handleCreateBoard('blank'); }}
                testID="gallery-new-board"
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              >
                <PlusIcon size={15} color={theme.textOnAccent} />
                <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>New Board</Text>
              </AnimatedPillButton>
            </View>
          </View>

          {layout.isCompact ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterPillsRow}
              style={styles.filterPillsScroll}
            >
              {SECTIONS.map((item) => {
                const active = section === item.id;
                return (
                  <AnimatedPillButton
                    key={item.id}
                    active={active}
                    theme={theme}
                    onPress={() => setSection(item.id)}
                    style={[
                      styles.filterPill,
                      { backgroundColor: active ? theme.accent : theme.cardBg, borderColor: active ? theme.accent : theme.cardBorder },
                    ]}
                  >
                    <Text style={[styles.filterPillText, { color: active ? theme.textOnAccent : theme.textSecondary }]}>
                      {item.label}
                    </Text>
                  </AnimatedPillButton>
                );
              })}
            </ScrollView>
          ) : null}

          {section !== 'templates' ? (
            <View style={styles.controlsRow}>
              <View style={[styles.searchBox, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
                <SearchIcon size={15} color={theme.textMuted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search boards..."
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
                {viewMode === 'grid' ? (
                  <ListViewIcon size={16} color={theme.textPrimary} />
                ) : (
                  <GridViewIcon size={16} color={theme.textPrimary} />
                )}
              </AnimatedPillButton>
            </View>
          ) : null}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 28 }]}
            showsVerticalScrollIndicator={false}
          >
            {section === 'templates' ? (
              renderTemplatesGrid()
            ) : filteredBoards.length === 0 ? (
              <View style={[styles.emptyCard, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
                <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                  {query ? 'No matching boards' : section === 'starred' ? 'No starred boards yet' : 'Create your first board'}
                </Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Start with an infinite blank canvas or jump straight into a template.
                </Text>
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
              </View>
            ) : viewMode === 'grid' ? (
              <View style={[styles.cardsGrid, { gap: cardGap }]}>
                {filteredBoards.map((board) => (
                  <Pressable
                    key={board.id}
                    onPress={() => onOpenBoard(board)}
                    style={[
                      styles.boardCard,
                      { width: cardWidth, backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                    ]}
                    testID={`board-card-${board.id}`}
                  >
                    {renderBoardPreview(board)}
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

                      <View style={styles.cardActions}>
                        <AnimatedPillButton
                          onPress={() => { void handleToggleStar(board); }}
                          accessibilityLabel={board.starred ? 'Unstar board' : 'Star board'}
                          style={styles.cardActionBtn}
                        >
                          <StarBounce starred={board.starred}>
                            <StarIcon
                              size={16}
                              color={board.starred ? theme.star : theme.textMuted}
                              filled={board.starred}
                            />
                          </StarBounce>
                        </AnimatedPillButton>

                        <AnimatedPillButton
                          onPress={() => setMenuBoard(board)}
                          accessibilityLabel={`More options for ${board.title}`}
                          style={styles.cardActionBtn}
                        >
                          <MoreDotsIcon size={15} color={theme.textSecondary} />
                        </AnimatedPillButton>
                      </View>
                    </View>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={styles.listWrap}>
                {filteredBoards.map((board) => {
                  const preset = CANVAS_PRESETS[board.backgroundPreset];
                  return (
                    <Pressable
                      key={board.id}
                      onPress={() => onOpenBoard(board)}
                      style={[styles.listRow, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
                    >
                      <View style={[styles.listThumb, { backgroundColor: preset.canvasBg, borderColor: theme.cardBorder }]} />
                      <View style={styles.cardTextCol}>
                        <Text style={[styles.cardTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                          {board.title}
                        </Text>
                        <Text style={[styles.cardSubtitle, { color: theme.textMuted }]}>
                          {formatRelativeTime(board.updatedAt)} · {board.elementCount} items
                        </Text>
                      </View>
                      <AnimatedPillButton onPress={() => { void handleToggleStar(board); }} style={styles.cardActionBtn}>
                        <StarBounce starred={board.starred}>
                          <StarIcon size={16} color={board.starred ? theme.star : theme.textMuted} filled={board.starred} />
                        </StarBounce>
                      </AnimatedPillButton>
                      <AnimatedPillButton onPress={() => setMenuBoard(board)} style={styles.cardActionBtn}>
                        <MoreDotsIcon size={16} color={theme.textSecondary} />
                      </AnimatedPillButton>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </View>
      </View>

      <AdaptiveSheet
        visible={templateSheetOpen}
        onClose={() => setTemplateSheetOpen(false)}
        theme={theme}
        title="Start from Template"
        maxWidth={480}
      >
        {renderTemplatesGrid()}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={menuBoard !== null}
        onClose={() => setMenuBoard(null)}
        theme={theme}
        title={menuBoard?.title ?? 'Board'}
        maxWidth={320}
      >
        {menuBoard ? (
          <View style={styles.menuList}>
            <Pressable
              onPress={() => {
                const target = menuBoard;
                setMenuBoard(null);
                setRenameTarget(target);
                setRenameValue(target.title);
              }}
              style={[styles.menuItem, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Rename Board</Text>
            </Pressable>
            <Pressable
              onPress={() => { void handleDuplicate(menuBoard); }}
              style={[styles.menuItem, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Duplicate</Text>
            </Pressable>
            <Pressable
              onPress={() => { void handleExportTboard(menuBoard); }}
              style={[styles.menuItem, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Export .tboard</Text>
            </Pressable>
            <Pressable
              onPress={() => confirmDelete(menuBoard)}
              style={styles.menuItem}
            >
              <Text style={[styles.menuItemText, { color: theme.danger }]}>Delete Board</Text>
            </Pressable>
          </View>
        ) : null}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        theme={theme}
        title="Rename Board"
        maxWidth={360}
      >
        <View style={styles.renameBody}>
          <TextInput
            autoFocus
            value={renameValue}
            onChangeText={setRenameValue}
            onSubmitEditing={() => { void handleCommitRename(); }}
            style={[styles.renameInput, { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
            placeholder="Board name"
            placeholderTextColor={theme.textMuted}
          />
          <AnimatedPillButton
            onPress={() => { void handleCommitRename(); }}
            style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: 'flex-end' }]}
          >
            <Text style={[styles.primaryBtnText, { color: theme.textOnAccent }]}>Save Name</Text>
          </AnimatedPillButton>
        </View>
      </AdaptiveSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  shell: {
    flex: 1,
    flexDirection: 'row',
  },
  sidebar: {
    borderRightWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 18,
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 6,
    marginBottom: 20,
  },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  brandName: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  brandTag: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  sidebarNav: {
    flex: 1,
    gap: 4,
  },
  sidebarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  sidebarLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  sidebarCount: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  sidebarFooter: {
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sidebarImportBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
  },
  sidebarImportText: {
    fontSize: 13,
    fontWeight: '600',
  },
  main: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  largeTitle: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  regularTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderWidth: 1,
  },
  filterPillsScroll: {
    maxHeight: 46,
    marginBottom: 4,
  },
  filterPillsRow: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
  },
  filterPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  controlChip: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  controlChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  cardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  boardCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardPreview: {
    aspectRatio: 16 / 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    padding: 12,
    justifyContent: 'space-between',
  },
  previewDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniCard: {
    width: 34,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
  },
  miniCardAlt: {
    width: 40,
    height: 24,
    borderRadius: 8,
    borderWidth: 1,
  },
  miniPill: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
  },
  previewBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  previewBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  cardTextCol: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  cardSubtitle: {
    fontSize: 11.5,
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  cardActionBtn: {
    width: 28,
    height: 28,
  },
  listWrap: {
    gap: 8,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  listThumb: {
    width: 56,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
  },
  templatesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  templateCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  templateBanner: {
    height: 76,
    padding: 12,
    justifyContent: 'space-between',
  },
  templateDot: {
    width: 24,
    height: 24,
    borderRadius: 8,
  },
  templateLine: {
    width: '62%',
    height: 6,
    borderRadius: 3,
  },
  templateMeta: {
    padding: 12,
    gap: 4,
  },
  templateName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  templateSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 8,
    marginTop: 18,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  menuList: {
    gap: 2,
  },
  menuItem: {
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: '600',
  },
  renameBody: {
    gap: 12,
  },
  renameInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '600',
  },
});
