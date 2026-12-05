import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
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
  readonly showMakeEditable?: boolean;
  readonly showBreakApart?: boolean;
  readonly showResetShapeHandles?: boolean;
  readonly showResetRotation?: boolean;
  readonly rotationDegrees?: number;
  readonly showOriginalSize?: boolean;
  readonly description?: string;
  readonly onCopyStyle: () => void;
  readonly onPasteStyle: () => void;
  readonly onSaveInsertStyle: () => void;
  readonly onReorder: (op: CanvasReorderOperation) => void;
  readonly onToggleShadow: (shadow: boolean) => void;
  readonly onToggleConstrainProportions: (constrain: boolean) => void;
  readonly onFlip: (axis: CanvasFlipAxis) => void;
  readonly onResetRotation?: () => void;
  readonly onResetOriginalSize?: () => void;
  readonly onResetShapeHandles?: () => void;
  readonly onMakeEditable?: () => void;
  readonly onBreakApart?: () => void;
  readonly onChangeDescription?: (text: string) => void;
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
  showMakeEditable = false,
  showBreakApart = false,
  showResetShapeHandles = false,
  showResetRotation = false,
  rotationDegrees = 0,
  showOriginalSize = false,
  description,
  onCopyStyle,
  onPasteStyle,
  onSaveInsertStyle,
  onReorder,
  onToggleShadow,
  onToggleConstrainProportions,
  onFlip,
  onResetRotation,
  onResetOriginalSize,
  onResetShapeHandles,
  onMakeEditable,
  onBreakApart,
  onChangeDescription,
  onToggleLock,
  onEditAction,
  onChangeShape,
}: MoreActionsPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="More Actions" maxWidth={350} anchored>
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

        {(showMakeEditable && onMakeEditable) || (showBreakApart && onBreakApart) || (showResetShapeHandles && onResetShapeHandles) ? (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>VECTOR PATH</Text>
            <View style={styles.grid2}>
              {showMakeEditable && onMakeEditable ? (
                <AnimatedPillButton
                  onPress={() => {
                    onClose();
                    onMakeEditable();
                  }}
                  testID="more-make-editable"
                  style={[styles.gridBtn, { backgroundColor: theme.accentSoft }]}
                >
                  <Text style={[styles.btnText, { color: theme.accent }]}>Make Editable</Text>
                </AnimatedPillButton>
              ) : null}
              {showBreakApart && onBreakApart ? (
                <AnimatedPillButton
                  onPress={() => {
                    onClose();
                    onBreakApart();
                  }}
                  testID="more-break-apart"
                  style={[styles.gridBtn, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.btnText, { color: theme.textPrimary }]}>Break Apart</Text>
                </AnimatedPillButton>
              ) : null}
              {showResetShapeHandles && onResetShapeHandles ? (
                <AnimatedPillButton
                  onPress={() => {
                    onResetShapeHandles();
                    onClose();
                  }}
                  testID="more-reset-shape-handles"
                  style={[styles.fullBtn, { width: '100%', backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.btnText, { color: theme.textPrimary }]}>Reset Shape Handles</Text>
                </AnimatedPillButton>
              ) : null}
            </View>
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

          {showOriginalSize && onResetOriginalSize ? (
            <AnimatedPillButton
              onPress={() => {
                onResetOriginalSize();
                onClose();
              }}
              testID="more-original-size"
              style={[styles.fullBtn, { backgroundColor: theme.surfaceMuted, marginTop: 8 }]}
            >
              <Text style={[styles.btnText, { color: theme.textPrimary }]}>Original Size</Text>
            </AnimatedPillButton>
          ) : null}
        </View>

        {onChangeDescription ? (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>DESCRIPTION (ALT TEXT)</Text>
            <TextInput
              value={description ?? ''}
              onChangeText={onChangeDescription}
              placeholder="Add accessibility description..."
              placeholderTextColor={theme.textMuted}
              testID="more-description-input"
              style={[
                styles.descInput,
                { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
              ]}
            />
          </View>
        ) : null}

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
  descInput: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
  },
});
