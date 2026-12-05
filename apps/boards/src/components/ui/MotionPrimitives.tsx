import { useEffect, type ReactNode } from 'react';
import {
  Modal, Pressable, StyleSheet, Text, View,
  type GestureResponderEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { BOARD_MOTION_TOKENS } from './motion-tokens';
import { glassPanelStyle, glassPillStyle, useBoardLayout, type BoardsTheme } from './theme';

const SPRING_SNAPPY = { damping: 18, stiffness: 320, mass: 0.75 };
const SPRING_BOUNCE = { damping: 12, stiffness: 280, mass: 0.7 };
const POPOVER_OPEN_SPRING = BOARD_MOTION_TOKENS.popover.openSpring;
const POPOVER_DISMISS_EASING = Easing.bezier(...BOARD_MOTION_TOKENS.popover.dismiss.easing);
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface AnimatedPillButtonProps {
  readonly onPress?: (event: GestureResponderEvent) => void;
  readonly onLongPress?: (event: GestureResponderEvent) => void;
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly theme?: BoardsTheme;
  readonly style?: StyleProp<ViewStyle>;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly children: ReactNode;
}

/** Tactile pill button with UI-thread 1 -> 0.92 -> 1 spring micro-animation. */
export function AnimatedPillButton({
  onPress,
  onLongPress,
  disabled = false,
  active = false,
  theme,
  style,
  accessibilityLabel,
  testID,
  children,
}: AnimatedPillButtonProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const handlePressIn = () => {
    if (disabled || reducedMotion) return;
    scale.set(withSpring(0.92, SPRING_SNAPPY));
  };

  const handlePressOut = () => {
    if (disabled || reducedMotion) return;
    scale.set(withSpring(1, SPRING_SNAPPY));
  };

  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID}
      style={[
        styles.pillButtonBase,
        active && theme ? { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder } : null,
        disabled ? styles.disabled : null,
        style,
        animatedStyle,
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}

export interface FadeSlideOverlayProps {
  readonly visible: boolean;
  readonly offsetY?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** Smoothly fades and slides floating overlays (auto-avoidance during canvas gestures & context bar). */
export function FadeSlideOverlay({ visible, offsetY = 10, style, children }: FadeSlideOverlayProps) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(visible ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      progress.set(visible ? 1 : 0);
      return;
    }
    progress.set(withTiming(visible ? 1 : 0, {
      duration: visible ? 175 : 125,
      easing: Easing.out(Easing.cubic),
    }));
  }, [progress, reducedMotion, visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: (1 - progress.get()) * offsetY }],
  }));

  return (
    <Animated.View pointerEvents={visible ? 'box-none' : 'none'} style={[style, animatedStyle]}>
      {children}
    </Animated.View>
  );
}

export interface SpringPopViewProps {
  readonly active: boolean;
  readonly lift?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** Pops an active brush or badge upward with a subtle spring micro-animation. */
export function SpringPopView({ active, lift = -8, style, children }: SpringPopViewProps) {
  const reducedMotion = useReducedMotion();
  const translateY = useSharedValue(active ? lift : 0);
  const scale = useSharedValue(active ? 1.07 : 1);

  useEffect(() => {
    if (reducedMotion) {
      translateY.set(active ? lift : 0);
      scale.set(active ? 1.04 : 1);
      return;
    }
    translateY.set(withSpring(active ? lift : 0, SPRING_BOUNCE));
    scale.set(withSpring(active ? 1.07 : 1, SPRING_BOUNCE));
  }, [active, lift, reducedMotion, scale, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.get() }, { scale: scale.get() }],
  }));

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

export interface StarBounceProps {
  readonly starred: boolean;
  readonly children: ReactNode;
}

/** Plays a spring pop when a board's star state toggles on. */
export function StarBounce({ starred, children }: StarBounceProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (!starred || reducedMotion) return;
    scale.set(withSequence(
      withSpring(1.32, SPRING_BOUNCE),
      withSpring(1, SPRING_SNAPPY),
    ));
  }, [reducedMotion, scale, starred]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return <Animated.View style={animatedStyle}>{children}</Animated.View>;
}

export interface AdaptiveSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly title?: string;
  readonly maxWidth?: number;
  readonly popoverAlign?: 'left' | 'center' | 'right';
  /** When true on regular/tablet widths, uses a non-dimming transparent click-away overlay. */
  readonly anchored?: boolean;
  readonly children: ReactNode;
}

