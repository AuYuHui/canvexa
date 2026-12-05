import { StyleSheet, Text, View } from 'react-native';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface RulerControlsPillProps {
  readonly visible: boolean;
  readonly angleDeg: number;
  readonly theme: BoardsTheme;
  readonly topOffset: number;
  readonly onAdjustAngle: (deltaDeg: number) => void;
  readonly onSetAngle: (angleDeg: number) => void;
  readonly onHide: () => void;
}

function normalizeDisplayAngle(deg: number): number {
  const norm = ((Math.round(deg) % 180) + 180) % 180;
  return norm === 180 ? 0 : norm;
}

/**
 * Compact floating angle quick-pill rendered when the interactive straightedge ruler is visible:
 * `[−15° | 0° | 45° | 90° | +15° | Hide]`
 */
export function RulerControlsPill({
  visible,
  angleDeg,
  theme,
  topOffset,
  onAdjustAngle,
  onSetAngle,
  onHide,
}: RulerControlsPillProps) {
  if (!visible) return null;

  const displayAngle = normalizeDisplayAngle(angleDeg);

  return (
    <View pointerEvents="box-none" style={[styles.anchor, { top: topOffset }]}>
      <View style={[glassPillStyle(theme), styles.pill]} testID="ruler-controls-pill">
        <Text style={[styles.angleBadge, { color: theme.accent }]}>{displayAngle}°</Text>
        <View style={[styles.sep, { backgroundColor: theme.divider }]} />
        <AnimatedPillButton
          onPress={() => onAdjustAngle(-15)}
          testID="ruler-angle-minus"
          style={styles.chipBtn}
        >
          <Text style={[styles.chipText, { color: theme.textPrimary }]}>−15°</Text>
        </AnimatedPillButton>
        {([0, 45, 90] as const).map((preset) => {
          const active = Math.abs(displayAngle - preset) <= 1;
          return (
            <AnimatedPillButton
              key={preset}
              active={active}
              theme={theme}
              onPress={() => onSetAngle(preset)}
              testID={`ruler-angle-${preset}`}
              style={[styles.chipBtn, { backgroundColor: active ? theme.accentSoft : 'transparent' }]}
            >
              <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>{preset}°</Text>
            </AnimatedPillButton>
          );
        })}
        <AnimatedPillButton
          onPress={() => onAdjustAngle(15)}
          testID="ruler-angle-plus"
          style={styles.chipBtn}
        >
          <Text style={[styles.chipText, { color: theme.textPrimary }]}>+15°</Text>
        </AnimatedPillButton>
        <View style={[styles.sep, { backgroundColor: theme.divider }]} />
        <AnimatedPillButton
          onPress={onHide}
          testID="ruler-hide"
          style={styles.chipBtn}
        >
          <Text style={[styles.chipText, { color: theme.textSecondary }]}>Hide</Text>
        </AnimatedPillButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 18,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    paddingHorizontal: 8,
    gap: 2,
  },
  angleBadge: {
    fontSize: 12,
    fontWeight: '700',
    minWidth: 30,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  sep: {
    width: 1,
    height: 16,
    marginHorizontal: 3,
  },
  chipBtn: {
    height: 26,
    paddingHorizontal: 7,
    borderRadius: 13,
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
