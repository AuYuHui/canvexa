import {
  CanvasEngine, CanvasError, hitTest, panCamera, screenToWorld, TransformSessions, zoomCameraAt,
  type CameraPose, type Point, type SceneSnapshot,
} from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { Skia, useFont, useImage, type SkFont, type SkImage } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import latinAsset from '../assets/noto-sans-latin.ttf';
import tileAsset from '../assets/fixture-tile.png';
import { Control } from './control';
import { BACKGROUND, WORLD_HEIGHT, WORLD_WIDTH, type Scene } from './fixtures/scene';
import { GraphiteHost } from './hosts/graphite-host';
import type { Frame } from './probes/camera';
import { EMPTY_INK } from './probes/ink';

function makeDocument() {
  const engine = new CanvasEngine('m1-graphite');
  engine.register(exampleCard);
  engine.transaction('Seed M1 fixture', (tx) => {
    tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });
    tx.create({ id: 'cards', type: 'group' });
    tx.create({ id: 'source', type: exampleCard.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 76, 156] }, props: { label: 'Source card', allowOutput: true } });
    tx.create({ id: 'target', type: exampleCard.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 388, 274] }, props: { label: 'Target card', allowOutput: false } });
    tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
      props: { assetId: 'tile', width: 80, height: 80 } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire');
  });
  engine.replaceDocument(engine.save());
  return engine;
}

function recordScene(scene: SceneSnapshot, font: SkFont, tile: SkImage) {
  const recorder = Skia.PictureRecorder();
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(-1_000_000, -1_000_000, 2_000_000, 2_000_000));
    for (const id of scene.order) {
      const element = scene.elements[id];
      const [a, b, c, d, x, y] = element.worldMatrix;
      canvas.save();
      canvas.concat([a, c, x, b, d, y, 0, 0, 1]);
      for (const item of element.draw) {
        switch (item.kind) {
          case 'rect':
            paint.setColor(Skia.Color(item.fill));
            canvas.drawRect(Skia.XYWHRect(...item.rect), paint);
            break;
          case 'line':
            paint.setColor(Skia.Color(item.color));
            paint.setStrokeWidth(item.width);
            canvas.drawLine(...item.from, ...item.to, paint);
            break;
          case 'text':
            paint.setColor(Skia.Color(item.color));
            font.setSize(item.size);
            canvas.drawText(item.text, ...item.at, paint, font);
            break;
          case 'image':
            if (item.assetId === 'tile') {
              paint.setColor(Skia.Color('#ffffff'));
              canvas.drawImageRect(tile, Skia.XYWHRect(0, 0, tile.width(), tile.height()), Skia.XYWHRect(...item.rect), paint);
            }
            break;
        }
      }
      canvas.restore();
      paint.setColor(Skia.Color('#ffd166'));
      for (const port of element.ports) canvas.drawCircle(...port.position, 5, paint);
    }
    return recorder.finishRecordingAsPicture();
  } finally {
    paint.dispose();
    recorder.dispose();
  }
}

type ActiveGesture = { kind: 'pan'; initial: CameraPose } | { kind: 'drag'; session: number; zoom: number };

