import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  buildShapeContour, searchShapePresets,
  type BoardShapeCategory, type BoardShapeKind,
} from '../elements';
import { ShapeContourIcon } from './ShapeContourIcon';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export type QuickLineKind = 'line' | 'arrow' | 'connection';

type ShapeFilterCategory = 'all' | BoardShapeCategory;

const QUICK_LINES: readonly {
  readonly id: QuickLineKind;
  readonly label: string;
  readonly glyph: string;
}[] = Object.freeze([
  { id: 'line', label: 'Line', glyph: '╱' },
  { id: 'arrow', label: 'Arrow', glyph: '↗' },
  { id: 'connection', label: 'Connector', glyph: '⤴' },
]);

const CATEGORIES: readonly { readonly id: ShapeFilterCategory; readonly label: string }[] = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'basic', label: 'Basic' },
  { id: 'arrows', label: 'Arrows' },
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'callout', label: 'Callouts' },
  { id: 'stars', label: 'Stars' },
  { id: 'geometry', label: 'Geometry' },
  { id: 'wireframe', label: 'UI' },
  { id: 'symbols', label: 'Symbols' },
]);

export interface ShapePickerSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onSelectShape: (kind: BoardShapeKind) => void;
  readonly onSelectLine?: (kind: QuickLineKind) => void;
  readonly onStartPenPath?: () => void;
  readonly theme: BoardsTheme;
}

export function ShapePickerSheet({
  visible,
  onClose,
  onSelectShape,
  onSelectLine,
  onStartPenPath,
  theme,
}: ShapePickerSheetProps) {
  const [category, setCategory] = useState<ShapeFilterCategory>('all');
  const [query, setQuery] = useState('');

  const items = useMemo(
    () => searchShapePresets(query, category === 'all' ? undefined : category),
    [category, query],
  );

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Insert Shape" maxWidth={460}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search 64+ shapes (star, arrow, callout...)"
        placeholderTextColor={theme.textMuted}
        testID="shape-search-input"
        style={[
          styles.searchInput,
          { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
        ]}
      />

      {onSelectLine && query.trim().length === 0 ? (
        <View style={styles.linesSection}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LINES & CONNECTORS</Text>
          <View style={styles.linesRow}>
            {QUICK_LINES.map((line) => (
              <AnimatedPillButton
                key={line.id}
                theme={theme}
                onPress={() => {
                  onSelectLine(line.id);
                  onClose();
                }}
                accessibilityLabel={`Add ${line.label}`}
                testID={`shape-picker-line-${line.id}`}
                style={[
                  styles.lineTile,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderColor: theme.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.lineGlyph, { color: theme.accent }]}>{line.glyph}</Text>
                <Text style={[styles.tileLabel, { color: theme.textPrimary }]} numberOfLines={1}>
                  {line.label}
                </Text>
              </AnimatedPillButton>
            ))}
          </View>
        </View>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll} contentContainerStyle={styles.categoryRow}>
        {CATEGORIES.map((item) => {
          const active = category === item.id;
          return (
            <AnimatedPillButton
              key={item.id}
              active={active}
              theme={theme}
              onPress={() => setCategory(item.id)}
              testID={`shape-category-${item.id}`}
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
        {items.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.textMuted }]}>No matching shapes</Text>
        ) : (
          items.map((preset) => (
            <AnimatedPillButton
              key={preset.kind}
              theme={theme}
              onPress={() => {
                onSelectShape(preset.kind);
                onClose();
              }}
              accessibilityLabel={`Add ${preset.label} shape`}
              testID={`shape-picker-${preset.kind}`}
              style={[
                styles.tile,
                {
                  backgroundColor: theme.surfaceMuted,
                  borderColor: theme.cardBorder,
                },
              ]}
            >
              <ShapeContourIcon
                contours={[buildShapeContour(preset.kind, 100, 100)]}
                size={26}
                color={theme.accent}
              />
              <Text style={[styles.tileLabel, { color: theme.textPrimary }]} numberOfLines={1}>
                {preset.label}
              </Text>
            </AnimatedPillButton>
          ))
        )}
      </ScrollView>

      {onStartPenPath ? (
        <AnimatedPillButton
          onPress={() => {
            onClose();
            onStartPenPath();
          }}
          testID="shape-draw-with-pen"
          style={[styles.penPathBtn, { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder }]}
        >
          <Text style={[styles.penPathText, { color: theme.accent }]}>Draw with Pen</Text>
        </AnimatedPillButton>
      ) : null}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  searchInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    marginBottom: 10,
  },
  linesSection: {
    marginBottom: 10,
  },
  sectionLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  linesRow: {
    flexDirection: 'row',
    gap: 8,
  },
  lineTile: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    gap: 3,
  },
  lineGlyph: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 24,
  },
  categoryScroll: {
    flexGrow: 0,
  },
  categoryRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 10,
  },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  categoryLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  gridScroll: {
    maxHeight: 290,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 8,
  },
  tile: {
    width: '31%',
    minWidth: 92,
    borderRadius: 13,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 6,
    gap: 6,
  },
  tileLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyText: {
    width: '100%',
    textAlign: 'center',
    fontSize: 13,
    paddingVertical: 20,
  },
  penPathBtn: {
    marginTop: 8,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  penPathText: {
    fontSize: 13.5,
    fontWeight: '700',
    textAlign: 'center',
  },
});
