import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { applyTextSpanFormat, clearTextSpanFormat, type TextSpan } from '@canvexa/core';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export type TextAlignOption = 'left' | 'center' | 'right';

export interface TextEditorDraft {
  readonly elementId: string;
  readonly title: string;
  readonly text: string;
  readonly spans?: readonly TextSpan[];
  readonly fontSize?: number;
  readonly align?: TextAlignOption;
  readonly showTypography?: boolean;
}

export interface TextEditorResult {
  readonly text: string;
  readonly spans?: readonly TextSpan[];
  readonly fontSize?: number;
  readonly align?: TextAlignOption;
}

export interface TextEditorModalProps {
  readonly draft: TextEditorDraft | null;
  readonly theme: BoardsTheme;
  readonly onClose: () => void;
  readonly onSave: (elementId: string, result: TextEditorResult) => void;
}

export function TextEditorModal({ draft, theme, onClose, onSave }: TextEditorModalProps) {
  if (!draft) return null;
  return (
    <TextEditorModalBody
      key={draft.elementId}
      draft={draft}
      theme={theme}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function TextEditorModalBody({
  draft,
  theme,
  onClose,
  onSave,
}: {
  readonly draft: TextEditorDraft;
  readonly theme: BoardsTheme;
  readonly onClose: () => void;
  readonly onSave: (elementId: string, result: TextEditorResult) => void;
}) {
  const [text, setText] = useState(draft.text);
  const [bold, setBold] = useState(
    () => Boolean(draft.spans?.some((span) => (span.style.fontWeight ?? 400) >= 600)),
  );
  const [italic, setItalic] = useState(
    () => Boolean(draft.spans?.some((span) => span.style.fontSlant === 'italic')),
  );
  const [fontSize, setFontSize] = useState(draft.fontSize ?? 16);
  const [align, setAlign] = useState<TextAlignOption>(draft.align ?? 'left');

  const handleInsertBullet = () => {
    const lines = text.length === 0 ? ['• '] : text.split('\n').map((line) => (line.startsWith('• ') ? line : `• ${line}`));
    setText(lines.join('\n'));
  };

  const handleCommit = () => {
    let spans: readonly TextSpan[] | undefined = clearTextSpanFormat(text, draft.spans);
    if (text.length > 0 && (bold || italic)) {
      spans = applyTextSpanFormat(text, spans, { start: 0, end: text.length }, {
        ...(bold ? { fontWeight: 700 } : {}),
        ...(italic ? { fontSlant: 'italic' as const } : {}),
      });
    }
    onSave(draft.elementId, {
      text,
      spans,
      fontSize,
      align,
    });
    onClose();
  };

  return (
    <AdaptiveSheet
      visible
      onClose={onClose}
      theme={theme}
      title={draft.title}
      maxWidth={460}
    >
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.body}>
        {draft.showTypography !== false ? (
          <View style={styles.toolbar}>
            <AnimatedPillButton
              active={bold}
              theme={theme}
              onPress={() => setBold((v) => !v)}
              accessibilityLabel="Toggle bold"
              style={[styles.toolBtn, { backgroundColor: bold ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.boldText, { color: bold ? theme.accent : theme.textPrimary }]}>B</Text>
            </AnimatedPillButton>

            <AnimatedPillButton
              active={italic}
              theme={theme}
              onPress={() => setItalic((v) => !v)}
              accessibilityLabel="Toggle italic"
              style={[styles.toolBtn, { backgroundColor: italic ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.italicText, { color: italic ? theme.accent : theme.textPrimary }]}>I</Text>
            </AnimatedPillButton>

            <AnimatedPillButton
              theme={theme}
              onPress={handleInsertBullet}
              accessibilityLabel="Format as bullet list"
              style={[styles.toolBtnWide, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.toolLabel, { color: theme.textPrimary }]}>• List</Text>
            </AnimatedPillButton>

            <View style={styles.spacer} />

            <AnimatedPillButton
              onPress={() => setFontSize((s) => Math.max(11, s - 2))}
              accessibilityLabel="Decrease font size"
              style={[styles.toolBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.toolLabel, { color: theme.textPrimary }]}>A−</Text>
            </AnimatedPillButton>
            <Text style={[styles.sizeText, { color: theme.textSecondary }]}>{fontSize}</Text>
            <AnimatedPillButton
              onPress={() => setFontSize((s) => Math.min(44, s + 2))}
              accessibilityLabel="Increase font size"
              style={[styles.toolBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.toolLabel, { color: theme.textPrimary }]}>A+</Text>
            </AnimatedPillButton>
          </View>
        ) : null}

        {draft.showTypography !== false ? (
          <View style={styles.alignRow}>
            {(['left', 'center', 'right'] as const).map((option) => {
              const active = align === option;
              return (
                <AnimatedPillButton
                  key={option}
                  active={active}
                  theme={theme}
                  onPress={() => setAlign(option)}
                  style={[
                    styles.alignChip,
                    { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted },
                  ]}
                >
                  <Text style={[styles.alignLabel, { color: active ? theme.accent : theme.textSecondary }]}>
                    {option[0].toUpperCase() + option.slice(1)}
                  </Text>
                </AnimatedPillButton>
              );
            })}
          </View>
        ) : null}

        <TextInput
          autoFocus
          multiline
          value={text}
          onChangeText={setText}
          placeholder="Type your note or label..."
          placeholderTextColor={theme.textMuted}
          textAlignVertical="top"
          style={[
            styles.editor,
            {
              color: theme.textPrimary,
              backgroundColor: theme.surfaceMuted,
              borderColor: theme.cardBorder,
              fontSize: Math.min(24, Math.max(14, fontSize)),
              fontWeight: bold ? '700' : '400',
              fontStyle: italic ? 'italic' : 'normal',
              textAlign: align,
            },
          ]}
        />

        <View style={styles.footer}>
          <AnimatedPillButton
            onPress={onClose}
            style={[styles.footerBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.footerSecondary, { color: theme.textSecondary }]}>Cancel</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={handleCommit}
            style={[styles.footerBtnPrimary, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.footerPrimary, { color: theme.textOnAccent }]}>Apply Text</Text>
          </AnimatedPillButton>
        </View>
      </KeyboardAvoidingView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 12,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolBtn: {
    width: 34,
    height: 32,
    borderRadius: 10,
  },
  toolBtnWide: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  boldText: {
    fontSize: 14,
    fontWeight: '800',
  },
  italicText: {
    fontSize: 14,
    fontStyle: 'italic',
    fontWeight: '700',
  },
  toolLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  spacer: {
    flex: 1,
  },
  sizeText: {
    fontSize: 12.5,
    fontWeight: '700',
    minWidth: 24,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  alignRow: {
    flexDirection: 'row',
    gap: 8,
  },
  alignChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
  },
  alignLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  editor: {
    minHeight: 132,
    maxHeight: 220,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    paddingTop: 4,
  },
  footerBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  footerBtnPrimary: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  footerSecondary: {
    fontSize: 14,
    fontWeight: '600',
  },
  footerPrimary: {
    fontSize: 14,
    fontWeight: '700',
  },
});
