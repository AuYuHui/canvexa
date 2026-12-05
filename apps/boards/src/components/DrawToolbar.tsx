import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { PenBrushKind } from '@canvexa/core';
import type { CanvasEraserMode, CanvasPenStyle } from '@canvexa/react-native';
import { ColorPickerSheet } from './ColorPickerSheet';
import { AnimatedPillButton, SpringPopView } from './ui/MotionPrimitives';
import {
  CheckIcon, ColorWheelIcon, DrawIcon, EraserIcon, MarqueeIcon, RulerIcon,
} from './ui/icons';
import { glassPanelStyle, INK_SWATCHES, type BoardsTheme } from './ui/theme';

export type DrawToolKind = PenBrushKind | 'lasso' | 'eraser';

export interface DrawState {
  readonly brush: DrawToolKind;
  readonly color: string;
  readonly widthIndex: number;
  readonly opacity: number;
  readonly nibAngleDeg: number;
  readonly eraserMode: CanvasEraserMode;
  readonly stylusOnlyDraw: boolean;
}

export const DEFAULT_DRAW_STATE: DrawState = Object.freeze({
  brush: 'pen',
  color: '#1E293B',
  widthIndex: 1,
  opacity: 1,
  nibAngleDeg: 35,
  eraserMode: 'object',
  stylusOnlyDraw: false,
});

const STROKE_WIDTHS: readonly {
  readonly id: string;
  readonly pen: number;
  readonly marker: number;
  readonly dotSize: number;
}[] = Object.freeze([
  { id: 'xs', pen: 2, marker: 10, dotSize: 5 },
  { id: 'sm', pen: 4, marker: 16, dotSize: 7 },
  { id: 'md', pen: 7, marker: 22, dotSize: 10 },
  { id: 'lg', pen: 11, marker: 28, dotSize: 13 },
  { id: 'xl', pen: 16, marker: 36, dotSize: 16 },
]);

const OPACITY_STEPS: readonly number[] = Object.freeze([0.25, 0.5, 0.75, 1]);
const NIB_ANGLES: readonly number[] = Object.freeze([0, 30, 45]);

export function resolveCanvasPenStyle(state: DrawState): CanvasPenStyle {
  const entry = STROKE_WIDTHS[state.widthIndex] ?? STROKE_WIDTHS[1];
  const brushKind: PenBrushKind = state.brush === 'lasso' || state.brush === 'eraser' ? 'pen' : state.brush;
  const userOpacity = Math.max(0.05, Math.min(1, state.opacity));

  switch (brushKind) {
    case 'monoline':
      return { color: state.color, width: entry.pen, opacity: userOpacity, brushKind, brushOpacity: userOpacity, pressure: false };
    case 'marker':
      return {
        color: state.color,
        width: entry.marker,
        opacity: Math.min(0.55, userOpacity * 0.45),
        blend: 'multiply',
        brushKind,
        brushOpacity: Math.min(0.55, userOpacity * 0.45),
        nibAngleDeg: state.nibAngleDeg,
        pressure: false,
      };
    case 'pencil':
      return { color: state.color, width: entry.pen, opacity: userOpacity * 0.85, brushKind, brushOpacity: userOpacity * 0.85, pressure: true };
    case 'crayon':
      return { color: state.color, width: entry.pen + 3, opacity: userOpacity * 0.9, brushKind, brushOpacity: userOpacity * 0.9, pressure: true };
    case 'fountain':
      return { color: state.color, width: entry.pen + 2, opacity: userOpacity, brushKind, brushOpacity: userOpacity, nibAngleDeg: state.nibAngleDeg, pressure: true };
    case 'reed':
      return { color: state.color, width: entry.pen + 4, opacity: userOpacity, brushKind, brushOpacity: userOpacity, nibAngleDeg: state.nibAngleDeg, pressure: true };
    case 'watercolor':
      return {
        color: state.color,
        width: entry.marker,
        opacity: Math.min(0.65, userOpacity * 0.52),
        blend: 'multiply',
        brushKind,
        brushOpacity: Math.min(0.65, userOpacity * 0.52),
        pressure: true,
      };
    case 'fill':
      return { color: state.color, width: entry.pen, opacity: userOpacity, brushKind, brushOpacity: userOpacity, pressure: false };
    default:
      return { color: state.color, width: entry.pen, opacity: userOpacity, brushKind: 'pen', brushOpacity: userOpacity, pressure: true };
  }
}

export interface DrawToolbarProps {
  readonly state: DrawState;
  readonly theme: BoardsTheme;
  readonly compact: boolean;
  readonly rulerVisible?: boolean;
  readonly onToggleRuler?: () => void;
  readonly onChange: (next: DrawState) => void;
  readonly onDone: () => void;
}

