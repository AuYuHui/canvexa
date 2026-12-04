import {
  CanvasEngine,
  CanvasError,
  CanvasExporter,
  TransformSessions,
  defineElement,
  diagnoseExportElements,
  isJsonObject,
  resolveElementExportPolicy,
  type CameraPose,
  type ExportRenderer,
  type SceneStamp,
} from '@canvexa/core';
import { describe, expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({
  AccessibilityInfo: { sendAccessibilityEvent: () => {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  Modal: 'Modal',
  PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n) },
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  SafeAreaView: 'SafeAreaView',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  findNodeHandle: () => null,
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  useCompetingGestures: () => ({}),
  useManualGesture: () => ({}),
  usePanGesture: () => ({}),
  usePinchGesture: () => ({}),
  useSimultaneousGestures: () => ({}),
  useTapGesture: () => ({}),
}));

vi.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  useFrameCallback: () => {},
  useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: () => {} }),
}));

vi.mock('react-native-worklets', () => ({
  createWorkletRuntime: () => ({}),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  scheduleOnRuntime: () => {},
}));

vi.mock('react-native-skia', () => {
  const makePaint = (): Record<string, unknown> => ({
    setAntiAlias: () => {},
    setColor: () => {},
    setStyle: () => {},
    setStrokeCap: () => {},
    setStrokeJoin: () => {},
    setStrokeWidth: () => {},
    setAlphaf: () => {},
    setBlendMode: () => {},
    copy: () => makePaint(),
    dispose: () => {},
  });
  return {
    BlendMode: {
      SrcOver: 3, DstIn: 6, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17,
      ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, Multiply: 24,
    },
    ClipOp: { Intersect: 1, Difference: 2 },
    ColorType: { Alpha_8: 1, RGBA_F32: 18 },
    FillType: { Winding: 0, EvenOdd: 1 },
    FilterMode: { Nearest: 0 },
    FontSlant: { Upright: 0, Italic: 1 },
    ImageFormat: { PNG: 4, JPEG: 3, WEBP: 6 },
    MipmapMode: { None: 0 },
    PaintStyle: { Fill: 0, Stroke: 1 },
    SkiaGraphiteView: 'SkiaGraphiteView',
    StrokeCap: { Butt: 0, Round: 1, Square: 2 },
    StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
    TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
    TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
    TextDirection: { RTL: 0, LTR: 1 },
    TileMode: { Clamp: 0, Decal: 3 },
    useGpu: () => ({ isAvailable: false, backend: '', error: null, lost: new Promise(() => {}), foreground: true }),
    Skia: {
      Color: (hex: string) => hex,
      Paint: makePaint,
      Path: { Make: () => ({ moveTo: () => {}, lineTo: () => {}, close: () => {}, dispose: () => {} }) },
      PathBuilder: { Make: () => ({ moveTo: () => {}, lineTo: () => {}, close: () => {}, build: () => ({ dispose: () => {} }) }) },
      PictureRecorder: () => ({ beginRecording: () => ({}), finishRecordingAsPicture: () => ({ dispose: () => {} }) }),
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
      RRectXY: (rect: unknown, rx: number, ry: number) => ({ rect, rx, ry }),
      Matrix: () => ({ translate: () => {}, scale: () => {}, concat: () => {} }),
    },
  };
});

vi.mock('expo-video', () => ({ VideoView: 'VideoView', useVideoPlayer: () => ({}) }));
vi.mock('expo-audio', () => ({ useAudioPlayer: () => ({}) }));

