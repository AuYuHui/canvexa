import type { Point } from '@canvexa/core';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { CanvasToolbar, type CanvasToolbarProps } from './canvas-widgets.js';
import type { GraphiteCanvasProps } from './graphite-canvas.js';
import { canvasSelectionToolbarBounds, type CanvasToolbarTarget } from './sdk-scene.js';
import { placeCanvasSelectionToolbar } from './selection-toolbar-placement.js';

export interface CanvasSelectionToolbarProps<Action extends string> extends Omit<CanvasToolbarProps<Action>, 'onAction'> {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly target: CanvasToolbarTarget;
  readonly viewport: Point;
  readonly onAction: (action: Action, target: CanvasToolbarTarget) => void;
}

/** Place beside the render surface inside its viewport so the buttons retain their native dp size. */
export function CanvasSelectionToolbar<Action extends string>({
  frame, target, viewport, actions, onAction, testID, ...toolbarProps
}: CanvasSelectionToolbarProps<Action>) {
  const measured = useSharedValue<Point>([0, 0]);
  const [visible, setVisible] = useState(false);
  const placement = useDerivedValue(() => {
    const { camera, content } = frame.get();
    const bounds = canvasSelectionToolbarBounds(content, target);
    return bounds ? placeCanvasSelectionToolbar(bounds, camera, viewport, measured.get()) : null;
  });
  useAnimatedReaction(() => placement.get() !== null, (active, previous) => {
    'worklet';
    if (active !== previous) scheduleOnRN(setVisible, active);
  });
  const position = useAnimatedStyle(() => {
    const point = placement.get();
    // Remove the hit region from the viewport immediately, including during an author JS stall.
    return { opacity: point ? 1 : 0, transform: [{ translateX: point?.[0] ?? -viewport[0] - 8 }, { translateY: point?.[1] ?? 0 }] };
  });
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    <Animated.View style={[styles.anchor, { maxWidth: Math.max(0, viewport[0] - 16) }, position]} testID={testID}
      pointerEvents={visible ? 'box-none' : 'none'} accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      onLayout={({ nativeEvent: { layout } }) => measured.set([layout.width, layout.height])}>
      <CanvasToolbar {...toolbarProps} actions={actions} onAction={(action) => visible && onAction(action, target)} />
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', top: 0, left: 0 },
});
