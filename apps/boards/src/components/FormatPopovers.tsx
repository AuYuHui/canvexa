import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import type { TextSpanStyle } from '@canvexa/core';
import {
  SHAPE_FILL_SWATCHES, STICKY_COLORS,
  type BoardShapeGradient, type BoardStrokeStyle, type BoardTextVerticalAlign,
} from '../elements';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { CheckIcon, ColorWheelIcon } from './ui/icons';
import { TEXT_COLOR_SWATCHES, type BoardsTheme } from './ui/theme';

export type FormatPopoverKind =
  | null
  | 'sticky-fill'
  | 'shape-fill'
  | 'shape-border'
  | 'change-shape'
  | 'text-format'
  | 'text-color'
  | 'text-size'
  | 'connector-stroke'
  | 'connector-ends'
  | 'connector-style'
  | 'image-style'
  | 'table-layout'
  | 'table-style'
  | 'table-text'
  | 'batch-color'
  | 'batch-text'
  | 'arrange'
  | 'more';

const FONT_FAMILIES: readonly { readonly id: string | undefined; readonly label: string }[] = Object.freeze([
  { id: undefined, label: 'System' },
  { id: 'Georgia', label: 'Serif' },
  { id: 'Helvetica Neue', label: 'Clean' },
  { id: 'Courier New', label: 'Mono' },
]);

const FONT_SIZE_PRESETS: readonly number[] = Object.freeze([12, 14, 16, 18, 20, 24, 28, 36, 48]);
const OPACITY_PRESETS: readonly number[] = Object.freeze([0.25, 0.5, 0.75, 1]);

const GRADIENT_PRESETS: readonly {
  readonly id: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
}[] = Object.freeze([
  { id: 'ocean', label: 'Ocean', from: '#38BDF8', to: '#007AFF' },
  { id: 'sunset', label: 'Sunset', from: '#FB923C', to: '#EC4899' },
  { id: 'mint', label: 'Mint', from: '#34D399', to: '#0D9488' },
  { id: 'lavender', label: 'Violet', from: '#C084FC', to: '#6366F1' },
]);

const STROKE_STYLES: readonly { readonly id: BoardStrokeStyle; readonly label: string }[] = Object.freeze([
  { id: 'none', label: 'None' },
  { id: 'solid', label: 'Solid' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'dashed', label: 'Dashed' },
]);

function buildLinearGradient(
  fromColor: string,
  toColor: string,
  width: number,
  height: number,
): BoardShapeGradient {
  return {
    kind: 'linear',
    from: [0, 0],
    to: [Math.max(1, width), Math.max(1, height)],
    stops: [
      { offset: 0, color: fromColor },
      { offset: 1, color: toColor },
    ],
  };
}

export interface StickyFillPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly currentFill: string;
  readonly onSelectColor: (fill: string, textColor: string) => void;
}

export function StickyFillPopover({
  visible,
  onClose,
  theme,
  currentFill,
  onSelectColor,
}: StickyFillPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Sticky Color" maxWidth={300} anchored>
      <View style={styles.stickyGrid}>
        {STICKY_COLORS.map((preset) => {
          const active = currentFill.toLowerCase() === preset.fill.toLowerCase();
          return (
            <AnimatedPillButton
              key={preset.id}
              onPress={() => {
                onSelectColor(preset.fill, preset.text);
                onClose();
              }}
              accessibilityLabel={`${preset.name} sticky color`}
              testID={`sticky-color-${preset.id}`}
              style={[
                styles.largeSwatch,
                {
                  backgroundColor: preset.fill,
                  borderColor: active ? theme.accent : theme.cardBorder,
                  borderWidth: active ? 2.5 : 1,
                },
              ]}
            >
              {active ? <CheckIcon size={16} color={preset.text} /> : null}
            </AnimatedPillButton>
          );
        })}
      </View>
    </AdaptiveSheet>
  );
}

