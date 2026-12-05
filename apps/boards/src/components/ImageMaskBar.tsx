import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  buildShapeContour, PHOTO_MASK_SHAPES,
  type PhotoMaskShapeKind,
} from '../elements';
import { ShapeContourIcon } from './ShapeContourIcon';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon } from './ui/icons';
import { glassPanelStyle, glassPillStyle, type BoardsTheme } from './ui/theme';

export interface ImageMaskBarProps {
  readonly theme: BoardsTheme;
  readonly currentMask: PhotoMaskShapeKind;
  readonly zoomPercent: number;
  readonly onSelectMask: (maskKind: PhotoMaskShapeKind) => void;
  readonly onResetMask: () => void;
  readonly onZoomStep: (direction: 'in' | 'out') => void;
  readonly onDone: () => void;
}

/**
 * Apple Freeform bottom floating crop & shape-mask pill rendered while `cropElementId` is active:
 * `[Mask Shape ▾ | Reset Mask | − Zoom + | Done]`
 */
export function ImageMaskBar({
  theme,
  currentMask,
  zoomPercent,
  onSelectMask,
  onResetMask,
  onZoomStep,
  onDone,
}: ImageMaskBarProps) {
  const [trayOpen, setTrayOpen] = useState(false);
  const currentOption = PHOTO_MASK_SHAPES.find((opt) => opt.kind === currentMask) ?? PHOTO_MASK_SHAPES[0];

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      {trayOpen ? (
        <View style={[glassPanelStyle(theme, 18), styles.tray]} testID="image-mask-tray">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.trayRow}>
            {PHOTO_MASK_SHAPES.map((opt) => {
              const active = opt.kind === currentMask;
              return (
                <AnimatedPillButton
                  key={opt.kind}
                  active={active}
                  theme={theme}
                  onPress={() => {
                    onSelectMask(opt.kind);
                    setTrayOpen(false);
                  }}
                  accessibilityLabel={`Mask with ${opt.label}`}
                  testID={`mask-shape-option-${opt.kind}`}
                  style={[
                    styles.trayChip,
                    {
                      backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                      borderColor: active ? theme.accent : theme.cardBorder,
                    },
                  ]}
                >
                  <ShapeContourIcon
                    contours={[buildShapeContour(opt.kind === 'none' ? 'rect' : opt.kind, 100, 100)]}
                    size={16}
                    color={active ? theme.accent : theme.textPrimary}
                  />
                  <Text style={[styles.trayLabel, { color: active ? theme.accent : theme.textSecondary }]}>{opt.label}</Text>
                </AnimatedPillButton>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View style={[glassPillStyle(theme), styles.pill]} testID="image-mask-pill">
        <AnimatedPillButton
          active={trayOpen}
          theme={theme}
          onPress={() => setTrayOpen((v) => !v)}
          testID="image-mask-shape-trigger"
          style={[styles.chipBtn, { backgroundColor: trayOpen ? theme.accentSoft : 'transparent' }]}
        >
          <Text style={[styles.chipLabel, { color: trayOpen ? theme.accent : theme.textPrimary }]}>
            {currentMask === 'none' ? 'Mask Shape' : currentOption.label}
          </Text>
          <ChevronIcon direction={trayOpen ? 'up' : 'down'} size={10} color={theme.textSecondary} />
        </AnimatedPillButton>

        <View style={[styles.sep, { backgroundColor: theme.divider }]} />

        <AnimatedPillButton
          onPress={onResetMask}
          testID="image-mask-reset"
          style={styles.chipBtn}
        >
          <Text style={[styles.chipLabel, { color: theme.textSecondary }]}>Reset Mask</Text>
        </AnimatedPillButton>

        <View style={[styles.sep, { backgroundColor: theme.divider }]} />

        <View style={styles.zoomGroup}>
          <AnimatedPillButton
            onPress={() => onZoomStep('out')}
            accessibilityLabel="Zoom photo out inside mask"
            testID="image-mask-zoom-out"
            style={styles.zoomBtn}
          >
            <Text style={[styles.zoomGlyph, { color: theme.textPrimary }]}>−</Text>
          </AnimatedPillButton>
          <Text style={[styles.zoomValue, { color: theme.textSecondary }]}>{zoomPercent}%</Text>
          <AnimatedPillButton
            onPress={() => onZoomStep('in')}
            accessibilityLabel="Zoom photo in inside mask"
            testID="image-mask-zoom-in"
            style={styles.zoomBtn}
          >
            <Text style={[styles.zoomGlyph, { color: theme.textPrimary }]}>+</Text>
          </AnimatedPillButton>
        </View>

        <AnimatedPillButton
          onPress={onDone}
          testID="done-cropping-pill"
          style={[styles.doneBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.doneText, { color: theme.textOnAccent }]}>Done</Text>
        </AnimatedPillButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: 8,
  },
  tray: {
    maxWidth: 420,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  trayRow: {
    flexDirection: 'row',
    gap: 6,
  },
  trayChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
  },
  trayLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 6,
    gap: 3,
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 16,
  },
  chipLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sep: {
    width: 1,
    height: 20,
    marginHorizontal: 2,
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  zoomBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  zoomGlyph: {
    fontSize: 16,
    fontWeight: '700',
  },
  zoomValue: {
    fontSize: 11.5,
    fontWeight: '600',
    minWidth: 34,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  doneBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    marginLeft: 4,
  },
  doneText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
