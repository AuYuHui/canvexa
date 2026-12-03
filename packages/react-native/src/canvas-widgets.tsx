import type { CameraPose, Point } from '@canvexa/core';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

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
  readonly onAction: (action: Action) => void;
  readonly disabled?: boolean;
  readonly testID?: string;
}

/** Renders screen-sized buttons that dispatch through the application's command entry point. */
export function CanvasToolbar<Action extends string>({
  actions, onAction, disabled = false, testID, style, buttonStyle, labelStyle,
}: CanvasToolbarProps<Action>) {
  return <View style={[styles.toolbar, style]} testID={testID}>
    {actions.map((action) => {
      const unavailable = disabled || action.disabled === true;
      return <Pressable key={action.id} testID={action.testID} accessibilityRole="button"
        accessibilityLabel={action.accessibilityLabel ?? action.label} accessibilityState={{ disabled: unavailable }}
        disabled={unavailable} onPress={() => onAction(action.id)}
        style={[styles.button, buttonStyle, unavailable && styles.disabled]}>
        <Text style={[styles.label, labelStyle]}>{action.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const cameraActions = [
  { id: 'zoom-in', label: '+', accessibilityLabel: 'Zoom in' },
  { id: 'zoom-out', label: '−', accessibilityLabel: 'Zoom out' },
  { id: 'fit-all', label: 'Fit all' },
  { id: 'fit-selection', label: 'Fit selection' },
] as const;

export type CanvasControlAction = typeof cameraActions[number]['id'];

export interface CanvasControlsProps extends WidgetStyle {
  readonly onAction: (action: CanvasControlAction) => void;
  readonly disabled?: boolean;
  readonly canFitSelection?: boolean;
  readonly testID?: string;
}

export function CanvasControls({ canFitSelection = false, testID, ...props }: CanvasControlsProps) {
  const actions = cameraActions.map((action) => ({
    ...action, testID: testID && `${testID}-${action.id}`, disabled: action.id === 'fit-selection' && !canFitSelection,
  }));
  return <CanvasToolbar {...props} actions={actions} testID={testID} />;
}

type UiValue<Value> = Pick<SharedValue<Value>, 'get'>;

interface PortalCommon {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

type WorldPortalProps = PortalCommon & {
  readonly space: 'world';
  readonly point: Point | UiValue<Point>;
  readonly camera: UiValue<CameraPose>;
};

export type CanvasPortalProps = WorldPortalProps | (PortalCommon & {
  readonly space: 'screen';
  readonly point: Point;
});

function WorldPortal({ camera, point, children, style, testID }: WorldPortalProps) {
  const position = useAnimatedStyle(() => {
    const pose = camera.get();
    const [x, y] = 'get' in point ? point.get() : point;
    return { left: pose.x + x * pose.zoom, top: pose.y + y * pose.zoom };
  });
  return <Animated.View pointerEvents="box-none" testID={testID} style={[styles.anchor, style, position]}>
    {children}
  </Animated.View>;
}

/** Place after the canvas inside its viewport. The anchor moves in canvas dp and content keeps its native size. */
export function CanvasPortal(props: CanvasPortalProps) {
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {props.space === 'world' ? <WorldPortal {...props} /> :
      <View pointerEvents="box-none" testID={props.testID}
        style={[styles.anchor, props.style, { left: props.point[0], top: props.point[1] }]}>
        {props.children}
      </View>}
  </View>;
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  button: { minWidth: 44, minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', alignItems: 'center',
    backgroundColor: '#233149', borderRadius: 6 },
  label: { color: '#f0f5ff', fontSize: 14 },
  disabled: { opacity: 0.45 },
  anchor: { position: 'absolute' },
});