import {
  CanvasPass,
  buildScenePresentationUnits,
  canvasDirtyPasses,
  computeFloatingOrigin,
  isPresentationUnitCoherent,
  retainFallbackUnit,
  scheduleCanvasFrame,
  validatePresentationUnits,
  type CanvasFramePlan,
  type SdkRenderFrame,
} from '@canvexa/react-native';
import {
  CanvasResourceLedger,
  NativeTextRoute,
  SceneHandoff,
  SceneResourceLifecycle,
  consumeDelivery,
  dragOffset,
  emptyCanvasScene,
  emptyDragQueue,
  encodeCanvasSceneSnapshot,
  finishDrag,
  nextDragCommand,
  startDrag,
  updateDrag,
  type SceneHandoffEnvelope,
  type SdkScene,
} from '@canvexa/react-native/interaction';
import {
  FLOATING_ORIGIN_NEGATIVE_ANCHOR,
  FLOATING_ORIGIN_POSITIVE_ANCHOR,
  createFloatingOriginEngine,
  floatingOriginCameraFor,
} from '../src/fixtures/stage4-probes';

function makeDisposableHandle(tracker: { alive: number; disposed: number }) {
  tracker.alive += 1;
  let freed = false;
  return {
    dispose() {
      if (freed) return;
      freed = true;
      tracker.alive -= 1;
      tracker.disposed += 1;
    },
  };
}

function makeRenderFrame(engine: CanvasEngine, stampOverride?: SceneStamp): SdkRenderFrame {
  const scene = engine.scene;
  const stamp = stampOverride ?? scene.stamp;
  const indexById = new Map(scene.order.map((id, idx) => [id, idx]));
  const nodes = scene.order.map((id) => {
    const el = scene.elements[id];
    const doc = engine.document.elements[id];
    return {
      id,
      parentId: doc?.parentId ?? null,
      parentIndex: doc?.parentId ? (indexById.get(doc.parentId) ?? -1) : -1,
      type: doc?.type ?? 'rect',
      elementGeneration: el.elementGeneration,
      worldMatrix: el.worldMatrix,
      bounds: el.bounds,
      drawBounds: el.drawBounds,
      connection: doc?.type === 'connector'
        ? {
          sourceIndex: indexById.get('source') ?? -1,
          targetIndex: indexById.get('target') ?? -1,
          points: [[0, 0], [100, 0]],
        }
        : undefined,
    };
  });
  const sdkScene = { ...emptyCanvasScene(stamp), nodes } as unknown as SdkScene;
  return {
    scene: sdkScene,
    selection: [],
    selectionBounds: null,
    dragIds: [],
    dragDelta: [0, 0],
    revision: stamp.sceneRevision,
    density: 1,
    imageRevision: 0,
  } as unknown as SdkRenderFrame;
}

function registerNativeAdapter(engine: CanvasEngine, key: string) {
  engine.registerNativeInputAdapter({
    adapterKey: `${key}.adapter`,
    adapterVersion: 1,
    componentKey: `${key}.comp`,
    regionKey: 'main',
    componentKind: 'rn-core',
    regionModel: 'native-child-rect',
    gestureBindingKey: 'screen-modal',
    supportedTransforms: ['screen'],
    supportedClips: ['none'],
    supportsOriginalTouchStream: true,
    supportEvidenceId: 'EV-REV19',
  });
}