export interface ShapeFillPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly currentFill: string;
  readonly hasGradient: boolean;
  readonly currentOpacity: number;
  readonly shapeWidth: number;
  readonly shapeHeight: number;
  readonly onSelectFill: (fill: string, textColor: string) => void;
  readonly onToggleGradient: (gradient: BoardShapeGradient | null) => void;
  readonly onChangeOpacity: (opacity: number) => void;
  readonly onOpenCustomColor?: () => void;
}

export function ShapeFillPopover({
  visible,
  onClose,
  theme,
  currentFill,
  hasGradient,
  currentOpacity,
  shapeWidth,
  shapeHeight,
  onSelectFill,
  onToggleGradient,
  onChangeOpacity,
  onOpenCustomColor,
}: ShapeFillPopoverProps) {
  const colorSwatches = SHAPE_FILL_SWATCHES.filter((s) => s.fill !== 'transparent' && s.fill !== '');
  const isNoFill = !hasGradient && (currentFill === '' || currentFill === 'transparent');

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Fill" maxWidth={320} anchored>
      <View style={styles.swatchGrid6}>
        {colorSwatches.map((swatch) => {
          const active = !hasGradient && currentFill.toLowerCase() === swatch.fill.toLowerCase();
          return (
            <AnimatedPillButton
              key={swatch.id}
              onPress={() => onSelectFill(swatch.fill, swatch.text)}
              accessibilityLabel={`${swatch.name} fill`}
              testID={`shape-fill-${swatch.id}`}
              style={[
                styles.circleSwatch,
                {
                  backgroundColor: swatch.fill,
                  borderColor: active ? theme.accent : theme.cardBorder,
                  borderWidth: active ? 2.5 : 1,
                },
              ]}
            >
              {active ? <CheckIcon size={14} color={swatch.text} /> : null}
            </AnimatedPillButton>
          );
        })}
        {onOpenCustomColor ? (
          <AnimatedPillButton
            onPress={() => {
              onClose();
              onOpenCustomColor();
            }}
            accessibilityLabel="Custom fill color wheel"
            testID="shape-fill-custom-color"
            style={[styles.circleSwatch, { borderColor: theme.cardBorder, borderWidth: 1 }]}
          >
            <ColorWheelIcon size={24} />
          </AnimatedPillButton>
        ) : null}
      </View>

      <View style={styles.rowGap}>
        <AnimatedPillButton
          active={isNoFill}
          theme={theme}
          onPress={() => onSelectFill('transparent', '#0F172A')}
          testID="shape-fill-none"
          style={[styles.flexBtn, { backgroundColor: isNoFill ? theme.accentSoft : theme.surfaceMuted }]}
        >
          <Text style={[styles.chipText, { color: isNoFill ? theme.accent : theme.textPrimary }]}>No Fill</Text>
        </AnimatedPillButton>

        <AnimatedPillButton
          active={hasGradient}
          theme={theme}
          onPress={() => {
            if (hasGradient) {
              onToggleGradient(null);
            } else {
              const first = GRADIENT_PRESETS[0];
              onToggleGradient(buildLinearGradient(first.from, first.to, shapeWidth, shapeHeight));
            }
          }}
          testID="shape-gradient-toggle"
          style={[styles.flexBtn, { backgroundColor: hasGradient ? theme.accentSoft : theme.surfaceMuted }]}
        >
          <Text style={[styles.chipText, { color: hasGradient ? theme.accent : theme.textPrimary }]}>Gradient</Text>
        </AnimatedPillButton>
      </View>

      {hasGradient ? (
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>GRADIENT PRESETS</Text>
          <View style={styles.rowGap}>
            {GRADIENT_PRESETS.map((preset) => (
              <AnimatedPillButton
                key={preset.id}
                onPress={() => onToggleGradient(buildLinearGradient(preset.from, preset.to, shapeWidth, shapeHeight))}
                style={[styles.gradChip, { backgroundColor: preset.from, borderColor: preset.to }]}
              >
                <Text style={styles.gradChipText}>{preset.label}</Text>
              </AnimatedPillButton>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>OPACITY</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{Math.round(currentOpacity * 100)}%</Text>
        </View>
        <View style={styles.rowGap}>
          {OPACITY_PRESETS.map((val) => {
            const active = Math.abs(currentOpacity - val) < 0.05;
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
    </AdaptiveSheet>
  );
}

export interface ShapeBorderPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly strokeStyle: BoardStrokeStyle;
  readonly strokeWidth: number;
  readonly strokeColor: string;
  readonly cornerRadius: number;
  readonly showCornerRadius: boolean;
  readonly shadow: boolean;
  readonly onChangeStrokeStyle: (style: BoardStrokeStyle) => void;
  readonly onChangeStrokeWidth: (width: number) => void;
  readonly onChangeStrokeColor: (color: string) => void;
  readonly onChangeCornerRadius: (radius: number) => void;
  readonly onToggleShadow: (shadow: boolean) => void;
  readonly onOpenCustomColor?: () => void;
}

export function ShapeBorderPopover({
  visible,
  onClose,
  theme,
  strokeStyle,
  strokeWidth,
  strokeColor,
  cornerRadius,
  showCornerRadius,
  shadow,
  onChangeStrokeStyle,
  onChangeStrokeWidth,
  onChangeStrokeColor,
  onChangeCornerRadius,
  onToggleShadow,
  onOpenCustomColor,
}: ShapeBorderPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Border & Style" maxWidth={330} anchored>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>BORDER STYLE</Text>
        <View style={styles.rowGap}>
          {STROKE_STYLES.map((item) => {
            const active = strokeStyle === item.id;
            return (
              <AnimatedPillButton
                key={item.id}
                active={active}
                theme={theme}
                onPress={() => onChangeStrokeStyle(item.id)}
                testID={`shape-border-${item.id}`}
                style={[styles.flexBtn, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>
                  {item.label}
                </Text>
              </AnimatedPillButton>
            );
          })}
        </View>
      </View>

      {strokeStyle !== 'none' ? (
        <>
          <View style={styles.section}>
            <View style={styles.rowBetween}>
              <Text style={[styles.label, { color: theme.textMuted }]}>THICKNESS</Text>
              <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{strokeWidth}pt</Text>
            </View>
            <View style={styles.stepperRow}>
              <AnimatedPillButton
                onPress={() => onChangeStrokeWidth(Math.max(1, strokeWidth - 1))}
                style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>−</Text>
              </AnimatedPillButton>
              {([1, 2, 4, 6, 8] as const).map((w) => (
                <AnimatedPillButton
                  key={w}
                  active={strokeWidth === w}
                  theme={theme}
                  onPress={() => onChangeStrokeWidth(w)}
                  style={[styles.numChip, { backgroundColor: strokeWidth === w ? theme.accentSoft : theme.surfaceMuted }]}
                >
                  <Text style={[styles.chipText, { color: strokeWidth === w ? theme.accent : theme.textPrimary }]}>
                    {w}
                  </Text>
                </AnimatedPillButton>
              ))}
              <AnimatedPillButton
                onPress={() => onChangeStrokeWidth(Math.min(16, strokeWidth + 1))}
                style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
              </AnimatedPillButton>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: theme.textMuted }]}>BORDER COLOR</Text>
            <View style={styles.swatchGrid6}>
              {TEXT_COLOR_SWATCHES.map((swatch) => {
                const active = strokeColor.toLowerCase() === swatch.color.toLowerCase();
                return (
                  <AnimatedPillButton
                    key={swatch.id}
                    onPress={() => onChangeStrokeColor(swatch.color)}
                    accessibilityLabel={`Border ${swatch.name}`}
                    style={[
                      styles.circleSwatch,
                      {
                        backgroundColor: swatch.color,
                        borderColor: active ? theme.accent : theme.cardBorder,
                        borderWidth: active ? 2.5 : 1,
                      },
                    ]}
                  >
                    {active ? <CheckIcon size={13} color={swatch.color === '#FFFFFF' ? '#0F172A' : '#FFFFFF'} /> : null}
                  </AnimatedPillButton>
                );
              })}
              {onOpenCustomColor ? (
                <AnimatedPillButton
                  onPress={() => {
                    onClose();
                    onOpenCustomColor();
                  }}
                  accessibilityLabel="Custom border color wheel"
                  testID="shape-border-custom-color"
                  style={[styles.circleSwatch, { borderColor: theme.cardBorder, borderWidth: 1 }]}
                >
                  <ColorWheelIcon size={24} />
                </AnimatedPillButton>
              ) : null}
            </View>
          </View>
        </>
      ) : null}

      {showCornerRadius ? (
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
            {([0, 8, 16, 24, 40] as const).map((r) => (
              <AnimatedPillButton
                key={r}
                active={cornerRadius === r}
                theme={theme}
                onPress={() => onChangeCornerRadius(r)}
                style={[styles.numChip, { backgroundColor: cornerRadius === r ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: cornerRadius === r ? theme.accent : theme.textPrimary }]}>
                  {r}
                </Text>
              </AnimatedPillButton>
            ))}
            <AnimatedPillButton
              onPress={() => onChangeCornerRadius(Math.min(48, cornerRadius + 4))}
              style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
            </AnimatedPillButton>
          </View>
        </View>
      ) : null}

      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Shadow</Text>
        <Switch value={shadow} onValueChange={onToggleShadow} trackColor={{ false: theme.surfaceMuted, true: theme.accent }} />
      </View>
    </AdaptiveSheet>
  );
}

export interface TextFormatPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly fontSize: number;
  readonly fontFamily?: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly align: 'left' | 'center' | 'right' | 'justify';
  readonly vAlign: BoardTextVerticalAlign;
  readonly indentLevel?: number;
  readonly autoFitText?: boolean;
  readonly showAutoFit?: boolean;
  readonly textColor: string;
  readonly showTextColor?: boolean;
  readonly hasInlineSelection?: boolean;
  readonly onPatchText: (patch: Record<string, unknown>, removeKeys?: readonly string[]) => void;
  readonly onFormatInlineSpan?: (patch: Partial<TextSpanStyle>) => void;
  readonly onToggleList: (mode: 'bullet' | 'number') => void;
  readonly onOpenFullEditor: () => void;
}

export function TextFormatPopover({
  visible,
  onClose,
  theme,
  fontSize,
  fontFamily,
  bold,
  italic,
  underline,
  strikethrough,
  align,
  vAlign,
  indentLevel = 0,
  autoFitText = true,
  showAutoFit = false,
  textColor,
  showTextColor = false,
  hasInlineSelection = false,
  onPatchText,
  onFormatInlineSpan,
  onToggleList,
  onOpenFullEditor,
}: TextFormatPopoverProps) {
  const applyStyleAction = (spanPatch: Partial<TextSpanStyle>, wholePatch: Record<string, unknown>) => {
    if (hasInlineSelection && onFormatInlineSpan) {
      onFormatInlineSpan(spanPatch);
    } else {
      onPatchText(wholePatch);
    }
  };

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title={hasInlineSelection ? 'Selection Format' : 'Text Format'} maxWidth={340} anchored>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.textScroll}>
      <View style={styles.section}>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            active={bold}
            theme={theme}
            onPress={() => applyStyleAction({ fontWeight: bold ? 400 : 700 }, { fontWeight: bold ? 400 : 700 })}
            testID="format-bold"
            style={[styles.flexBtn, { backgroundColor: bold ? theme.accentSoft : theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { fontWeight: '800', color: bold ? theme.accent : theme.textPrimary }]}>B</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            active={italic}
            theme={theme}
            onPress={() => applyStyleAction({ fontSlant: italic ? 'normal' : 'italic' }, { italic: !italic })}
            testID="format-italic"
            style={[styles.flexBtn, { backgroundColor: italic ? theme.accentSoft : theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { fontStyle: 'italic', color: italic ? theme.accent : theme.textPrimary }]}>I</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            active={underline}
            theme={theme}
            onPress={() => applyStyleAction({ decoration: underline ? 'none' : 'underline' }, { underline: !underline })}
            testID="format-underline"
            style={[styles.flexBtn, { backgroundColor: underline ? theme.accentSoft : theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { textDecorationLine: 'underline', color: underline ? theme.accent : theme.textPrimary }]}>U</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            active={strikethrough}
            theme={theme}
            onPress={() => applyStyleAction({ decoration: strikethrough ? 'none' : 'line-through' }, { strikethrough: !strikethrough })}
            testID="format-strike"
            style={[styles.flexBtn, { backgroundColor: strikethrough ? theme.accentSoft : theme.surfaceMuted }]}
          >
            <Text style={[styles.styleGlyph, { textDecorationLine: 'line-through', color: strikethrough ? theme.accent : theme.textPrimary }]}>S</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>SIZE</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{fontSize}pt</Text>
        </View>
        <View style={styles.stepperRow}>
          <AnimatedPillButton
            onPress={() => onPatchText({ fontSize: Math.max(10, fontSize - 2) })}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>−</Text>
          </AnimatedPillButton>
          {([14, 18, 24, 32] as const).map((sz) => (
            <AnimatedPillButton
              key={sz}
              active={fontSize === sz}
              theme={theme}
              onPress={() => onPatchText({ fontSize: sz })}
              style={[styles.numChip, { backgroundColor: fontSize === sz ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: fontSize === sz ? theme.accent : theme.textPrimary }]}>{sz}</Text>
            </AnimatedPillButton>
          ))}
          <AnimatedPillButton
            onPress={() => onPatchText({ fontSize: Math.min(72, fontSize + 2) })}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>FONT</Text>
        <View style={styles.rowGap}>
          {FONT_FAMILIES.map((f) => {
            const active = fontFamily === f.id;
            return (
              <AnimatedPillButton
                key={f.label}
                active={active}
                theme={theme}
                onPress={() => (f.id ? onPatchText({ fontFamily: f.id }) : onPatchText({}, ['fontFamily']))}
                style={[styles.flexBtn, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>{f.label}</Text>
              </AnimatedPillButton>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>ALIGNMENT</Text>
        <View style={styles.rowGap}>
          {(['left', 'center', 'right', 'justify'] as const).map((a) => (
            <AnimatedPillButton
              key={a}
              active={align === a}
              theme={theme}
              onPress={() => onPatchText({ align: a })}
              testID={`align-${a}`}
              style={[styles.flexBtn, { backgroundColor: align === a ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: align === a ? theme.accent : theme.textPrimary }]}>
                {a === 'left' ? 'Left' : a === 'center' ? 'Center' : a === 'right' ? 'Right' : 'Justify'}
              </Text>
            </AnimatedPillButton>
          ))}
        </View>
        <View style={[styles.rowGap, { marginTop: 6 }]}>
          {(['top', 'middle', 'bottom'] as const).map((va) => (
            <AnimatedPillButton
              key={va}
              active={vAlign === va}
              theme={theme}
              onPress={() => onPatchText({ vAlign: va })}
              style={[styles.flexBtn, { backgroundColor: vAlign === va ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: vAlign === va ? theme.accent : theme.textPrimary }]}>
                {va === 'top' ? 'Top' : va === 'middle' ? 'Middle' : 'Bottom'}
              </Text>
            </AnimatedPillButton>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>LISTS & INDENT</Text>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            onPress={() => onToggleList('bullet')}
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>• Bullet</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => onToggleList('number')}
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>1. List</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            disabled={indentLevel <= 0}
            onPress={() => onPatchText({ indentLevel: Math.max(0, indentLevel - 1) })}
            testID="indent-dec"
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>⇤</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            disabled={indentLevel >= 4}
            onPress={() => onPatchText({ indentLevel: Math.min(4, indentLevel + 1) })}
            testID="indent-inc"
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>⇥</Text>
          </AnimatedPillButton>
        </View>
      </View>

      {showAutoFit ? (
        <View style={[styles.switchRow, { borderTopColor: theme.divider, marginBottom: 10 }]}>
          <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Auto-Fit Text</Text>
          <Switch
            value={autoFitText}
            onValueChange={(next) => onPatchText({ autoFitText: next })}
            testID="sticky-auto-fit"
            trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
          />
        </View>
      ) : null}

      {showTextColor ? (
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>TEXT COLOR</Text>
          <View style={styles.swatchGrid6}>
            {TEXT_COLOR_SWATCHES.map((swatch) => {
              const active = textColor.toLowerCase() === swatch.color.toLowerCase();
              return (
                <AnimatedPillButton
                  key={swatch.id}
                  onPress={() => applyStyleAction({ color: swatch.color }, { textColor: swatch.color })}
                  style={[
                    styles.circleSwatch,
                    {
                      backgroundColor: swatch.color,
                      borderColor: active ? theme.accent : theme.cardBorder,
                      borderWidth: active ? 2.5 : 1,
                    },
                  ]}
                >
                  {active ? <CheckIcon size={13} color={swatch.color === '#FFFFFF' ? '#0F172A' : '#FFFFFF'} /> : null}
                </AnimatedPillButton>
              );
            })}
          </View>
        </View>
      ) : null}

      <AnimatedPillButton
        onPress={() => {
          onClose();
          onOpenFullEditor();
        }}
        style={[styles.fullActionBtn, { backgroundColor: theme.accentSoft }]}
      >
        <Text style={[styles.chipText, { color: theme.accent }]}>Edit Text Content</Text>
      </AnimatedPillButton>
      </ScrollView>
    </AdaptiveSheet>
  );
}

export interface TextColorPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly currentColor: string;
  readonly onSelectColor: (color: string) => void;
  readonly onOpenCustomColor?: () => void;
}

export function TextColorPopover({
  visible,
  onClose,
  theme,
  currentColor,
  onSelectColor,
  onOpenCustomColor,
}: TextColorPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Text Color" maxWidth={300} anchored>
      <View style={styles.swatchGrid6}>
        {TEXT_COLOR_SWATCHES.map((swatch) => {
          const active = currentColor.toLowerCase() === swatch.color.toLowerCase();
          return (
            <AnimatedPillButton
              key={swatch.id}
              onPress={() => {
                onSelectColor(swatch.color);
                onClose();
              }}
              accessibilityLabel={`${swatch.name} text color`}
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
        {onOpenCustomColor ? (
          <AnimatedPillButton
            onPress={() => {
              onClose();
              onOpenCustomColor();
            }}
            accessibilityLabel="Custom text color wheel"
            testID="text-color-custom"
            style={[styles.circleSwatch, { borderColor: theme.cardBorder, borderWidth: 1 }]}
          >
            <ColorWheelIcon size={24} />
          </AnimatedPillButton>
        ) : null}
      </View>
    </AdaptiveSheet>
  );
}

export interface TextSizePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly fontSize: number;
  readonly onSelectSize: (size: number) => void;
}

export function TextSizePopover({
  visible,
  onClose,
  theme,
  fontSize,
  onSelectSize,
}: TextSizePopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Font Size" maxWidth={280} anchored>
      <View style={styles.stepperRow}>
        <AnimatedPillButton
          onPress={() => onSelectSize(Math.max(10, fontSize - 2))}
          style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>−</Text>
        </AnimatedPillButton>
        <Text style={[styles.valueLabel, { color: theme.textPrimary, fontSize: 16 }]}>{fontSize}pt</Text>
        <AnimatedPillButton
          onPress={() => onSelectSize(Math.min(72, fontSize + 2))}
          style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
        </AnimatedPillButton>
      </View>
      <View style={[styles.sizeGrid, { marginTop: 10 }]}>
        {FONT_SIZE_PRESETS.map((sz) => {
          const active = fontSize === sz;
          return (
            <AnimatedPillButton
              key={sz}
              active={active}
              theme={theme}
              onPress={() => {
                onSelectSize(sz);
                onClose();
              }}
              style={[styles.sizeChip, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>{sz}pt</Text>
            </AnimatedPillButton>
          );
        })}
      </View>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  textScroll: {
    maxHeight: 440,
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
    paddingHorizontal: 8,
    borderRadius: 12,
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
  stickyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  largeSwatch: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  swatchGrid6: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 12,
  },
  circleSwatch: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  gradChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  gradChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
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
  fullActionBtn: {
    paddingVertical: 11,
    borderRadius: 12,
    marginTop: 2,
  },
  sizeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sizeChip: {
    width: '30.5%',
    paddingVertical: 9,
    borderRadius: 10,
  },
});
