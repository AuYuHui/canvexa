import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BuiltinConnectorRoute, ConnectorMarker, JsonObject, SelectionArrangement } from '@canvexa/core';
import type { BoardStrokeStyle } from '../elements';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { CheckIcon, ColorWheelIcon } from './ui/icons';
import { TEXT_COLOR_SWATCHES, type BoardsTheme } from './ui/theme';

export type BoardConnectorMarker = ConnectorMarker;

export function resolveConnectorMarker(
  explicit: unknown,
  legacyArrowheads: unknown,
  side: 'start' | 'end',
): BoardConnectorMarker {
  if (
    explicit === 'none' || explicit === 'arrow' || explicit === 'open-arrow'
    || explicit === 'barbed-arrow' || explicit === 'dot' || explicit === 'open-dot' || explicit === 'bar'
  ) {
    return explicit;
  }
  if (legacyArrowheads === 'both') return 'arrow';
  if (side === 'start' && legacyArrowheads === 'source') return 'arrow';
  if (side === 'end' && legacyArrowheads === 'target') return 'arrow';
  return 'none';
}

export function resolveShapeStrokeStyle(props: JsonObject): BoardStrokeStyle {
  if (
    props.strokeStyle === 'none' || props.strokeStyle === 'solid'
    || props.strokeStyle === 'dotted' || props.strokeStyle === 'dashed'
  ) {
    return props.strokeStyle;
  }
  if (typeof props.strokeWidth === 'number' && props.strokeWidth <= 0) return 'none';
  if (Array.isArray(props.strokeDash) && props.strokeDash.length > 0) {
    return (typeof props.strokeDash[0] === 'number' ? props.strokeDash[0] : 8) <= 3 ? 'dotted' : 'dashed';
  }
  return 'solid';
}

export function resolveConnectorDashMode(styleObj: JsonObject): 'solid' | 'dotted' | 'dashed' {
  if (!Array.isArray(styleObj.dash) || styleObj.dash.length === 0) return 'solid';
  return (typeof styleObj.dash[0] === 'number' ? styleObj.dash[0] : 8) <= 3 ? 'dotted' : 'dashed';
}

export function markerSymbol(marker: BoardConnectorMarker): string {
  switch (marker) {
    case 'arrow': return '▶';
    case 'open-arrow': return '›';
    case 'barbed-arrow': return '➤';
    case 'dot': return '●';
    case 'open-dot': return '○';
    case 'bar': return '|';
    default: return '—';
  }
}

const CONNECTOR_DASH_STYLES: readonly {
  readonly id: 'solid' | 'dotted' | 'dashed';
  readonly label: string;
  readonly dash?: readonly number[];
}[] = Object.freeze([
  { id: 'solid', label: 'Solid', dash: undefined },
  { id: 'dotted', label: 'Dotted', dash: [2, 6] },
  { id: 'dashed', label: 'Dashed', dash: [10, 6] },
]);

const CONNECTOR_MARKERS: readonly {
  readonly id: BoardConnectorMarker;
  readonly label: string;
  readonly glyph: string;
}[] = Object.freeze([
  { id: 'none', label: 'None', glyph: '—' },
  { id: 'arrow', label: 'Arrow', glyph: '▶' },
  { id: 'open-arrow', label: 'Open', glyph: '›' },
  { id: 'barbed-arrow', label: 'Barbed', glyph: '➤' },
  { id: 'dot', label: 'Dot', glyph: '●' },
  { id: 'open-dot', label: 'Circle', glyph: '○' },
  { id: 'bar', label: 'Bar', glyph: '|' },
]);

const CONNECTOR_ROUTES: readonly {
  readonly id: BuiltinConnectorRoute;
  readonly label: string;
  readonly glyph: string;
}[] = Object.freeze([
  { id: 'straight', label: 'Straight', glyph: '╱' },
  { id: 'smoothstep', label: 'Elbow', glyph: '┐' },
  { id: 'bezier', label: 'Curved', glyph: '∿' },
]);

export interface ConnectorStrokePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly dashMode: 'solid' | 'dotted' | 'dashed';
  readonly width: number;
  readonly color: string;
  readonly onChangeDash: (dash: readonly number[] | undefined) => void;
  readonly onChangeWidth: (width: number) => void;
  readonly onChangeColor: (color: string) => void;
  readonly onOpenCustomColor?: () => void;
}

