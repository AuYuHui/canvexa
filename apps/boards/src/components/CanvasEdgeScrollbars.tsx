import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getSceneBounds, type CanvasEngine, type Point, type Rect } from '@canvexa/core';
import type { CanvasTransformPreview } from '@canvexa/react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { BOARD_VISUAL_TOKENS } from './ui/motion-tokens';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ConnectIcon, DotsGridIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface CanvasEdgeScrollbarsProps {
  readonly engine: CanvasEngine;
  readonly viewportBounds: Rect;
  readonly viewportSize: Point;
  readonly viewportVersion: number;
  readonly isDark: boolean;
  readonly topInset: number;
  readonly bottomInset: number;
}

const TRACK_THICKNESS = 5;
const EDGE_OFFSET = 4;
const MIN_THUMB = 28;
const IDLE_HIDE_MS = 1200;

interface ScrollbarMetrics {
  readonly showVertical: boolean;
  readonly verticalTop: number;
  readonly verticalHeight: number;
  readonly showHorizontal: boolean;
  readonly horizontalLeft: number;
  readonly horizontalWidth: number;
}

function computeScrollbarMetrics(
  sceneBounds: Rect | null,
  viewportBounds: Rect,
  viewportSize: Point,
  topInset: number,
  bottomInset: number,
): ScrollbarMetrics {
  const [vw, vh] = viewportSize;
  const [vx, vy, vbw, vbh] = viewportBounds;
  if (!sceneBounds || !(vw > 40) || !(vh > 40) || !(vbw > 0) || !(vbh > 0)) {
    return {
      showVertical: false, verticalTop: 0, verticalHeight: 0,
      showHorizontal: false, horizontalLeft: 0, horizontalWidth: 0,
    };
  }

  const [sx, sy, sw, sh] = sceneBounds;
  const padX = Math.max(80, vbw * 0.25);
  const padY = Math.max(80, vbh * 0.25);
  const minX = Math.min(vx, sx - padX);
  const maxX = Math.max(vx + vbw, sx + sw + padX);
  const minY = Math.min(vy, sy - padY);
  const maxY = Math.max(vy + vbh, sy + sh + padY);
  const totalW = maxX - minX;
  const totalH = maxY - minY;

  const trackH = Math.max(40, vh - topInset - bottomInset);
  const ratioY = vbh / Math.max(vbh, totalH);
  const showVertical = ratioY < 0.96;
  const vThumbH = Math.max(MIN_THUMB, Math.min(trackH, trackH * ratioY));
  const vScrollable = Math.max(1, totalH - vbh);
  const vProgress = Math.max(0, Math.min(1, (vy - minY) / vScrollable));
  const verticalTop = topInset + vProgress * (trackH - vThumbH);

  const trackW = Math.max(40, vw - 28);
  const ratioX = vbw / Math.max(vbw, totalW);
  const showHorizontal = ratioX < 0.96;
  const hThumbW = Math.max(MIN_THUMB, Math.min(trackW, trackW * ratioX));
  const hScrollable = Math.max(1, totalW - vbw);
  const hProgress = Math.max(0, Math.min(1, (vx - minX) / hScrollable));
  const horizontalLeft = 14 + hProgress * (trackW - hThumbW);

  return {
    showVertical,
    verticalTop,
    verticalHeight: vThumbH,
    showHorizontal,
    horizontalLeft,
    horizontalWidth: hThumbW,
  };
}