const TOOLS: readonly { readonly id: DrawToolKind; readonly label: string }[] = Object.freeze([
  { id: 'pen', label: 'Pen' },
  { id: 'monoline', label: 'Mono' },
  { id: 'marker', label: 'Marker' },
  { id: 'pencil', label: 'Pencil' },
  { id: 'crayon', label: 'Crayon' },
  { id: 'fountain', label: 'Fountain' },
  { id: 'reed', label: 'Reed' },
  { id: 'watercolor', label: 'Wash' },
  { id: 'fill', label: 'Fill' },
  { id: 'eraser', label: 'Eraser' },
  { id: 'lasso', label: 'Lasso' },
]);

export function DrawToolbar({
  state,
  theme,
  compact,
  rulerVisible = false,
  onToggleRuler,
  onChange,
  onDone,
}: DrawToolbarProps) {
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const isEraser = state.brush === 'eraser';
  const isLasso = state.brush === 'lasso';
  const showNibAngle = state.brush === 'fountain' || state.brush === 'reed';

  const handleSelectTool = (toolId: DrawToolKind) => {
    if (toolId === 'eraser' && state.brush === 'eraser') {
      const nextMode: CanvasEraserMode = state.eraserMode === 'object' ? 'pixel' : 'object';
      onChange({ ...state, eraserMode: nextMode });
      return;
    }
    onChange({ ...state, brush: toolId });
  };

  return (
    <>
      <View style={[glassPanelStyle(theme, 24), styles.tray, compact ? styles.trayCompact : styles.trayRegular]} testID="draw-toolbar">
        <View style={styles.topRow}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.brushScroll}
            contentContainerStyle={styles.brushRow}
          >
            {TOOLS.map((item) => {
              const active = state.brush === item.id;
              const accentColor = item.id === 'eraser' || item.id === 'lasso' ? theme.textPrimary : state.color;
              const eraserBadge = item.id === 'eraser' ? (state.eraserMode === 'pixel' ? 'Pix' : 'Obj') : null;
              return (
                <SpringPopView key={item.id} active={active} lift={compact ? -4 : -6}>
                  <AnimatedPillButton
                    active={active}
                    theme={theme}
                    onPress={() => handleSelectTool(item.id)}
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
                      <EraserIcon size={compact ? 15 : 17} color={active ? theme.accent : theme.textPrimary} />
                    ) : item.id === 'lasso' ? (
                      <MarqueeIcon size={compact ? 15 : 16} color={active ? theme.accent : theme.textPrimary} />
                    ) : (
                      <View style={styles.nibPreview}>
                        <DrawIcon size={compact ? 14 : 15} color={active ? theme.accent : theme.textPrimary} />
                        <View
                          style={[
                            styles.nibTip,
                            {
                              backgroundColor: accentColor,
                              opacity: item.id === 'marker' || item.id === 'watercolor' ? 0.45 : 1,
                              height: item.id === 'marker' || item.id === 'watercolor' ? 5 : item.id === 'reed' || item.id === 'crayon' ? 4 : 2.5,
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
                      {eraserBadge ? `${item.label}·${eraserBadge}` : item.label}
                    </Text>
                  </AnimatedPillButton>
                </SpringPopView>
              );
            })}
          </ScrollView>

          {onToggleRuler ? (
            <AnimatedPillButton
              active={rulerVisible}
              theme={theme}
              onPress={onToggleRuler}
              accessibilityLabel="Toggle straightedge ruler"
              testID="draw-toggle-ruler"
              style={[
                styles.auxIconBtn,
                { backgroundColor: rulerVisible ? theme.accentSoft : theme.surfaceMuted },
              ]}
            >
              <RulerIcon size={17} color={rulerVisible ? theme.accent : theme.textPrimary} />
            </AnimatedPillButton>
          ) : null}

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
          <View style={[styles.bottomRow, { borderTopColor: theme.divider }]}>
            <AnimatedPillButton
              active={state.eraserMode === 'object'}
              theme={theme}
              onPress={() => onChange({ ...state, eraserMode: 'object' })}
              testID="draw-eraser-object"
              style={[styles.modeChip, { backgroundColor: state.eraserMode === 'object' ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.modeChipText, { color: state.eraserMode === 'object' ? theme.accent : theme.textPrimary }]}>
                Object Eraser
              </Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              active={state.eraserMode === 'pixel'}
              theme={theme}
              onPress={() => onChange({ ...state, eraserMode: 'pixel' })}
              testID="draw-eraser-pixel"
              style={[styles.modeChip, { backgroundColor: state.eraserMode === 'pixel' ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.modeChipText, { color: state.eraserMode === 'pixel' ? theme.accent : theme.textPrimary }]}>
                Pixel Eraser
              </Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              active={state.stylusOnlyDraw}
              theme={theme}
              onPress={() => onChange({ ...state, stylusOnlyDraw: !state.stylusOnlyDraw })}
              testID="draw-pencil-only-toggle"
              style={[styles.modeChip, { backgroundColor: state.stylusOnlyDraw ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.modeChipText, { color: state.stylusOnlyDraw ? theme.accent : theme.textSecondary }]}>
                Pencil Only
              </Text>
            </AnimatedPillButton>
          </View>
        ) : isLasso ? (
          <View style={[styles.eraserHintRow, { borderTopColor: theme.divider }]}>
            <Text style={[styles.eraserHint, { color: theme.textMuted }]}>
              Circle strokes or items to select, move, or recolor them
            </Text>
          </View>
        ) : (
          <View style={[styles.controlsStack, { borderTopColor: theme.divider }]}>
            <View style={styles.bottomRowNoBorder}>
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
                      testID={`draw-width-${w.id}`}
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

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.metaRow}>
              {OPACITY_STEPS.map((val) => {
                const active = Math.abs(state.opacity - val) < 0.05;
                return (
                  <AnimatedPillButton
                    key={val}
                    active={active}
                    theme={theme}
                    onPress={() => onChange({ ...state, opacity: val })}
                    testID={`draw-opacity-${Math.round(val * 100)}`}
                    style={[styles.miniChip, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
                  >
                    <Text style={[styles.miniChipText, { color: active ? theme.accent : theme.textSecondary }]}>
                      {Math.round(val * 100)}%
                    </Text>
                  </AnimatedPillButton>
                );
              })}

              {showNibAngle ? (
                <>
                  <View style={[styles.vDividerShort, { backgroundColor: theme.divider }]} />
                  {NIB_ANGLES.map((deg) => {
                    const active = state.nibAngleDeg === deg;
                    return (
                      <AnimatedPillButton
                        key={deg}
                        active={active}
                        theme={theme}
                        onPress={() => onChange({ ...state, nibAngleDeg: deg })}
                        testID={`draw-nib-${deg}`}
                        style={[styles.miniChip, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
                      >
                        <Text style={[styles.miniChipText, { color: active ? theme.accent : theme.textSecondary }]}>
                          {deg}°
                        </Text>
                      </AnimatedPillButton>
                    );
                  })}
                </>
              ) : null}

              <View style={[styles.vDividerShort, { backgroundColor: theme.divider }]} />
              <AnimatedPillButton
                active={state.stylusOnlyDraw}
                theme={theme}
                onPress={() => onChange({ ...state, stylusOnlyDraw: !state.stylusOnlyDraw })}
                testID="draw-pencil-only-toggle"
                style={[styles.miniChip, { backgroundColor: state.stylusOnlyDraw ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.miniChipText, { color: state.stylusOnlyDraw ? theme.accent : theme.textSecondary }]}>
                  Pencil Only
                </Text>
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
        showOpacity
        opacity={state.opacity}
        onChangeOpacity={(opacity) => onChange({ ...state, opacity })}
        onChangeColor={(color) => onChange({ ...state, color })}
      />
    </>
  );
}

const styles = StyleSheet.create({
  tray: { paddingHorizontal: 12, paddingTop: 9, paddingBottom: 9, gap: 8 },
  trayCompact: { width: '100%', maxWidth: 460 },
  trayRegular: { width: 640, maxWidth: '96%' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  brushScroll: { flex: 1, minWidth: 0 },
  brushRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 6, paddingBottom: 2, paddingRight: 2 },
  brushButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 13 },
  brushButtonCompact: { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, minWidth: 48, paddingHorizontal: 5, paddingVertical: 5, borderRadius: 12 },
  nibPreview: { alignItems: 'center', justifyContent: 'center' },
  nibTip: { width: 12, borderRadius: 2, marginTop: 1 },
  brushLabel: { fontSize: 11.5, fontWeight: '600' },
  brushLabelCompact: { fontSize: 10, fontWeight: '600' },
  auxIconBtn: { width: 34, height: 34, borderRadius: 17, flexShrink: 0 },
  doneBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 11, paddingVertical: 7, flexShrink: 0 },
  doneLabel: { fontSize: 12.5, fontWeight: '700' },
  controlsStack: { gap: 7, paddingTop: 7, borderTopWidth: StyleSheet.hairlineWidth },
  bottomRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  bottomRowNoBorder: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  widthGroup: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  widthBtn: { width: 26, height: 26 },
  vDivider: { width: 1, height: 20 },
  vDividerShort: { width: 1, height: 16, marginHorizontal: 2 },
  swatchRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: 4 },
  swatchOuter: { width: 26, height: 26, borderRadius: 13, padding: 3 },
  swatchDot: { width: '100%', height: '100%', borderRadius: 999 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  miniChip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  miniChipText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  modeChip: { flex: 1, paddingVertical: 7, paddingHorizontal: 8, borderRadius: 11 },
  modeChipText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  eraserHintRow: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  eraserHint: { fontSize: 12, textAlign: 'center' },
});
