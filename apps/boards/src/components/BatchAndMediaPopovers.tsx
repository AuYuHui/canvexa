import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  buildShapeContour, PHOTO_MASK_SHAPES, searchShapePresets, STICKY_COLORS,
  type BoardShapeKind, type BoardTextAlign, type PhotoMaskShapeKind,
} from '../elements';
import { ShapeContourIcon } from './ShapeContourIcon';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { CheckIcon } from './ui/icons';
import { INK_SWATCHES, SHAPE_FILL_SWATCHES, TEXT_COLOR_SWATCHES, type BoardsTheme } from './ui/theme';

const OPACITY_PRESETS: readonly number[] = Object.freeze([0.25, 0.5, 0.75, 1]);

export interface ChangeShapePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly currentKind: BoardShapeKind;
  readonly onSelectKind: (kind: BoardShapeKind) => void;
}

export function ChangeShapePopover({
  visible,
  onClose,
  theme,
  currentKind,
  onSelectKind,
}: ChangeShapePopoverProps) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => searchShapePresets(query), [query]);

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Change Shape" maxWidth={380} anchored>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search shapes..."
        placeholderTextColor={theme.textMuted}
        testID="change-shape-search-input"
        style={[
          styles.searchInput,
          { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
        ]}
      />
      <ScrollView showsVerticalScrollIndicator={false} style={styles.shapeScroll} contentContainerStyle={styles.shapeGrid}>
        {filtered.map((preset) => {
          const active = preset.kind === currentKind;
          return (
            <AnimatedPillButton
              key={preset.kind}
              active={active}
              theme={theme}
              onPress={() => {
                onSelectKind(preset.kind);
                onClose();
              }}
              accessibilityLabel={`Change to ${preset.label}`}
              testID={`change-shape-${preset.kind}`}
              style={[
                styles.shapeTile,
                {
                  backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                  borderColor: active ? theme.accent : theme.cardBorder,
                },
              ]}
            >
              <ShapeContourIcon
                contours={[buildShapeContour(preset.kind, 100, 100)]}
                size={24}
                color={theme.accent}
              />
              <Text style={[styles.shapeLabel, { color: active ? theme.accent : theme.textPrimary }]} numberOfLines={1}>
                {preset.label}
              </Text>
            </AnimatedPillButton>
          );
        })}
      </ScrollView>
    </AdaptiveSheet>
  );
}

export interface ImageStylePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly cornerRadius: number;
  readonly shadow: boolean;
  readonly opacity: number;
  readonly currentMask?: PhotoMaskShapeKind;
  readonly onSelectMask?: (maskKind: PhotoMaskShapeKind) => void;
  readonly onChangeCornerRadius: (radius: number) => void;
  readonly onToggleShadow: (shadow: boolean) => void;
  readonly onChangeOpacity: (opacity: number) => void;
}