describe('REV-01: drag-end + surface resize + delayed ACK convergence', () => {
  test('commits drag exactly once across surface resize and delayed SceneHandoff ACK with zero leaked surface resources', () => {
    const engine = new CanvasEngine('rev-01-doc');
    engine.transaction('Seed', (tx) => {
      tx.create({ id: 'card', type: 'rect', transform: { matrix: [1, 0, 0, 1, 20, 40] }, props: { width: 120, height: 80, fill: '#3366ff' } });
    });
    const revBeforeDrag = engine.document.documentRevision;

    const ledger = new CanvasResourceLedger();
    const tracker = { alive: 0, disposed: 0 };
    const lifecycle = new SceneResourceLifecycle(ledger, { gpuGeneration: 1, surfaceGeneration: 1 });
    const envelopes: SceneHandoffEnvelope<SdkScene>[] = [];
    const handoff = new SceneHandoff<SdkScene>((envelope) => {
      envelopes.push(envelope);
    });

    // Publish initial surface generation 1 scene.
    const picSurface1 = makeDisposableHandle(tracker);
    const scene1 = { ...emptyCanvasScene(engine.scene.stamp), nodes: [{ picture: picSurface1 }] } as unknown as SdkScene;
    expect(handoff.publishOrdered(scene1)).toBe(true);
    const envelope1 = envelopes[0];
    lifecycle.publish(envelope1.serial, scene1, encodeCanvasSceneSnapshot(scene1));
    expect(handoff.consume(envelope1.serial)).toBe(true);
    lifecycle.complete(envelope1.serial, true);

    // Begin and finish drag on UI while ACK is delayed.
    const guard = engine.captureTransform('card');
    let queue = finishDrag(updateDrag(startDrag(emptyDragQueue, guard), [64, -18]), false);
    const cmd = nextDragCommand(queue)!;
    queue = { ...queue, sent: true, sequence: cmd.sequence };
    const receipt = engine.commitTransform(cmd);
    expect(receipt.status).toBe('accepted');
    // Author state committed exactly once; undo stack has 1 transform entry.
    expect(engine.document.documentRevision).toBe(revBeforeDrag + 1);
    expect(engine.scene.elements.card.worldMatrix.slice(4)).toStrictEqual([84, 22]);

    // Before ACK arrives, surface resizes -> surfaceGeneration bumps 1 -> 2.
    const planSurface1: CanvasFramePlan = {
      width: 390,
      height: 844,
      pixelRatio: 3,
      camera: { x: 0, y: 0, zoom: 1 },
      gpuGeneration: 1,
      surfaceGeneration: 1,
      quality: 'NORMAL',
      background: [1],
      content: [1],
      interaction: [1],
    };
    const planSurface2: CanvasFramePlan = {
      ...planSurface1,
      width: 844,
      height: 390,
      surfaceGeneration: 2,
    };
    expect(canvasDirtyPasses(planSurface1, planSurface2)).toBe(
      CanvasPass.Background | CanvasPass.Content | CanvasPass.Interaction,
    );
    expect(scheduleCanvasFrame(planSurface1, planSurface2, 0)).toBe('record');

    lifecycle.setGenerations({ gpuGeneration: 1, surfaceGeneration: 2 });
    const picSurface2 = makeDisposableHandle(tracker);
    const scene2 = { ...emptyCanvasScene(engine.scene.stamp), nodes: [{ picture: picSurface2 }] } as unknown as SdkScene;
    expect(handoff.publishOrdered(scene2)).toBe(true);
    const envelope2 = envelopes[1];
    lifecycle.publish(envelope2.serial, scene2, encodeCanvasSceneSnapshot(scene2));

    // Delayed ACK finally arrives; duplicate delivery must be idempotent (no double-commit).
    expect(handoff.consume(envelope2.serial)).toBe(true);
    lifecycle.complete(envelope2.serial, true);
    lifecycle.flushRetired();

    queue = consumeDelivery(queue, { receipt, incorporated: true });
    expect(queue.items).toHaveLength(0);
    expect(dragOffset(queue)).toStrictEqual([0, 0]);
    expect(consumeDelivery(queue, { receipt, incorporated: true })).toBe(queue);

    // Re-committing the exact same finalized command sequence returns the cached receipt idempotently (exactly-once).
    const duplicate = engine.commitTransform(cmd);
    expect(duplicate).toStrictEqual(receipt);
    expect(engine.document.documentRevision).toBe(revBeforeDrag + 1);
    expect(engine.scene.elements.card.worldMatrix.slice(4)).toStrictEqual([84, 22]);

    // Old surface 1 picture was retired and disposed; surface 1 resources are gone.
    expect(tracker.disposed).toBe(1);
    expect(tracker.alive).toBe(1);
    expect(ledger.leaks({ surfaceGeneration: 1 })).toHaveLength(0);

    // Final teardown leaves zero leaked objects and zero bytes.
    lifecycle.close();
    expect(tracker.alive).toBe(0);
    expect(ledger.stats.live).toBe(0);
    expect(ledger.stats.totalBytes).toBe(0);
    ledger.assertZeroLeaks('REV-01 teardown');
  });
});

