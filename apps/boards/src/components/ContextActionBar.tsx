import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  isJsonObject,
  type BuiltinConnectorRoute, type CanvasEngine, type ElementRecord, type JsonObject,
  type SelectionArrangement,
} from '@canvexa/core';
import type { CanvasFlipAxis, CanvasReorderOperation } from '@canvexa/react-native';
import { BOARD_ELEMENT_TYPES, STICKY_COLORS } from '../elements';
import { AdaptiveSheet, AnimatedPillButton, FadeSlideOverlay } from './ui/MotionPrimitives';
import { DuplicateIcon, LockIcon, MoreDotsIcon, TrashIcon } from './ui/icons';
import { glassPillStyle, INK_SWATCHES, SHAPE_FILL_SWATCHES, type BoardsTheme } from './ui/theme';

export interface ContextActionBarProps {
  readonly visible: boolean;
  readonly theme: BoardsTheme;
  readonly engine: CanvasEngine;
  readonly selectedIds: readonly string[];
  readonly croppingElementId?: string | null;
  readonly onToggleCrop?: (elementId: string | null) => void;
  readonly onOpenMedia?: (record: ElementRecord) => void;
  readonly onEditText: (record: ElementRecord) => void;
  readonly onArrange: (op: SelectionArrangement) => void;
  readonly onReorder: (op: CanvasReorderOperation) => void;
  readonly onFlip: (axis: CanvasFlipAxis) => void;
  readonly onGroup: () => void;
  readonly onUngroup: (groupId: string) => void;
  readonly onToggleLock: (locked: boolean) => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}

function readProps(record: ElementRecord | undefined): JsonObject {
  return record && isJsonObject(record.props) ? record.props : {};
}

