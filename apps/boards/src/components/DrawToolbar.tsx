import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { CanvasPenStyle } from '@canvexa/react-native';
import { ColorPickerSheet } from './ColorPickerSheet';
import { AnimatedPillButton, SpringPopView } from './ui/MotionPrimitives';
import { CheckIcon, ColorWheelIcon, DrawIcon, EraserIcon, MarqueeIcon } from './ui/icons';
import { glassPanelStyle, INK_SWATCHES, type BoardsTheme } from './ui/theme';

export type DrawBrushKind = 'pen' | 'pressure' | 'highlighter' | 'lasso' | 'eraser';

export interface DrawState {
  readonly brush: DrawBrushKind;
  readonly color: string;
  readonly widthIndex: number;
}

const STROKE_WIDTHS: readonly { readonly id: string; readonly pen: number; readonly highlighter: number; readonly dotSize: number }[] = Object.freeze([
  { id: 'xs', pen: 2, highlighter: 10, dotSize: 5 },
  { id: 'sm', pen: 4, highlighter: 16, dotSize: 8 },
  { id: 'md', pen: 7, highlighter: 22, dotSize: 11 },
  { id: 'lg', pen: 12, highlighter: 30, dotSize: 14 },
]);

export function resolveCanvasPenStyle(state: DrawState): CanvasPenStyle {
  const entry = STROKE_WIDTHS[state.widthIndex] ?? STROKE_WIDTHS[1];
  if (state.brush === 'highlighter') {
    return {
      color: state.color,
      width: entry.highlighter,
      opacity: 0.38,
      blend: 'multiply',
      pressure: false,
    };
  }
  if (state.brush === 'pressure') {
    return {
      color: state.color,
      width: entry.pen + 1.5,
      opacity: 1,
      pressure: true,
    };
  }
  return {
    color: state.color,
    width: entry.pen,
    opacity: 1,
    pressure: false,
  };
}

export interface DrawToolbarProps {
  readonly state: DrawState;
  readonly theme: BoardsTheme;
  readonly compact: boolean;
  readonly onChange: (next: DrawState) => void;
  readonly onDone: () => void;
}

const BRUSHES: readonly { readonly id: DrawBrushKind; readonly label: string }[] = Object.freeze([
  { id: 'pen', label: 'Pen' },
  { id: 'pressure', label: 'Brush' },
  { id: 'highlighter', label: 'Marker' },
  { id: 'lasso', label: 'Lasso' },
  { id: 'eraser', label: 'Eraser' },
]);

