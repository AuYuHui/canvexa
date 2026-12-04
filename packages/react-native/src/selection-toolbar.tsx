import type { Point } from '@canvexa/core';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useOptionalCanvasContext } from './canvas-provider.js';
import { CanvasToolbar, type CanvasToolbarAction, type CanvasToolbarProps } from './canvas-widgets.js';
import type { GraphiteCanvasProps } from './graphite-canvas.js';
import { canvasSelectionToolbarBounds, type CanvasToolbarTarget } from './sdk-scene.js';
import { placeCanvasSelectionToolbar } from './selection-toolbar-placement.js';

const NOOP_SUB = () => () => {};

export type DefaultSelectionToolbarAction = 'edit-text' | 'duplicate' | 'delete';

export interface CanvasSelectionToolbarProps<Action extends string = DefaultSelectionToolbarAction>
  extends Omit<CanvasToolbarProps<Action>, 'actions' | 'onAction'> {
  readonly frame?: GraphiteCanvasProps['frame'];
  readonly target?: CanvasToolbarTarget;
  readonly viewport?: Point;
  readonly actions?: readonly CanvasToolbarAction<Action>[];
  readonly onAction?: (action: Action, target: CanvasToolbarTarget) => void;
}

/**
 * Place beside the render surface inside its viewport so the buttons retain their native dp size.
 * Connects automatically to CanvasProvider when frame/target/viewport/actions/onAction are omitted.
 */
export function CanvasSelectionToolbar<Action extends string = DefaultSelectionToolbarAction>({
  frame, target, viewport, actions, onAction, testID, ...toolbarProps
}: CanvasSelectionToolbarProps<Action>) {
  const ctx = useOptionalCanvasContext();
  const bridge = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.subscribeUiBridge(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
  );
  const selection = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeSelection(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getSelection() : null), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getSelection() : null), [ctx]),
  );
  const vpSnap = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeViewport(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getViewport() : null), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getViewport() : null), [ctx]),
  );

  const resolvedFrame = frame ?? bridge?.frame;
  const resolvedViewport = viewport ?? vpSnap?.viewport;
  const resolvedTarget = useMemo<CanvasToolbarTarget | null>(() => {
    if (target) return target;
    if (!ctx || !selection?.primaryId) return null;
    const element = ctx.engine.scene.elements[selection.primaryId];
    if (!element) return null;
    const { documentId, documentGeneration } = ctx.engine.scene.stamp;
    return {
      id: element.id,
      documentId,
      documentGeneration,
      elementGeneration: element.elementGeneration,
    };
  }, [ctx, selection?.primaryId, target]);

  const resolvedActions = useMemo<readonly CanvasToolbarAction<Action>[]>(() => {
    if (actions) return actions;
    const primary = resolvedTarget && ctx ? ctx.engine.scene.elements[resolvedTarget.id] : undefined;
    const defaults: CanvasToolbarAction<DefaultSelectionToolbarAction>[] = [];
    if (primary?.textEditable) defaults.push({ id: 'edit-text', label: 'Edit' });
    defaults.push({ id: 'duplicate', label: 'Duplicate' }, { id: 'delete', label: 'Delete' });
    return defaults as unknown as readonly CanvasToolbarAction<Action>[];
  }, [actions, ctx, resolvedTarget]);

  const resolvedOnAction = useCallback((action: Action, activeTarget: CanvasToolbarTarget) => {
    if (onAction) {
      onAction(action, activeTarget);
      return;
    }
    if (!ctx) return;
    if (action === 'edit-text') ctx.runtime.dispatchCommand({ kind: 'edit-text', elementId: activeTarget.id });
    else if (action === 'duplicate') ctx.runtime.dispatchCommand({ kind: 'duplicate', ids: [activeTarget.id] });
    else if (action === 'delete') ctx.runtime.dispatchCommand({ kind: 'delete', ids: [activeTarget.id] });
  }, [ctx, onAction]);

  if (!resolvedFrame || !resolvedTarget || !resolvedViewport) return null;

  return (
    <AnchoredSelectionToolbar
      {...toolbarProps}
      frame={resolvedFrame}
      target={resolvedTarget}
      viewport={resolvedViewport}
      actions={resolvedActions}
      onAction={resolvedOnAction}
      testID={testID}
    />
  );
}

export { CanvasSelectionToolbar as SelectionToolbar };

function AnchoredSelectionToolbar<Action extends string>({
  frame, target, viewport, actions, onAction, testID, ...toolbarProps
}: {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly target: CanvasToolbarTarget;
  readonly viewport: Point;
  readonly actions: readonly CanvasToolbarAction<Action>[];
  readonly onAction: (action: Action, target: CanvasToolbarTarget) => void;
  readonly testID?: string;
} & Omit<CanvasToolbarProps<Action>, 'actions' | 'onAction'>) {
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
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        style={[styles.anchor, { maxWidth: Math.max(0, viewport[0] - 16) }, position]}
        testID={testID}
        pointerEvents={visible ? 'box-none' : 'none'}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
        onLayout={({ nativeEvent: { layout } }) => measured.set([layout.width, layout.height])}
      >
        <CanvasToolbar {...toolbarProps} actions={actions} onAction={(action) => visible && onAction(action, target)} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', top: 0, left: 0 },
});
