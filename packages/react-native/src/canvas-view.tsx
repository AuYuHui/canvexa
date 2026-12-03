import { boundCamera, cameraPinch, type CameraPose, type CanvasEngine, type Point, type SceneStamp } from '@canvexa/core';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, useCompetingGestures, useManualGesture, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { useAnimatedReaction, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { GraphiteCanvas, type CanvasGraphiteFrame, type GraphiteCanvasProps } from './graphite-canvas.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import { hitSdkScene, noMovedNodes, prepareCanvasScene, type CanvasSceneOptions, type SdkPreparationCache } from './sdk-scene.js';

interface CanvasViewSurfaceProps extends Omit<GraphiteCanvasProps, 'frame' | 'onFault'> {
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly onFault?: GraphiteCanvasProps['onFault'];
}

export interface CanvasViewEngineProps extends CanvasViewSurfaceProps {
  readonly engine: CanvasEngine;
  readonly initialCamera?: CameraPose;
  readonly sceneOptions?: Omit<CanvasSceneOptions, 'cache'>;
  readonly onSelectionChange?: (elementId: string | undefined) => void;
}

interface CanvasViewFrameProps extends CanvasViewSurfaceProps {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly gesture?: ReturnType<typeof useCompetingGestures> | ReturnType<typeof useManualGesture>;
}

export type CanvasViewProps = CanvasViewEngineProps | CanvasViewFrameProps;

const engineIds = new WeakMap<CanvasEngine, number>();
let nextEngineId = 0;

const defaultCamera: CameraPose = { x: 0, y: 0, zoom: 1 };
const ignoreFault: GraphiteCanvasProps['onFault'] = () => {};

export function CanvasView(props: CanvasViewProps) {
  if ('frame' in props) return <CanvasSurface {...props} />;
  let id = engineIds.get(props.engine);
  if (id === undefined) {
    id = ++nextEngineId;
    engineIds.set(props.engine, id);
  }
  return <EngineCanvas key={id} {...props} />;
}

function CanvasSurface({ style, children, testID, gesture, onLayout, onFault = ignoreFault, ...graphite }:
  CanvasViewFrameProps & { onLayout?: (event: LayoutChangeEvent) => void }) {
  const surface = <GraphiteCanvas {...graphite} onFault={onFault} />;
  const gestureTarget = <View collapsable={false} style={StyleSheet.absoluteFill}>{surface}</View>;
  const canvas = !gesture ? surface : 'gestures' in gesture
    ? <GestureDetector gesture={gesture}>{gestureTarget}</GestureDetector>
    : <GestureDetector gesture={gesture}>{gestureTarget}</GestureDetector>;
  return <View style={[styles.viewport, style]} testID={testID} onLayout={onLayout}>
    {canvas}
    {children}
  </View>;
}

function EngineCanvas({ engine, initialCamera = defaultCamera, sceneOptions, onSelectionChange, onFault, ...surface }: CanvasViewEngineProps) {
  const [{ initial, cache }] = useState(() => {
    const cache: SdkPreparationCache = { pictures: new Map(), strokes: new Map() };
    return { cache, initial: prepareCanvasScene(engine, { indexViewport: true, selectionTools: true, ...sceneOptions, cache }) };
  });
  const scene = useSharedValue(initial);
  const viewport = useSharedValue<Point>([1, 1]);
  const camera = useSharedValue(boundCamera(initialCamera, [1, 1]));
  const selection = useSharedValue<{ id: string; generation: number; documentGeneration: number } | null>(null);
  const revision = useSharedValue(0);
  const pinch = useSharedValue<{ focus: Point; scale: number } | null>(null);

  useEffect(() => {
    let request: number | undefined;
    const refresh = () => {
      if (request !== undefined) return;
      request = requestAnimationFrame(() => {
        request = undefined;
        try {
          scene.set(prepareCanvasScene(engine, { indexViewport: true, selectionTools: true, ...sceneOptions, cache }));
        } catch (error) {
          onFault?.('prepareScene', String(error));
        }
      });
    };
    const unsubscribe = engine.subscribeScene(refresh);
    refresh();
    return () => {
      unsubscribe();
      if (request !== undefined) cancelAnimationFrame(request);
    };
  }, [cache, engine, onFault, scene, sceneOptions]);

  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    if (width > 0 && height > 0) viewport.set([width, height]);
  }, [viewport]);

  const emitSelection = useCallback((id: string | undefined, stamp: SceneStamp) => {
    if (sameCanvasSceneStamp(stamp, engine.scene.stamp)) onSelectionChange?.(id);
  }, [engine, onSelectionChange]);

  const selectedNode = useDerivedValue(() => {
    const target = selection.get();
    const current = scene.get();
    if (!target || current.stamp.documentGeneration !== target.documentGeneration) return undefined;
    const node = current.nodes.find(({ id, elementGeneration }) => id === target.id && elementGeneration === target.generation);
    return node && node.opacity > 0 ? node : undefined;
  });

  useAnimatedReaction(() => ({ id: selectedNode.get()?.id, stamp: scene.get().stamp }), (next, previous) => {
    'worklet';
    if (next.id !== previous?.id) scheduleOnRN(emitSelection, next.id, next.stamp);
  });

  const frame = useDerivedValue<CanvasGraphiteFrame>(() => {
    const pose = camera.get();
    const current = scene.get();
    const selected = selectedNode.get();
    const [width, height] = viewport.get();
    return { camera: pose, content: {
      scene: current, moved: noMovedNodes.mask, movedIndices: noMovedNodes.indices, delta: [0, 0], dragActive: false,
      selectedConnection: selected?.connection ? selected.id : null,
      selectedElements: selected ? { [selected.id]: true } : undefined,
      reconnect: null, zoom: pose.zoom, revision: revision.get(),
      viewport: [-pose.x / pose.zoom, -pose.y / pose.zoom, width / pose.zoom, height / pose.zoom],
    } };
  });

  const pan = usePanGesture({
    minDistance: 4, maxPointers: 1,
    onUpdate: ({ changeX, changeY }) => {
      'worklet';
      if (pinch.get()) return;
      const pose = camera.get();
      camera.set(boundCamera({ ...pose, x: pose.x + changeX, y: pose.y + changeY }, viewport.get()));
    },
  });
  const zoom = usePinchGesture({
    onUpdate: ({ focalX, focalY, scale }) => {
      'worklet';
      const focus: Point = [focalX, focalY];
      const previous = pinch.get();
      camera.set(cameraPinch(camera.get(), previous?.focus ?? focus, focus, scale / (previous?.scale ?? 1), viewport.get()));
      pinch.set({ focus, scale });
    },
    onFinalize: () => {
      'worklet';
      pinch.set(null);
    },
  });
  const tap = useTapGesture({
    onDeactivate: ({ x, y, canceled }) => {
      'worklet';
      if (canceled || pinch.get()) return;
      const { camera: pose, content } = frame.get();
      const node = hitSdkScene(content, [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom]);
      selection.set(node ? { id: node.id, generation: node.elementGeneration,
        documentGeneration: content.scene.stamp.documentGeneration } : null);
      revision.set(revision.get() + 1);
    },
  });
  const navigation = useSimultaneousGestures(pan, zoom);
  const gesture = useCompetingGestures(navigation, tap);
  return <CanvasSurface {...surface} frame={frame} gesture={gesture} onLayout={onLayout} onFault={onFault} />;
}

const styles = StyleSheet.create({ viewport: { overflow: 'hidden' } });
