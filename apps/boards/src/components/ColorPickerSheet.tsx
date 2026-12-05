import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import type { BoardsTheme } from './ui/theme';

const MAX_RECENT = 8;
const recentColorRing: string[] = ['#007AFF', '#34C759', '#FF9500', '#FF3B30', '#AF52DE', '#1E293B'];

export function getRecentColors(): readonly string[] {
  return [...recentColorRing];
}

export function recordRecentColor(hex: string): void {
  const normalized = normalizeHex(hex);
  if (!normalized) return;
  const idx = recentColorRing.findIndex((c) => c.toLowerCase() === normalized.toLowerCase());
  if (idx >= 0) recentColorRing.splice(idx, 1);
  recentColorRing.unshift(normalized);
  if (recentColorRing.length > MAX_RECENT) recentColorRing.length = MAX_RECENT;
}

export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  return null;
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToHsl(hex: string): readonly [number, number, number] {
  const norm = normalizeHex(hex) ?? '#007AFF';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (delta > 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
    if (h < 0) h += 360;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

const HUE_STOPS: readonly string[] = Object.freeze([
  '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#32ADE6',
  '#007AFF', '#5856D6', '#AF52DE', '#FF2D55', '#FF3B30',
]);

interface SliderTrackProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly colors: readonly string[];
  readonly thumbColor: string;
  readonly onChange: (next: number) => void;
  readonly testID?: string;
}

function ColorSliderTrack({ value, min, max, colors, thumbColor, onChange, testID }: SliderTrackProps) {
  const [trackWidth, setTrackWidth] = useState(240);
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 20) setTrackWidth(w);
  };

  const updateFromX = (x: number) => {
    const t = Math.max(0, Math.min(1, x / Math.max(1, trackWidth)));
    onChange(Math.round(min + t * (max - min)));
  };

  return (
    <Pressable
      onLayout={handleLayout}
      onPress={(e) => updateFromX(e.nativeEvent.locationX)}
      onTouchMove={(e) => updateFromX(e.nativeEvent.locationX)}
      testID={testID}
      style={styles.trackHit}
    >
      <View style={styles.trackBar}>
        {colors.map((c, idx) => (
          <View key={`${c}-${idx}`} style={[styles.trackSegment, { backgroundColor: c }]} />
        ))}
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.thumb,
          {
            left: Math.max(0, Math.min(trackWidth - 22, ratio * (trackWidth - 22))),
            backgroundColor: thumbColor,
          },
        ]}
      />
    </Pressable>
  );
}

export interface ColorPickerSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly title?: string;
  readonly color: string;
  readonly opacity?: number;
  readonly showOpacity?: boolean;
  readonly onChangeColor: (hex: string) => void;
  readonly onChangeOpacity?: (opacity: number) => void;
}

