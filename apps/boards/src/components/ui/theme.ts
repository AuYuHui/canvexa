import { Platform, useWindowDimensions, type ViewStyle } from 'react-native';
import type { BoardBackgroundPreset } from '../../storage';
import { FREEFORM_VISUAL_TOKENS } from './motion-tokens';

export interface CanvasPresetPalette {
  readonly id: BoardBackgroundPreset;
  readonly label: string;
  readonly swatch: string;
  readonly canvasBg: string;
  readonly gridColor: string;
  readonly gridMajorColor: string;
  readonly isDark: boolean;
}

export const CANVAS_PRESETS: Readonly<Record<BoardBackgroundPreset, CanvasPresetPalette>> = Object.freeze({
  paper: {
    id: 'paper',
    label: 'White',
    swatch: FREEFORM_VISUAL_TOKENS.canvas.background,
    canvasBg: FREEFORM_VISUAL_TOKENS.canvas.background,
    gridColor: FREEFORM_VISUAL_TOKENS.canvas.dotColor,
    gridMajorColor: FREEFORM_VISUAL_TOKENS.canvas.dotColor,
    isDark: false,
  },
  white: {
    id: 'white',
    label: 'Paper',
    swatch: '#F6F7F9',
    canvasBg: '#F6F7F9',
    gridColor: '#C7D0DC',
    gridMajorColor: '#C7D0DC',
    isDark: false,
  },
  warm: {
    id: 'warm',
    label: 'Warm',
    swatch: '#FAF6EE',
    canvasBg: '#FAF6EE',
    gridColor: '#D6C9B4',
    gridMajorColor: '#D6C9B4',
    isDark: false,
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    swatch: '#131720',
    canvasBg: '#131720',
    gridColor: '#334155',
    gridMajorColor: '#334155',
    isDark: true,
  },
});

export const CANVAS_PRESET_LIST: readonly CanvasPresetPalette[] = Object.freeze([
  CANVAS_PRESETS.paper,
  CANVAS_PRESETS.white,
  CANVAS_PRESETS.warm,
  CANVAS_PRESETS.dark,
]);

export interface BoardsTheme {
  readonly isDark: boolean;
  readonly accent: string;
  readonly accentPressed: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly danger: string;
  readonly dangerSoft: string;
  readonly success: string;
  readonly star: string;
  readonly screenBg: string;
  readonly sidebarBg: string;
  readonly cardBg: string;
  readonly cardBorder: string;
  readonly surface: string;
  readonly surfaceElevated: string;
  readonly surfaceMuted: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly divider: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly textOnAccent: string;
  readonly backdrop: string;
  readonly shadowColor: string;
}

export const LIGHT_THEME: BoardsTheme = Object.freeze({
  isDark: false,
  accent: '#007AFF',
  accentPressed: '#0062CC',
  accentSoft: 'rgba(0, 122, 255, 0.12)',
  accentBorder: 'rgba(0, 122, 255, 0.28)',
  danger: '#DC2626',
  dangerSoft: 'rgba(220, 38, 38, 0.10)',
  success: '#34C759',
  star: '#F59E0B',
  screenBg: '#F4F6FA',
  sidebarBg: '#ECEFF5',
  cardBg: '#FFFFFF',
  cardBorder: 'rgba(15, 23, 42, 0.08)',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#F1F5F9',
  pillBg: FREEFORM_VISUAL_TOKENS.floatingPill.background,
  pillBorder: FREEFORM_VISUAL_TOKENS.floatingPill.borderColor,
  divider: 'rgba(15, 23, 42, 0.09)',
  textPrimary: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#64748B',
  textOnAccent: '#FFFFFF',
  backdrop: 'rgba(15, 23, 42, 0.22)',
  shadowColor: '#0F172A',
});

export const DARK_THEME: BoardsTheme = Object.freeze({
  isDark: true,
  accent: '#0A84FF',
  accentPressed: '#007AFF',
  accentSoft: 'rgba(10, 132, 255, 0.22)',
  accentBorder: 'rgba(10, 132, 255, 0.44)',
  danger: '#F87171',
  dangerSoft: 'rgba(248, 113, 113, 0.16)',
  success: '#4ADE80',
  star: '#FBBF24',
  screenBg: '#0E121B',
  sidebarBg: '#141925',
  cardBg: '#1A2130',
  cardBorder: 'rgba(255, 255, 255, 0.10)',
  surface: '#1A2130',
  surfaceElevated: '#20293B',
  surfaceMuted: '#273247',
  pillBg: 'rgba(24, 31, 46, 0.92)',
  pillBorder: 'rgba(255, 255, 255, 0.12)',
  divider: 'rgba(255, 255, 255, 0.10)',
  textPrimary: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  textOnAccent: '#FFFFFF',
  backdrop: 'rgba(0, 0, 0, 0.48)',
  shadowColor: '#000000',
});

export function getBoardTheme(preset: BoardBackgroundPreset): BoardsTheme {
  return CANVAS_PRESETS[preset].isDark ? DARK_THEME : LIGHT_THEME;
}