/** Renders a floating popover card on Tablet (regular >= 768dp) and a bottom sheet on Phone (compact < 768dp). */
export function AdaptiveSheet({
  visible,
  onClose,
  theme,
  title,
  maxWidth = 380,
  popoverAlign = 'center',
  anchored = false,
  children,
}: AdaptiveSheetProps) {
  const layout = useBoardLayout();
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const opacity = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      if (reducedMotion) {
        progress.set(0);
        opacity.set(0);
      } else {
        progress.set(withTiming(0, {
          duration: BOARD_MOTION_TOKENS.popover.dismiss.durationMs,
          easing: POPOVER_DISMISS_EASING,
        }));
        opacity.set(withTiming(0, {
          duration: BOARD_MOTION_TOKENS.popover.dismiss.durationMs,
          easing: POPOVER_DISMISS_EASING,
        }));
      }
      return;
    }
    if (reducedMotion) {
      progress.set(1);
      opacity.set(1);
      return;
    }
    progress.set(withSpring(1, POPOVER_OPEN_SPRING));
    opacity.set(withTiming(1, { duration: BOARD_MOTION_TOKENS.popover.openOpacityDurationMs }));
  }, [opacity, progress, reducedMotion, visible]);

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: layout.isRegular
      ? [{ scale: BOARD_MOTION_TOKENS.popover.openFromScale + progress.get() * (1 - BOARD_MOTION_TOKENS.popover.openFromScale) }]
      : [{ translateY: (1 - progress.get()) * 32 }],
  }));

  if (!visible) return null;

  const alignItems = layout.isRegular
    ? (popoverAlign === 'left' ? 'flex-start' : popoverAlign === 'right' ? 'flex-end' : 'center')
    : 'stretch';

  const backdropColor = anchored && layout.isRegular ? 'transparent' : theme.backdrop;

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View
        style={[
          styles.sheetRoot,
          {
            backgroundColor: backdropColor,
            justifyContent: layout.isRegular ? 'center' : 'flex-end',
            alignItems,
            padding: layout.isRegular ? 24 : 0,
          },
        ]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Dismiss sheet" />
        <Animated.View
          style={[
            glassPanelStyle(theme, layout.isRegular ? 22 : 24),
            layout.isRegular
              ? { width: '100%', maxWidth, maxHeight: layout.height * 0.82 }
              : styles.bottomSheetPanel,
            panelAnimatedStyle,
          ]}
        >
          {!layout.isRegular ? (
            <View style={styles.grabberRow}>
              <View style={[styles.grabber, { backgroundColor: theme.divider }]} />
            </View>
          ) : null}
          {title ? (
            <View style={[styles.sheetHeader, { borderBottomColor: theme.divider }]}>
              <Text style={[styles.sheetTitle, { color: theme.textPrimary }]}>{title}</Text>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Text style={[styles.sheetDone, { color: theme.accent }]}>Done</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.sheetContent}>{children}</View>
        </Animated.View>
      </View>
    </Modal>
  );
}

export interface UndoToastProps {
  readonly message: string | null;
  readonly theme: BoardsTheme;
  readonly onUndo?: () => void;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly topOffset?: number;
}

/** Lightweight top floating status/undo toast pill. Unmounts cleanly when hidden to avoid Android elevation artifacts. */
export function UndoToast({ message, theme, onUndo, actionLabel, onAction, topOffset = 72 }: UndoToastProps) {
  if (!message) return null;
  return (
    <UndoToastPill
      message={message}
      theme={theme}
      onUndo={onUndo}
      actionLabel={actionLabel}
      onAction={onAction}
      topOffset={topOffset}
    />
  );
}

function UndoToastPill({
  message,
  theme,
  onUndo,
  actionLabel,
  onAction,
  topOffset,
}: {
  readonly message: string;
  readonly theme: BoardsTheme;
  readonly onUndo?: () => void;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly topOffset: number;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(reducedMotion ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      progress.set(1);
      return;
    }
    progress.set(withTiming(1, {
      duration: BOARD_MOTION_TOKENS.floatingBar.appear.durationMs,
      easing: Easing.bezier(...BOARD_MOTION_TOKENS.floatingBar.appear.easing),
    }));
  }, [progress, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: (1 - progress.get()) * -8 }],
  }));

  return (
    <Animated.View pointerEvents="box-none" style={[styles.toastAnchor, { top: topOffset }, animatedStyle]}>
      <View style={[glassPillStyle(theme), styles.toastPill]} testID="board-toast-pill">
        <Text style={[styles.toastText, { color: theme.textPrimary }]} numberOfLines={1}>
          {message}
        </Text>
        {actionLabel && onAction ? (
          <Pressable
            onPress={onAction}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            testID="board-toast-action"
            style={[styles.toastActionChip, { backgroundColor: theme.accentSoft }]}
          >
            <Text style={[styles.toastUndo, { color: theme.accent }]}>{actionLabel}</Text>
          </Pressable>
        ) : null}
        {onUndo ? (
          <Pressable onPress={onUndo} hitSlop={8} accessibilityRole="button" accessibilityLabel="Undo">
            <Text style={[styles.toastUndo, { color: theme.accent }]}>Undo</Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pillButtonBase: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  disabled: {
    opacity: 0.36,
  },
  sheetRoot: {
    flex: 1,
  },
  bottomSheetPanel: {
    width: '100%',
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    maxHeight: '84%',
    paddingBottom: 20,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 2,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sheetDone: {
    fontSize: 15,
    fontWeight: '600',
  },
  sheetContent: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  toastAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 40,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 9,
    maxWidth: '86%',
  },
  toastText: {
    fontSize: 13,
    fontWeight: '600',
  },
  toastUndo: {
    fontSize: 13,
    fontWeight: '700',
  },
  toastActionChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
});
