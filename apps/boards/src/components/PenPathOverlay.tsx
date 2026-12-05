import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import type { CameraPose, Point } from '@canvexa/core';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

function projectWorldToScreen(camera: CameraPose, pt: Point): Point {
  return [pt[0] * camera.zoom + camera.x, pt[1] * camera.zoom + camera.y];
}

export interface PenPathCanvasOverlayProps {
  readonly active: boolean;
  readonly points: readonly Point[];
  readonly camera: CameraPose;
  readonly onAddScreenPoint: (screenPoint: Point) => void;
}

/**
 * Interactive click-to-place overlay for Freeform's `Draw with Pen` custom Bezier path creator.
 * Renders live red `#EF4444` connecting segments and crisp white-filled red square vertex nodes.
 */
export function PenPathCanvasOverlay({
  active,
  points,
  camera,
  onAddScreenPoint,
}: PenPathCanvasOverlayProps) {
  if (!active) return null;

  const screenPoints = points.map((pt) => projectWorldToScreen(camera, pt));

  const handlePress = (event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    onAddScreenPoint([locationX, locationY]);
  };

  return (
    <Pressable
      onPress={handlePress}
      style={[StyleSheet.absoluteFill, styles.overlay]}
      testID="pen-path-canvas-overlay"
      accessibilityLabel="Tap canvas to place path point"
    >
      {screenPoints.map((pt, idx) => {
        if (idx === 0) return null;
        const prev = screenPoints[idx - 1];
        const dx = pt[0] - prev[0];
        const dy = pt[1] - prev[1];
        const len = Math.hypot(dx, dy);
        if (len < 1) return null;
        const angle = Math.atan2(dy, dx);
        return (
          <View
            key={`seg-${idx}`}
            pointerEvents="none"
            style={[
              styles.segment,
              {
                left: (prev[0] + pt[0]) * 0.5 - len * 0.5,
                top: (prev[1] + pt[1]) * 0.5 - 0.85,
                width: len,
                transform: [{ rotate: `${angle}rad` }],
              },
            ]}
          />
        );
      })}

      {screenPoints.map((pt, idx) => (
        <View
          key={`pt-${idx}`}
          pointerEvents="none"
          style={[
            styles.vertex,
            {
              left: pt[0] - 5,
              top: pt[1] - 5,
              borderRadius: idx === 0 ? 5 : 1.5,
            },
          ]}
        />
      ))}
    </Pressable>
  );
}

export interface PenPathToolbarProps {
  readonly theme: BoardsTheme;
  readonly pointCount: number;
  readonly onUndoPoint: () => void;
  readonly onFinish: (closed: boolean) => void;
  readonly onCancel: () => void;
}

/** Floating bottom pill shown during `Draw with Pen` creation mode. */
export function PenPathToolbar({
  theme,
  pointCount,
  onUndoPoint,
  onFinish,
  onCancel,
}: PenPathToolbarProps) {
  return (
    <View style={[glassPillStyle(theme), styles.pill]} testID="pen-path-pill">
      <Text style={[styles.statusText, { color: theme.textPrimary }]}>
        Pen Path ({pointCount} {pointCount === 1 ? 'pt' : 'pts'})
      </Text>

      <View style={[styles.sep, { backgroundColor: theme.divider }]} />

      <AnimatedPillButton
        disabled={pointCount === 0}
        onPress={onUndoPoint}
        testID="pen-path-undo-pt"
        style={styles.chipBtn}
      >
        <Text style={[styles.chipLabel, { color: theme.textSecondary }]}>Undo</Text>
      </AnimatedPillButton>

      <AnimatedPillButton
        disabled={pointCount < 3}
        onPress={() => onFinish(true)}
        testID="pen-path-close-done"
        style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
      >
        <Text style={[styles.chipLabel, { color: theme.accent }]}>Close & Done</Text>
      </AnimatedPillButton>

      <AnimatedPillButton
        disabled={pointCount < 2}
        onPress={() => onFinish(false)}
        testID="pen-path-done"
        style={[styles.doneBtn, { backgroundColor: theme.accent }]}
      >
        <Text style={[styles.doneText, { color: theme.textOnAccent }]}>Done</Text>
      </AnimatedPillButton>

      <AnimatedPillButton
        onPress={onCancel}
        testID="pen-path-cancel"
        style={styles.chipBtn}
      >
        <Text style={[styles.chipLabel, { color: theme.danger }]}>Cancel</Text>
      </AnimatedPillButton>
    </View>
  );
}

export interface PathEditStatusPillProps {
  readonly theme: BoardsTheme;
  readonly onDone: () => void;
}

/** Floating bottom pill shown while `Make Editable` Bezier path editing is active. */
export function PathEditStatusPill({ theme, onDone }: PathEditStatusPillProps) {
  return (
    <View style={[glassPillStyle(theme), styles.pill]} testID="path-edit-pill">
      <View style={styles.redDot} />
      <Text style={[styles.statusText, { color: theme.textPrimary }]}>
        Editing Path · Double-tap vertex to toggle curve
      </Text>
      <AnimatedPillButton
        onPress={onDone}
        testID="path-edit-done"
        style={[styles.doneBtn, { backgroundColor: theme.accent }]}
      >
        <Text style={[styles.doneText, { color: theme.textOnAccent }]}>Done</Text>
      </AnimatedPillButton>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 12,
  },
  segment: {
    position: 'absolute',
    height: 1.7,
    backgroundColor: '#EF4444',
  },
  vertex: {
    position: 'absolute',
    width: 10,
    height: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#EF4444',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 10,
    gap: 5,
  },
  redDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sep: {
    width: 1,
    height: 20,
    marginHorizontal: 2,
  },
  chipBtn: {
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 15,
  },
  chipLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  doneBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    marginLeft: 2,
  },
  doneText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
