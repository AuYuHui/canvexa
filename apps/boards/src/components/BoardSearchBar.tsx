import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { getElementDrawBounds, isJsonObject, type CanvasEngine, type ElementRecord } from '@canvexa/core';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon, CloseIcon, SearchIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface BoardSearchBarProps {
  readonly visible: boolean;
  readonly theme: BoardsTheme;
  readonly engine: CanvasEngine;
  readonly topOffset: number;
  readonly onNavigateToElement: (elementId: string, center: readonly [number, number]) => void;
  readonly onClose: () => void;
}

function extractSearchableText(record: ElementRecord): string {
  const props = isJsonObject(record.props) ? record.props : {};
  const parts: string[] = [];
  const push = (val: unknown) => {
    if (typeof val === 'string' && val.trim().length > 0) parts.push(val);
  };
  push(props.text);
  push(props.label);
  push(props.title);
  push(props.description);
  push(props.domain);
  push(props.url);
  push(props.fileName);
  return parts.join(' ').toLowerCase();
}

export function findMatchingBoardElements(engine: CanvasEngine, rawQuery: string): readonly string[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const matches: string[] = [];
  for (const record of Object.values(engine.document.elements)) {
    if (extractSearchableText(record).includes(query)) {
      matches.push(record.id);
    }
  }
  return matches;
}

export function BoardSearchBar({
  visible,
  theme,
  engine,
  topOffset,
  onNavigateToElement,
  onClose,
}: BoardSearchBarProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const matches = useMemo(
    () => (visible ? findMatchingBoardElements(engine, query) : []),
    [engine, query, visible],
  );

  if (!visible) return null;

  const activeIndex = matches.length > 0 ? cursor % matches.length : -1;

  const focusMatch = (index: number, list: readonly string[]) => {
    if (list.length === 0) return;
    const normalized = ((index % list.length) + list.length) % list.length;
    setCursor(normalized);
    const id = list[normalized];
    if (!id) return;
    const bounds = getElementDrawBounds(engine.scene, id);
    const cx = bounds ? bounds[0] + bounds[2] * 0.5 : 0;
    const cy = bounds ? bounds[1] + bounds[3] * 0.5 : 0;
    onNavigateToElement(id, [cx, cy]);
  };

  const handleChangeQuery = (next: string) => {
    setQuery(next);
    setCursor(0);
    const nextMatches = findMatchingBoardElements(engine, next);
    if (nextMatches.length > 0) {
      focusMatch(0, nextMatches);
    }
  };

  return (
    <View pointerEvents="box-none" style={[styles.anchor, { top: topOffset }]}>
      <View style={[glassPillStyle(theme), styles.bar]} testID="board-search-bar">
        <SearchIcon size={15} color={theme.textMuted} />
        <TextInput
          autoFocus
          value={query}
          onChangeText={handleChangeQuery}
          onSubmitEditing={() => focusMatch(activeIndex + 1, matches)}
          placeholder="Find text on board..."
          placeholderTextColor={theme.textMuted}
          returnKeyType="search"
          testID="board-search-input"
          style={[styles.input, { color: theme.textPrimary }]}
        />

        {query.trim().length > 0 ? (
          <Text style={[styles.counter, { color: theme.textMuted }]} testID="board-search-count">
            {matches.length > 0 ? `${activeIndex + 1} / ${matches.length}` : '0 / 0'}
          </Text>
        ) : null}

        <AnimatedPillButton
          disabled={matches.length === 0}
          onPress={() => focusMatch(activeIndex - 1, matches)}
          accessibilityLabel="Previous match"
          testID="board-search-prev"
          style={styles.navBtn}
        >
          <ChevronIcon direction="left" size={13} color={theme.textPrimary} />
        </AnimatedPillButton>

        <AnimatedPillButton
          disabled={matches.length === 0}
          onPress={() => focusMatch(activeIndex + 1, matches)}
          accessibilityLabel="Next match"
          testID="board-search-next"
          style={styles.navBtn}
        >
          <ChevronIcon direction="right" size={13} color={theme.textPrimary} />
        </AnimatedPillButton>

        <AnimatedPillButton
          onPress={() => {
            setQuery('');
            setCursor(0);
            onClose();
          }}
          accessibilityLabel="Close search"
          testID="board-search-close"
          style={styles.navBtn}
        >
          <CloseIcon size={13} color={theme.textSecondary} />
        </AnimatedPillButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 28,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 380,
    height: 42,
    paddingHorizontal: 12,
    gap: 6,
  },
  input: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 4,
  },
  counter: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 2,
  },
  navBtn: {
    width: 28,
    height: 28,
  },
});
