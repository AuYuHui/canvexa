import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SHAPE_PRESETS, type BoardShapeKind } from '../elements';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { ShapeGlyphIcon } from './ui/icons';
import type { BoardsTheme } from './ui/theme';

type ShapeCategory = 'all' | 'basic' | 'flow' | 'arrow' | 'callout';

const CATEGORIES: readonly { readonly id: ShapeCategory; readonly label: string }[] = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'basic', label: 'Basic' },
  { id: 'flow', label: 'Flowchart' },
  { id: 'arrow', label: 'Arrows' },
  { id: 'callout', label: 'Callout' },
]);

export interface ShapePickerSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onSelectShape: (kind: BoardShapeKind) => void;
  readonly theme: BoardsTheme;
}

export function ShapePickerSheet({ visible, onClose, onSelectShape, theme }: ShapePickerSheetProps) {
  const [category, setCategory] = useState<ShapeCategory>('all');

  const items = useMemo(
    () => (category === 'all' ? SHAPE_PRESETS : SHAPE_PRESETS.filter((preset) => preset.category === category)),
    [category],
  );

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title={`Insert Shape (${items.length})`} maxWidth={440}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll} contentContainerStyle={styles.categoryRow}>
        {CATEGORIES.map((item) => {
          const active = category === item.id;
          return (
            <AnimatedPillButton
              key={item.id}
              active={active}
              theme={theme}
              onPress={() => setCategory(item.id)}
              style={[
                styles.categoryChip,
                { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted },
              ]}
            >
              <Text
                style={[
                  styles.categoryLabel,
                  { color: active ? theme.accent : theme.textSecondary },
                ]}
              >
                {item.label}
              </Text>
            </AnimatedPillButton>
          );
        })}
      </ScrollView>

      <ScrollView showsVerticalScrollIndicator={false} style={styles.gridScroll} contentContainerStyle={styles.grid}>
        {items.map((preset) => (
          <AnimatedPillButton
            key={preset.kind}
            theme={theme}
            onPress={() => {
              onSelectShape(preset.kind);
              onClose();
            }}
            accessibilityLabel={`Add ${preset.label} shape`}
            style={[
              styles.tile,
              {
                backgroundColor: theme.surfaceMuted,
                borderColor: theme.cardBorder,
              },
            ]}
          >
            <ShapeGlyphIcon kind={preset.kind} size={28} color={theme.accent} />
            <Text style={[styles.tileLabel, { color: theme.textPrimary }]} numberOfLines={1}>
              {preset.label}
            </Text>
          </AnimatedPillButton>
        ))}
      </ScrollView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  categoryScroll: {
    flexGrow: 0,
  },
  categoryRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 12,
  },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  categoryLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  gridScroll: {
    maxHeight: 380,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingBottom: 8,
  },
  tile: {
    width: '30.5%',
    minWidth: 92,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 8,
    gap: 8,
  },
  tileLabel: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
