import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { BoardScene } from '../storage';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon, DuplicateIcon, PlusIcon, ScenesIcon, StarIcon, TrashIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

const ZOOM_PRESETS: readonly number[] = Object.freeze([10, 25, 50, 75, 100, 125, 150, 200, 300, 400]);

export interface ScenesNavigatorProps {
  readonly theme: BoardsTheme;
  readonly scenes: readonly BoardScene[];
  readonly zoomPercent: number;
  readonly hasSelection: boolean;
  readonly presentingIndex: number | null;
  readonly onAddScene: () => void;
  readonly onSelectScene: (scene: BoardScene, index: number) => void;
  readonly onUpdateSceneView?: (sceneId: string) => void;
  readonly onRenameScene: (sceneId: string, name: string) => void;
  readonly onDuplicateScene?: (sceneId: string) => void;
  readonly onReorderScene: (sceneId: string, direction: 'up' | 'down') => void;
  readonly onDeleteScene: (sceneId: string) => void;
  readonly onStartPresentation: (index: number) => void;
  readonly onStopPresentation: () => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onZoomReset: () => void;
  readonly onSetZoom?: (zoom: number) => void;
  readonly onFitAll: () => void;
  readonly onFitSelection: () => void;
}

export function ScenesNavigator({
  theme,
  scenes,
  zoomPercent,
  hasSelection,
  presentingIndex,
  onAddScene,
  onSelectScene,
  onUpdateSceneView,
  onRenameScene,
  onDuplicateScene,
  onReorderScene,
  onDeleteScene,
  onStartPresentation,
  onStopPresentation,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onSetZoom,
  onFitAll,
  onFitSelection,
}: ScenesNavigatorProps) {
  const [scenesOpen, setScenesOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const commitRename = () => {
    if (editingId && draftName.trim()) {
      onRenameScene(editingId, draftName.trim());
    }
    setEditingId(null);
    setDraftName('');
  };

  const clampedIndex = scenes.length > 0 ? Math.min(activeSceneIndex, scenes.length - 1) : 0;

  const stepScene = (delta: -1 | 1) => {
    if (scenes.length === 0) return;
    const nextIndex = (clampedIndex + delta + scenes.length) % scenes.length;
    const target = scenes[nextIndex];
    if (!target) return;
    setActiveSceneIndex(nextIndex);
    onSelectScene(target, nextIndex);
  };

  const isPresenting = presentingIndex !== null && scenes.length > 0;
  const activeScene = isPresenting ? scenes[presentingIndex] : null;
  const pillThumbUri = scenes[clampedIndex]?.thumbnailUri
    ?? scenes.find((s) => Boolean(s.thumbnailUri))?.thumbnailUri;

  return (
    <>
      {isPresenting && activeScene ? (
        <View style={[glassPillStyle(theme), styles.pill, styles.presentPill]} testID="presentation-pill">
          <AnimatedPillButton
            disabled={presentingIndex <= 0}
            onPress={() => {
              const prev = Math.max(0, presentingIndex - 1);
              setActiveSceneIndex(prev);
              onStartPresentation(prev);
            }}
            accessibilityLabel="Previous scene"
            testID="present-prev"
            style={styles.iconBtn}
          >
            <ChevronIcon direction="left" size={14} color={theme.textPrimary} />
          </AnimatedPillButton>

          <Text style={[styles.presentTitle, { color: theme.textPrimary }]} numberOfLines={1}>
            {presentingIndex + 1} / {scenes.length} · {activeScene.name}
          </Text>

          <AnimatedPillButton
            disabled={presentingIndex >= scenes.length - 1}
            onPress={() => {
              const next = Math.min(scenes.length - 1, presentingIndex + 1);
              setActiveSceneIndex(next);
              onStartPresentation(next);
            }}
            accessibilityLabel="Next scene"
            testID="present-next"
            style={styles.iconBtn}
          >
            <ChevronIcon direction="right" size={14} color={theme.textPrimary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={onStopPresentation}
            testID="present-exit"
            style={[styles.exitBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.exitLabel, { color: theme.textPrimary }]}>Exit</Text>
          </AnimatedPillButton>
        </View>
      ) : (
        <View style={[glassPillStyle(theme), styles.pill]}>
          <AnimatedPillButton
            onPress={onZoomOut}
            accessibilityLabel="Zoom out"
            testID="zoom-out-button"
            style={styles.zoomStepBtn}
          >
            <Text style={[styles.zoomStepGlyph, { color: theme.textPrimary }]}>−</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setZoomOpen(true)}
            accessibilityLabel="Zoom options"
            testID="zoom-menu-trigger"
            style={styles.zoomBtn}
          >
            <Text style={[styles.zoomText, { color: theme.textPrimary }]}>{zoomPercent}%</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={onZoomIn}
            accessibilityLabel="Zoom in"
            testID="zoom-in-button"
            style={styles.zoomStepBtn}
          >
            <Text style={[styles.zoomStepGlyph, { color: theme.textPrimary }]}>+</Text>
          </AnimatedPillButton>

          <View style={[styles.divider, { backgroundColor: theme.divider }]} />

          {scenes.length > 0 ? (
            <>
              <AnimatedPillButton
                onPress={() => stepScene(-1)}
                accessibilityLabel="Previous scene"
                testID="scene-prev-button"
                style={styles.sceneStepBtn}
              >
                <ChevronIcon direction="left" size={13} color={theme.textPrimary} />
              </AnimatedPillButton>

              <AnimatedPillButton
                onPress={() => setScenesOpen(true)}
                accessibilityLabel="Open scenes list"
                testID="scenes-trigger"
                style={styles.segmentBtn}
              >
                {pillThumbUri ? (
                  <Image
                    source={{ uri: pillThumbUri }}
                    resizeMode="cover"
                    style={[styles.pillMiniThumb, { borderColor: theme.cardBorder }]}
                    testID="scene-pill-thumb"
                  />
                ) : (
                  <ScenesIcon size={15} color={theme.textPrimary} />
                )}
                <View style={[styles.badge, { backgroundColor: theme.accentSoft }]}>
                  <Text style={[styles.badgeText, { color: theme.accent }]}>{scenes.length}</Text>
                </View>
              </AnimatedPillButton>

              <AnimatedPillButton
                onPress={() => stepScene(1)}
                accessibilityLabel="Next scene"
                testID="scene-next-button"
                style={styles.sceneStepBtn}
              >
                <ChevronIcon direction="right" size={13} color={theme.textPrimary} />
              </AnimatedPillButton>

              <View style={[styles.divider, { backgroundColor: theme.divider }]} />

              <AnimatedPillButton
                onPress={onAddScene}
                accessibilityLabel="Bookmark current view as scene"
                testID="scene-quick-add"
                style={styles.starBtn}
              >
                <StarIcon size={15} color={theme.accent} filled />
              </AnimatedPillButton>
            </>
          ) : (
            <AnimatedPillButton
              onPress={() => setScenesOpen(true)}
              accessibilityLabel="Open scenes"
              testID="scenes-trigger"
              style={styles.starBtn}
            >
              <StarIcon size={15} color={theme.textPrimary} filled={false} />
            </AnimatedPillButton>
          )}
        </View>
      )}

      <AdaptiveSheet
        visible={zoomOpen}
        onClose={() => setZoomOpen(false)}
        theme={theme}
        title="Zoom"
        maxWidth={290}
        popoverAlign="left"
      >
        <View style={styles.menuList}>
          <View style={styles.zoomStepperRow}>
            <AnimatedPillButton
              onPress={onZoomOut}
              style={[styles.stepperBtn, { backgroundColor: theme.surfaceMuted }]}
              accessibilityLabel="Zoom out"
            >
              <Text style={[styles.stepperText, { color: theme.textPrimary }]}>−</Text>
            </AnimatedPillButton>
            <Text style={[styles.zoomReadout, { color: theme.textPrimary }]}>{zoomPercent}%</Text>
            <AnimatedPillButton
              onPress={onZoomIn}
              style={[styles.stepperBtn, { backgroundColor: theme.surfaceMuted }]}
              accessibilityLabel="Zoom in"
            >
              <Text style={[styles.stepperText, { color: theme.textPrimary }]}>+</Text>
            </AnimatedPillButton>
          </View>

          <View style={styles.presetGrid}>
            {ZOOM_PRESETS.map((pct) => {
              const active = Math.abs(zoomPercent - pct) <= 2;
              return (
                <AnimatedPillButton
                  key={pct}
                  active={active}
                  theme={theme}
                  onPress={() => {
                    if (onSetZoom) {
                      onSetZoom(pct / 100);
                    } else if (pct === 100) {
                      onZoomReset();
                    }
                    setZoomOpen(false);
                  }}
                  style={[
                    styles.presetChip,
                    { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted },
                  ]}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      { color: active ? theme.accent : theme.textPrimary },
                    ]}
                  >
                    {pct}%
                  </Text>
                </AnimatedPillButton>
              );
            })}
          </View>

          <Pressable
            disabled={!hasSelection}
            onPress={() => {
              onFitSelection();
              setZoomOpen(false);
            }}
            style={[styles.menuRow, { borderTopColor: theme.divider, opacity: hasSelection ? 1 : 0.4 }]}
          >
            <Text style={[styles.menuRowLabel, { color: theme.textPrimary }]}>Fit Selection</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              onFitAll();
              setZoomOpen(false);
            }}
            style={[styles.menuRow, { borderTopColor: theme.divider }]}
          >
            <Text style={[styles.menuRowLabel, { color: theme.textPrimary }]}>Fit Content</Text>
          </Pressable>
        </View>
      </AdaptiveSheet>

      <AdaptiveSheet
        visible={scenesOpen}
        onClose={() => {
          commitRename();
          setScenesOpen(false);
        }}
        theme={theme}
        title="Scenes"
        maxWidth={360}
        popoverAlign="left"
      >
        <View style={styles.scenesActionsRow}>
          <AnimatedPillButton
            onPress={onAddScene}
            style={[styles.primaryAction, { backgroundColor: theme.accent }]}
          >
            <PlusIcon size={14} color={theme.textOnAccent} />
            <Text style={[styles.primaryActionText, { color: theme.textOnAccent }]}>Add Scene</Text>
          </AnimatedPillButton>

          {scenes.length > 0 ? (
            <AnimatedPillButton
              onPress={() => {
                setScenesOpen(false);
                setActiveSceneIndex(0);
                onStartPresentation(0);
              }}
              testID="scenes-present-button"
              style={[styles.secondaryAction, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.secondaryActionText, { color: theme.textPrimary }]}>Present</Text>
            </AnimatedPillButton>
          ) : null}
        </View>

        {scenes.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>No Scenes Yet</Text>
            <Text style={[styles.emptySubtitle, { color: theme.textMuted }]}>
              Save camera bookmarks to jump across large boards or present step-by-step.
            </Text>
          </View>
        ) : (
          <ScrollView style={styles.sceneScroll} showsVerticalScrollIndicator={false}>
            {scenes.map((scene, index) => {
              const isEditing = editingId === scene.id;
              const isCurrent = index === clampedIndex;
              return (
                <View
                  key={scene.id}
                  style={[
                    styles.sceneRow,
                    {
                      backgroundColor: isCurrent ? theme.accentSoft : theme.surfaceMuted,
                      borderColor: isCurrent ? theme.accentBorder : theme.cardBorder,
                    },
                  ]}
                >
                  {scene.thumbnailUri ? (
                    <Image
                      source={{ uri: scene.thumbnailUri }}
                      resizeMode="cover"
                      style={[styles.sceneThumb, { borderColor: theme.cardBorder }]}
                      testID={`scene-thumb-${index}`}
                    />
                  ) : (
                    <View style={[styles.sceneIndexBadge, { backgroundColor: theme.accentSoft }]}>
                      <Text style={[styles.sceneIndexText, { color: theme.accent }]}>{index + 1}</Text>
                    </View>
                  )}

                  {isEditing ? (
                    <TextInput
                      autoFocus
                      value={draftName}
                      onChangeText={setDraftName}
                      onSubmitEditing={commitRename}
                      onBlur={commitRename}
                      style={[styles.renameInput, { color: theme.textPrimary, borderColor: theme.accent }]}
                      placeholder="Scene name"
                      placeholderTextColor={theme.textMuted}
                    />
                  ) : (
                    <Pressable
                      style={styles.sceneMain}
                      onPress={() => {
                        setActiveSceneIndex(index);
                        onSelectScene(scene, index);
                        setScenesOpen(false);
                      }}
                      onLongPress={() => {
                        setEditingId(scene.id);
                        setDraftName(scene.name);
                      }}
                    >
                      <Text style={[styles.sceneName, { color: theme.textPrimary }]} numberOfLines={1}>
                        {scene.name}
                      </Text>
                      <Text style={[styles.sceneMeta, { color: theme.textMuted }]}>
                        {Math.round(scene.camera.zoom * 100)}% zoom
                      </Text>
                    </Pressable>
                  )}

                  <View style={styles.rowControls}>
                    {onUpdateSceneView ? (
                      <AnimatedPillButton
                        onPress={() => onUpdateSceneView(scene.id)}
                        accessibilityLabel={`Update view for ${scene.name}`}
                        testID={`scene-update-view-${index}`}
                        style={[styles.updateViewBtn, { backgroundColor: theme.accentSoft }]}
                      >
                        <Text style={[styles.smallBtnText, { color: theme.accent }]}>Set</Text>
                      </AnimatedPillButton>
                    ) : null}
                    <AnimatedPillButton
                      onPress={() => {
                        setEditingId(scene.id);
                        setDraftName(scene.name);
                      }}
                      accessibilityLabel={`Rename ${scene.name}`}
                      style={styles.smallIconBtn}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.textSecondary }]}>Aa</Text>
                    </AnimatedPillButton>
                    {onDuplicateScene ? (
                      <AnimatedPillButton
                        onPress={() => onDuplicateScene(scene.id)}
                        accessibilityLabel={`Duplicate ${scene.name}`}
                        testID={`scene-duplicate-${index}`}
                        style={styles.smallIconBtn}
                      >
                        <DuplicateIcon size={13} color={theme.textSecondary} />
                      </AnimatedPillButton>
                    ) : null}
                    <AnimatedPillButton
                      disabled={index === 0}
                      onPress={() => onReorderScene(scene.id, 'up')}
                      accessibilityLabel="Move scene up"
                      style={styles.smallIconBtn}
                    >
                      <ChevronIcon direction="up" size={12} color={theme.textSecondary} />
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      disabled={index === scenes.length - 1}
                      onPress={() => onReorderScene(scene.id, 'down')}
                      accessibilityLabel="Move scene down"
                      style={styles.smallIconBtn}
                    >
                      <ChevronIcon direction="down" size={12} color={theme.textSecondary} />
                    </AnimatedPillButton>
                    <AnimatedPillButton
                      onPress={() => onDeleteScene(scene.id)}
                      accessibilityLabel={`Delete ${scene.name}`}
                      style={styles.smallIconBtn}
                    >
                      <TrashIcon size={14} color={theme.danger} />
                    </AnimatedPillButton>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}
      </AdaptiveSheet>
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    paddingHorizontal: 5,
  },
  presentPill: {
    gap: 6,
    paddingHorizontal: 8,
    maxWidth: 280,
  },
  presentTitle: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  iconBtn: {
    width: 28,
    height: 28,
  },
  exitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  exitLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  segmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 7,
  },
  sceneStepBtn: {
    width: 24,
    height: 32,
  },
  starBtn: {
    width: 30,
    height: 32,
  },
  badge: {
    minWidth: 17,
    height: 17,
    borderRadius: 8.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  divider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  zoomStepBtn: {
    width: 26,
    height: 32,
  },
  zoomStepGlyph: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 18,
  },
  zoomBtn: {
    height: 32,
    paddingHorizontal: 5,
  },
  zoomText: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  menuList: {
    gap: 6,
  },
  zoomStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  stepperBtn: {
    width: 44,
    height: 34,
    borderRadius: 11,
  },
  stepperText: {
    fontSize: 18,
    fontWeight: '600',
  },
  zoomReadout: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 6,
  },
  presetChip: {
    width: '23%',
    paddingVertical: 8,
    borderRadius: 10,
  },
  presetChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  menuRow: {
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  menuRowLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  scenesActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  primaryAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  primaryActionText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryAction: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  secondaryActionText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  emptyBox: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  sceneScroll: {
    maxHeight: 320,
  },
  sceneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  sceneIndexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sceneThumb: {
    width: 48,
    height: 32,
    borderRadius: 6,
    borderWidth: 1,
  },
  pillMiniThumb: {
    width: 26,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
  },
  updateViewBtn: {
    height: 24,
    paddingHorizontal: 7,
    borderRadius: 8,
  },
  sceneIndexText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sceneMain: {
    flex: 1,
  },
  sceneName: {
    fontSize: 14,
    fontWeight: '600',
  },
  sceneMeta: {
    fontSize: 11.5,
    marginTop: 1,
  },
  renameInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 14,
  },
  rowControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  smallIconBtn: {
    width: 26,
    height: 26,
  },
  smallBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