export function ColorPickerSheet({
  visible,
  onClose,
  theme,
  title = 'Custom Color',
  color,
  opacity = 1,
  showOpacity = false,
  onChangeColor,
  onChangeOpacity,
}: ColorPickerSheetProps) {
  const initialHex = normalizeHex(color) ?? '#007AFF';
  const [initH, initS, initL] = hexToHsl(initialHex);
  const [hue, setHue] = useState(initH);
  const [sat, setSat] = useState(initS);
  const [lig, setLig] = useState(initL);
  const [hexDraft, setHexDraft] = useState(initialHex);
  const [syncedColor, setSyncedColor] = useState(initialHex);
  const [recent, setRecent] = useState<readonly string[]>(() => getRecentColors());

  if (visible && initialHex !== syncedColor) {
    const [nh, ns, nl] = hexToHsl(initialHex);
    setHue(nh);
    setSat(ns);
    setLig(nl);
    setHexDraft(initialHex);
    setSyncedColor(initialHex);
    setRecent(getRecentColors());
  }

  const currentHex = hslToHex(hue, sat, lig);

  const commitHsl = (nextH: number, nextS: number, nextL: number) => {
    setHue(nextH);
    setSat(nextS);
    setLig(nextL);
    const nextHex = hslToHex(nextH, nextS, nextL);
    setHexDraft(nextHex);
    setSyncedColor(nextHex);
    recordRecentColor(nextHex);
    setRecent(getRecentColors());
    onChangeColor(nextHex);
  };

  const commitHexInput = (raw: string) => {
    setHexDraft(raw);
    const parsed = normalizeHex(raw);
    if (!parsed) return;
    const [nh, ns, nl] = hexToHsl(parsed);
    setHue(nh);
    setSat(ns);
    setLig(nl);
    setSyncedColor(parsed);
    recordRecentColor(parsed);
    setRecent(getRecentColors());
    onChangeColor(parsed);
  };

  const opacityPct = Math.round(Math.max(0, Math.min(1, opacity)) * 100);

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title={title} maxWidth={330} anchored>
      <View style={styles.previewRow}>
        <View style={[styles.previewSwatch, { backgroundColor: currentHex, opacity, borderColor: theme.cardBorder }]} />
        <TextInput
          value={hexDraft}
          onChangeText={commitHexInput}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={7}
          placeholder="#007AFF"
          placeholderTextColor={theme.textMuted}
          testID="color-picker-hex-input"
          style={[
            styles.hexInput,
            { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.cardBorder },
          ]}
        />
      </View>

      <View style={styles.sliderSection}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, { color: theme.textMuted }]}>HUE</Text>
          <Text style={[styles.val, { color: theme.textPrimary }]}>{hue}°</Text>
        </View>
        <ColorSliderTrack
          value={hue}
          min={0}
          max={359}
          colors={HUE_STOPS}
          thumbColor={hslToHex(hue, 100, 50)}
          onChange={(nextH) => commitHsl(nextH, sat, lig)}
          testID="color-picker-hue"
        />
      </View>

      <View style={styles.sliderSection}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, { color: theme.textMuted }]}>SATURATION</Text>
          <Text style={[styles.val, { color: theme.textPrimary }]}>{sat}%</Text>
        </View>
        <ColorSliderTrack
          value={sat}
          min={0}
          max={100}
          colors={[hslToHex(hue, 0, lig), hslToHex(hue, 33, lig), hslToHex(hue, 66, lig), hslToHex(hue, 100, lig)]}
          thumbColor={currentHex}
          onChange={(nextS) => commitHsl(hue, nextS, lig)}
          testID="color-picker-sat"
        />
      </View>

      <View style={styles.sliderSection}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, { color: theme.textMuted }]}>LIGHTNESS</Text>
          <Text style={[styles.val, { color: theme.textPrimary }]}>{lig}%</Text>
        </View>
        <ColorSliderTrack
          value={lig}
          min={5}
          max={98}
          colors={['#111827', hslToHex(hue, sat, 35), hslToHex(hue, sat, 55), hslToHex(hue, sat, 78), '#FFFFFF']}
          thumbColor={currentHex}
          onChange={(nextL) => commitHsl(hue, sat, nextL)}
          testID="color-picker-light"
        />
      </View>

      {showOpacity && onChangeOpacity ? (
        <View style={styles.sliderSection}>
          <View style={styles.labelRow}>
            <Text style={[styles.label, { color: theme.textMuted }]}>OPACITY</Text>
            <Text style={[styles.val, { color: theme.textPrimary }]}>{opacityPct}%</Text>
          </View>
          <ColorSliderTrack
            value={opacityPct}
            min={10}
            max={100}
            colors={['#F1F5F9', `${currentHex}55`, `${currentHex}AA`, currentHex]}
            thumbColor={currentHex}
            onChange={(pct) => onChangeOpacity(Math.round(pct) / 100)}
            testID="color-picker-opacity"
          />
        </View>
      ) : null}

      <View style={styles.recentSection}>
        <Text style={[styles.label, { color: theme.textMuted }]}>RECENT</Text>
        <View style={styles.recentRow}>
          {recent.map((c) => (
            <AnimatedPillButton
              key={c}
              onPress={() => commitHexInput(c)}
              accessibilityLabel={`Recent color ${c}`}
              style={[
                styles.recentDot,
                {
                  backgroundColor: c,
                  borderColor: currentHex.toLowerCase() === c.toLowerCase() ? theme.accent : theme.cardBorder,
                  borderWidth: currentHex.toLowerCase() === c.toLowerCase() ? 2.5 : 1,
                },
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
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  previewSwatch: { width: 40, height: 40, borderRadius: 20, borderWidth: 1 },
  hexInput: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sliderSection: { marginBottom: 12 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 },
  label: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.6 },
  val: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  trackHit: { height: 28, justifyContent: 'center' },
  trackBar: { height: 14, borderRadius: 7, overflow: 'hidden', flexDirection: 'row' },
  trackSegment: { flex: 1, height: '100%' },
  thumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 3,
  },
  recentSection: { marginTop: 4 },
  recentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  recentDot: { width: 28, height: 28, borderRadius: 14 },
});