export function ConnectorStrokePopover({
  visible,
  onClose,
  theme,
  dashMode,
  width,
  color,
  onChangeDash,
  onChangeWidth,
  onChangeColor,
  onOpenCustomColor,
}: ConnectorStrokePopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Line Stroke" maxWidth={320} anchored>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>PATTERN</Text>
        <View style={styles.rowGap}>
          {CONNECTOR_DASH_STYLES.map((item) => {
            const active = dashMode === item.id;
            return (
              <AnimatedPillButton
                key={item.id}
                active={active}
                theme={theme}
                onPress={() => onChangeDash(item.dash)}
                testID={`connector-dash-${item.id}`}
                style={[styles.flexBtn, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>{item.label}</Text>
              </AnimatedPillButton>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>THICKNESS</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{width}pt</Text>
        </View>
        <View style={styles.stepperRow}>
          <AnimatedPillButton
            onPress={() => onChangeWidth(Math.max(1, width - 1))}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>−</Text>
          </AnimatedPillButton>
          {([1, 2, 3, 5, 8] as const).map((w) => (
            <AnimatedPillButton
              key={w}
              active={width === w}
              theme={theme}
              onPress={() => onChangeWidth(w)}
              style={[styles.numChip, { backgroundColor: width === w ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: width === w ? theme.accent : theme.textPrimary }]}>{w}</Text>
            </AnimatedPillButton>
          ))}
          <AnimatedPillButton
            onPress={() => onChangeWidth(Math.min(16, width + 1))}
            style={[styles.stepBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.stepGlyph, { color: theme.textPrimary }]}>+</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>COLOR</Text>
        <View style={styles.swatchGrid6}>
          {TEXT_COLOR_SWATCHES.map((swatch) => {
            const active = color.toLowerCase() === swatch.color.toLowerCase();
            return (
              <AnimatedPillButton
                key={swatch.id}
                onPress={() => onChangeColor(swatch.color)}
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
              accessibilityLabel="Custom line color wheel"
              testID="connector-stroke-custom-color"
              style={[styles.circleSwatch, { borderColor: theme.cardBorder, borderWidth: 1 }]}
            >
              <ColorWheelIcon size={24} />
            </AnimatedPillButton>
          ) : null}
        </View>
      </View>
    </AdaptiveSheet>
  );
}

export interface ConnectorEndsPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly startMarker: BoardConnectorMarker;
  readonly endMarker: BoardConnectorMarker;
  readonly onChangeStart: (marker: BoardConnectorMarker) => void;
  readonly onChangeEnd: (marker: BoardConnectorMarker) => void;
}

export function ConnectorEndsPopover({
  visible,
  onClose,
  theme,
  startMarker,
  endMarker,
  onChangeStart,
  onChangeEnd,
}: ConnectorEndsPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Line Endpoints" maxWidth={360} anchored>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.endsScroll}>
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>START MARKER</Text>
          <View style={styles.markerGrid}>
            {CONNECTOR_MARKERS.map((m) => {
              const active = startMarker === m.id;
              return (
                <AnimatedPillButton
                  key={m.id}
                  active={active}
                  theme={theme}
                  onPress={() => onChangeStart(m.id)}
                  testID={`connector-start-${m.id}`}
                  style={[styles.markerChip, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
                >
                  <Text style={[styles.markerGlyph, { color: active ? theme.accent : theme.textPrimary }]}>{m.glyph}</Text>
                  <Text style={[styles.markerLabel, { color: active ? theme.accent : theme.textSecondary }]}>{m.label}</Text>
                </AnimatedPillButton>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>END MARKER</Text>
          <View style={styles.markerGrid}>
            {CONNECTOR_MARKERS.map((m) => {
              const active = endMarker === m.id;
              return (
                <AnimatedPillButton
                  key={m.id}
                  active={active}
                  theme={theme}
                  onPress={() => onChangeEnd(m.id)}
                  testID={`connector-end-${m.id}`}
                  style={[styles.markerChip, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
                >
                  <Text style={[styles.markerGlyph, { color: active ? theme.accent : theme.textPrimary }]}>{m.glyph}</Text>
                  <Text style={[styles.markerLabel, { color: active ? theme.accent : theme.textSecondary }]}>{m.label}</Text>
                </AnimatedPillButton>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </AdaptiveSheet>
  );
}

export interface ConnectorStylePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly route: BuiltinConnectorRoute;
  readonly onSelectRoute: (route: BuiltinConnectorRoute) => void;
  readonly onEditLabel: () => void;
}

export function ConnectorStylePopover({
  visible,
  onClose,
  theme,
  route,
  onSelectRoute,
  onEditLabel,
}: ConnectorStylePopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Connection Style" maxWidth={310} anchored>
      <View style={styles.section}>
        <View style={styles.rowGap}>
          {CONNECTOR_ROUTES.map((item) => {
            const active = route === item.id;
            return (
              <AnimatedPillButton
                key={item.id}
                active={active}
                theme={theme}
                onPress={() => {
                  onSelectRoute(item.id);
                  onClose();
                }}
                testID={`connector-route-${item.id}`}
                style={[styles.routeTile, { backgroundColor: active ? theme.accentSoft : theme.surfaceMuted }]}
              >
                <Text style={[styles.routeGlyph, { color: active ? theme.accent : theme.textPrimary }]}>{item.glyph}</Text>
                <Text style={[styles.chipText, { color: active ? theme.accent : theme.textPrimary }]}>{item.label}</Text>
              </AnimatedPillButton>
            );
          })}
        </View>
      </View>

      <AnimatedPillButton
        onPress={() => {
          onClose();
          onEditLabel();
        }}
        style={[styles.fullActionBtn, { backgroundColor: theme.accentSoft }]}
      >
        <Text style={[styles.chipText, { color: theme.accent }]}>Edit Connector Label</Text>
      </AnimatedPillButton>
    </AdaptiveSheet>
  );
}

export type BoardBooleanOp = 'unite' | 'intersect' | 'subtract' | 'exclude';

const BOOLEAN_OPS: readonly { readonly id: BoardBooleanOp; readonly label: string }[] = Object.freeze([
  { id: 'unite', label: 'Unite' },
  { id: 'intersect', label: 'Intersect' },
  { id: 'subtract', label: 'Subtract' },
  { id: 'exclude', label: 'Exclude' },
]);

export interface ArrangePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly count: number;
  readonly isSingleGroup: boolean;
  readonly canBooleanCombine?: boolean;
  readonly onArrange: (op: SelectionArrangement) => void;
  readonly onGroup: () => void;
  readonly onUngroup?: () => void;
  readonly onAddConnectionLine?: () => void;
  readonly onBooleanCombine?: (op: BoardBooleanOp) => void;
}

export function ArrangePopover({
  visible,
  onClose,
  theme,
  count,
  isSingleGroup,
  canBooleanCombine = false,
  onArrange,
  onGroup,
  onUngroup,
  onAddConnectionLine,
  onBooleanCombine,
}: ArrangePopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Arrange" maxWidth={350} anchored>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>ALIGN</Text>
        <View style={styles.grid3}>
          {(
            [
              ['align-left', 'Left'],
              ['align-center-x', 'Center'],
              ['align-right', 'Right'],
              ['align-top', 'Top'],
              ['align-center-y', 'Middle'],
              ['align-bottom', 'Bottom'],
            ] as const
          ).map(([op, label]) => (
            <AnimatedPillButton
              key={op}
              onPress={() => {
                onArrange(op);
                onClose();
              }}
              style={[styles.grid3Btn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>{label}</Text>
            </AnimatedPillButton>
          ))}
        </View>
      </View>

      {count >= 3 ? (
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>DISTRIBUTE</Text>
          <View style={styles.rowGap}>
            <AnimatedPillButton
              onPress={() => {
                onArrange('distribute-x');
                onClose();
              }}
              style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>Horizontal</Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              onPress={() => {
                onArrange('distribute-y');
                onClose();
              }}
              style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>Vertical</Text>
            </AnimatedPillButton>
          </View>
          <AnimatedPillButton
            onPress={() => {
              onArrange('distribute-evenly');
              onClose();
            }}
            testID="arrange-distribute-evenly"
            style={[styles.fullActionBtn, { backgroundColor: theme.surfaceMuted, marginTop: 8 }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>Distribute Evenly</Text>
          </AnimatedPillButton>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>COMBINE & CONNECT</Text>
        <View style={styles.rowGap}>
          {isSingleGroup && onUngroup ? (
            <AnimatedPillButton
              onPress={() => {
                onUngroup();
                onClose();
              }}
              style={[styles.flexBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.chipText, { color: theme.accent }]}>Ungroup</Text>
            </AnimatedPillButton>
          ) : (
            <AnimatedPillButton
              onPress={() => {
                onGroup();
                onClose();
              }}
              style={[styles.flexBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.chipText, { color: theme.accent }]}>Group</Text>
            </AnimatedPillButton>
          )}
          {onAddConnectionLine && count >= 2 ? (
            <AnimatedPillButton
              onPress={() => {
                onAddConnectionLine();
                onClose();
              }}
              testID="arrange-add-connection"
              style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>Add Connection</Text>
            </AnimatedPillButton>
          ) : null}
        </View>
      </View>

      {canBooleanCombine && onBooleanCombine ? (
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.textMuted }]}>COMBINE SHAPES</Text>
          <View style={styles.rowGap}>
            {BOOLEAN_OPS.map((op) => (
              <AnimatedPillButton
                key={op.id}
                onPress={() => {
                  onBooleanCombine(op.id);
                  onClose();
                }}
                testID={`boolean-${op.id}`}
                style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: theme.textPrimary }]}>{op.label}</Text>
              </AnimatedPillButton>
            ))}
          </View>
        </View>
      ) : null}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  endsScroll: {
    maxHeight: 380,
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
  fullActionBtn: {
    paddingVertical: 11,
    borderRadius: 12,
    marginTop: 2,
  },
  markerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  markerChip: {
    width: '22.8%',
    minWidth: 68,
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderRadius: 12,
    gap: 3,
  },
  markerGlyph: {
    fontSize: 16,
    fontWeight: '700',
  },
  markerLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  routeTile: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 4,
  },
  routeGlyph: {
    fontSize: 18,
    fontWeight: '700',
  },
  grid3: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  grid3Btn: {
    width: '31%',
    paddingVertical: 9,
    borderRadius: 11,
  },
});
