import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Point } from '@canvexa/core';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ShapeGlyphIcon, StickyNoteIcon, TextBoxIcon } from './ui/icons';
import { glassPanelStyle, useBoardLayout, type BoardsTheme } from './ui/theme';

export type QuickConnectNodeKind = 'sticky' | 'rounded-rect' | 'diamond' | 'textbox';

export interface QuickConnectRequest {
  readonly source: { readonly elementId: string; readonly portId: string };
  readonly worldPoint: Point;
  readonly screenPoint: Point;
}

export interface QuickConnectPopoverProps {
  readonly request: QuickConnectRequest | null;
  readonly theme: BoardsTheme;
  readonly onPick: (kind: QuickConnectNodeKind, request: QuickConnectRequest) => void;
  readonly onDismiss: () => void;
}

const POPOVER_WIDTH = 228;
const POPOVER_HEIGHT = 128;

export function QuickConnectPopover({
  request,
  theme,
  onPick,
  onDismiss,
}: QuickConnectPopoverProps) {
  const layout = useBoardLayout();

  if (!request) return null;

  const [sx, sy] = request.screenPoint;
  const left = Math.max(12, Math.min(layout.width - POPOVER_WIDTH - 12, sx - POPOVER_WIDTH * 0.5));
  const top = Math.max(76, Math.min(layout.height - POPOVER_HEIGHT - 84, sy - POPOVER_HEIGHT * 0.5));

  const options: readonly {
    readonly kind: QuickConnectNodeKind;
    readonly label: string;
    readonly icon: React.ReactNode;
  }[] = [
    { kind: 'sticky', label: 'Sticky', icon: <StickyNoteIcon size={18} color={theme.accent} /> },
    { kind: 'rounded-rect', label: 'Box', icon: <ShapeGlyphIcon kind="rounded-rect" size={20} color={theme.accent} /> },
    { kind: 'diamond', label: 'Decision', icon: <ShapeGlyphIcon kind="diamond" size={20} color={theme.accent} /> },
    { kind: 'textbox', label: 'Text', icon: <TextBoxIcon size={18} color={theme.accent} /> },
  ];

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" testID="quick-connect-overlay">
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onDismiss}
        accessibilityLabel="Dismiss quick connect"
      />
      <View
        style={[
          glassPanelStyle(theme, 18),
          styles.card,
          { left, top, width: POPOVER_WIDTH },
        ]}
        testID="quick-connect-popover"
      >
        <Text style={[styles.title, { color: theme.textMuted }]}>CONNECT NEW ITEM</Text>
        <View style={styles.grid}>
          {options.map((opt) => (
            <AnimatedPillButton
              key={opt.kind}
              theme={theme}
              onPress={() => onPick(opt.kind, request)}
              accessibilityLabel={`Add connected ${opt.label}`}
              testID={`quick-connect-${opt.kind}`}
              style={[styles.btn, { backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder }]}
            >
              {opt.icon}
              <Text style={[styles.label, { color: theme.textPrimary }]}>{opt.label}</Text>
            </AnimatedPillButton>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    padding: 10,
    zIndex: 35,
  },
  title: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  btn: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 11,
    borderWidth: 1,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
});
