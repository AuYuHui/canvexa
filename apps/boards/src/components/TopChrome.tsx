import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  DEFAULT_BOARD_GUIDE_SETTINGS,
  type BoardBackgroundPreset, type BoardGridVariant, type BoardMeta,
} from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import {
  BackIcon, ChevronIcon, MarqueeIcon, MiniMapIcon, MoreDotsIcon, RedoIcon, SearchIcon, ShareIcon, UndoIcon,
} from './ui/icons';
import { CANVAS_PRESET_LIST, glassPillStyle, type BoardsTheme } from './ui/theme';

export interface TopChromeProps {
  readonly board: BoardMeta;
  readonly theme: BoardsTheme;
  readonly compact: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly marqueeActive: boolean;
  readonly miniMapVisible: boolean;
  readonly searchActive?: boolean;
  readonly saveIndicator: string;
  readonly onBack: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onToggleMarquee: () => void;
  readonly onToggleMiniMap: () => void;
  readonly onToggleSearch?: () => void;
  readonly onOpenExport: () => void;
  readonly onRename: (title: string) => void;
  readonly onChangeBackground: (preset: BoardBackgroundPreset) => void;
  readonly onChangeGrid: (variant: BoardGridVariant) => void;
  readonly onToggleSnap: (enabled: boolean) => void;
  readonly onUpdateGuideSettings?: (patch: {
    readonly snapToGrid?: boolean;
    readonly centerGuides?: boolean;
    readonly edgeGuides?: boolean;
    readonly spacingGuides?: boolean;
    readonly relativeSizeGuides?: boolean;
    readonly hapticFeedback?: boolean;
  }) => void;
  readonly onSelectAll: () => void;
  readonly onCopySelection: () => void;
  readonly onPasteClipboard: () => void;
  readonly onDuplicateBoard: () => void;
}

const GRID_OPTIONS: readonly { readonly id: BoardGridVariant; readonly label: string }[] = Object.freeze([
  { id: 'dots', label: 'Dots' },
  { id: 'lines', label: 'Lines' },
  { id: 'none', label: 'None' },
]);