export function DrawToolbar({ state, theme, compact, onChange, onDone }: DrawToolbarProps) {
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const isEraser = state.brush === 'eraser';
  const isLasso = state.brush === 'lasso';

  return (
    <>
    <View style={[glassPanelStyle(theme, 24), styles.tray, compact ? styles.trayCompact : styles.trayRegular]}>
      <View style={styles.topRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.brushScroll}
          contentContainerStyle={styles.brushRow}
        >
          {BRUSHES.map((item) => {
            const active = state.brush === item.id;
            const accentColor = item.id === 'eraser' || item.id === 'lasso' ? theme.textPrimary : state.color;
            return (
              <SpringPopView key={item.id} active={active} lift={compact ? -5 : -7}>
                <AnimatedPillButton
                  active={active}
                  theme={theme}
                  onPress={() => onChange({ ...state, brush: item.id })}
                  accessibilityLabel={item.label}
                  testID={`draw-brush-${item.id}`}
                  style={[
                    compact ? styles.brushButtonCompact : styles.brushButton,
                    {
                      backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                      borderColor: active ? theme.accentBorder : 'transparent',
                    },
                  ]}
                >
                  {item.id === 'eraser' ? (
                    <EraserIcon size={compact ? 16 : 18} color={active ? theme.accent : theme.textPrimary} />
                  ) : item.id === 'lasso' ? (
                    <MarqueeIcon size={compact ? 16 : 17} color={active ? theme.accent : theme.textPrimary} />
                  ) : (
                    <View style={styles.nibPreview}>
                      <DrawIcon size={compact ? 15 : 16} color={active ? theme.accent : theme.textPrimary} />
                      <View
                        style={[
                          styles.nibTip,
                          {
                            backgroundColor: accentColor,
                            opacity: item.id === 'highlighter' ? 0.45 : 1,
                            height: item.id === 'highlighter' ? 5 : item.id === 'pressure' ? 4 : 2.5,
                          },
                        ]}
                      />
                    </View>
                  )}
                  <Text
                    style={[
                      compact ? styles.brushLabelCompact : styles.brushLabel,
                      { color: active ? theme.accent : theme.textSecondary },
                    ]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </AnimatedPillButton>
              </SpringPopView>
            );
          })}
        </ScrollView>

        <AnimatedPillButton
          onPress={onDone}
          accessibilityLabel="Finish drawing"
          testID="draw-done"
          style={[styles.doneBtn, { backgroundColor: theme.accent }]}
        >
          <CheckIcon size={14} color={theme.textOnAccent} />
          <Text style={[styles.doneLabel, { color: theme.textOnAccent }]}>Done</Text>
        </AnimatedPillButton>
      </View>

      {isEraser ? (
        <View style={[styles.eraserHintRow, { borderTopColor: theme.divider }]}>
          <Text style={[styles.eraserHint, { color: theme.textMuted }]}>
            Drag across drawn ink strokes to erase them cleanly
          </Text>
        </View>
      ) : isLasso ? (
        <View style={[styles.eraserHintRow, { borderTopColor: theme.divider }]}>
          <Text style={[styles.eraserHint, { color: theme.textMuted }]}>
            Circle strokes or items to select, move, or recolor them
          </Text>
        </View>
      ) : (
        <View style={[styles.bottomRow, { borderTopColor: theme.divider }]}>
          <View style={styles.widthGroup}>
            {STROKE_WIDTHS.map((w, index) => {
              const active = state.widthIndex === index;
              return (
                <AnimatedPillButton
                  key={w.id}
                  active={active}
                  theme={theme}
                  onPress={() => onChange({ ...state, widthIndex: index })}
                  accessibilityLabel={`Stroke width ${w.id}`}
                  style={styles.widthBtn}
                >
                  <View
                    style={{
                      width: w.dotSize,
                      height: w.dotSize,
                      borderRadius: w.dotSize / 2,
                      backgroundColor: active ? theme.accent : theme.textSecondary,
                    }}
                  />
                </AnimatedPillButton>
              );
            })}
          </View>

          <View style={[styles.vDivider, { backgroundColor: theme.divider }]} />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.swatchRow}>
            {INK_SWATCHES.map((swatch) => {
              const active = state.color.toLowerCase() === swatch.color.toLowerCase();
              return (
                <AnimatedPillButton
                  key={swatch.id}
                  onPress={() => onChange({ ...state, color: swatch.color })}
                  accessibilityLabel={`${swatch.name} ink`}
                  style={[
                    styles.swatchOuter,
                    active ? { borderColor: theme.accent, borderWidth: 2 } : { borderColor: theme.cardBorder, borderWidth: 1 },
                  ]}
                >
                  <View style={[styles.swatchDot, { backgroundColor: swatch.color }]} />
                </AnimatedPillButton>
              );
            })}
            <AnimatedPillButton
              onPress={() => setColorPickerOpen(true)}
              accessibilityLabel="Custom ink color"
              testID="draw-custom-color"
              style={[styles.swatchOuter, { borderColor: theme.cardBorder, borderWidth: 1 }]}
            >
              <ColorWheelIcon size={20} />
            </AnimatedPillButton>
          </ScrollView>
        </View>
      )}
    </View>
    <ColorPickerSheet
      visible={colorPickerOpen}
      onClose={() => setColorPickerOpen(false)}
      theme={theme}
      title="Ink Color"
      color={state.color}
      onChangeColor={(color) => onChange({ ...state, color })}
    />
    </>
  );
}

const styles = StyleSheet.create({
  tray: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
  },
  trayCompact: {
    width: '100%',
    maxWidth: 440,
  },
  trayRegular: {
    width: 560,
    maxWidth: '94%',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  brushScroll: {
    flex: 1,
    minWidth: 0,
  },
  brushRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 7,
    paddingBottom: 2,
    paddingRight: 2,
  },
  brushButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
  },
  brushButtonCompact: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minWidth: 50,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: 13,
  },
  nibPreview: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  nibTip: {
    width: 12,
    borderRadius: 2,
    marginTop: 1,
  },
  brushLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  brushLabelCompact: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexShrink: 0,
  },
  doneLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  widthGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  widthBtn: {
    width: 30,
    height: 30,
  },
  vDivider: {
    width: 1,
    height: 22,
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 4,
  },
  swatchOuter: {
    width: 28,
    height: 28,
    borderRadius: 14,
    padding: 3,
  },
  swatchDot: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
  },
  eraserHintRow: {
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  eraserHint: {
    fontSize: 12,
    textAlign: 'center',
  },
});
