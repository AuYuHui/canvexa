import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import type { CanvasFlipAxis, CanvasReorderOperation } from '@canvexa/react-native';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

export interface MoreActionsPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly canCopyStyle: boolean;
  readonly hasCopiedStyle: boolean;
  readonly canSaveInsertStyle: boolean;
  readonly showShadowToggle: boolean;
  readonly shadowEnabled: boolean;
  readonly constrainProportions: boolean;
  readonly anyLocked: boolean;
  readonly editActionLabel?: string;
  readonly showChangeShape?: boolean;
  readonly showResetRotation?: boolean;
  readonly rotationDegrees?: number;
  readonly onCopyStyle: () => void;
  readonly onPasteStyle: () => void;
  readonly onSaveInsertStyle: () => void;
  readonly onReorder: (op: CanvasReorderOperation) => void;
  readonly onToggleShadow: (shadow: boolean) => void;
  readonly onToggleConstrainProportions: (constrain: boolean) => void;
  readonly onFlip: (axis: CanvasFlipAxis) => void;
  readonly onResetRotation?: () => void;
  readonly onToggleLock: (locked: boolean) => void;
  readonly onEditAction?: () => void;
  readonly onChangeShape?: () => void;
}

const LAYER_OPS: readonly { readonly op: CanvasReorderOperation; readonly label: string }[] = Object.freeze([
  { op: 'bring-to-front', label: 'Bring to Front' },
  { op: 'bring-forward', label: 'Bring Forward' },
  { op: 'send-backward', label: 'Send Backward' },
  { op: 'send-to-back', label: 'Send to Back' },
]);

export function MoreActionsPopover({
  visible,
  onClose,
  theme,
  canCopyStyle,
  hasCopiedStyle,
  canSaveInsertStyle,
  showShadowToggle,
  shadowEnabled,
  constrainProportions,
  anyLocked,
  editActionLabel,
  showChangeShape = false,
  showResetRotation = false,
  rotationDegrees = 0,
  onCopyStyle,
  onPasteStyle,
  onSaveInsertStyle,
  onReorder,
  onToggleShadow,
  onToggleConstrainProportions,
  onFlip,
  onResetRotation,
  onToggleLock,
  onEditAction,
  onChangeShape,
}: MoreActionsPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="More Actions" maxWidth={350}>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.scroll}>
        {showChangeShape && onChangeShape ? (
          <View style={styles.section}>
            <AnimatedPillButton
              onPress={() => {
                onClose();
                onChangeShape();
              }}
              testID="more-change-shape"
              style={[styles.fullBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.btnText, { color: theme.accent }]}>Change Shape</Text>
            </AnimatedPillButton>
          </View>
        ) : null}

        {editActionLabel && onEditAction ? (
          <View style={styles.section}>
            <AnimatedPillButton
              onPress={() => {
                onClose();
                onEditAction();
              }}
              style={[styles.fullBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.btnText, { color: theme.accent }]}>{editActionLabel}</Text>
            </AnimatedPillButton>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>STYLE</Text>
          <View style={styles.grid2}>
            <AnimatedPillButton
              disabled={!canCopyStyle}
              onPress={() => {
                onCopyStyle();
                onClose();
              }}
              testID="more-copy-style"
              style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Copy Style</Text>
            </AnimatedPillButton>

            <AnimatedPillButton
              disabled={!hasCopiedStyle}
              onPress={() => {
                onPasteStyle();
                onClose();
              }}
              testID="more-paste-style"
              style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Paste Style</Text>
            </AnimatedPillButton>
          </View>

          {canSaveInsertStyle ? (
            <AnimatedPillButton
              onPress={() => {
                onSaveInsertStyle();
                onClose();
              }}
              testID="more-save-insert-style"
              style={[styles.fullBtn, { backgroundColor: theme.surfaceMuted, marginTop: 8 }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Save as Insert Style</Text>
            </AnimatedPillButton>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>LAYER ORDER</Text>
          <View style={styles.grid2}>
            {LAYER_OPS.map(({ op, label }) => (
              <AnimatedPillButton
                key={op}
                onPress={() => {
                  onReorder(op);
                  onClose();
                }}
                testID={`more-layer-${op}`}
                style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.btnText, { color: theme.textPrimary }]}>{label}</Text>
              </AnimatedPillButton>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>TRANSFORM</Text>
          <View style={styles.grid2}>
            <AnimatedPillButton
              onPress={() => {
                onFlip('x');
                onClose();
              }}
              testID="more-flip-h"
              style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Flip Horizontal</Text>
            </AnimatedPillButton>

            <AnimatedPillButton
              onPress={() => {
                onFlip('y');
                onClose();
              }}
              testID="more-flip-v"
              style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Flip Vertical</Text>
            </AnimatedPillButton>
          </View>

          {showResetRotation && onResetRotation ? (
            <AnimatedPillButton
              onPress={() => {
                onResetRotation();
                onClose();
              }}
              testID="more-reset-rotation"
              style={[styles.fullBtn, { backgroundColor: theme.accentSoft, marginTop: 8 }]}
            >
              <Text style={[styles.btnText, { color: theme.accent }]}>
                Reset Rotation ({Math.round(rotationDegrees)}° → 0°)
              </Text>
            </AnimatedPillButton>
          ) : null}
        </View>

        <View style={[styles.togglesCard, { borderTopColor: theme.divider }]}>
          {showShadowToggle ? (
            <View style={[styles.switchRow, { borderBottomColor: theme.divider }]}>
              <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Shadow</Text>
              <Switch
                value={shadowEnabled}
                onValueChange={onToggleShadow}
                testID="more-shadow-switch"
                trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
              />
            </View>
          ) : null}

          <View style={[styles.switchRow, { borderBottomColor: theme.divider }]}>
            <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Constrain Proportions</Text>
            <Switch
              value={constrainProportions}
              onValueChange={onToggleConstrainProportions}
              testID="more-constrain-switch"
              trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
            />
          </View>

          <View style={styles.switchRowLast}>
            <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>
              {anyLocked ? 'Locked' : 'Lock Element'}
            </Text>
            <Switch
              value={anyLocked}
              onValueChange={onToggleLock}
              testID="more-lock-switch"
              trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
            />
          </View>
        </View>
      </ScrollView>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  scroll: {
    maxHeight: 440,
  },
  section: {
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  grid2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  gridBtn: {
    width: '48%',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  fullBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  btnText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  togglesCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 4,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  switchRowLast: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
});