function SdkStage({ width, font, tile }: { width: number; font: SkFont; tile: SkImage }) {
  const [engine] = useState(makeDocument);
  const [sessions] = useState(() => new TransformSessions('pointer', engine.scene));
  const [fixture] = useState<Scene>(() => ({ content: recordScene(engine.scene, font, tile), connectors: [], inkEnabled: false }));
  const camera = useRef<CameraPose>({ x: 0, y: 0, zoom: width / WORLD_WIDTH });
  const active = useRef<ActiveGesture | null>(null);
  const pinchScale = useRef<number | null>(null);
  const content = useRef({ picture: fixture.content, revision: 0 });
  const [status, setStatus] = useState('');
  const [document, setDocument] = useState(engine.document);
  const [zoom, setZoom] = useState(1);
  const frameState = useSharedValue<Frame>({
    x: 0, y: 0, scale: width / WORLD_WIDTH, connector: 0, measuring: false, ink: EMPTY_INK,
    inkRevision: 0, sdkContent: { picture: fixture.content, revision: 0 },
  });
  const frame = useDerivedValue(() => frameState.get());
  const injectFailure = useSharedValue(false);
  const onFault = useCallback((stage: string, detail: string) => setStatus(stage + ' · ' + detail), []);
  const onStats = useCallback(() => {}, []);

  const publish = (changedScene = false) => {
    if (changedScene) {
      content.current = {
        picture: recordScene(sessions.preview.effectiveScene, font, tile), revision: content.current.revision + 1,
      };
    }
    const { x, y, zoom } = camera.current;
    frameState.set({
      x, y, scale: zoom, connector: 0, measuring: false, ink: EMPTY_INK,
      inkRevision: 0, sdkContent: content.current,
    });
  };

  const syncDocument = () => {
    const consumed = sessions.receivePublication(engine.getPublication());
    if (consumed) engine.acknowledgeTransform(consumed);
    publish(true);
    setDocument(engine.document);
  };

  const cancelGesture = () => {
    const gesture = active.current;
    active.current = null;
    if (gesture?.kind === 'drag') {
      sessions.cancel(gesture.session);
      publish(true);
    }
  };

  const pan = usePanGesture({
    runOnJS: true,
    maxPointers: 1,
    minDistance: 4,
    onActivate: (event) => {
      if (pinchScale.current !== null) return;
      const start: Point = [event.x - event.translationX, event.y - event.translationY];
      const id = hitTest(sessions.preview.effectiveScene, screenToWorld(camera.current, start));
      const element = id === null ? null : engine.scene.elements[id];
      active.current = element && element.status === 'ready' && !element.connection
        ? { kind: 'drag', session: sessions.start(engine.captureTransform(element.id)), zoom: camera.current.zoom }
        : { kind: 'pan', initial: camera.current };
    },
    onUpdate: (event) => {
      const gesture = active.current;
      if (!gesture || event.numberOfPointers !== 1) return;
      const { translationX: x, translationY: y } = event;
      if (gesture.kind === 'drag') {
        try {
          sessions.update(gesture.session, [x / gesture.zoom, y / gesture.zoom]);
          publish(true);
        } catch (error) {
          if (!(error instanceof CanvasError)) throw error;
          setStatus(error.message);
        }
      } else {
        camera.current = panCamera(gesture.initial, [x, y]);
        publish();
      }
    },
    onDeactivate: (event) => {
      if (event.canceled) {
        cancelGesture();
        return;
      }
      const gesture = active.current;
      active.current = null;
      if (gesture?.kind !== 'drag') return;
      sessions.end(gesture.session);
      const command = sessions.nextCommand();
      if (!command) return;
      const receipt = engine.commitTransform(command);
      const rejected = sessions.receiveReceipt(receipt);
      if (rejected) engine.acknowledgeTransform(rejected);
      if (receipt.status === 'rejected') setStatus(receipt.reason);
      syncDocument();
    },
  });

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      cancelGesture();
      pinchScale.current = 1;
    },
    onUpdate: (event) => {
      const previous = pinchScale.current;
      if (previous === null || event.scale <= 0) return;
      camera.current = zoomCameraAt(camera.current, [event.focalX, event.focalY], event.scale / previous);
      pinchScale.current = event.scale;
      publish();
    },
    onFinalize: () => {
      pinchScale.current = null;
      setZoom(camera.current.zoom * WORLD_WIDTH / width);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);

  const source = document.elements.source?.transform.matrix;
  return (
    <>
      <View style={styles.controls}>
        <Control label="Undo" testID="sdk-undo" disabled={!engine.canUndo} onPress={() => {
          cancelGesture();
          engine.undo();
          syncDocument();
        }} />
        <Control label="Redo" testID="sdk-redo" disabled={!engine.canRedo} onPress={() => {
          cancelGesture();
          engine.redo();
          syncDocument();
        }} />
      </View>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={[styles.stage, { width, height: width * WORLD_HEIGHT / WORLD_WIDTH }]} testID="sdk-stage">
          <GraphiteHost scene={fixture} frame={frame} injectFailure={injectFailure} onFault={onFault} onStats={onStats} />
        </View>
      </GestureDetector>
      <Text style={styles.text} testID="sdk-position">
        Revision {document.documentRevision}{source ? ' · Source ' + Math.round(source[4]) + ', ' + Math.round(source[5]) : ''}
      </Text>
      <Text style={styles.text} testID="sdk-zoom">Zoom {zoom.toFixed(2)}×</Text>
      {status ? <Text style={styles.text} accessibilityRole="alert">{status}</Text> : null}
    </>
  );
}

export function SdkBenchmark({ onBack }: { onBack: () => void }) {
  const { width } = useWindowDimensions();
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const font = useFont(latinAsset, 16);
  const tile = useImage(tileAsset);
  const available = Skia.gpu.isAvailable;
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.controls}>
        <Control label="Back" testID="sdk-back" onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title}>M1 SDK · GraphiteView</Text>
      </View>
      {available && font && tile ? (
        <SdkStage key={stageWidth} width={stageWidth} font={font} tile={tile} />
      ) : (
        <Text style={styles.text}>{available ? 'Loading benchmark assets' : 'Graphite GPU unavailable'}</Text>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  controls: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  stage: { backgroundColor: BACKGROUND, overflow: 'hidden' },
  title: { color: '#f1f5fa', fontSize: 20, fontWeight: '700' },
  text: { color: '#d3e0ef' },
});
