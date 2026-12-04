import {
  cameraOverviewCenter, cameraOverviewMap, cameraOverviewViewport, cameraScrollCenter,
  cameraScrollRange, getSceneBounds, prepareCameraOverview,
  type CameraCenter, type CameraOverview, type CameraPose, type CameraScrollRange, type Point, type Rect,
} from '@canvexa/core';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { useOptionalCanvasContext } from './canvas-provider.js';

const NOOP_SUB = () => () => {};

interface CameraWidgetProps {
  readonly camera?: Pick<SharedValue<CameraPose>, 'get'>;
  readonly viewport?: Point;
  readonly testID?: string;
}

interface CameraNavigationProps extends CameraWidgetProps {
  /** Worklet that routes a world-space viewport center through the host's camera controller. */
  readonly onNavigate?: (center: CameraCenter) => void;
  readonly disabled?: boolean;
}

export interface CanvasMiniMapProps extends CameraNavigationProps {
  readonly overview?: CameraOverview;
  readonly size?: Point;
  readonly style?: StyleProp<ViewStyle>;
}

const defaultMapSize: Point = [128, 86];

function useContextCameraBindings(
  camera?: Pick<SharedValue<CameraPose>, 'get'>,
  viewport?: Point,
  onNavigate?: (center: CameraCenter) => void,
) {
  const ctx = useOptionalCanvasContext();
  const bridge = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.subscribeUiBridge(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
    useCallback(() => (ctx ? ctx.getUiBridge() : null), [ctx]),
  );
  const vpSnap = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeViewport(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getViewport() : null), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getViewport() : null), [ctx]),
  );
  const histSnap = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeHistory(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getHistory() : null), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getHistory() : null), [ctx]),
  );
  return {
    ctx,
    camera: camera ?? bridge?.camera,
    viewport: viewport ?? vpSnap?.viewport,
    onNavigate: onNavigate ?? bridge?.onNavigate,
    sceneRevision: histSnap?.documentRevision ?? 0,
  };
}

