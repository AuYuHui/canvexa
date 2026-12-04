import type { CameraPose, Point, Rect } from '@canvexa/core';
import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, * as Reanimated from 'react-native-reanimated';
import { useCanvasContext } from './canvas-provider.js';

export const ANCHORED_OVERLAY_SHOW_MS = 165;
export const ANCHORED_OVERLAY_HIDE_MS = 175;
export const ANCHORED_OVERLAY_REAPPEAR_DELAY_MS = 25;

function readReanimatedExport<K extends keyof typeof Reanimated>(key: K): (typeof Reanimated)[K] | undefined {
  try {
    return Reanimated[key];
  } catch {
    return undefined;
  }
}

const optionalEasing = readReanimatedExport('Easing');
const optionalWithDelay = readReanimatedExport('withDelay');
const optionalWithTiming = readReanimatedExport('withTiming');
const showEasing = optionalEasing?.bezier ? optionalEasing.bezier(0.25, 0.1, 0.25, 1.0) : undefined;
const hideEasing = optionalEasing?.out && optionalEasing?.cubic ? optionalEasing.out(optionalEasing.cubic) : undefined;

export interface AnchoredOverlayPlacement {
  readonly x: number;
  readonly y: number;
  readonly placement: 'above' | 'below';
}

export interface CanvasAnchoredOverlayProps {
  readonly bounds: Rect | null;
  readonly visible: boolean;
  readonly clearanceTop?: number;
  readonly topSafeInset?: number;
  readonly children: ReactNode;
  readonly testID?: string;
}

export function computeAnchoredOverlayPosition(
  bounds: Rect | null,
  camera: CameraPose,
  viewport: Point,
  size: Point,
  clearanceTop = 16,
  topSafeInset = 64,
): AnchoredOverlayPlacement | null {
  'worklet';
  if (!bounds) return null;
  const [vw, vh] = viewport;
  if (!(vw > 0 && vh > 0)) return null;
  const [bx, by, bw, bh] = bounds;
  const [width, height] = size;
  const margin = 12;
  const screenLeft = bx * camera.zoom + camera.x;
  const screenTop = by * camera.zoom + camera.y;
  const screenRight = (bx + bw) * camera.zoom + camera.x;
  const screenBottom = (by + bh) * camera.zoom + camera.y;
  const centerX = (screenLeft + screenRight) * 0.5;
  const maxX = Math.max(margin, vw - width - margin);
  const x = Math.min(maxX, Math.max(margin, centerX - width * 0.5));
  const maxY = Math.max(margin, vh - height - margin);
  const above = screenTop - clearanceTop - height;
  if (above >= topSafeInset) {
    return { x, y: Math.min(maxY, above), placement: 'above' };
  }
  const below = screenBottom + clearanceTop;
  return { x, y: Math.min(maxY, Math.max(margin, below)), placement: 'below' };
}

/**
 * Anchors a floating React Native overlay (e.g. a Freeform contextual formatting bar)
 * to world-space bounds on the UI thread using the live CanvasView camera SharedValue.
 */
export function CanvasAnchoredOverlay({
  bounds,
  visible,
  clearanceTop = 16,
  topSafeInset = 64,
  children,
  testID,
}: CanvasAnchoredOverlayProps) {
  const { runtime, getUiBridge, subscribeUiBridge } = useCanvasContext();
  const prefersReducedMotion = Reanimated.useReducedMotion();

  const bridge = useSyncExternalStore(
    useCallback((cb: () => void) => subscribeUiBridge(cb), [subscribeUiBridge]),
    useCallback(() => getUiBridge(), [getUiBridge]),
    useCallback(() => getUiBridge(), [getUiBridge]),
  );
  const vpSnap = useSyncExternalStore(
    useCallback((cb: () => void) => runtime.subscribeViewport(cb), [runtime]),
    useCallback(() => runtime.getViewport(), [runtime]),
    useCallback(() => runtime.getViewport(), [runtime]),
  );

  const measured = Reanimated.useSharedValue<Point>([0, 0]);
  const boundsRef = Reanimated.useSharedValue<Rect | null>(bounds);
  const visibleRef = Reanimated.useSharedValue(visible);
  const clearanceRef = Reanimated.useSharedValue(clearanceTop);
  const topInsetRef = Reanimated.useSharedValue(topSafeInset);
  const viewportRef = Reanimated.useSharedValue<Point>(vpSnap.viewport);
  const fallbackCamera = Reanimated.useSharedValue<CameraPose>(vpSnap.camera);
  const reducedRef = Reanimated.useSharedValue(prefersReducedMotion);

  useEffect(() => {
    boundsRef.set(bounds);
    visibleRef.set(visible);
    clearanceRef.set(clearanceTop);
    topInsetRef.set(topSafeInset);
    viewportRef.set(vpSnap.viewport);
    fallbackCamera.set(vpSnap.camera);
    reducedRef.set(prefersReducedMotion);
  }, [
    bounds, boundsRef, clearanceRef, clearanceTop, fallbackCamera, prefersReducedMotion,
    reducedRef, topInsetRef, topSafeInset, viewportRef, visible, visibleRef, vpSnap.camera,
    vpSnap.viewport,
  ]);

  const bridgeCamera = bridge?.camera ?? null;
  const animatedStyle = Reanimated.useAnimatedStyle(() => {
    'worklet';
    const pose = bridgeCamera ? bridgeCamera.get() : fallbackCamera.get();
    const vp = viewportRef.get();
    const pos = computeAnchoredOverlayPosition(
      boundsRef.get(), pose, vp, measured.get(), clearanceRef.get(), topInsetRef.get(),
    );
    const active = visibleRef.get() && pos !== null;
    const targetOpacity = active ? 1 : 0;
    let opacity = targetOpacity;
    if (!reducedRef.get() && typeof optionalWithTiming === 'function') {
      if (active) {
        const timing = optionalWithTiming(1, showEasing
          ? { duration: ANCHORED_OVERLAY_SHOW_MS, easing: showEasing }
          : { duration: ANCHORED_OVERLAY_SHOW_MS });
        opacity = typeof optionalWithDelay === 'function'
          ? optionalWithDelay(ANCHORED_OVERLAY_REAPPEAR_DELAY_MS, timing)
          : timing;
      } else {
        opacity = optionalWithTiming(0, hideEasing
          ? { duration: ANCHORED_OVERLAY_HIDE_MS, easing: hideEasing }
          : { duration: ANCHORED_OVERLAY_HIDE_MS });
      }
    }
    return {
      opacity,
      transform: [
        { translateX: pos ? pos.x : -vp[0] - 8 },
        { translateY: pos ? pos.y : 0 },
      ],
    };
  });

  const interactive = visible && bounds !== null;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        testID={testID}
        pointerEvents={interactive ? 'box-none' : 'none'}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
        style={[styles.anchor, { maxWidth: Math.max(0, vpSnap.viewport[0] - 24) }, animatedStyle]}
        onLayout={({ nativeEvent: { layout } }) => {
          measured.set([layout.width, layout.height]);
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', top: 0, left: 0 },
});