export function ContextActionBar({
  visible,
  theme,
  engine,
  selectedIds,
  croppingElementId = null,
  onToggleCrop,
  onOpenMedia,
  onEditText,
  onArrange,
  onReorder,
  onFlip,
  onGroup,
  onUngroup,
  onToggleLock,
  onDuplicate,
  onDelete,
}: ContextActionBarProps) {
  const [arrangeOpen, setArrangeOpen] = useState(false);

  const count = selectedIds.length;
  const primary = count === 1 ? engine.document.elements[selectedIds[0]] : undefined;
  const anyLocked = selectedIds.some((id) => engine.document.elements[id]?.locked === true);

  const patchSingleProps = (label: string, patch: Record<string, unknown>) => {
    if (!primary) return;
    const current = readProps(primary);
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, { ...current, ...patch } as JsonObject);
    });
  };

  const renderSingleControls = () => {
    if (!primary) return null;
    const props = readProps(primary);

    if (primary.type === BOARD_ELEMENT_TYPES.sticky) {
      const currentFill = typeof props.fill === 'string' ? props.fill : '';
      const currentSize = typeof props.fontSize === 'number' ? props.fontSize : 16;
      const currentAlign = typeof props.align === 'string' ? props.align : 'left';
      return (
        <>
          {STICKY_COLORS.slice(0, 6).map((preset) => {
            const active = currentFill.toLowerCase() === preset.fill.toLowerCase();
            return (
              <AnimatedPillButton
                key={preset.id}
                onPress={() => patchSingleProps('Sticky color', { fill: preset.fill, textColor: preset.text })}
                accessibilityLabel={`${preset.name} sticky color`}
                style={[styles.swatchBtn, active ? { borderColor: theme.accent, borderWidth: 2 } : { borderColor: theme.cardBorder, borderWidth: 1 }]}
              >
                <View style={[styles.swatchDot, { backgroundColor: preset.fill }]} />
              </AnimatedPillButton>
            );
          })}
          <View style={[styles.sep, { backgroundColor: theme.divider }]} />
          <AnimatedPillButton
            onPress={() => patchSingleProps('Decrease sticky text', { fontSize: Math.max(12, currentSize - 2) })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>A−</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => patchSingleProps('Increase sticky text', { fontSize: Math.min(32, currentSize + 2) })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>A+</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => {
              const next = currentAlign === 'left' ? 'center' : currentAlign === 'center' ? 'right' : 'left';
              patchSingleProps('Sticky align', { align: next });
            }}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>
              {currentAlign === 'center' ? 'Center' : currentAlign === 'right' ? 'Right' : 'Left'}
            </Text>
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => onEditText(primary)} style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.btnLabel, { color: theme.accent }]}>Edit</Text>
          </AnimatedPillButton>
        </>
      );
    }

    if (primary.type === BOARD_ELEMENT_TYPES.shape) {
      const currentFill = typeof props.fill === 'string' ? props.fill : '';
      const dashed = Array.isArray(props.strokeDash) && props.strokeDash.length > 0;
      return (
        <>
          {SHAPE_FILL_SWATCHES.slice(0, 6).map((swatch) => {
            const active = currentFill.toLowerCase() === swatch.color.toLowerCase();
            return (
              <AnimatedPillButton
                key={swatch.id}
                onPress={() => patchSingleProps('Shape fill', {
                  fill: swatch.color,
                  strokeColor: swatch.stroke,
                  textColor: swatch.id === 'ink' ? '#FFFFFF' : '#0F172A',
                })}
                accessibilityLabel={`Shape color ${swatch.id}`}
                style={[styles.swatchBtn, active ? { borderColor: theme.accent, borderWidth: 2 } : { borderColor: theme.cardBorder, borderWidth: 1 }]}
              >
                <View style={[styles.swatchDot, { backgroundColor: swatch.color, borderWidth: 1.5, borderColor: swatch.stroke }]} />
              </AnimatedPillButton>
            );
          })}
          <View style={[styles.sep, { backgroundColor: theme.divider }]} />
          <AnimatedPillButton
            active={dashed}
            theme={theme}
            onPress={() => patchSingleProps('Toggle shape dash', { strokeDash: dashed ? [] : [8, 6] })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: dashed ? theme.accent : theme.textPrimary }]}>
              {dashed ? 'Dashed' : 'Solid'}
            </Text>
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => onEditText(primary)} style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.btnLabel, { color: theme.accent }]}>Text</Text>
          </AnimatedPillButton>
        </>
      );
    }

    if (primary.type === BOARD_ELEMENT_TYPES.textbox) {
      const currentSize = typeof props.fontSize === 'number' ? props.fontSize : 20;
      const currentAlign = typeof props.align === 'string' ? props.align : 'left';
      const currentWeight = typeof props.fontWeight === 'number' ? props.fontWeight : 500;
      const currentItalic = props.italic === true;
      const currentColor = typeof props.textColor === 'string' ? props.textColor : '#0F172A';
      return (
        <>
          <AnimatedPillButton
            onPress={() => patchSingleProps('Decrease font size', { fontSize: Math.max(12, currentSize - 2) })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>A−</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => patchSingleProps('Increase font size', { fontSize: Math.min(48, currentSize + 2) })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>A+</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            active={currentWeight >= 700}
            theme={theme}
            onPress={() => patchSingleProps('Toggle bold', { fontWeight: currentWeight >= 700 ? 400 : 700 })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { fontWeight: '800', color: currentWeight >= 700 ? theme.accent : theme.textPrimary }]}>B</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            active={currentItalic}
            theme={theme}
            onPress={() => patchSingleProps('Toggle italic', { italic: !currentItalic })}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { fontStyle: 'italic', fontWeight: '700', color: currentItalic ? theme.accent : theme.textPrimary }]}>I</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => {
              const next = currentAlign === 'left' ? 'center' : currentAlign === 'center' ? 'right' : 'left';
              patchSingleProps('Text align', { align: next });
            }}
            style={styles.textBtn}
          >
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>{currentAlign}</Text>
          </AnimatedPillButton>
          {INK_SWATCHES.slice(0, 4).map((swatch) => (
            <AnimatedPillButton
              key={swatch.id}
              onPress={() => patchSingleProps('Text color', { textColor: swatch.color })}
              style={[
                styles.swatchBtn,
                currentColor.toLowerCase() === swatch.color.toLowerCase()
                  ? { borderColor: theme.accent, borderWidth: 2 }
                  : { borderColor: theme.cardBorder, borderWidth: 1 },
              ]}
            >
              <View style={[styles.swatchDot, { backgroundColor: swatch.color }]} />
            </AnimatedPillButton>
          ))}
          <AnimatedPillButton onPress={() => onEditText(primary)} style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.btnLabel, { color: theme.accent }]}>Edit</Text>
          </AnimatedPillButton>
        </>
      );
    }

    if (primary.type === 'connector') {
      const route = typeof props.route === 'string' ? props.route : 'bezier';
      const styleObj = isJsonObject(props.style) ? props.style : {};
      const arrowheads = typeof styleObj.arrowheads === 'string' ? styleObj.arrowheads : 'target';
      const routes: readonly { readonly id: BuiltinConnectorRoute; readonly label: string }[] = [
        { id: 'straight', label: 'Straight' },
        { id: 'bezier', label: 'Curve' },
        { id: 'smoothstep', label: 'Elbow' },
      ];
      const arrows = [
        { id: 'none', label: '—' },
        { id: 'target', label: '→' },
        { id: 'both', label: '↔' },
      ] as const;

      return (
        <>
          {routes.map((item) => {
            const active = route === item.id;
            return (
              <AnimatedPillButton
                key={item.id}
                active={active}
                theme={theme}
                onPress={() => patchSingleProps('Connector route', { route: item.id })}
                style={styles.textBtn}
              >
                <Text style={[styles.btnLabel, { color: active ? theme.accent : theme.textPrimary }]}>{item.label}</Text>
              </AnimatedPillButton>
            );
          })}
          <View style={[styles.sep, { backgroundColor: theme.divider }]} />
          {arrows.map((item) => {
            const active = arrowheads === item.id;
            return (
              <AnimatedPillButton
                key={item.id}
                active={active}
                theme={theme}
                onPress={() => patchSingleProps('Connector arrowheads', { style: { ...styleObj, arrowheads: item.id } })}
                style={styles.textBtn}
              >
                <Text style={[styles.btnLabel, { color: active ? theme.accent : theme.textPrimary }]}>{item.label}</Text>
              </AnimatedPillButton>
            );
          })}
          <AnimatedPillButton onPress={() => onEditText(primary)} style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.btnLabel, { color: theme.accent }]}>Label</Text>
          </AnimatedPillButton>
        </>
      );
    }

    if (primary.type === 'image') {
      const isCropping = croppingElementId === primary.id;
      return (
        <AnimatedPillButton
          active={isCropping}
          theme={theme}
          onPress={() => onToggleCrop?.(isCropping ? null : primary.id)}
          testID="context-crop-toggle"
          style={[styles.textBtn, { backgroundColor: isCropping ? theme.accent : theme.accentSoft }]}
        >
          <Text style={[styles.btnLabel, { color: isCropping ? theme.textOnAccent : theme.accent }]}>
            {isCropping ? 'Done Crop' : 'Crop'}
          </Text>
        </AnimatedPillButton>
      );
    }

    if (
      primary.type === BOARD_ELEMENT_TYPES.linkCard
      || primary.type === BOARD_ELEMENT_TYPES.fileCard
      || primary.type === 'video'
      || primary.type === 'audio'
    ) {
      const actionLabel = primary.type === 'video' || primary.type === 'audio' ? 'Play' : 'Open';
      return (
        <AnimatedPillButton
          onPress={() => onOpenMedia?.(primary)}
          testID="context-open-media"
          style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}
        >
          <Text style={[styles.btnLabel, { color: theme.accent }]}>{actionLabel}</Text>
        </AnimatedPillButton>
      );
    }

    if (primary.type === 'group') {
      return (
        <AnimatedPillButton
          onPress={() => onUngroup(primary.id)}
          style={[styles.textBtn, { backgroundColor: theme.accentSoft }]}
        >
          <Text style={[styles.btnLabel, { color: theme.accent }]}>Ungroup</Text>
        </AnimatedPillButton>
      );
    }

    return null;
  };

  const renderMultiControls = () => {
    if (count < 2) return null;
    return (
      <>
        <View style={[styles.countChip, { backgroundColor: theme.accentSoft }]}>
          <Text style={[styles.countText, { color: theme.accent }]}>{count} selected</Text>
        </View>
        <AnimatedPillButton onPress={onGroup} style={styles.textBtn}>
          <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>Group</Text>
        </AnimatedPillButton>
        <AnimatedPillButton onPress={() => onArrange('align-left')} style={styles.textBtn}>
          <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>Left</Text>
        </AnimatedPillButton>
        <AnimatedPillButton onPress={() => onArrange('align-center-x')} style={styles.textBtn}>
          <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>Center</Text>
        </AnimatedPillButton>
        <AnimatedPillButton onPress={() => onArrange('align-top')} style={styles.textBtn}>
          <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>Top</Text>
        </AnimatedPillButton>
        {count >= 3 ? (
          <AnimatedPillButton onPress={() => onArrange('distribute-x')} style={styles.textBtn}>
            <Text style={[styles.btnLabel, { color: theme.textPrimary }]}>Dist H</Text>
          </AnimatedPillButton>
        ) : null}
      </>
    );
  };

  return (
    <>
      <FadeSlideOverlay visible={visible && count > 0} offsetY={-10} style={styles.wrapper}>
        <View style={[glassPillStyle(theme), styles.pill]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            {count === 1 ? renderSingleControls() : renderMultiControls()}

            <View style={[styles.sep, { backgroundColor: theme.divider }]} />

            <AnimatedPillButton onPress={() => setArrangeOpen(true)} accessibilityLabel="Arrange and transform" style={styles.iconBtn}>
              <MoreDotsIcon size={16} color={theme.textPrimary} />
            </AnimatedPillButton>

            <AnimatedPillButton
              active={anyLocked}
              theme={theme}
              onPress={() => onToggleLock(!anyLocked)}
              accessibilityLabel={anyLocked ? 'Unlock selection' : 'Lock selection'}
              style={styles.iconBtn}
            >
              <LockIcon size={15} color={anyLocked ? theme.accent : theme.textPrimary} locked={anyLocked} />
            </AnimatedPillButton>

            <AnimatedPillButton onPress={onDuplicate} accessibilityLabel="Duplicate selection" style={styles.iconBtn}>
              <DuplicateIcon size={15} color={theme.textPrimary} />
            </AnimatedPillButton>

            <AnimatedPillButton onPress={onDelete} accessibilityLabel="Delete selection" style={styles.iconBtn}>
              <TrashIcon size={15} color={theme.danger} />
            </AnimatedPillButton>
          </ScrollView>
        </View>
      </FadeSlideOverlay>

      <AdaptiveSheet
        visible={arrangeOpen}
        onClose={() => setArrangeOpen(false)}
        theme={theme}
        title="Arrange & Order"
        maxWidth={360}
      >
        <View style={styles.sheetSection}>
          <Text style={[styles.sheetLabel, { color: theme.textMuted }]}>LAYER ORDER</Text>
          <View style={styles.sheetGrid}>
            <AnimatedPillButton
              onPress={() => { onReorder('bring-to-front'); setArrangeOpen(false); }}
              style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Bring to Front</Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              onPress={() => { onReorder('send-to-back'); setArrangeOpen(false); }}
              style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Send to Back</Text>
            </AnimatedPillButton>
          </View>
        </View>

        <View style={styles.sheetSection}>
          <Text style={[styles.sheetLabel, { color: theme.textMuted }]}>TRANSFORM</Text>
          <View style={styles.sheetGrid}>
            <AnimatedPillButton
              onPress={() => { onFlip('x'); setArrangeOpen(false); }}
              style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Flip Horizontal</Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              onPress={() => { onFlip('y'); setArrangeOpen(false); }}
              style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Flip Vertical</Text>
            </AnimatedPillButton>
          </View>
        </View>

        {count >= 2 ? (
          <View style={styles.sheetSection}>
            <Text style={[styles.sheetLabel, { color: theme.textMuted }]}>ALIGN & DISTRIBUTE</Text>
            <View style={styles.sheetGrid}>
              {(
                [
                  ['align-left', 'Align Left'],
                  ['align-center-x', 'Align Center'],
                  ['align-right', 'Align Right'],
                  ['align-top', 'Align Top'],
                  ['align-center-y', 'Align Middle'],
                  ['align-bottom', 'Align Bottom'],
                ] as const
              ).map(([op, label]) => (
                <AnimatedPillButton
                  key={op}
                  onPress={() => { onArrange(op); setArrangeOpen(false); }}
                  style={[styles.sheetBtnSmall, { backgroundColor: theme.surfaceMuted }]}
                >
                  <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>{label}</Text>
                </AnimatedPillButton>
              ))}
              {count >= 3 ? (
                <>
                  <AnimatedPillButton
                    onPress={() => { onArrange('distribute-x'); setArrangeOpen(false); }}
                    style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
                  >
                    <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Distribute Horizontally</Text>
                  </AnimatedPillButton>
                  <AnimatedPillButton
                    onPress={() => { onArrange('distribute-y'); setArrangeOpen(false); }}
                    style={[styles.sheetBtn, { backgroundColor: theme.surfaceMuted }]}
                  >
                    <Text style={[styles.sheetBtnText, { color: theme.textPrimary }]}>Distribute Vertically</Text>
                  </AnimatedPillButton>
                </>
              ) : null}
            </View>
          </View>
        ) : null}
      </AdaptiveSheet>
    </>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    maxWidth: '96%',
  },
  pill: {
    height: 44,
    maxWidth: '100%',
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  scrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 2,
  },
  swatchBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    padding: 2.5,
  },
  swatchDot: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
  },
  textBtn: {
    height: 32,
    paddingHorizontal: 9,
  },
  btnLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  iconBtn: {
    width: 32,
    height: 32,
  },
  sep: {
    width: 1,
    height: 20,
    marginHorizontal: 2,
  },
  countChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  countText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sheetSection: {
    marginBottom: 14,
  },
  sheetLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  sheetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetBtn: {
    width: '48%',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  sheetBtnSmall: {
    width: '31%',
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  sheetBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
  },
});
