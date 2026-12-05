import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  getElementDrawBounds, isJsonObject,
  type CanvasEngine, type ElementRecord, type JsonObject,
} from '@canvexa/core';
import { BOARD_ELEMENT_TYPES, isTableElementProps } from '../elements';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon, CloseIcon, SearchIcon } from './ui/icons';
import { glassPanelStyle, glassPillStyle, type BoardsTheme } from './ui/theme';

export interface BoardSearchBarProps {
  readonly visible: boolean;
  readonly theme: BoardsTheme;
  readonly engine: CanvasEngine;
  readonly topOffset: number;
  readonly onNavigateToElement: (elementId: string, center: readonly [number, number]) => void;
  readonly onReplaced?: (count: number) => void;
  readonly onClose: () => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
  if (record.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(props)) {
    for (const row of props.cells) {
      for (const cell of row) push(cell);
    }
  }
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

function replaceTextInRecord(
  record: ElementRecord,
  pattern: RegExp,
  replacement: string,
): { readonly props: JsonObject; readonly count: number } | null {
  if (record.locked || !isJsonObject(record.props)) return null;
  const props = record.props;
  let replacedCount = 0;

  const replaceStr = (source: string): string => source.replace(pattern, () => {
    replacedCount += 1;
    return replacement;
  });

  if (record.type === 'connector' && typeof props.label === 'string') {
    const nextLabel = replaceStr(props.label);
    if (replacedCount > 0) {
      return { props: { ...props, label: nextLabel } as JsonObject, count: replacedCount };
    }
    return null;
  }

  if (record.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(props)) {
    const nextCells = props.cells.map((row) => row.map((cell) => replaceStr(cell)));
    if (replacedCount > 0) {
      return { props: { ...props, cells: nextCells } as JsonObject, count: replacedCount };
    }
    return null;
  }

  if (typeof props.text === 'string') {
    const nextText = replaceStr(props.text);
    if (replacedCount > 0) {
      const next: Record<string, unknown> = { ...props, text: nextText };
      delete next.spans;
      return { props: next as JsonObject, count: replacedCount };
    }
  }

  return null;
}

export function BoardSearchBar({
  visible,
  theme,
  engine,
  topOffset,
  onNavigateToElement,
  onReplaced,
  onClose,
}: BoardSearchBarProps) {
  const [query, setQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [cursor, setCursor] = useState(0);

  if (!visible) return null;

  const matches = findMatchingBoardElements(engine, query);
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

  const handleReplace = (all: boolean) => {
    const trimmed = query.trim();
    if (!trimmed || matches.length === 0) return;
    const targetIds = all ? matches : (activeIndex >= 0 && matches[activeIndex] ? [matches[activeIndex]] : []);
    if (targetIds.length === 0) return;
    const pattern = new RegExp(escapeRegExp(trimmed), 'gi');
    let totalReplaced = 0;

    engine.transaction(all ? 'Replace all text' : 'Replace text', (tx) => {
      for (const id of targetIds) {
        const rec = engine.document.elements[id];
        if (!rec) continue;
        const result = replaceTextInRecord(rec, pattern, replaceText);
        if (result) {
          tx.setProps(id, result.props);
          totalReplaced += result.count;
        }
      }
    });

    if (totalReplaced > 0) {
      onReplaced?.(totalReplaced);
      const remaining = findMatchingBoardElements(engine, query);
      if (remaining.length > 0) {
        focusMatch(Math.min(activeIndex, remaining.length - 1), remaining);
      }
    }
  };

  return (
    <>
      <View
        pointerEvents="none"
        style={styles.spotlightDim}
        testID="search-spotlight-dim"
      />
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
            active={replaceOpen}
            theme={theme}
            onPress={() => setReplaceOpen((v) => !v)}
            accessibilityLabel="Toggle replace"
            testID="search-replace-toggle"
            style={[styles.replaceToggleBtn, { backgroundColor: replaceOpen ? theme.accentSoft : theme.surfaceMuted }]}
          >
            <Text style={[styles.replaceToggleText, { color: replaceOpen ? theme.accent : theme.textSecondary }]}>
              Replace
            </Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => {
              setQuery('');
              setReplaceText('');
              setReplaceOpen(false);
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

        {replaceOpen ? (
          <View style={[glassPanelStyle(theme, 16), styles.replaceBar]} testID="board-replace-bar">
            <TextInput
              value={replaceText}
              onChangeText={setReplaceText}
              onSubmitEditing={() => handleReplace(false)}
              placeholder="Replace with..."
              placeholderTextColor={theme.textMuted}
              returnKeyType="done"
              testID="search-replace-input"
              style={[
                styles.replaceInput,
                { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
              ]}
            />
            <AnimatedPillButton
              disabled={matches.length === 0}
              onPress={() => handleReplace(false)}
              testID="search-replace-one"
              style={[styles.replaceActionBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.replaceActionText, { color: theme.accent }]}>Replace</Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              disabled={matches.length === 0}
              onPress={() => handleReplace(true)}
              testID="search-replace-all"
              style={[styles.replaceActionBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.replaceActionText, { color: theme.textOnAccent }]}>All</Text>
            </AnimatedPillButton>
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  spotlightDim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 23, 42, 0.16)',
    zIndex: 15,
  },
  anchor: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    gap: 6,
    zIndex: 28,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 440,
    height: 42,
    paddingHorizontal: 10,
    gap: 5,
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
    width: 26,
    height: 26,
  },
  replaceToggleBtn: {
    height: 26,
    paddingHorizontal: 8,
    borderRadius: 13,
  },
  replaceToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  replaceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 440,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  replaceInput: {
    flex: 1,
    height: 32,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  replaceActionBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 10,
  },
  replaceActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