export function ImageStylePopover({
  visible,
  onClose,
  theme,
  cornerRadius,
  shadow,
  opacity,
  currentMask = 'none',
  onSelectMask,
  onChangeCornerRadius,
  onToggleShadow,
  onChangeOpacity,
}: ImageStylePopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Image Style" maxWidth={340} anchored>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.imageScroll}>
        {onSelectMask ? (
          <View style={styles.section}>
            <Text style={[styles.label, { color: theme.textMuted }]}>MASK WITH SHAPE</Text>
            <View style={styles.maskGrid}>
              {PHOTO_MASK_SHAPES.map((opt) => {
                const active = currentMask === opt.kind;
                return (
                  <AnimatedPillButton
                    key={opt.kind}
                    active={active}
                    theme={theme}
                    onPress={() => onSelectMask(opt.kind)}
                    testID={`image-style-mask-${opt.kind}`}
                    style={[
                      styles.maskChip,
                      {
                        backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                        borderColor: active ? theme.accent : theme.cardBorder,
                      },
                    ]}
                  >
                    <ShapeContourIcon
                      contours={[buildShapeContour(opt.kind === 'none' ? 'rect' : opt.kind, 100, 100)]}
                      size={18}
                      color={active ? theme.accent : theme.textPrimary}
                    />
                    <Text style={[styles.shapeLabel, { color: active ? theme.accent : theme.textSecondary }]} numberOfLines={1}>
                      {opt.label}
                    </Text>
                  </AnimatedPillButton>
                );
              })}
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>CORNER RADIUS</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{cornerRadius}px</Text>
        </View>
        <View style={styles.stepperRow}>
          <AnimatedPillButton
            onPress={() => onChangeCornerRadius(Math.max(0, cornerRadius - 4))}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>−</Text>
          </AnimatedPillButton>
          {([0, 8, 16, 24, 36] as const).map((r) => (
            <AnimatedPillButton
              key={r}
              active={cornerRadius === r}
              theme={theme}
              onPress={() => onChangeCornerRadius(r)}
              testID={`image-radius-${r}`}
              style={[styles.numChip, { backgroundColor: cornerRadius === r ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: cornerRadius === r ? theme.accent : theme.textPrimary }]}>{r}</Text>
            </AnimatedPillButton>
          ))}
          <AnimatedPillButton
            onPress={() => onChangeCornerRadius(Math.min(64, cornerRadius + 4))}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>OPACITY</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{Math.round(opacity * 100)}%</Text>
        </View>
        <View style={styles.rowGap}>
          {OPACITY_PRESETS.map((val) => {
            const active = Math.abs(opacity - val) < 0.05;
            return (
              <AnimatedPillButton
                key={val}
                active={active}
                theme={theme}
                onPress={() => onChangeOpacity(val)}
                style={[styles.flexBtn, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>
                  {Math.round(val * 100)}%
                </Text>
              </AnimatedPillButton>
            );
          })}
        </View>
      </View>

      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Shadow</Text>
        <Switch
          value={shadow}
          onValueChange={onToggleShadow}
          testID="image-shadow-switch"
          trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
        />
      </View>
      </ScrollView>
    </AdaptiveSheet>
  );
}

export interface BatchColorPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly mode: 'fill' | 'sticky' | 'ink';
  readonly currentColor?: string;
  readonly onSelectColor: (color: string, textColor?: string) => void;
}

export function BatchColorPopover({
  visible,
  onClose,
  theme,
  mode,
  currentColor = '',
  onSelectColor,
}: BatchColorPopoverProps) {
  const title = mode === 'ink' ? 'Stroke Color' : mode === 'sticky' ? 'Sticky Colors' : 'Batch Color';
  const swatches = mode === 'sticky'
    ? STICKY_COLORS.map((s) => ({ id: s.id, name: s.name, color: s.fill, text: s.text }))
    : mode === 'ink'
      ? INK_SWATCHES.map((s) => ({ id: s.id, name: s.name, color: s.color, text: undefined }))
      : SHAPE_FILL_SWATCHES.map((s) => ({ id: s.id, name: s.id, color: s.color, text: undefined }));

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title={title} maxWidth={310} anchored>
      <View style={styles.swatchGrid}>
        {swatches.map((swatch) => {
          const active = currentColor.length > 0 && currentColor.toLowerCase() === swatch.color.toLowerCase();
          return (
            <AnimatedPillButton
              key={swatch.id}
              onPress={() => {
                onSelectColor(swatch.color, swatch.text);
                onClose();
              }}
              accessibilityLabel={`${swatch.name} color`}
              testID={`batch-color-${swatch.id}`}
              style={[
                styles.circleSwatch,
                {
                  backgroundColor: swatch.color,
                  borderColor: active ? theme.accent : theme.cardBorder,
                  borderWidth: active ? 2.5 : 1,
                },
              ]}
            >
              {active ? <CheckIcon size={14} color={swatch.color === '#FFFFFF' ? '#0F172A' : '#FFFFFF'} /> : null}
            </AnimatedPillButton>
          );
        })}
      </View>
    </AdaptiveSheet>
  );
}

export interface BatchTextPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly onAdjustSize: (delta: number) => void;
  readonly onToggleBold: () => void;
  readonly onToggleItalic: () => void;
  readonly onToggleUnderline: () => void;
  readonly onAlign: (align: BoardTextAlign) => void;
  readonly onSelectTextColor: (color: string) => void;
}

export function BatchTextPopover({
  visible,
  onClose,
  theme,
  onAdjustSize,
  onToggleBold,
  onToggleItalic,
  onToggleUnderline,
  onAlign,
  onSelectTextColor,
}: BatchTextPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Batch Text Format" maxWidth={330} anchored>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>STYLE & SIZE</Text>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            onPress={() => onAdjustSize(-2)}
            testID="batch-text-smaller"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>A−</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => onAdjustSize(2)}
            testID="batch-text-larger"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>A+</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={onToggleBold}
            testID="batch-text-bold"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { fontWeight: '800', color: theme.textPrimary }]}>B</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={onToggleItalic}
            testID="batch-text-italic"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { fontStyle: 'italic', color: theme.textPrimary }]}>I</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={onToggleUnderline}
            testID="batch-text-underline"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { textDecorationLine: 'underline', color: theme.textPrimary }]}>U</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>ALIGNMENT</Text>
        <View style={styles.rowGap}>
          {(['left', 'center', 'right'] as const).map((a) => (
            <AnimatedPillButton
              key={a}
              onPress={() => onAlign(a)}
              style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>
                {a === 'left' ? 'Left' : a === 'center' ? 'Center' : 'Right'}
              </Text>
            </AnimatedPillButton>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>TEXT COLOR</Text>
        <View style={styles.swatchGrid}>
          {TEXT_COLOR_SWATCHES.map((swatch) => (
            <AnimatedPillButton
              key={swatch.id}
              onPress={() => onSelectTextColor(swatch.color)}
              style={[
                styles.circleSwatch,
                { backgroundColor: swatch.color, borderColor: theme.cardBorder, borderWidth: 1 },
              ]}
            >
              <View />
            </AnimatedPillButton>
          ))}
        </View>
      </View>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  searchInput: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13.5,
    marginBottom: 10,
  },
  imageScroll: {
    maxHeight: 420,
  },
  maskGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  maskChip: {
    width: '31%',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 4,
    gap: 3,
    alignItems: 'center',
  },
  shapeScroll: {
    maxHeight: 340,
  },
  shapeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 6,
  },
  shapeTile: {
    width: '31%',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    gap: 5,
  },
  shapeLabel: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  section: {
    marginBottom: 14,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  valueLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  rowGap: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 11,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  styleGlyph: {
    fontSize: 15,
    fontWeight: '700',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  stepBtn: {
    width: 36,
    height: 34,
    borderRadius: 10,
  },
  stepGlyph: {
    fontSize: 18,
    fontWeight: '600',
  },
  numChip: {
    flex: 1,
    height: 34,
    borderRadius: 10,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  circleSwatch: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
});