describe('REV-02 + REV-04 (§16.9 combined permutation)', () => {
  test('Drag 1 committed + Drag 2 previewing + retained ReadyPresentationUnit + registry/GPU update converges atomically without double displacement', () => {
    const engine = new CanvasEngine('rev-02-04-doc');
    engine.register(defineElement({
      type: 'rev02.card',
      version: 1,
      defaults: { width: 100, height: 60, fill: '#4d96ff' },
      schema: (v): v is { width: number; height: number; fill: string } =>
        isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.fill === 'string',
      render: {
        mode: 'skia',
        skia: {
          prepare: (props) => ({
            bounds: [0, 0, props.width, props.height],
            ports: [
              { id: 'in', position: [0, props.height / 2], normal: [-1, 0], direction: 'input' },
              { id: 'out', position: [props.width, props.height / 2], normal: [1, 0], direction: 'output' },
            ],
            draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: props.fill }],
          }),
        },
      },
    }));

    engine.transaction('Seed coupled card + target + wire', (tx) => {
      tx.create({ id: 'source', type: 'rev02.card', transform: { matrix: [1, 0, 0, 1, 10, 20] } });
      tx.create({ id: 'target', type: 'rev02.card', transform: { matrix: [1, 0, 0, 1, 240, 20] }, props: { width: 100, height: 60, fill: '#59dfa2' } });
      tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' });
    });

    // Capture initial ReadyPresentationUnits for rev 1 (source + target + wire share one atomicGroup).
    const initialFrame = makeRenderFrame(engine);
    const initialUnits = buildScenePresentationUnits(initialFrame, { gpuGeneration: 1, surfaceGeneration: 1 });
    expect(initialUnits.length).toBeGreaterThan(0);
    expect(validatePresentationUnits(initialUnits, engine.scene.stamp).ok).toBe(true);

    // Drag 1 finishes & commits while Drag 2 starts previewing immediately.
    const guard1 = engine.captureTransform('source');
    let queue = finishDrag(updateDrag(startDrag(emptyDragQueue, guard1), [40, 15]), false);
    const drag1Cmd = nextDragCommand(queue)!;
    queue = { ...queue, sent: true, sequence: drag1Cmd.sequence };

    // Drag 2 starts previewing on top of Drag 1 before Drag 1 ACK returns.
    queue = updateDrag(startDrag(queue, guard1), [18, -5]);
    expect(dragOffset(queue)).toStrictEqual([58, 10]);

    // Author commits Drag 1.
    const receipt1 = engine.commitTransform(drag1Cmd);
    expect(receipt1.status).toBe('accepted');
    expect(engine.scene.elements.source.worldMatrix.slice(4)).toStrictEqual([50, 35]);

    // Simultaneously a new element type registers (registryRevision bumps) and GPU resets (gpuGeneration 1 -> 2).
    const prevRegistryRevision = engine.scene.stamp.registryRevision;
    engine.register(defineElement({
      type: 'rev04.badge',
      version: 1,
      defaults: { width: 80, height: 40 },
      schema: (v): v is { width: number; height: number } =>
        isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number',
      render: {
        mode: 'skia',
        skia: {
          prepare: (props) => ({
            bounds: [0, 0, props.width, props.height],
            draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: '#ffcc00' }],
          }),
        },
      },
    }));
    expect(engine.scene.stamp.registryRevision).toBeGreaterThan(prevRegistryRevision);

    // While new GPU generation 2 units are compiling, retain older unit WITHOUT falsifying producedFrom.
    const retained = retainFallbackUnit(initialUnits[0], engine.scene.stamp);
    expect(retained).not.toBeNull();
    expect(retained!.producedFrom.sceneRevision).toBe(initialFrame.scene.stamp.sceneRevision);
    expect(retained!.retainedFrom?.sceneRevision).toBe(initialFrame.scene.stamp.sceneRevision);
    expect(isPresentationUnitCoherent(retained!)).toBe(true);
    expect(validatePresentationUnits([retained!], engine.scene.stamp).ok).toBe(true);

    // Drag 1 delivery consumed on UI: preview subtracts Drag 1 so total visual position has ZERO double displacement.
    queue = consumeDelivery(queue, { receipt: receipt1, incorporated: true });
    expect(dragOffset(queue)).toStrictEqual([18, -5]);
    const visualX = engine.scene.elements.source.worldMatrix[4] + dragOffset(queue)[0];
    const visualY = engine.scene.elements.source.worldMatrix[5] + dragOffset(queue)[1];
    expect([visualX, visualY]).toStrictEqual([68, 30]); // 10 + 40 + 18 = 68, 20 + 15 - 5 = 30

    // Finish Drag 2 whose guard predates the registryRevision bump: Core rejects the stale-registry guard cleanly,
    // clearing preview with zero double displacement, and a fresh Drag 2 against the updated registryRevision converges atomically.
    engine.acknowledgeTransform(receipt1);
    queue = finishDrag(queue, false);
    const staleRegistryDrag2 = nextDragCommand(queue)!;
    expect(staleRegistryDrag2.sequence).toBe(2);
    queue = { ...queue, sent: true, sequence: staleRegistryDrag2.sequence };
    const staleReceipt2 = engine.commitTransform(staleRegistryDrag2);
    expect(staleReceipt2.status).toBe('rejected');
    queue = consumeDelivery(queue, { receipt: staleReceipt2, incorporated: false });
    expect(queue.items).toHaveLength(0);
    expect(dragOffset(queue)).toStrictEqual([0, 0]);
    expect(engine.scene.elements.source.worldMatrix.slice(4)).toStrictEqual([50, 35]);

    // Subsequent Drag 2 captured under the updated registryRevision commits cleanly.
    const updatedGuard = engine.captureTransform('source');
    queue = finishDrag(updateDrag(startDrag(queue, updatedGuard), [18, -5]), false);
    const drag2Cmd = nextDragCommand(queue)!;
    queue = { ...queue, sent: true, sequence: drag2Cmd.sequence };
    const receipt2 = engine.commitTransform(drag2Cmd);
    expect(receipt2.status).toBe('accepted');
    queue = consumeDelivery(queue, { receipt: receipt2, incorporated: true });
    expect(queue.items).toHaveLength(0);
    expect(engine.scene.elements.source.worldMatrix.slice(4)).toStrictEqual([68, 30]);

    const convergedFrame = makeRenderFrame(engine);
    const convergedUnits = buildScenePresentationUnits(convergedFrame, {
      gpuGeneration: 2,
      surfaceGeneration: 1,
      previousUnits: initialUnits,
      commitCoverage: [
        { commandId: 'drag-1', documentRevision: receipt1.documentRevision!, disposition: 'incorporated' },
        { commandId: 'drag-2', documentRevision: receipt2.documentRevision!, disposition: 'incorporated' },
      ],
    });
    expect(convergedUnits).toHaveLength(1); // source, target, wire stay atomically coupled
    expect(convergedUnits[0].unitGeneration).toBe(initialUnits[0].unitGeneration + 1);
    expect(convergedUnits[0].geometryVersion).toBe(engine.scene.stamp.sceneRevision);
    expect(convergedUnits[0].visualVersion).toBe(convergedUnits[0].geometryVersion);
    expect(convergedUnits[0].hitVersion).toBe(convergedUnits[0].geometryVersion);
    expect(convergedUnits[0].portsVersion).toBe(convergedUnits[0].geometryVersion);
    expect(convergedUnits[0].routeVersion).toBe(convergedUnits[0].geometryVersion);
    expect(validatePresentationUnits(convergedUnits, engine.scene.stamp).ok).toBe(true);

    // Mixing an older unit and newer unit inside the same atomicGroup must be rejected by validator.
    const splitCheck = validatePresentationUnits([retained!, convergedUnits[0]], engine.scene.stamp);
    expect(splitCheck.ok).toBe(false);
  });
});