/** Content bounds stay fixed as the camera moves. Tapping or dragging navigates the same world view. */
export function CanvasMiniMap({
  overview, size = defaultMapSize, viewport, camera, onNavigate, disabled = false, style, testID,
}: CanvasMiniMapProps) {
  const resolved = useContextCameraBindings(camera, viewport, onNavigate);
  const computedOverview = useMemo(
    () => (overview ?? (resolved.ctx ? prepareCameraOverview(resolved.ctx.engine.scene) : null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [overview, resolved.ctx, resolved.sceneRevision],
  );
  if (!computedOverview || !resolved.camera || !resolved.viewport || !resolved.onNavigate) return null;
  return (
    <MiniMapView
      overview={computedOverview}
      size={size}
      viewport={resolved.viewport}
      camera={resolved.camera}
      onNavigate={resolved.onNavigate}
      disabled={disabled}
      style={style}
      testID={testID}
    />
  );
}

function MiniMapView({
  overview, size, viewport, camera, onNavigate, disabled, style, testID,
}: {
  readonly overview: CameraOverview;
  readonly size: Point;
  readonly viewport: Point;
  readonly camera: Pick<SharedValue<CameraPose>, 'get'>;
  readonly onNavigate: (center: CameraCenter) => void;
  readonly disabled: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const { bounds, items } = overview;
  const map = cameraOverviewMap(bounds, size);
  const jump = (x: number, y: number) => {
    'worklet';
    onNavigate(cameraOverviewCenter(bounds, size, [x, y]));
  };
  const tap = useTapGesture({
    enabled: !disabled,
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (!canceled) jump(x, y);
    },
  });
  const pan = usePanGesture({
    enabled: !disabled,
    maxPointers: 1,
    minDistance: 3,
    onActivate: ({ x, y }) => {
      'worklet';
      jump(x, y);
    },
    onUpdate: ({ x, y }) => {
      'worklet';
      jump(x, y);
    },
  });
  const gesture = useCompetingGestures(pan, tap);
  const cursor = useAnimatedStyle(() => {
    const [left, top, width, height] = cameraOverviewViewport(camera.get(), viewport, bounds, size);
    return { left, top, width, height };
  });
  return (
    <GestureDetector gesture={gesture}>
      <View
        testID={testID}
        style={[styles.map, style, { width: size[0], height: size[1] }]}
        pointerEvents={disabled ? 'none' : 'auto'}
        accessible
        accessibilityRole="button"
        accessibilityLabel="Center canvas on overview"
        accessibilityState={{ disabled }}
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={({ nativeEvent }) => !disabled && nativeEvent.actionName === 'activate'
          && scheduleOnUI(jump, size[0] / 2, size[1] / 2)}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {items.map(([x, y, width, height], index) => (
            <View
              key={index}
              style={[styles.silhouette, {
                left: map.x + (x - bounds[0]) * map.scale,
                top: map.y + (y - bounds[1]) * map.scale,
                width: Math.max(1, width * map.scale),
                height: Math.max(1, height * map.scale),
              }]}
            />
          ))}
          <Animated.View style={[styles.cursor, cursor]} />
        </View>
      </View>
    </GestureDetector>
  );
}

export interface CanvasScrollbarsProps extends CameraNavigationProps {
  readonly bounds?: Rect;
  /** Room in dp at the top and left for a ruler or other fixed overlay. */
  readonly startInsets?: Point;
}

function Scrollbar({
  axis, bounds, start, track, camera, viewport, onNavigate, disabled, testID,
}: {
  readonly axis: 0 | 1;
  readonly bounds: Rect;
  readonly start: number;
  readonly track: number;
  readonly camera: Pick<SharedValue<CameraPose>, 'get'>;
  readonly viewport: Point;
  readonly onNavigate: (center: CameraCenter) => void;
  readonly disabled?: boolean;
  readonly testID?: string;
}) {
  const drag = useSharedValue<{ readonly range: CameraScrollRange; readonly grab: number } | null>(null);
  const range = () => {
    'worklet';
    return cameraScrollRange(camera.get(), viewport, bounds, axis, track);
  };
  const move = (model: CameraScrollRange, pixel: number) => {
    'worklet';
    const center = cameraScrollCenter(model, pixel);
    onNavigate(axis === 0 ? [center, null] : [null, center]);
  };
  const tap = useTapGesture({
    enabled: !disabled,
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled) return;
      const model = range();
      move(model, (axis === 0 ? x : y) - model.size / 2);
    },
  });
  const pan = usePanGesture({
    enabled: !disabled,
    maxPointers: 1,
    minDistance: 0,
    onActivate: ({ x, y }) => {
      'worklet';
      const model = range();
      const pixel = axis === 0 ? x : y;
      const delta = pixel - model.offset;
      const grab = delta >= 0 && delta <= model.size ? delta : model.size / 2;
      drag.set({ range: model, grab });
      move(model, pixel - grab);
    },
    onUpdate: ({ x, y }) => {
      'worklet';
      const current = drag.get();
      if (current) move(current.range, (axis === 0 ? x : y) - current.grab);
    },
    onFinalize: () => {
      'worklet';
      drag.set(null);
    },
  });
  const gesture = useCompetingGestures(pan, tap);
  const thumb = useAnimatedStyle(() => {
    const snapshot = drag.get();
    const model = snapshot?.range ?? range();
    const { size } = model;
    let offset = model.offset;
    if (snapshot && model.end > model.start) {
      const pose = camera.get();
      const center = (viewport[axis] / 2 - (axis === 0 ? pose.x : pose.y)) / pose.zoom;
      offset = Math.max(0, Math.min(1, (center - model.start) / (model.end - model.start))) * (track - size);
    }
    return axis === 0 ? { left: offset, width: size } : { top: offset, height: size };
  });
  const adjust = (increment: boolean) => {
    'worklet';
    const model = range();
    move(model, model.offset + (increment ? 1 : -1) * model.size * 0.8);
  };
  return (
    <GestureDetector gesture={gesture}>
      <View
        testID={testID}
        accessible
        accessibilityRole="adjustable"
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        accessibilityLabel={axis === 0 ? 'Horizontal canvas scroll' : 'Vertical canvas scroll'}
        accessibilityState={{ disabled }}
        onAccessibilityAction={({ nativeEvent }) => !disabled && scheduleOnUI(adjust, nativeEvent.actionName === 'increment')}
        pointerEvents={disabled ? 'none' : 'auto'}
        style={[
          styles.track,
          axis === 0 ? { bottom: 0, left: start, width: track, height: 18 } : { right: 0, top: start, height: track, width: 18 },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.thumb, axis === 0 ? { bottom: 4, height: 6 } : { right: 4, width: 6 }, thumb]}
        />
      </View>
    </GestureDetector>
  );
}

export function CanvasScrollbars({
  bounds, viewport, camera, onNavigate, disabled, startInsets = [0, 0], testID,
}: CanvasScrollbarsProps) {
  const resolved = useContextCameraBindings(camera, viewport, onNavigate);
  const resolvedBounds = useMemo(
    () => bounds ?? (resolved.ctx ? getSceneBounds(resolved.ctx.engine.scene) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bounds, resolved.ctx, resolved.sceneRevision],
  );
  if (!resolvedBounds || !resolved.camera || !resolved.viewport || !resolved.onNavigate) return null;
  const horizontal = resolved.viewport[0] - startInsets[0] - 18;
  const vertical = resolved.viewport[1] - startInsets[1] - 18;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {horizontal > 0 && (
        <Scrollbar
          axis={0}
          bounds={resolvedBounds}
          start={startInsets[0]}
          track={horizontal}
          camera={resolved.camera}
          viewport={resolved.viewport}
          onNavigate={resolved.onNavigate}
          disabled={disabled}
          testID={testID && `${testID}-horizontal`}
        />
      )}
      {vertical > 0 && (
        <Scrollbar
          axis={1}
          bounds={resolvedBounds}
          start={startInsets[1]}
          track={vertical}
          camera={resolved.camera}
          viewport={resolved.viewport}
          onNavigate={resolved.onNavigate}
          disabled={disabled}
          testID={testID && `${testID}-vertical`}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { backgroundColor: '#1a2639', borderRadius: 6, overflow: 'hidden' },
  silhouette: { position: 'absolute', backgroundColor: '#556f97' },
  cursor: { position: 'absolute', borderWidth: 1, borderColor: '#7ce4f3', backgroundColor: '#7ce4f322' },
  track: { position: 'absolute', backgroundColor: '#1a2639aa' },
  thumb: { position: 'absolute', backgroundColor: '#7fa4d1', borderRadius: 3 },
});