export function TopChrome({
  board,
  theme,
  compact,
  canUndo,
  canRedo,
  marqueeActive,
  miniMapVisible,
  searchActive = false,
  saveIndicator,
  onBack,
  onUndo,
  onRedo,
  onToggleMarquee,
  onToggleMiniMap,
  onToggleSearch,
  onOpenExport,
  onRename,
  onChangeBackground,
  onChangeGrid,
  onToggleSnap,
  onUpdateGuideSettings,
  onSelectAll,
  onCopySelection,
  onPasteClipboard,
  onDuplicateBoard,
}: TopChromeProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState(board.title);

  const openSettings = () => {
    setTitleDraft(board.title);
    setSettingsOpen(true);
  };

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== board.title) {
      onRename(trimmed);
    } else {
      setTitleDraft(board.title);
    }
  };

  return (
    <>
      <View pointerEvents="box-none" style={styles.bar}>
        <View style={[glassPillStyle(theme), styles.leftPill]}>
          <AnimatedPillButton
            onPress={onBack}
            accessibilityLabel="Back to boards gallery"
            testID="board-back-button"
            style={styles.iconBtn}
          >
            <BackIcon size={17} color={theme.textPrimary} />
          </AnimatedPillButton>

          <View style={[styles.divider, { backgroundColor: theme.divider }]} />

          <AnimatedPillButton
            onPress={openSettings}
            accessibilityLabel="Board settings"
            testID="board-title-pill"
            style={styles.titleTrigger}
          >
            <View style={styles.titleBlock}>
              <Text
                style={[styles.titleText, { color: theme.textPrimary }]}
                numberOfLines={1}
              >
                {board.title}
              </Text>
              {!compact && saveIndicator ? (
                <Text style={[styles.saveText, { color: theme.textMuted }]} numberOfLines={1}>
                  {saveIndicator}
                </Text>
              ) : null}
            </View>
            <ChevronIcon direction="down" size={12} color={theme.textMuted} />
          </AnimatedPillButton>
        </View>

        <View style={[glassPillStyle(theme), styles.rightPill]}>
          <AnimatedPillButton
            disabled={!canUndo}
            onPress={onUndo}
            accessibilityLabel="Undo"
            testID="board-undo"
            style={styles.iconBtn}
          >
            <UndoIcon size={17} color={theme.textPrimary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            disabled={!canRedo}
            onPress={onRedo}
            accessibilityLabel="Redo"
            testID="board-redo"
            style={styles.iconBtn}
          >
            <RedoIcon size={17} color={theme.textPrimary} />
          </AnimatedPillButton>

          <View style={[styles.divider, { backgroundColor: theme.divider }]} />

          {onToggleSearch ? (
            <AnimatedPillButton
              active={searchActive}
              theme={theme}
              onPress={onToggleSearch}
              accessibilityLabel="Find on board"
              testID="board-search-trigger"
              style={styles.iconBtn}
            >
              <SearchIcon size={16} color={searchActive ? theme.accent : theme.textPrimary} />
            </AnimatedPillButton>
          ) : null}

          <AnimatedPillButton
            active={marqueeActive}
            theme={theme}
            onPress={onToggleMarquee}
            accessibilityLabel="Multi-select marquee mode"
            testID="board-marquee-toggle"
            style={styles.iconBtn}
          >
            <MarqueeIcon size={17} color={marqueeActive ? theme.accent : theme.textPrimary} />
          </AnimatedPillButton>

          {!compact ? (
            <AnimatedPillButton
              active={miniMapVisible}
              theme={theme}
              onPress={onToggleMiniMap}
              accessibilityLabel="Toggle minimap"
              testID="board-minimap-toggle"
              style={styles.iconBtn}
            >
              <MiniMapIcon size={17} color={miniMapVisible ? theme.accent : theme.textPrimary} />
            </AnimatedPillButton>
          ) : null}

          <AnimatedPillButton
            onPress={onOpenExport}
            accessibilityLabel="Export or share board"
            testID="board-export-trigger"
            style={styles.iconBtn}
          >
            <ShareIcon size={17} color={theme.textPrimary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setMoreOpen(true)}
            accessibilityLabel="More board actions"
            testID="board-more-trigger"
            style={styles.iconBtn}
          >
            <MoreDotsIcon size={17} color={theme.textPrimary} />
          </AnimatedPillButton>
        </View>
      </View>

      <AdaptiveSheet
        visible={settingsOpen}
        onClose={() => {
          commitTitle();
          setSettingsOpen(false);
        }}
        theme={theme}
        title="Board Settings"
        maxWidth={360}
        popoverAlign="left"
      >
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>BOARD NAME</Text>
          <TextInput
            value={titleDraft}
            onChangeText={setTitleDraft}
            onSubmitEditing={commitTitle}
            onBlur={commitTitle}
            returnKeyType="done"
            style={[
              styles.input,
              {
                color: theme.textPrimary,
                backgroundColor: theme.surfaceMuted,
                borderColor: theme.cardBorder,
              },
            ]}
            placeholder="Untitled Board"
            placeholderTextColor={theme.textMuted}
          />
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>CANVAS SURFACE</Text>
          <View style={styles.presetRow}>
            {CANVAS_PRESET_LIST.map((preset) => {
              const active = board.backgroundPreset === preset.id;
              return (
                <AnimatedPillButton
                  key={preset.id}
                  onPress={() => onChangeBackground(preset.id)}
                  style={[
                    styles.presetTile,
                    {
                      borderColor: active ? theme.accent : theme.cardBorder,
                      borderWidth: active ? 2 : 1,
                      backgroundColor: theme.surfaceMuted,
                    },
                  ]}
                >
                  <View style={[styles.presetSwatch, { backgroundColor: preset.swatch, borderColor: theme.cardBorder }]} />
                  <Text style={[styles.presetLabel, { color: active ? theme.accent : theme.textPrimary }]}>
                    {preset.label}
                  </Text>
                </AnimatedPillButton>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>GRID PATTERN</Text>
          <View style={styles.segmentRow}>
            {GRID_OPTIONS.map((opt) => {
              const active = board.gridVariant === opt.id;
              return (
                <AnimatedPillButton
                  key={opt.id}
                  active={active}
                  theme={theme}
                  onPress={() => onChangeGrid(opt.id)}
                  style={[
                    styles.segmentOption,
                    { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted },
                  ]}
                >
                  <Text style={[styles.segmentText, { color: active ? theme.accent : theme.textSecondary }]}>
                    {opt.label}
                  </Text>
                </AnimatedPillButton>
              );
            })}
          </View>
        </View>

        <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
          <View style={styles.switchCopy}>
            <Text style={[styles.switchTitle, { color: theme.textPrimary }]}>Smart Snap Guides</Text>
            <Text style={[styles.switchSubtitle, { color: theme.textMuted }]}>
              Align cards & shapes automatically while dragging
            </Text>
          </View>
          <Switch
            value={board.snapEnabled}
            onValueChange={onToggleSnap}
            trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
          />
        </View>

        {board.snapEnabled && onUpdateGuideSettings ? (
          <View style={styles.guideSubList}>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Snap to Grid</Text>
              <Switch
                value={board.snapToGrid ?? DEFAULT_BOARD_GUIDE_SETTINGS.snapToGrid}
                onValueChange={(snapToGrid) => onUpdateGuideSettings({ snapToGrid })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-snap-to-grid"
              />
            </View>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Center Guides</Text>
              <Switch
                value={board.centerGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.centerGuides}
                onValueChange={(centerGuides) => onUpdateGuideSettings({ centerGuides })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-center-guides"
              />
            </View>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Edge Guides</Text>
              <Switch
                value={board.edgeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.edgeGuides}
                onValueChange={(edgeGuides) => onUpdateGuideSettings({ edgeGuides })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-edge-guides"
              />
            </View>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Spacing Guides</Text>
              <Switch
                value={board.spacingGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.spacingGuides}
                onValueChange={(spacingGuides) => onUpdateGuideSettings({ spacingGuides })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-spacing-guides"
              />
            </View>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Relative Size Guides</Text>
              <Switch
                value={board.relativeSizeGuides ?? DEFAULT_BOARD_GUIDE_SETTINGS.relativeSizeGuides}
                onValueChange={(relativeSizeGuides) => onUpdateGuideSettings({ relativeSizeGuides })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-relative-size-guides"
              />
            </View>
            <View style={styles.guideRow}>
              <Text style={[styles.guideLabel, { color: theme.textSecondary }]}>Haptic Feedback</Text>
              <Switch
                value={board.hapticFeedback ?? DEFAULT_BOARD_GUIDE_SETTINGS.hapticFeedback}
                onValueChange={(hapticFeedback) => onUpdateGuideSettings({ hapticFeedback })}
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
                testID="settings-haptic-feedback"
              />
            </View>
          </View>
        ) : null}
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        theme={theme}
        title="Board Actions"
        maxWidth={300}
        popoverAlign="right"
      >
        <View style={styles.moreList}>
          {compact ? (
            <Pressable
              onPress={() => {
                onToggleMiniMap();
                setMoreOpen(false);
              }}
              style={[styles.moreRow, { borderBottomColor: theme.divider }]}
            >
              <Text style={[styles.moreLabel, { color: theme.textPrimary }]}>
                {miniMapVisible ? 'Hide MiniMap' : 'Show MiniMap'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => {
              onSelectAll();
              setMoreOpen(false);
            }}
            style={[styles.moreRow, { borderBottomColor: theme.divider }]}
          >
            <Text style={[styles.moreLabel, { color: theme.textPrimary }]}>Select All Elements</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              onCopySelection();
              setMoreOpen(false);
            }}
            style={[styles.moreRow, { borderBottomColor: theme.divider }]}
          >
            <Text style={[styles.moreLabel, { color: theme.textPrimary }]}>Copy Selection</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              onPasteClipboard();
              setMoreOpen(false);
            }}
            style={[styles.moreRow, { borderBottomColor: theme.divider }]}
          >
            <Text style={[styles.moreLabel, { color: theme.textPrimary }]}>Paste from Clipboard</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              onDuplicateBoard();
              setMoreOpen(false);
            }}
            style={[styles.moreRow, { borderBottomColor: theme.divider }]}
          >
            <Text style={[styles.moreLabel, { color: theme.textPrimary }]}>Duplicate Board</Text>
          </Pressable>

          <View style={styles.metaFooter}>
            <Text style={[styles.metaFooterText, { color: theme.textMuted }]}>
              {board.elementCount} items · {board.scenes.length} scenes · {saveIndicator || 'Saved locally'}
            </Text>
          </View>
        </View>
      </AdaptiveSheet>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  leftPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 5,
    maxWidth: '52%',
    flexShrink: 1,
  },
  rightPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 5,
    gap: 2,
  },
  iconBtn: {
    width: 34,
    height: 34,
  },
  divider: {
    width: 1,
    height: 20,
    marginHorizontal: 3,
  },
  titleTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    height: 34,
    flexShrink: 1,
  },
  titleBlock: {
    flexShrink: 1,
  },
  titleText: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  saveText: {
    fontSize: 10.5,
    marginTop: -1,
  },
  section: {
    marginBottom: 16,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '600',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  switchCopy: {
    flex: 1,
    paddingRight: 10,
  },
  guideSubList: {
    marginTop: 8,
    gap: 6,
  },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  guideLabel: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  presetTile: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    gap: 6,
  },
  presetSwatch: {
    width: 28,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
  },
  presetLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentOption: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  switchSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  moreList: {
    gap: 2,
  },
  moreRow: {
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  moreLabel: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  metaFooter: {
    paddingTop: 12,
  },
  metaFooterText: {
    fontSize: 12,
  },
});