describe('REV-03: delete + recreate same ID + reload same documentId + late callbacks rejected', () => {
  test('rejects late transform commands, native text callbacks, and presentation units after delete/recreate and reload', () => {
    const engine = new CanvasEngine('rev-03-same-id');
    engine.transaction('Seed text element', (tx) => {
      tx.create({
        id: 'note',
        type: 'text',
        transform: { matrix: [1, 0, 0, 1, 20, 20] },
        props: { width: 160, height: 32, label: 'v1', size: 16, color: '#ffffff' },
      });
    });

    const gen1ElementGen = engine.scene.elements.note.elementGeneration;
    const gen1DocGen = engine.scene.stamp.documentGeneration;
    const staleTransformGuard = engine.captureTransform('note');
    const staleUnits = buildScenePresentationUnits(makeRenderFrame(engine), { gpuGeneration: 1, surfaceGeneration: 1 });

    // Start a native text edit route on gen 1 'note'.
    const textSession = engine.beginTextEdit('note');
    const textRoute = new NativeTextRoute(textSession);
    expect(textRoute.focus()).toBe(true);
    expect(textRoute.change(1, 'v1-typing')).toBe(true);

    // Delete 'note' and recreate with the exact same ID 'note'.
    engine.transaction('Delete and recreate note with same ID', (tx) => {
      tx.remove('note');
      tx.create({
        id: 'note',
        type: 'text',
        transform: { matrix: [1, 0, 0, 1, 200, 120] },
        props: { width: 160, height: 32, label: 'v2-fresh', size: 16, color: '#ffffff' },
      });
    });
    expect(engine.scene.elements.note.elementGeneration).toBeGreaterThan(gen1ElementGen);

    // Late transform command captured before delete/recreate must be rejected.
    const staleDragReceipt = engine.commitTransform({
      originId: 'ui-drag',
      sequence: 1,
      guard: staleTransformGuard,
      operation: { kind: 'translate', delta: [50, 50] },
    });
    expect(staleDragReceipt.status).toBe('rejected');
    expect(engine.scene.elements.note.worldMatrix.slice(4)).toStrictEqual([200, 120]);

    // Late native text callbacks from the deleted element's session must be rejected cleanly (session suspended with recoverable draft).
    expect(textSession.snapshot.state).toBe('suspended');
    expect(textRoute.change(2, 'late-native-text')).toBe(false);
    expect(textRoute.endEditing('late-commit')).toBe(false);
    expect(engine.document.elements.note.props).toMatchObject({ label: 'v2-fresh' });

    // Capture a fresh TransformSessions entry before reloading the same documentId.
    const sessions = new TransformSessions('ui-session', engine.scene);
    const preReloadGuard = engine.captureTransform('note');
    const sessionId = sessions.start(preReloadGuard);
    sessions.update(sessionId, { kind: 'translate', delta: [12, 0] });
    expect(sessions.preview.pending).toBe(1);

    // Reload the exact same documentId -> documentGeneration increments.
    const saved = engine.save();
    engine.replaceDocument(saved);
    expect(engine.scene.stamp.documentId).toBe('rev-03-same-id');
    expect(engine.scene.stamp.documentGeneration).toBeGreaterThan(gen1DocGen);

    // Receiving the reloaded document's publication clears pre-reload previews cleanly.
    sessions.receivePublication(engine.getPublication());
    expect(sessions.preview.pending).toBe(0);

    // Late transform commit from pre-reload documentGeneration is rejected with CanvasError.
    expect(() => engine.commitTransform({
      originId: 'ui-drag',
      sequence: 2,
      guard: preReloadGuard,
      operation: { kind: 'translate', delta: [12, 0] },
    })).toThrow(CanvasError);

    // Old ReadyPresentationUnit cannot be retained across a revoked documentGeneration.
    expect(retainFallbackUnit(staleUnits[0], engine.scene.stamp)).toBeNull();
    expect(validatePresentationUnits(staleUnits, engine.scene.stamp).ok).toBe(false);
  });
});