export function glassPillStyle(theme: BoardsTheme): ViewStyle {
  return {
    backgroundColor: theme.pillBg,
    borderWidth: theme.isDark ? 1 : FREEFORM_VISUAL_TOKENS.floatingPill.borderWidthDp,
    borderColor: theme.pillBorder,
    borderRadius: 999,
    ...Platform.select({
      ios: {
        shadowColor: theme.shadowColor,
        shadowOffset: { width: 0, height: FREEFORM_VISUAL_TOKENS.floatingPill.shadowOffsetYDp },
        shadowOpacity: theme.isDark ? 0.34 : FREEFORM_VISUAL_TOKENS.floatingPill.shadowOpacity,
        shadowRadius: FREEFORM_VISUAL_TOKENS.floatingPill.shadowRadiusDp,
      },
      android: {
        elevation: 5,
      },
      default: {
        shadowColor: theme.shadowColor,
        shadowOffset: { width: 0, height: FREEFORM_VISUAL_TOKENS.floatingPill.shadowOffsetYDp },
        shadowOpacity: FREEFORM_VISUAL_TOKENS.floatingPill.shadowOpacity,
        shadowRadius: FREEFORM_VISUAL_TOKENS.floatingPill.shadowRadiusDp,
      },
    }),
  };
}

export function glassPanelStyle(theme: BoardsTheme, radius = 20): ViewStyle {
  return {
    backgroundColor: theme.surfaceElevated,
    borderWidth: 1,
    borderColor: theme.pillBorder,
    borderRadius: radius,
    ...Platform.select({
      ios: {
        shadowColor: theme.shadowColor,
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: theme.isDark ? 0.44 : 0.14,
        shadowRadius: 24,
      },
      android: {
        elevation: 10,
      },
      default: {
        shadowColor: theme.shadowColor,
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.16,
        shadowRadius: 24,
      },
    }),
  };
}

export const INK_SWATCHES: readonly { readonly id: string; readonly name: string; readonly color: string }[] = Object.freeze([
  { id: 'obsidian', name: 'Ink', color: '#1E293B' },
  { id: 'cobalt', name: 'Cobalt', color: '#2563EB' },
  { id: 'crimson', name: 'Crimson', color: '#DC2626' },
  { id: 'emerald', name: 'Emerald', color: '#059669' },
  { id: 'amber', name: 'Amber', color: '#D97706' },
  { id: 'violet', name: 'Violet', color: '#7C3AED' },
  { id: 'coral', name: 'Coral', color: '#EC4899' },
  { id: 'chalk', name: 'White', color: '#FFFFFF' },
]);

export const SHAPE_FILL_SWATCHES: readonly { readonly id: string; readonly color: string; readonly stroke: string }[] = Object.freeze([
  { id: 'sky', color: '#007AFF', stroke: '#005EC4' },
  { id: 'cyan', color: '#38BDF8', stroke: '#0284C7' },
  { id: 'mint', color: '#34D399', stroke: '#059669' },
  { id: 'green', color: '#86EFAC', stroke: '#16A34A' },
  { id: 'yellow', color: '#FDE047', stroke: '#CA8A04' },
  { id: 'orange', color: '#FB923C', stroke: '#EA580C' },
  { id: 'red', color: '#F87171', stroke: '#DC2626' },
  { id: 'pink', color: '#F472B6', stroke: '#DB2777' },
  { id: 'purple', color: '#A78BFA', stroke: '#7C3AED' },
  { id: 'slate', color: '#E2E8F0', stroke: '#475569' },
  { id: 'white', color: '#FFFFFF', stroke: '#334155' },
  { id: 'ink', color: '#1E293B', stroke: '#0F172A' },
]);

export const TEXT_COLOR_SWATCHES: readonly { readonly id: string; readonly name: string; readonly color: string }[] = Object.freeze([
  { id: 'ink', name: 'Ink', color: '#0F172A' },
  { id: 'slate', name: 'Slate', color: '#64748B' },
  { id: 'white', name: 'White', color: '#FFFFFF' },
  { id: 'blue', name: 'Blue', color: '#007AFF' },
  { id: 'sky', name: 'Sky', color: '#0284C7' },
  { id: 'teal', name: 'Teal', color: '#0D9488' },
  { id: 'green', name: 'Green', color: '#16A34A' },
  { id: 'amber', name: 'Amber', color: '#D97706' },
  { id: 'orange', name: 'Orange', color: '#EA580C' },
  { id: 'red', name: 'Red', color: '#DC2626' },
  { id: 'pink', name: 'Pink', color: '#DB2777' },
  { id: 'purple', name: 'Purple', color: '#7C3AED' },
]);

export const BOARD_BREAKPOINT_REGULAR = 768;

export interface BoardLayoutMetrics {
  readonly width: number;
  readonly height: number;
  readonly sizeClass: 'compact' | 'regular';
  readonly isCompact: boolean;
  readonly isRegular: boolean;
  readonly isLandscape: boolean;
  readonly sidebarWidth: number;
  readonly galleryColumns: number;
}

export function useBoardLayout(): BoardLayoutMetrics {
  const { width, height } = useWindowDimensions();
  const isRegular = width >= BOARD_BREAKPOINT_REGULAR;
  const isCompact = !isRegular;
  const isLandscape = width > height;
  const sidebarWidth = isRegular ? 244 : 0;
  const galleryColumns = !isRegular ? (width >= 560 ? 3 : 2) : width >= 1180 ? 4 : width >= 920 ? 3 : 2;

  return {
    width,
    height,
    sizeClass: isRegular ? 'regular' : 'compact',
    isCompact,
    isRegular,
    isLandscape,
    sidebarWidth,
    galleryColumns,
  };
}