/** Auto-fading lightweight canvas edge scroll indicators. */
export function CanvasEdgeScrollbars({
  engine,
  viewportBounds,
  viewportSize,
  viewportVersion,
  isDark,
  topInset,
  bottomInset,
}: CanvasEdgeScrollbarsProps) {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialVersionRef = useRef(viewportVersion);

  useEffect(() => {
    if (viewportVersion === initialVersionRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    opacity.set(reducedMotion ? 1 : withTiming(1, { duration: 140, easing: Easing.out(Easing.cubic) }));
    timerRef.current = setTimeout(() => {
      opacity.set(reducedMotion ? 0 : withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) }));
      timerRef.current = null;
    }, IDLE_HIDE_MS);
  }, [opacity, reducedMotion, viewportVersion]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }));

  const sceneBounds = getSceneBounds(engine.scene);
  const metrics = computeScrollbarMetrics(sceneBounds, viewportBounds, viewportSize, topInset, bottomInset);
  if (!metrics.showVertical && !metrics.showHorizontal) return null;

  const thumbColor = isDark ? 'rgba(248, 250, 252, 0.28)' : 'rgba(15, 23, 42, 0.24)';

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.layer, animatedStyle]}>
      {metrics.showVertical ? (
        <View
          testID="canvas-scrollbar-vertical"
          style={[
            styles.verticalThumb,
            {
              top: metrics.verticalTop,
              height: metrics.verticalHeight,
              backgroundColor: thumbColor,
            },
          ]}
        />
      ) : null}
      {metrics.showHorizontal ? (
        <View
          testID="canvas-scrollbar-horizontal"
          style={[
            styles.horizontalThumb,
            {
              left: metrics.horizontalLeft,
              width: metrics.horizontalWidth,
              backgroundColor: thumbColor,
            },
          ]}
        />
      ) : null}
    </Animated.View>
  );
}

export function TransformHudPill({
  preview,
  overrideLabel,
  topOffset,
}: {
  readonly preview: CanvasTransformPreview | null;
  readonly overrideLabel?: string | null;
  readonly topOffset: number;
}) {
  if (!preview && !overrideLabel) return null;
  const label = overrideLabel
    ? overrideLabel
    : !preview
      ? ''
      : preview.kind === 'parametric'
        ? preview.label
        : preview.kind === 'rotate'
          ? `${Math.round(preview.degrees)}°`
          : preview.kind === 'resize'
            ? `${Math.round(preview.width)} × ${Math.round(preview.height)}`
            : `X: ${Math.round(preview.x)}  Y: ${Math.round(preview.y)}`;
  return (
    <View pointerEvents="none" style={[styles.hudAnchor, { top: topOffset }]}>
      <View style={styles.hudPill} testID="transform-hud-pill">
        <Text style={styles.hudText}>{label}</Text>
      </View>
    </View>
  );
}

export function QuickCanvasToggles({
  theme,
  showConnectors,
  gridEnabled,
  onToggleConnectors,
  onToggleGrid,
}: {
  readonly theme: BoardsTheme;
  readonly showConnectors: boolean;
  readonly gridEnabled: boolean;
  readonly onToggleConnectors: () => void;
  readonly onToggleGrid: () => void;
}) {
  return (
    <View style={[glassPillStyle(theme), styles.quickTogglePill]}>
      <AnimatedPillButton
        active={showConnectors}
        theme={theme}
        onPress={onToggleConnectors}
        accessibilityLabel="Toggle connector handles"
        testID="quick-toggle-connectors"
        style={styles.quickToggleBtn}
      >
        <ConnectIcon size={16} color={showConnectors ? theme.accent : theme.textPrimary} />
      </AnimatedPillButton>

      <View style={[styles.quickDivider, { backgroundColor: theme.divider }]} />

      <AnimatedPillButton
        active={gridEnabled}
        theme={theme}
        onPress={onToggleGrid}
        accessibilityLabel="Toggle canvas dot grid"
        testID="quick-toggle-grid"
        style={styles.quickToggleBtn}
      >
        <DotsGridIcon size={15} color={gridEnabled ? theme.accent : theme.textPrimary} />
      </AnimatedPillButton>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    zIndex: 14,
  },
  hudAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 32,
  },
  hudPill: {
    height: BOARD_VISUAL_TOKENS.dragCoordinateHud.heightDp,
    paddingHorizontal: 11,
    borderRadius: BOARD_VISUAL_TOKENS.dragCoordinateHud.borderRadiusDp,
    backgroundColor: BOARD_VISUAL_TOKENS.dragCoordinateHud.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hudText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: BOARD_VISUAL_TOKENS.dragCoordinateHud.textColor,
    fontVariant: ['tabular-nums'],
  },
  verticalThumb: {
    position: 'absolute',
    right: EDGE_OFFSET,
    width: TRACK_THICKNESS,
    borderRadius: TRACK_THICKNESS / 2,
  },
  horizontalThumb: {
    position: 'absolute',
    bottom: EDGE_OFFSET,
    height: TRACK_THICKNESS,
    borderRadius: TRACK_THICKNESS / 2,
  },
  quickTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    paddingHorizontal: 5,
  },
  quickToggleBtn: {
    width: 34,
    height: 32,
  },
  quickDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
});