describe('REV-19: floating origin ±1,000,000 + native export diagnostics + concurrent edit/cancel during export', () => {
  test('keeps ±1,000,000 coordinates within <= 0.5 dp across zoom 1/64..32 without mutating document or scene', () => {
    const engine = createFloatingOriginEngine();
    const beforeDoc = JSON.stringify(engine.save());
    const beforePos = [...engine.scene.elements.source.worldMatrix];

    const viewport: readonly [number, number] = [390, 844];
    const cases: readonly [number, number][] = [
      [FLOATING_ORIGIN_POSITIVE_ANCHOR, 1 / 64],
      [FLOATING_ORIGIN_POSITIVE_ANCHOR, 1],
      [FLOATING_ORIGIN_POSITIVE_ANCHOR, 32],
      [FLOATING_ORIGIN_NEGATIVE_ANCHOR, 1 / 64],
      [FLOATING_ORIGIN_NEGATIVE_ANCHOR, 1],
      [FLOATING_ORIGIN_NEGATIVE_ANCHOR, 32],
    ];

    for (const [anchor, zoom] of cases) {
      const camera: CameraPose = floatingOriginCameraFor(anchor, zoom, viewport[0], viewport[1]);
      const relocated = computeFloatingOrigin(camera, viewport);
      expect(Math.abs(relocated.origin[0])).toBeGreaterThan(900_000);
      expect(Math.abs(relocated.origin[1])).toBeGreaterThan(900_000);

      const worldX = anchor + 60.375;
      const worldY = anchor + 40.25;
      // Exact double-precision screen coordinate:
      const exactScreenX = camera.x + worldX * camera.zoom;
      const exactScreenY = camera.y + worldY * camera.zoom;
      // Float32 screen coordinate after floating-origin relocation:
      const f32ScreenX = Math.fround(
        Math.fround(relocated.camera.x) + Math.fround(worldX - relocated.origin[0]) * Math.fround(relocated.camera.zoom),
      );
      const f32ScreenY = Math.fround(
        Math.fround(relocated.camera.y) + Math.fround(worldY - relocated.origin[1]) * Math.fround(relocated.camera.zoom),
      );

      expect(Math.abs(f32ScreenX - exactScreenX)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(f32ScreenY - exactScreenY)).toBeLessThanOrEqual(0.5);
    }

    // Document & Scene world coordinates remain untouched.
    expect(engine.scene.elements.source.worldMatrix).toStrictEqual(beforePos);
    expect(JSON.stringify(engine.save())).toBe(beforeDoc);
  });

  test('diagnoses native exportPolicy fallback/unsupported elements and cancels in-flight export cleanly on concurrent edit + abort', async () => {
    const engine = new CanvasEngine('rev-19-export');
    registerNativeAdapter(engine, 'unsupported');
    registerNativeAdapter(engine, 'fallback');

    engine.register(defineElement({
      type: 'rev19.native-unsupported',
      version: 1,
      defaults: { width: 200, height: 120, text: 'Native' },
      schema: (v): v is { width: number; height: number; text: string } =>
        isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.text === 'string',
      textProperty: 'text',
      geometry: (props) => ({ bounds: [0, 0, props.width, props.height] }),
      render: {
        mode: 'native',
        native: { componentKey: 'unsupported.comp', inputAdapterKey: 'unsupported.adapter', regionKey: 'main', mode: 'screen' },
        exportPolicy: 'unsupported',
      },
    }));

    engine.register(defineElement({
      type: 'rev19.native-fallback',
      version: 1,
      defaults: { width: 200, height: 120, text: 'Fallback' },
      schema: (v): v is { width: number; height: number; text: string } =>
        isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.text === 'string',
      textProperty: 'text',
      render: {
        mode: 'native',
        native: { componentKey: 'fallback.comp', inputAdapterKey: 'fallback.adapter', regionKey: 'main', mode: 'screen' },
        fallback: (props) => ({
          bounds: [0, 0, props.width, props.height],
          draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: '#224466' }],
        }),
        exportPolicy: 'skia-fallback',
      },
    }));

    engine.transaction('Seed export scene', (tx) => {
      tx.putAsset({ id: 'hero', contentId: 'hero-v1', uri: 'asset:hero', version: 1 });
      tx.create({ id: 'photo', type: 'rect', transform: { matrix: [1, 0, 0, 1, 20, 20] }, props: { width: 120, height: 90, imageFill: { assetId: 'hero' } } });
      tx.create({ id: 'native-only', type: 'rev19.native-unsupported', transform: { matrix: [1, 0, 0, 1, 160, 20] } });
      tx.create({ id: 'fallback-ok', type: 'rev19.native-fallback', transform: { matrix: [1, 0, 0, 1, 380, 20] } });
    });

    // Policy resolution and structured diagnostics distinguish unsupported vs skia-fallback.
    expect(resolveElementExportPolicy(engine.scene.elements['native-only'])).toBe('unsupported');
    expect(resolveElementExportPolicy(engine.scene.elements['fallback-ok'])).toBe('skia-fallback');
    const diagnostics = diagnoseExportElements(engine, { target: { region: [0, 0, 620, 160] } });
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ elementId: 'native-only', policy: 'unsupported' }),
      ]),
    );
    expect(diagnostics.some((d) => d.elementId === 'fallback-ok')).toBe(false);

    // Async export pins assets; concurrent edit + cancel aborts export cleanly, preserves author edit, and releases pins.
    let renderStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => { renderStarted = resolve; });
    const renderer: ExportRenderer = {
      id: 'rev-19-mock-renderer',
      fonts: [],
      formats: ['png'],
      render: async (_snapshot, signal) => {
        renderStarted();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 250);
          signal.onAbort(() => {
            clearTimeout(timer);
            reject(new CanvasError('EXPORT_CANCELLED', 'Cancelled during concurrent edit'));
          });
        });
        return { bytes: new Uint8Array([137, 80, 78, 71]) };
      },
    };

    const exporter = new CanvasExporter(renderer);
    // Attempting to capture an unsupported native element throws structured UNSUPPORTED_EXPORT_ELEMENT.
    expect(() => exporter.capture(engine, { target: { elementIds: ['native-only'] }, format: 'png' }))
      .toThrow(expect.objectContaining({ code: 'UNSUPPORTED_EXPORT_ELEMENT' }));

    const snapshot = exporter.capture(engine, {
      target: { elementIds: ['photo', 'fallback-ok'] },
      format: 'png',
      scale: 1,
    });
    expect(snapshot.elementExportPolicies).toMatchObject({ 'fallback-ok': 'skia-fallback' });
    const job = exporter.start(snapshot);
    await startedPromise;
    expect(exporter.activePinCount).toBe(1);
    expect(exporter.pinnedAssetIds).toContain('hero');

    // Concurrent author edit happens while export is running.
    engine.transaction('Concurrent edit during export', (tx) => {
      tx.setTransform('photo', { matrix: [1, 0, 0, 1, 90, 60] });
    });
    expect(engine.scene.elements.photo.worldMatrix.slice(4)).toStrictEqual([90, 60]);

    // Cancel the in-flight export -> rejects cleanly, pins released to 0, author edit preserved.
    job.cancel();
    await expect(job.result).rejects.toMatchObject({ code: 'EXPORT_CANCELLED' });
    expect(exporter.activePinCount).toBe(0);
    expect(exporter.pinnedAssetIds).toHaveLength(0);
    expect(engine.scene.elements.photo.worldMatrix.slice(4)).toStrictEqual([90, 60]);
  });
});
