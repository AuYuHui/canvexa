import type { CameraPose } from '@canvexa/core';
import { useEffect, useMemo, useRef } from 'react';
import { PixelRatio, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Skia, SkiaGraphiteView, type SkFont, type SkGraphiteContext, type SkGraphiteRecording, type SkiaGraphiteViewRef } from 'react-native-skia';
import { scheduleOnRN } from 'react-native-worklets';
import { GRAPHITE_PENDING_LIMIT, recordGraphiteFrame } from './graphite-recording.js';
import { drawSdkScene, type SdkRenderFrame } from './sdk-scene.js';
import { drawCanvasRulers } from './canvas-rulers.js';

export interface CanvasGraphiteFrame {
  readonly camera: CameraPose;
  readonly content: SdkRenderFrame;
}

export interface GraphiteCanvasProps {
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly onFault: (stage: string, message: string) => void;
  readonly background?: string;
  readonly rulerFont?: SkFont | null;
  readonly style?: StyleProp<ViewStyle>;
}

const androidSurface = { backingView: 'TextureView' } as const;

export function GraphiteCanvas({ frame, onFault, background = '#101722', rulerFont, style }: GraphiteCanvasProps) {
  const ref = useRef<SkiaGraphiteViewRef>(null);
  const context = useSharedValue<SkGraphiteContext | null>(null);
  const unsettled = useSharedValue<SkGraphiteRecording | null>(null);
  const failed = useSharedValue(false);
  const previous = useSharedValue<{ readonly frame: CanvasGraphiteFrame; readonly width: number; readonly height: number;
    readonly background: string; readonly rulerFont: SkFont | null | undefined } | null>(null);
  const clearColor = useMemo(() => Skia.Color(background), [background]);
  const pixelRatio = PixelRatio.get();

  useEffect(() => {
    try {
      context.set(ref.current?.getContext() ?? null);
    } catch (error) {
      onFault('context', String(error));
    }
    return () => context.set(null);
  }, [context, onFault]);

  useFrameCallback(() => {
    'worklet';
    const active = context.get();
    if (!active || failed.get() || active.width <= 0 || active.height <= 0 || active.pendingFrames >= GRAPHITE_PENDING_LIMIT) return;
    const next = frame.get();
    const last = previous.get();
    const { camera, content } = next;
    if (last && last.width === active.width && last.height === active.height && last.background === background && last.rulerFont === rulerFont
      && last.frame.camera.x === camera.x && last.frame.camera.y === camera.y && last.frame.camera.zoom === camera.zoom
      && last.frame.content.scene.stamp.documentGeneration === content.scene.stamp.documentGeneration
      && last.frame.content.scene.stamp.sceneRevision === content.scene.stamp.sceneRevision
      && last.frame.content.revision === content.revision
      && last.frame.content.imageAtlas?.revision === content.imageAtlas?.revision) return;
    const result = recordGraphiteFrame(active, (canvas) => {
      canvas.clear(clearColor);
      if (rulerFont) canvas.save();
      canvas.translate(camera.x, camera.y);
      canvas.scale(camera.zoom, camera.zoom);
      drawSdkScene(canvas, content, false);
      if (rulerFont) {
        canvas.restore();
        drawCanvasRulers(canvas, camera, [active.width, active.height], rulerFont, pixelRatio);
      }
    });
    if (!result.ok) {
      failed.set(true);
      unsettled.set(result.unsettledRecording);
      scheduleOnRN(onFault, result.stage, result.message);
      return;
    }
    previous.set({ frame: next, width: active.width, height: active.height, background, rulerFont });
  });

  return <SkiaGraphiteView ref={ref} android={androidSurface} colorSpace="srgb" deviceIndependentFonts={false}
    pointerEvents="none" style={[StyleSheet.absoluteFill, style]} />;
}
