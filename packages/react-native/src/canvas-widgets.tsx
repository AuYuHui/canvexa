import type { CameraPose, Point } from '@canvexa/core';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useOptionalCanvasContext } from './canvas-provider.js';

interface WidgetStyle {
  readonly style?: StyleProp<ViewStyle>;
  readonly buttonStyle?: StyleProp<ViewStyle>;
  readonly labelStyle?: StyleProp<TextStyle>;
}

export interface CanvasToolbarAction<Action extends string = string> {
  readonly id: Action;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly disabled?: boolean;
}

export interface CanvasToolbarProps<Action extends string> extends WidgetStyle {
  readonly actions: readonly CanvasToolbarAction<Action>[];
  readonly onAction?: (action: Action) => void;
  readonly disabled?: boolean;
  readonly testID?: string;
}

/** Renders screen-sized buttons that dispatch through the application's command entry point. */
export function CanvasToolbar<Action extends string>({
  actions, onAction, disabled = false, testID, style, buttonStyle, labelStyle,
}: CanvasToolbarProps<Action>) {
  const ctx = useOptionalCanvasContext();
  const handleAction = (id: Action) => {
    if (onAction) {
      onAction(id);
      return;
    }
    if (!ctx) return;
    const actionId: string = id;
    switch (actionId) {
      case 'undo':
      case 'redo':
      case 'zoom-in':
      case 'zoom-out':
      case 'fit-all':
      case 'fit-selection':
      case 'delete':
      case 'duplicate':
      case 'group':
      case 'ungroup':
      case 'select-all':
      case 'clear-selection':
      case 'edit-text':
      case 'open-inspector':
        ctx.runtime.dispatchCommand({ kind: actionId });
        break;
    }
  };
  return (
    <View style={[styles.toolbar, style]} testID={testID}>
      {actions.map((action) => {
        const unavailable = disabled || action.disabled === true;
        return (
          <Pressable
            key={action.id}
            testID={action.testID}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityState={{ disabled: unavailable }}
            disabled={unavailable}
            onPress={() => handleAction(action.id)}
            style={[styles.button, buttonStyle, unavailable && styles.disabled]}
          >
            <Text style={[styles.label, labelStyle]}>{action.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const cameraActions = [
  { id: 'zoom-in', label: '+', accessibilityLabel: 'Zoom in' },
  { id: 'zoom-out', label: '−', accessibilityLabel: 'Zoom out' },
  { id: 'fit-all', label: 'Fit all' },
  { id: 'fit-selection', label: 'Fit selection' },
] as const;

export type CanvasControlAction = typeof cameraActions[number]['id'];

export interface CanvasControlsProps extends WidgetStyle {
  readonly onAction?: (action: CanvasControlAction) => void;
  readonly disabled?: boolean;
  readonly canFitSelection?: boolean;
  readonly testID?: string;
}

const NOOP_SUB = () => () => {};

/** Camera zoom & fit controls. Connects automatically to CanvasProvider when props are omitted. */
export function CanvasControls({ canFitSelection, onAction, testID, ...props }: CanvasControlsProps) {
  const ctx = useOptionalCanvasContext();
  const hasSelection = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeSelection(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getSelection().hasSelection : false), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getSelection().hasSelection : false), [ctx]),
  );
  const resolvedCanFitSelection = canFitSelection ?? hasSelection;
  const resolvedOnAction = onAction ?? (ctx ? (action: CanvasControlAction) => {
    ctx.runtime.dispatchCommand({ kind: action });
  } : () => {});

  const actions = cameraActions.map((action) => ({
    ...action,
    testID: testID && `${testID}-${action.id}`,
    disabled: action.id === 'fit-selection' && !resolvedCanFitSelection,
  }));
  return <CanvasToolbar {...props} actions={actions} onAction={resolvedOnAction} testID={testID} />;
}

export { CanvasControls as Controls };

type UiValue<Value> = Pick<SharedValue<Value>, 'get'>;

interface PortalCommon {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

type WorldPortalProps = PortalCommon & {
  readonly space: 'world';
  readonly point: Point | UiValue<Point>;
  readonly camera?: UiValue<CameraPose>;
};

export type CanvasPortalProps = WorldPortalProps | (PortalCommon & {
  readonly space: 'screen';
  readonly point: Point;
});

function WorldPortal({ camera, point, children, style, testID }: WorldPortalProps & { readonly camera: UiValue<CameraPose> }) {
  const position = useAnimatedStyle(() => {
    const pose = camera.get();
    const [x, y] = 'get' in point ? point.get() : point;
    return { left: pose.x + x * pose.zoom, top: pose.y + y * pose.zoom };
  });
  return (
    <Animated.View pointerEvents="box-none" testID={testID} style={[styles.anchor, style, position]}>
      {children}
    </Animated.View>
  );
}

function ContextWorldPortal({ camera, ...rest }: WorldPortalProps) {
  const ctx = useOptionalCanvasContext();
  const bridge = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.subscribeUiBridge(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
  );
  const resolvedCamera = camera ?? bridge?.camera;
  if (!resolvedCamera) return null;
  return <WorldPortal {...rest} camera={resolvedCamera} />;
}

/** Place after the canvas inside its viewport. The anchor moves in canvas dp and content keeps its native size. */
export function CanvasPortal(props: CanvasPortalProps) {
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {props.space === 'world' ? (
        props.camera ? <WorldPortal {...props} camera={props.camera} /> : <ContextWorldPortal {...props} />
      ) : (
        <View
          pointerEvents="box-none"
          testID={props.testID}
          style={[styles.anchor, props.style, { left: props.point[0], top: props.point[1] }]}
        >
          {props.children}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  button: {
    minWidth: 44, minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', alignItems: 'center',
    backgroundColor: '#233149', borderRadius: 6,
  },
  label: { color: '#f0f5ff', fontSize: 14 },
  disabled: { opacity: 0.45 },
  anchor: { position: 'absolute' },
});
