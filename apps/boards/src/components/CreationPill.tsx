import { StyleSheet, Text, View } from 'react-native';
import type { CanvasRuntimeTool } from '@canvexa/react-native';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ConnectIcon, DrawIcon, ShapesIcon, StickyNoteIcon, TextBoxIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface CreationPillProps {
  readonly theme: BoardsTheme;
  readonly activeTool: CanvasRuntimeTool;
  readonly compact: boolean;
  readonly onAddSticky: () => void;
  readonly onOpenShapes: () => void;
  readonly onAddTextBox: () => void;
  readonly onToggleDraw: () => void;
  readonly onToggleConnect: () => void;
}

export function CreationPill({
  theme,
  activeTool,
  compact,
  onAddSticky,
  onOpenShapes,
  onAddTextBox,
  onToggleDraw,
  onToggleConnect,
}: CreationPillProps) {
  const isDrawActive = activeTool === 'pen' || activeTool === 'eraser';
  const isConnectActive = activeTool === 'connect';

  const items = [
    {
      id: 'sticky',
      label: 'Sticky',
      active: false,
      onPress: onAddSticky,
      icon: (color: string) => <StickyNoteIcon size={20} color={color} />,
    },
    {
      id: 'shapes',
      label: 'Shape',
      active: false,
      onPress: onOpenShapes,
      icon: (color: string) => <ShapesIcon size={20} color={color} />,
    },
    {
      id: 'textbox',
      label: 'Text',
      active: false,
      onPress: onAddTextBox,
      icon: (color: string) => <TextBoxIcon size={20} color={color} />,
    },
    {
      id: 'draw',
      label: 'Draw',
      active: isDrawActive,
      onPress: onToggleDraw,
      icon: (color: string) => <DrawIcon size={20} color={color} />,
    },
    {
      id: 'connect',
      label: isConnectActive ? 'Connect' : 'Insert',
      active: isConnectActive,
      onPress: onToggleConnect,
      icon: (color: string) => <ConnectIcon size={20} color={color} />,
    },
  ] as const;

  return (
    <View style={[glassPillStyle(theme), styles.pill, compact ? styles.pillCompact : styles.pillRegular]}>
      {items.map((item) => {
        const iconColor = item.active ? theme.accent : theme.textPrimary;
        return (
          <AnimatedPillButton
            key={item.id}
            active={item.active}
            theme={theme}
            onPress={item.onPress}
            accessibilityLabel={item.label}
            testID={`creation-${item.id}`}
            style={[styles.toolBtn, compact ? styles.toolBtnCompact : styles.toolBtnRegular]}
          >
            {item.icon(iconColor)}
            {!compact ? (
              <Text style={[styles.toolLabel, { color: item.active ? theme.accent : theme.textSecondary }]}>
                {item.label}
              </Text>
            ) : null}
          </AnimatedPillButton>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  pillCompact: {
    gap: 4,
  },
  pillRegular: {
    gap: 4,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  toolBtnCompact: {
    width: 44,
    height: 40,
  },
  toolBtnRegular: {
    height: 38,
    paddingHorizontal: 12,
  },
  toolLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
