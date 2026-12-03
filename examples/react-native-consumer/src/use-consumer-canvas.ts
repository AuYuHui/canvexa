import { boundCamera, cameraPinch, CanvasEngine, commitCanvasConnectorControl, connectorControlHandles, fitCameraToBounds, getSceneBounds,
  isJsonObject, localPoint, solveConnectorControl, type ActiveCanvasTool,
  type CameraPose, type CanvasToolGesture, type ConnectCommand, type ConnectReceipt,
  type ConnectorControlCommand, type ConnectorControlHandle, type ConnectorControlPreview, type DefinitionInstallReceipt,
  type Endpoint, type ExtensionCommandReceipt, type Point, type PreparedDefinitionUpdate, type ReconnectCommand, type ReconnectReceipt,
  type RuntimeHitDescriptor, type SceneStamp,
  type TextEditSession, type TransformCommand } from '@canvexa/core';
import { cardLabelCommand, cardLabelHoldRoute, cardLabelHoldTool, cardLabelRoute, cardLabelTool } from '@canvexa/example-card/label-tool';
import { alternateRouteControls, cardConnectorRoute } from '@canvexa/example-card/connector-route';
import { cardLabelAdapter, ExampleCardLabelInput, nativeCardVariants } from '@canvexa/example-card/native-screen';
import { capturedCardHit, faultingCardHit, insetCardHit, slowCardHit } from '@canvexa/example-card/ui-hit';
import { uiHitArtifactSha256 } from '@canvexa/example-card/ui-hit-artifact';
import { applyNativeLevel, NativeControls, nativeControlsAdapter, nativeControlsCard } from './native-controls';
import { RichTextInput, richTextAdapter, richTextExample } from './rich-text';
import { canPreview, hitCanvasConnectorControl, hitCanvasTextCaret, hitCanvasTextHandle, hitSdkScene, movedNodes, NativeScreenInputHost,
  noMovedNodes, prepareCanvasScene, prepareCanvasTextSelection, prepareUiHitProgram,
  type CanvasControlAction, type CanvasGraphiteFrame, type CanvasTextCaret, type CanvasTextRange, type CanvasTextSelectionLayout,
  type CanvasToolbarTarget, type MovedNodes, type NativePanelCommand, type NativePanelRoute,
  type NativeScreenEdit, type NativeScreenInputEvent, type NativeScreenPanelEdit,
  type SdkRenderFrame, type SdkScene, type UiHitFailure } from '@canvexa/react-native';
import { acceptsNewConnection, acceptsReconnect, acknowledgeDefinitionInstallation, advanceCanvasTouch, carryUiHitPrograms, closestHandle, consumeDelivery, dragOffset,
  emptyDragQueue, finishDrag, nearestReconnectPort, nextDragCommand, previewCanvasConnection, reconnectAutoPan, sameCanvasSceneStamp,
  selectCanvasTextRange, startDrag, updateDrag,
  type CanvasContact, type CanvasTouchPacket, type CanvasTouchSession,
  type ConnectPreview, type Delivery, type DragQueue, type PreparedDefinitionInstallation, type ReconnectPreview,
  type SceneConnectionPort } from '@canvexa/react-native/interaction';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { GestureStateManager, PointerType, useManualGesture, type GestureTouchEvent } from 'react-native-gesture-handler';
import { useAnimatedReaction, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

export const worldWidth = 640;
export const worldHeight = 420;

type Action = CanvasControlAction | 'edit' | 'native-controls' | 'undo' | 'redo' | 'reload' | 'toggle-extension' | 'load-legacy'
  | 'remove-source' | 'duplicate-selection' | 'remove-selection' | 'reject-native-region'
  | 'toggle-label-tool' | 'toggle-hold-tool' | 'toggle-label-installation' | 'mark-selection' | 'switch-route' | 'edit-route-controls'
  | 'toggle-route-installation' | 'toggle-route-editor' | 'use-group-route' | 'add-rich-text' | 'toggle-text-selection';
const hitFixtures = {
  'install-inset-hit': { id: 'example.card.hit.inset', evaluate: insetCardHit, maxDurationMs: 4 },
  'install-faulting-hit': { id: 'example.card.hit.faulting', evaluate: faultingCardHit, maxDurationMs: 4 },
  'install-slow-hit': { id: 'example.card.hit.slow', evaluate: slowCardHit, maxDurationMs: 1 },
  'reject-hit-capture': { id: 'example.card.hit.captured', evaluate: capturedCardHit, maxDurationMs: 4 },
} as const;
type DefinitionAction = 'swap-definition' | 'reject-definition' | keyof typeof hitFixtures;
interface AuthorPublication {
  readonly select?: string;
  readonly delivery?: Delivery;
  readonly completedEdit?: number;
  readonly extensionReceipt?: ExtensionCommandReceipt;
  readonly panelReceipt?: { readonly routeEpoch: number; readonly receipt: ExtensionCommandReceipt };
  readonly reconnectReceipt?: ReconnectReceipt;
  readonly connectReceipt?: ConnectReceipt;
  readonly textLayout?: CanvasTextSelectionLayout;
}

type AuthorUpdate = ({ readonly kind: 'publish'; readonly scene: SdkScene; readonly tool: ActiveCanvasTool | null;
  readonly extensionRevision: number } & AuthorPublication)
  | { readonly kind: 'activate-definition'; readonly request: number; readonly installId: number };
type DefinitionInstallation = PreparedDefinitionInstallation & { readonly request: number };
interface PendingDefinition {
  readonly request: number;
  readonly candidate: PreparedDefinitionUpdate;
  readonly variant: 0 | 1;
  readonly timeout: ReturnType<typeof setTimeout>;
}
interface FrameState {
  readonly scene: SdkScene;
  readonly drag: DragQueue;
  readonly moved: MovedNodes;
  readonly selected?: string;
  readonly selectedConnection: string | null;
  readonly editingRoute: string | null;
  readonly textLayout?: CanvasTextSelectionLayout;
  readonly textRange?: CanvasTextRange;
  readonly routeDrag?: { readonly command: ConnectorControlCommand; readonly preview: ConnectorControlPreview | null };
  readonly reconnect: ActiveReconnect | null;
  readonly reconnectSequence: number;
  readonly connecting?: ActiveConnection;
  readonly connectSequence: number;
  readonly locked: boolean;
  readonly revision: number;
  readonly tool: ActiveCanvasTool | null;
  readonly toolSequence: number;
  readonly holdSequence: number;
  readonly extensionRevision: number;
}

interface ActiveReconnect {
  readonly base: SceneStamp;
  readonly elementGeneration: number;
  readonly previous: Endpoint;
  readonly preview: ReconnectPreview;
}

interface ActiveConnection {
  readonly base: SceneStamp;
  readonly preview: ConnectPreview;
  readonly pointer: Point;
}

interface CapturedCanvasTarget {
  readonly id: string;
  readonly generation: number;
  readonly connection: boolean;
}

interface CapturedCanvasTouch {
  readonly base: SceneStamp;
  readonly pose: CameraPose;
  readonly target: CapturedCanvasTarget | null;
  readonly tool: ActiveCanvasTool | null;
  readonly extensionRevision: number;
  readonly reconnect: ActiveReconnect | null;
  readonly connectionSource: SceneConnectionPort | null;
  readonly routeHandle: ConnectorControlHandle | null;
  readonly textPick?: { readonly anchor: CanvasTextCaret; readonly prior?: CanvasTextRange; readonly handle: boolean };
}

function registerLabelTool(engine: CanvasEngine) {
  engine.registerCommand(cardLabelCommand);
  engine.registerInputRoute(cardLabelRoute);
  engine.registerTool(cardLabelTool);
  engine.registerInputRoute(cardLabelHoldRoute);
  engine.registerTool(cardLabelHoldTool);
}

function makeFixture() {
  const engine = new CanvasEngine('release-consumer');
  const nativeHost = new NativeScreenInputHost(engine);
  nativeHost.register(cardLabelAdapter, ExampleCardLabelInput);
  nativeHost.registerPanel(nativeControlsAdapter, NativeControls);
  nativeHost.register(richTextAdapter, RichTextInput);
  engine.register(nativeControlsCard);
  engine.register(richTextExample);
  engine.registerCommand(applyNativeLevel);
  const { definition } = nativeCardVariants[0];
  engine.register(definition);
  engine.registerConnectorRoute(cardConnectorRoute);
  registerLabelTool(engine);
  engine.transaction('Create external cards', (tx) => {
    tx.create({ id: 'cards', type: 'group' });
    tx.create({ id: 'source', type: definition.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 72, 112] }, props: { label: 'Source card', allowOutput: true } });
    tx.create({ id: 'target', type: definition.type, parentId: 'cards',
      transform: { matrix: [1, 0, 0, 1, 384, 248] }, props: { label: 'Target card', allowOutput: false } });
    tx.create({ id: 'alternate', type: nativeControlsCard.type, parentId: 'cards', transform: { matrix: [1, 0, 0, 1, 422, 72] } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire');
  });
  engine.replaceDocument(engine.save());
  return { engine, nativeHost };
}

function content(state: FrameState, zoom: number): SdkRenderFrame {
  'worklet';
  return { scene: state.scene, moved: state.moved.mask, movedIndices: state.moved.indices, delta: dragOffset(state.drag),
    dragActive: state.drag.items.at(-1)?.ended === false, selectedConnection: state.selectedConnection,
    selectedElements: state.selected && !state.selectedConnection ? { [state.selected]: true } : undefined,
    connectorControls: state.editingRoute ? { id: state.editingRoute, preview: state.routeDrag?.preview ?? undefined } : undefined,
    textSelection: state.textLayout ? { layout: state.textLayout, range: state.textRange } : undefined,
    reconnect: state.reconnect?.preview ?? null, connecting: state.connecting?.preview, zoom, revision: state.revision };
}

function worldPoint(pose: CameraPose, x: number, y: number): Point {
  'worklet';
  return [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
}

export function useConsumerCanvas(width: number) {
  const [{ engine, nativeHost }] = useState(makeFixture);
  const [published, setPublished] = useState(() => ({ document: engine.document, scene: engine.scene }));
  const [initial] = useState(() => prepareCanvasScene(engine, { selectionTools: true }));
  const [status, setStatus] = useState('Ready');
  const [selected, setSelected] = useState<string | undefined>();
  const [routeEditing, setRouteEditing] = useState(false);
  const [textSelecting, setTextSelecting] = useState(false);
  const [editor, setEditor] = useState<NativeScreenEdit | null>(null);
  const [panel, setPanel] = useState<NativeScreenPanelEdit | null>(null);
  const route = useRef<NativeScreenEdit | null>(null);
  const panelRoute = useRef<NativePanelRoute | null>(null);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const variant = useRef<0 | 1>(0);
  const pendingDefinition = useRef<PendingDefinition | null>(null);
  const toolbarOrigin = useRef({ documentGeneration: 0, sequence: 0 });
  const panelOrigin = useRef({ documentGeneration: 0, sequence: 0 });
  const previousWidth = useRef(width);
  const viewport: Point = [width, width * worldHeight / worldWidth];
  const camera = useSharedValue<CameraPose>(boundCamera({ x: 0, y: 0, zoom: width / worldWidth }, viewport));
  const state = useSharedValue<FrameState>({ scene: initial, drag: emptyDragQueue, moved: noMovedNodes, locked: false, revision: 0,
    tool: null, toolSequence: 0, holdSequence: 0, extensionRevision: engine.extensionRevision,
    selectedConnection: null, editingRoute: null, reconnect: null, reconnectSequence: 0, connectSequence: 0 });
  const authorUpdates = useSharedValue<AuthorUpdate | null>(null);
  const definitionRequest = useSharedValue(0);
  const installedDefinition = useSharedValue<DefinitionInstallation | null>(null);
  const hitFaults = useSharedValue<readonly UiHitFailure[]>([]);
  const touchSession = useSharedValue<CanvasTouchSession | null>(null);
  const capturedTouch = useSharedValue<CapturedCanvasTouch | null>(null);
  const touchSequence = useSharedValue(0);
  const pointerType = useSharedValue<PointerType | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') return;
      scheduleOnUI(() => {
        'worklet';
        const current = state.get();
        const capture = capturedTouch.get();
        if (capture?.connectionSource || capture?.textPick) capturedTouch.set(null);
        if ((current.connecting || current.textLayout) && !current.locked) {
          state.set({ ...current, connecting: undefined, textLayout: undefined, textRange: undefined, revision: current.revision + 1 });
        }
      });
    });
    return () => subscription.remove();
  }, [capturedTouch, state]);

  useEffect(() => {
    const scale = width / previousWidth.current;
    if (scale === 1) return;
    previousWidth.current = width;
    scheduleOnUI((ratio: number, size: Point) => {
      'worklet';
      const { x, y, zoom } = camera.get();
      camera.set(boundCamera({ x: x * ratio, y: y * ratio, zoom: zoom * ratio }, size));
    }, scale, [width, width * worldHeight / worldWidth]);
  }, [camera, width]);

  const publish = useCallback((detail: AuthorPublication = {}) => {
    authorUpdates.set({ kind: 'publish', scene: prepareCanvasScene(engine, { selectionTools: true }), tool: engine.activeTool,
      extensionRevision: engine.extensionRevision, ...detail });
    setPublished({ document: engine.document, scene: engine.scene });
  }, [authorUpdates, engine]);

  const rejectDefinition = useCallback((request: number, reason: string) => {
    const pending = pendingDefinition.current;
    if (pending?.request === request) {
      clearTimeout(pending.timeout);
      engine.discardDefinitionUpdate(pending.candidate);
      pendingDefinition.current = null;
    }
    scheduleOnUI((rejected: number) => {
      'worklet';
      if (definitionRequest.get() !== rejected) return;
      definitionRequest.set(rejected + 1);
      installedDefinition.set(null);
      state.set({ ...state.get(), locked: false });
    }, request);
    setStatus('Definition rejected · ' + reason);
    console.info('[Canvexa consumer definition]', JSON.stringify({ event: 'rejected', request, reason }));
  }, [definitionRequest, engine, installedDefinition, state]);

  const activateDefinition = useCallback((request: number, receipt: DefinitionInstallReceipt | null, reason?: string) => {
    const pending = pendingDefinition.current;
    if (!pending || pending.request !== request) return;
    if (!receipt) {
      rejectDefinition(request, reason ?? 'missing UI receipt');
      return;
    }
    try {
      engine.activateDefinitionUpdate(pending.candidate, receipt);
      clearTimeout(pending.timeout);
      pendingDefinition.current = null;
      variant.current = pending.variant;
      console.info('[Canvexa consumer definition]', JSON.stringify({ event: 'acknowledged', request, ...receipt }));
      authorUpdates.set({ kind: 'activate-definition', request, installId: receipt.installId });
    } catch (error) {
      rejectDefinition(request, String(error));
    }
  }, [authorUpdates, engine, rejectDefinition]);

  const stageDefinition = useCallback((request: number, action: DefinitionAction) => {
    const fixture = action === 'swap-definition' || action === 'reject-definition' ? null : hitFixtures[action];
    const next = fixture ? variant.current : variant.current === 0 ? 1 : 0;
    const { definition, hash } = nativeCardVariants[next];
    let candidate: PreparedDefinitionUpdate | undefined;
    try {
      const runtimeHit: RuntimeHitDescriptor | undefined = fixture ? {
        id: fixture.id, artifactHash: uiHitArtifactSha256, domain: 'ui', inputAbi: 'local-hit.v1', outputAbi: 'boolean.v1',
        resources: [], maxDurationMs: fixture.maxDurationMs,
      } : undefined;
      const uiHitProgram = fixture && runtimeHit ? prepareUiHitProgram(runtimeHit, fixture.evaluate) : undefined;
      candidate = engine.stageDefinitionUpdate(runtimeHit ? { ...definition, runtimeHit } : definition, hash);
      const manifest = action === 'reject-definition' ? { ...candidate.manifest, abiVersion: candidate.manifest.abiVersion + 1 } : candidate.manifest;
      const installation: DefinitionInstallation = { request, base: candidate.base, manifest,
        scene: prepareCanvasScene(candidate, { selectionTools: true }), uiHitProgram };
      const timeout = setTimeout(() => rejectDefinition(request, 'UI installation timed out'), 2000);
      pendingDefinition.current = { request, candidate, variant: next, timeout };
      console.info('[Canvexa consumer definition]', JSON.stringify({ event: 'staged', request, ...manifest }));
      scheduleOnUI((update: DefinitionInstallation) => {
        'worklet';
        const current = state.get();
        if (!current.locked || definitionRequest.get() !== update.request) return;
        const result = acknowledgeDefinitionInstallation(current.scene.stamp, update);
        if (!result.ok) {
          scheduleOnRN(activateDefinition, update.request, null, result.reason);
          return;
        }
        installedDefinition.set(update);
        scheduleOnRN(activateDefinition, update.request, result.receipt);
      }, installation);
    } catch (error) {
      if (candidate) engine.discardDefinitionUpdate(candidate);
      rejectDefinition(request, String(error));
    }
  }, [activateDefinition, definitionRequest, engine, installedDefinition, rejectDefinition, state]);

  useEffect(() => () => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    const pending = pendingDefinition.current;
    if (!pending) return;
    clearTimeout(pending.timeout);
    engine.discardDefinitionUpdate(pending.candidate);
    pendingDefinition.current = null;
  }, [engine]);

  const reportDefinition = useCallback((request: number, receiptId: number, registryRevision: number) => {
    setPublished({ document: engine.document, scene: engine.scene });
    setStatus('Definition activated');
    console.info('[Canvexa consumer definition]', JSON.stringify({ event: 'published', request, installId: receiptId, registryRevision }));
  }, [engine]);

  const reportUiHitFault = useCallback(({ descriptor, reason }: UiHitFailure) => {
    console.info('[Canvexa UI hit]', JSON.stringify({ event: 'fallback', id: descriptor.id, reason }));
    setStatus('UI hit fallback · ' + reason);
  }, []);
  const reportNativeInput = useCallback((event: NativeScreenInputEvent) => {
    console.info('[Canvexa native screen]', JSON.stringify(event));
  }, []);
  const retireEditor = useCallback((routeEpoch: number, sceneRevision: number) => {
    const session = route.current?.session;
    if (!session || session.snapshot.routeEpoch !== routeEpoch || session.snapshot.state !== 'committed'
      || engine.scene.stamp.sceneRevision !== sceneRevision) return;
    route.current = null;
    setEditor(null);
    setStatus('Label committed');
    console.info('[Canvexa native screen]', JSON.stringify({ event: 'scene-applied', routeEpoch, sceneRevision,
      documentRevision: engine.document.documentRevision }));
  }, [engine]);
  const consumeExtension = useCallback((receipt: ExtensionCommandReceipt) => {
    if (!engine.acknowledgeExtensionCommand(receipt)) return;
    const source = receipt.originId === 'consumer-hold' ? 'long press' : receipt.originId === 'consumer-tap' ? 'tap' : 'toolbar';
    setStatus(receipt.status === 'accepted' ? 'Label command applied · ' + source : 'Label command rejected · ' + receipt.reason);
    console.info('[Canvexa label extension]', JSON.stringify({ event: 'applied', commandId: receipt.commandId,
      originId: receipt.originId, status: receipt.status, documentGeneration: receipt.documentGeneration,
      documentRevision: engine.document.documentRevision }));
  }, [engine]);
  const retirePanel = useCallback((routeEpoch: number, receipt: ExtensionCommandReceipt) => {
    if (!engine.acknowledgeExtensionCommand(receipt)) return;
    const active = panelRoute.current;
    if (active?.routeEpoch !== routeEpoch || active.state !== 'committed' || receipt.status !== 'accepted'
      || receipt.stamp.sceneRevision !== engine.scene.stamp.sceneRevision) return;
    panelRoute.current = null;
    setPanel(null);
    setStatus('Level applied');
    console.info('[Canvexa native controls]', JSON.stringify({ event: 'scene-applied', routeEpoch,
      documentRevision: receipt.stamp.documentRevision, sceneRevision: receipt.stamp.sceneRevision, commandId: receipt.commandId }));
  }, [engine]);
  const runToolGesture = useCallback((request: CanvasToolGesture) => {
    try {
      const extensionReceipt = engine.dispatchToolGesture(request);
      publish({ extensionReceipt });
    } catch (error) {
      setStatus(String(error));
      publish();
    }
  }, [engine, publish]);

  const hit = (current: FrameState, point: Point) => {
    'worklet';
    return hitSdkScene(content(current, camera.get().zoom), point, {
      faults: hitFaults,
      report: (failure) => scheduleOnRN(reportUiHitFault, failure),
    });
  };

  const commitDrag = useCallback((command: TransformCommand) => {
    const receipt = engine.commitTransform(command);
    const incorporated = engine.getPublication().coverage.some((item) => item.receipt.commandId === receipt.commandId
      && item.disposition === 'incorporated');
    publish({ delivery: { receipt, incorporated } });
    setStatus(incorporated ? 'Drag committed' : 'Drag rejected');
  }, [engine, publish]);

  const acknowledge = useCallback((receipt: Delivery['receipt']) => engine.acknowledgeTransform(receipt), [engine]);
  const reportReconnect = useCallback((receipt: ReconnectReceipt) => {
    if (!engine.acknowledgeReconnect(receipt)) return;
    setStatus(receipt.status === 'accepted' ? 'Connector reconnected' : 'Reconnect rejected · ' + receipt.reason);
    console.info('[Canvexa route]', JSON.stringify({ event: 'reconnect-applied', receipt }));
  }, [engine]);
  const commitReconnect = useCallback((command: ReconnectCommand) => {
    try {
      publish({ reconnectReceipt: engine.commitReconnect(command) });
    } catch (error) {
      setStatus(String(error));
      publish();
    }
  }, [engine, publish]);

  const reportConnect = useCallback((receipt: ConnectReceipt) => {
    if (!engine.acknowledgeConnect(receipt)) return;
    setStatus(receipt.status === 'accepted' ? 'Connector created' : 'Connection rejected · ' + receipt.reason);
    console.info('[Canvexa route]', JSON.stringify({ event: 'connect-applied', receipt }));
  }, [engine]);
  const commitConnect = useCallback((command: Omit<ConnectCommand, 'connectorId'>) => {
    try {
      const prefix = 'dynamic-wire-' + command.base.documentGeneration + '-' + command.sequence;
      let connectorId = prefix;
      for (let suffix = 2; Object.hasOwn(engine.document.elements, connectorId); suffix += 1) connectorId = prefix + '-' + suffix;
      const receipt = engine.commitConnect({ ...command, connectorId });
      const incorporated = receipt.status === 'accepted' && engine.getPublication().connectCoverage?.some((item) =>
        item.receipt.commandId === receipt.commandId && item.disposition === 'incorporated');
      publish({ connectReceipt: receipt, select: incorporated ? receipt.connectorId : undefined });
    } catch (error) {
      setStatus(String(error));
      publish();
    }
  }, [engine, publish]);

  const commitRouteControl = useCallback((command: ConnectorControlCommand) => {
    try {
      const commit = commitCanvasConnectorControl(engine, command);
      if (commit) {
        const controls = engine.scene.elements[command.id].connection?.routePlan?.controls;
        console.info('[Canvexa route]', JSON.stringify({ event: 'control-committed', index: command.index, world: command.world,
          controls, documentRevision: commit.stamp.documentRevision, at: Date.now() }));
      }
      setStatus(commit ? 'Route control moved' : 'Route control unchanged');
    } catch (error) {
      setStatus(String(error));
    }
    publish();
  }, [engine, publish]);

  const updateReconnect = (current: FrameState, reconnect: ActiveReconnect, point: Point): ActiveReconnect => {
    'worklet';
    const { preview, previous } = reconnect;
    const candidate = nearestReconnectPort(current.scene.reconnectPorts, point, 14 / camera.get().zoom);
    const valid = !!candidate && acceptsReconnect(candidate, preview.side, previous);
    const anchor = valid ? candidate.anchor : { position: point };
    return { ...reconnect, preview: { ...preview, candidate, valid, anchor } };
  };

  const updateConnection = (current: FrameState, source: SceneConnectionPort, pose: CameraPose, pointer: Point): ConnectPreview => {
    'worklet';
    const [x, y] = pointer;
    const [width, height] = viewport;
    const point = worldPoint(pose, Math.min(width, Math.max(0, x)), Math.min(height, Math.max(0, y)));
    const [left, top] = worldPoint(pose, 0, 0);
    const candidate = x < 0 || y < 0 || x > width || y > height ? null
      : nearestReconnectPort(current.scene.reconnectPorts, point, 14 / pose.zoom, [left, top, width / pose.zoom, height / pose.zoom]);
    return previewCanvasConnection(source, point, candidate);
  };

  useFrameCallback(({ timeSincePreviousFrame }) => {
    'worklet';
    const current = state.get();
    const active = current.connecting;
    if (!active || current.locked || timeSincePreviousFrame === null) return;
    const pose = camera.get();
    const [dx, dy] = reconnectAutoPan(active.pointer, viewport[0], viewport[1], timeSincePreviousFrame);
    if (!dx && !dy) return;
    const nextPose = boundCamera({ ...pose, x: pose.x + dx, y: pose.y + dy }, viewport);
    if (nextPose.x === pose.x && nextPose.y === pose.y) return;
    camera.set(nextPose);
    state.set({ ...current, connecting: { ...active, preview: updateConnection(current, active.preview.source, nextPose, active.pointer) },
      revision: current.revision + 1 });
  });

  const dispatch = (next: FrameState) => {
    'worklet';
    const command = nextDragCommand(next.drag);
    state.set(command ? { ...next, drag: { ...next.drag, sent: true, sequence: command.sequence } } : next);
    if (command) scheduleOnRN(commitDrag, command);
  };

  useAnimatedReaction(() => authorUpdates.get(), (update, previous) => {
    'worklet';
    if (!update || update === previous) return;
    const current = state.get();
    let scene: SdkScene;
    let delivery: Delivery | undefined;
    if (update.kind === 'activate-definition') {
      const installed = installedDefinition.get();
      if (!installed || definitionRequest.get() !== update.request || installed.request !== update.request
        || installed.manifest.installId !== update.installId) return;
      installedDefinition.set(null);
      scene = carryUiHitPrograms(current.scene, installed.scene, installed.uiHitProgram);
    } else {
      scene = carryUiHitPrograms(current.scene, update.scene);
      delivery = update.delivery;
    }
    const base = current.scene.stamp;
    if (scene.stamp.documentGeneration < base.documentGeneration
      || (scene.stamp.documentGeneration === base.documentGeneration && scene.stamp.sceneRevision < base.sceneRevision)) return;
    const sequence = scene.stamp.documentGeneration === base.documentGeneration ? current.drag.sequence : 0;
    let drag = delivery ? consumeDelivery(current.drag, delivery) : { ...emptyDragQueue, sequence };
    let moved = drag.guard ? movedNodes(scene, drag.guard.chain[0].id) : noMovedNodes;
    if (!canPreview(scene, moved, dragOffset(drag))) {
      drag = { ...emptyDragQueue, sequence };
      moved = noMovedNodes;
    }
    if (delivery) scheduleOnRN(acknowledge, delivery.receipt);
    const picked = update.kind === 'publish' ? update.select ?? current.selected : current.selected;
    const selectedNode = picked === undefined ? undefined : scene.nodes.find(({ id }) => id === picked);
    const selected = selectedNode?.id;
    const selectedConnection = selectedNode?.connection ? selectedNode.id : null;
    const tool = update.kind === 'publish' ? update.tool : current.tool;
    const routeTarget = current.editingRoute && !tool && scene.stamp.documentGeneration === base.documentGeneration
      ? scene.nodes.find(({ id }) => id === current.editingRoute) : undefined;
    const editingRoute = routeTarget?.connection?.routePlan && !routeTarget.locked && routeTarget.opacity
      && current.scene.nodes.some(({ id, elementGeneration }) => id === routeTarget.id && elementGeneration === routeTarget.elementGeneration)
      ? routeTarget.id : null;
    const textLayout = update.kind === 'publish' && update.textLayout?.elementId === selected ? update.textLayout : undefined;
    dispatch({ ...current, scene, drag, moved, selected, selectedConnection, editingRoute, routeDrag: undefined, textLayout, textRange: undefined,
      reconnect: null, connecting: undefined, locked: false, revision: current.revision + 1,
      reconnectSequence: scene.stamp.documentGeneration === base.documentGeneration ? current.reconnectSequence : 0,
      connectSequence: scene.stamp.documentGeneration === base.documentGeneration ? current.connectSequence : 0,
      tool,
      extensionRevision: update.kind === 'publish' ? update.extensionRevision : current.extensionRevision,
      toolSequence: scene.stamp.documentGeneration === base.documentGeneration ? current.toolSequence : 0,
      holdSequence: scene.stamp.documentGeneration === base.documentGeneration ? current.holdSequence : 0 });
    if (update.kind === 'activate-definition') scheduleOnRN(reportDefinition, update.request, update.installId, scene.stamp.registryRevision);
    if (update.kind === 'publish' && update.completedEdit !== undefined) {
      scheduleOnRN(retireEditor, update.completedEdit, scene.stamp.sceneRevision);
    }
    if (update.kind === 'publish' && update.extensionReceipt) scheduleOnRN(consumeExtension, update.extensionReceipt);
    if (update.kind === 'publish' && update.panelReceipt) {
      scheduleOnRN(retirePanel, update.panelReceipt.routeEpoch, update.panelReceipt.receipt);
    }
    if (update.kind === 'publish' && update.reconnectReceipt) scheduleOnRN(reportReconnect, update.reconnectReceipt);
    if (update.kind === 'publish' && update.connectReceipt) scheduleOnRN(reportConnect, update.connectReceipt);
    if (current.selected !== selected) scheduleOnRN(setSelected, selected);
  });

  useAnimatedReaction(() => state.get().editingRoute !== null, (editing, previous) => {
    'worklet';
    if (editing !== previous) scheduleOnRN(setRouteEditing, editing);
  });
  useAnimatedReaction(() => !!state.get().textLayout, (active, previous) => {
    'worklet';
    if (active !== previous) scheduleOnRN(setTextSelecting, active);
  });

  const reportTextSelection = useCallback((start: number, end: number) => {
    setStatus(start === end ? 'Caret ' + start : 'Text selected ' + start + '–' + end);
    console.info('[Canvexa text selection]', JSON.stringify({ event: 'range', start, end, at: Date.now(),
      documentRevision: engine.document.documentRevision }));
  }, [engine]);

  const reportTouch = useCallback((event: string, sessionId: number, attributes: Readonly<Record<string, unknown>>) => {
    console.info('[Canvexa touch]', JSON.stringify({ event, sessionId, documentRevision: engine.document.documentRevision, ...attributes }));
  }, [engine]);

  const captureTouch = (contact: CanvasContact, sessionId: number, timestamp: number) => {
    'worklet';
    const current = state.get();
    const pose = camera.get();
    const point = worldPoint(pose, contact.x, contact.y);
    const node = hit(current, point);
    let textPick: CapturedCanvasTouch['textPick'];
    const layout = current.textLayout;
    if (layout && node?.id === layout.elementId) {
      const frame = content(current, pose.zoom);
      const prior = current.textRange;
      const handle = prior && hitCanvasTextHandle(frame, layout, prior, point);
      const anchor = handle && prior ? prior[handle === 'anchor' ? 'focus' : 'anchor'] : hitCanvasTextCaret(frame, layout, point);
      if (anchor) textPick = { anchor, prior, handle: !!handle };
    }
    const selected = current.selectedConnection && current.scene.nodes.find(({ id }) => id === current.selectedConnection);
    let reconnect: ActiveReconnect | null = null;
    let routeHandle: ConnectorControlHandle | null = null;
    if (!textPick && !current.drag.items.length && selected && selected.connection && !selected.locked) {
      const { connection } = selected;
      if (current.editingRoute === selected.id) routeHandle = hitCanvasConnectorControl(selected, point, pose.zoom);
      const side = current.editingRoute === selected.id ? null : closestHandle(connection.anchors, point, 14 / pose.zoom, connection.visibleHandles);
      if (side) {
        reconnect = { base: current.scene.stamp, elementGeneration: selected.elementGeneration, previous: connection[side],
          preview: { connectorId: selected.id, side, anchor: connection.anchors[side === 'source' ? 0 : 1], candidate: null, valid: false } };
      }
    }
    const [left, top] = worldPoint(pose, 0, 0);
    const port = !textPick && !current.tool && !current.drag.items.length && !reconnect && !routeHandle
      ? nearestReconnectPort(current.scene.reconnectPorts, point, 14 / pose.zoom,
        [left, top, viewport[0] / pose.zoom, viewport[1] / pose.zoom]) : null;
    const connectionSource = port && acceptsNewConnection(port, 'source') ? port : null;
    const target = reconnect || routeHandle ? selected || null : node;
    const path: string[] = [];
    for (let index = target ? current.scene.nodes.indexOf(target) : -1; index >= 0; index = current.scene.nodes[index].parentIndex) {
      path.unshift(current.scene.nodes[index].id);
    }
    capturedTouch.set({ base: current.scene.stamp, pose, tool: current.tool, extensionRevision: current.extensionRevision, reconnect, routeHandle, textPick,
      connectionSource, target: target ? { id: target.id, generation: target.elementGeneration, connection: !!target.connection } : null });
    scheduleOnRN(reportTouch, 'capture', sessionId, {
      pointerId: contact.id, timestamp, viewport: [contact.x, contact.y], screen: [contact.absoluteX, contact.absoluteY], world: point,
      local: target ? localPoint(target.matrix, ...point) : null, path,
    });
  };

  const finishMotion = (canceled: boolean, contact?: CanvasContact, capture?: CapturedCanvasTouch | null) => {
    'worklet';
    const current = state.get();
    if (current.locked) return;
    if (capture?.textPick) {
      if (!current.textLayout || !sameCanvasSceneStamp(current.scene.stamp, capture.base)) return;
      if (canceled) {
        state.set({ ...current, textRange: capture.textPick.prior, revision: current.revision + 1 });
      } else if (current.textRange) {
        scheduleOnRN(reportTextSelection, current.textRange.start, current.textRange.end);
      }
      return;
    }
    if (current.connecting) {
      const { base, preview: { source, candidate, valid } } = current.connecting;
      if (canceled || !valid || !candidate) {
        state.set({ ...current, connecting: undefined, revision: current.revision + 1 });
        scheduleOnRN(setStatus, 'Connection cancelled');
        return;
      }
      const sequence = current.connectSequence + 1;
      state.set({ ...current, locked: true, connectSequence: sequence, revision: current.revision + 1 });
      scheduleOnRN(commitConnect, {
        originId: 'consumer-connect', sequence, base,
        source: { endpoint: source.endpoint, elementGeneration: source.elementGeneration },
        target: { endpoint: candidate.endpoint, elementGeneration: candidate.elementGeneration },
      });
      return;
    }
    const routeDrag = current.routeDrag;
    if (routeDrag) {
      const commit = !canceled && !!routeDrag.preview?.offset;
      state.set({ ...current, locked: commit, routeDrag: commit ? routeDrag : undefined, revision: current.revision + 1 });
      if (commit) scheduleOnRN(commitRouteControl, routeDrag.command);
      else scheduleOnRN(setStatus, canceled ? 'Route control cancelled' : 'Route control unchanged');
      return;
    }
    const reconnect = current.reconnect;
    if (reconnect) {
      const finished = !canceled && contact
        ? updateReconnect(current, reconnect, worldPoint(camera.get(), contact.x, contact.y)) : null;
      if (!finished?.preview.valid || !finished.preview.candidate) {
        state.set({ ...current, reconnect: null, revision: current.revision + 1 });
        scheduleOnRN(setStatus, 'Reconnect cancelled');
        return;
      }
      const { preview, base, elementGeneration } = finished;
      const sequence = current.reconnectSequence + 1;
      state.set({ ...current, locked: true, reconnectSequence: sequence, reconnect: finished, revision: current.revision + 1 });
      scheduleOnRN(commitReconnect, { originId: 'consumer-reconnect', sequence, base, elementGeneration,
        connectorId: preview.connectorId, side: preview.side, next: finished.preview.candidate.endpoint });
      return;
    }
    const drag = finishDrag(current.drag, canceled);
    if (drag !== current.drag) dispatch({ ...current, drag, moved: drag.guard ? current.moved : noMovedNodes, revision: current.revision + 1 });
  };

  const motion = (capture: CapturedCanvasTouch, contact: CanvasContact, [dx, dy]: Point, beginning: boolean) => {
    'worklet';
    let current = state.get();
    const { stamp } = current.scene;
    if (current.locked || stamp.documentGeneration !== capture.base.documentGeneration || stamp.registryRevision !== capture.base.registryRevision) return;
    if (capture.textPick) {
      const layout = current.textLayout;
      if (!layout || !sameCanvasSceneStamp(stamp, capture.base)) return;
      const pose = camera.get();
      const focus = hitCanvasTextCaret(content(current, pose.zoom), layout, worldPoint(pose, contact.x, contact.y), true);
      const anchor = capture.textPick.anchor;
      if (focus) state.set({ ...current, textRange: selectCanvasTextRange(layout, anchor, focus), revision: current.revision + 1 });
      return;
    }
    if (capture.connectionSource) {
      if (!sameCanvasSceneStamp(stamp, capture.base) || (!beginning && !current.connecting)) return;
      const pointer: Point = [contact.x, contact.y];
      const preview = updateConnection(current, capture.connectionSource, camera.get(), pointer);
      state.set({ ...current, connecting: { base: capture.base, preview, pointer }, revision: current.revision + 1 });
      return;
    }
    if (!capture.target) {
      const pose = capture.pose;
      camera.set(boundCamera({ ...pose, x: pose.x + dx, y: pose.y + dy }, viewport));
      return;
    }
    if (capture.routeHandle) {
      const { id, generation } = capture.target;
      if (current.editingRoute !== id || !sameCanvasSceneStamp(stamp, capture.base)) return;
      const node = current.scene.nodes.find((item) => item.id === id && item.elementGeneration === generation);
      if (!node?.connection || node.locked || !node.opacity) return;
      const { index, world: [x, y] } = capture.routeHandle;
      const world: Point = [x + dx / capture.pose.zoom, y + dy / capture.pose.zoom];
      const preview = solveConnectorControl(node.connection, index, world);
      state.set({ ...current, routeDrag: { preview, command: { id, index, world, base: capture.base, elementGeneration: generation } },
        revision: current.revision + 1 });
      return;
    }
    if (capture.reconnect) {
      const reconnect = beginning && stamp.sceneRevision === capture.base.sceneRevision
        && current.selectedConnection === capture.reconnect.preview.connectorId ? capture.reconnect : current.reconnect;
      if (!reconnect) return;
      state.set({ ...current, reconnect: updateReconnect(current, reconnect, worldPoint(camera.get(), contact.x, contact.y)),
        revision: current.revision + 1 });
      return;
    }
    const { id, generation } = capture.target;
    if (beginning) {
      const node = current.scene.nodes.find((candidate) => candidate.id === id && candidate.elementGeneration === generation);
      if (!node?.guard) return;
      const drag = startDrag(current.drag, node.guard);
      if (drag === current.drag) return;
      current = { ...current, drag, moved: movedNodes(current.scene, node.id), selected: node.id, selectedConnection: null, editingRoute: null };
      state.set({ ...current, revision: current.revision + 1 });
      scheduleOnRN(setSelected, node.id);
    }
    if (current.drag.guard?.chain[0].id !== id || current.drag.guard.chain[0].elementGeneration !== generation) return;
    const zoom = capture.pose.zoom;
    const drag = updateDrag(current.drag, [dx / zoom, dy / zoom]);
    if (canPreview(current.scene, current.moved, dragOffset(drag)) && drag !== current.drag) {
      state.set({ ...current, drag, revision: state.get().revision + 1 });
    }
  };

  const pressTarget = (capture: CapturedCanvasTouch, gesture: CanvasToolGesture['gesture'], contact: CanvasContact) => {
    'worklet';
    const current = state.get();
    const { stamp } = current.scene;
    if (capture.routeHandle || current.locked || current.drag.items.length || stamp.documentGeneration !== capture.base.documentGeneration
      || stamp.sceneRevision !== capture.base.sceneRevision || current.tool?.epoch !== capture.tool?.epoch) return;
    if (capture.textPick && current.textLayout) {
      if (capture.textPick.handle) return;
      const { anchor } = capture.textPick;
      state.set({ ...current, textRange: selectCanvasTextRange(current.textLayout, anchor, anchor), revision: current.revision + 1 });
      scheduleOnRN(reportTextSelection, anchor.offset, anchor.offset);
      return;
    }
    const point = worldPoint(camera.get(), contact.x, contact.y);
    const node = hit(current, point);
    if (!capture.reconnect && (node?.id !== capture.target?.id || node?.elementGeneration !== capture.target?.generation)) return;
    if (capture.tool) {
      if (capture.reconnect || !node || capture.tool.gesture !== gesture || current.extensionRevision !== capture.extensionRevision) return;
      const hold = gesture === 'long-press';
      const sequence = (hold ? current.holdSequence : current.toolSequence) + 1;
      state.set(hold ? { ...current, locked: true, holdSequence: sequence } : { ...current, locked: true, toolSequence: sequence });
      scheduleOnRN(runToolGesture, { originId: hold ? 'consumer-hold' : 'consumer-tap', sequence,
        base: capture.base, extensionRevision: capture.extensionRevision, tool: capture.tool, elementId: node.id,
        elementGeneration: node.elementGeneration, point, gesture });
      return;
    }
    const target = capture.target;
    state.set({ ...current, selected: target?.id, selectedConnection: target?.connection ? target.id : null, textLayout: undefined, textRange: undefined,
      editingRoute: current.editingRoute === target?.id ? current.editingRoute : null, revision: current.revision + 1 });
    scheduleOnRN(setSelected, target?.id);
    if (gesture === 'long-press' && target) scheduleOnRN(setStatus, 'Long press · ' + target.id);
  };

  const processTouch = (kind: CanvasTouchPacket['kind'], event: GestureTouchEvent) => {
    'worklet';
    const previous = touchSession.get();
    if (!previous && kind !== 'down') return;
    if ((kind === 'move' || kind === 'up') && pointerType.get() !== PointerType.TOUCH) return;
    if (!previous && state.get().locked) {
      GestureStateManager.fail(event.handlerTag);
      return;
    }
    const timestamp = performance.now();
    const { session, effect } = advanceCanvasTouch(previous, { kind, timestamp, allTouches: event.allTouches, changedTouches: event.changedTouches });
    touchSession.set(session);
    if (!previous && session) {
      touchSequence.set(touchSequence.get() + 1);
      if (pointerType.get() === PointerType.TOUCH) GestureStateManager.activate(event.handlerTag);
    }
    const sessionId = touchSequence.get();
    const capture = capturedTouch.get();
    if (effect) {
      switch (effect.kind) {
        case 'capture':
          captureTouch(effect.contact, sessionId, timestamp);
          break;
        case 'motion':
        case 'release':
          if (!capture) break;
          motion(capture, effect.contact, effect.delta, previous?.owner === 'pending');
          if (effect.kind === 'release') {
            finishMotion(false, effect.contact, capture);
            scheduleOnRN(reportTouch, 'release', sessionId, { pointerId: effect.contact.id, timestamp, pose: camera.get() });
          }
          break;
        case 'tap':
        case 'long-press':
          if (capture) pressTarget(capture, effect.kind, effect.contact);
          scheduleOnRN(reportTouch, effect.kind, sessionId, { pointerId: effect.contact.id, timestamp, duration: effect.duration });
          break;
        case 'pinch-start':
          if (effect.interrupted === 'motion') finishMotion(true, undefined, capture);
          capturedTouch.set(null);
          scheduleOnRN(reportTouch, 'pinch-start', sessionId, { ids: effect.ids, interrupted: effect.interrupted, timestamp });
          break;
        case 'pinch':
          camera.set(cameraPinch(camera.get(), effect.previous, effect.focus, effect.ratio, viewport));
          break;
        case 'pinch-end':
          scheduleOnRN(reportTouch, 'pinch-end', sessionId, { timestamp, pose: camera.get() });
          break;
        case 'cancel':
          if (effect.owner === 'motion') finishMotion(true, undefined, capture);
          capturedTouch.set(null);
          scheduleOnRN(reportTouch, 'cancel', sessionId, { reason: effect.reason, timestamp });
          break;
      }
    }
    if (previous && !session) {
      capturedTouch.set(null);
      if (kind === 'cancel') GestureStateManager.fail(event.handlerTag);
      else GestureStateManager.deactivate(event.handlerTag);
    }
  };

  const gesture = useManualGesture({
    shouldCancelWhenOutside: false,
    onBegin: ({ handlerTag, pointerType: detected }) => {
      'worklet';
      // Android delivers the first raw down before it classifies that pointer.
      pointerType.set(detected);
      if (detected !== PointerType.TOUCH) GestureStateManager.fail(handlerTag);
      else if (touchSession.get()) GestureStateManager.activate(handlerTag);
    },
    onTouchesDown: (event) => { 'worklet'; processTouch('down', event); },
    onTouchesMove: (event) => { 'worklet'; processTouch('move', event); },
    onTouchesUp: (event) => { 'worklet'; processTouch('up', event); },
    onTouchesCancel: (event) => { 'worklet'; processTouch('cancel', event); },
    onFinalize: () => {
      'worklet';
      pointerType.set(null);
      const pending = touchSession.get();
      if (!pending) return;
      const capture = capturedTouch.get();
      touchSession.set(null);
      capturedTouch.set(null);
      if (pending.owner === 'motion') finishMotion(true, undefined, capture);
      scheduleOnRN(reportTouch, 'cancel', touchSequence.get(), { reason: 'recognizer-finalized', timestamp: performance.now() });
    },
  });

  const frame = useDerivedValue<CanvasGraphiteFrame>(() => {
    const pose = camera.get();
    return { camera: pose, content: content(state.get(), pose.zoom) };
  });
  const reportCamera = useCallback((action: CanvasControlAction, pose: CameraPose) => {
    setStatus(action === 'fit-all' ? 'Fitted all' : action === 'fit-selection' ? 'Fitted selection' : 'Camera zoomed');
    console.info('[Canvexa widgets]', JSON.stringify({ action, pose, documentRevision: engine.document.documentRevision }));
  }, [engine]);

  const applyFit = (action: 'fit-all' | 'fit-selection', pose: CameraPose, stamp: SceneStamp, target?: string) => {
    'worklet';
    const current = state.get();
    if (current.locked || current.drag.items.length || current.reconnect || touchSession.get()) return;
    const applied = current.scene.stamp;
    if (applied.documentGeneration !== stamp.documentGeneration || applied.sceneRevision !== stamp.sceneRevision
      || (target !== undefined && current.selected !== target)) return;
    camera.set(pose);
    scheduleOnRN(reportCamera, action, pose);
  };

  const perform = useCallback((action: Action, selected: string | undefined, base?: SceneStamp,
    initialSelection?: readonly [number, number]) => {
    try {
      if (base && !sameCanvasSceneStamp(engine.scene.stamp, base)) throw new Error('Selection changed before the toolbar action');
      if (action === 'edit' && selected) {
        const next = nativeHost.open(selected, initialSelection);
        route.current = next;
        setEditor(next);
        const { routeEpoch, elementId, documentGeneration, elementGeneration } = next.session.snapshot;
        console.info('[Canvexa native screen]', JSON.stringify({ event: 'open', routeEpoch, elementId, documentGeneration, elementGeneration,
          componentKey: next.binding.manifest.componentKey, adapterKey: next.binding.manifest.adapterKey, regionKey: next.binding.manifest.regionKey }));
        return;
      }
      if (action === 'native-controls' && selected) {
        const next = nativeHost.openPanel(selected);
        panelRoute.current = next.route;
        setPanel(next);
        return;
      }
      if (action === 'toggle-text-selection' && selected) {
        const layout = prepareCanvasTextSelection(engine.scene, selected);
        if (!layout) throw new Error('Text selection is unavailable');
        setStatus('Drag to select text');
        console.info('[Canvexa text selection]', JSON.stringify({ event: 'prepared', bounds: layout.bounds,
          lines: layout.lines.length, fragments: layout.lines.reduce((count, line) => count + line.fragments.length, 0) }));
        publish({ textLayout: layout });
        return;
      }
      if (action === 'add-rich-text') {
        engine.transaction('Add rich text', (tx) => tx.create({ id: 'rich-text', type: richTextExample.type,
          transform: { matrix: [1, 0, 0, 1, 222, 153] } }));
        setStatus('Rich text added');
        publish({ select: 'rich-text' });
        return;
      }
      if (action === 'undo' || action === 'redo') {
        engine[action]();
        setStatus(action === 'undo' ? 'Undone' : 'Redone');
      } else if (action === 'reload') {
        const json = engine.save();
        engine.replaceDocument(json);
        if (engine.save() !== json) throw new Error('JSON round trip differed');
        setStatus('JSON round trip verified');
      } else if (action === 'toggle-extension') {
        const json = engine.save();
        if (engine.scene.elements.source.status === 'ready') {
          engine.unregister(nativeCardVariants[variant.current].definition.type);
          setStatus('Extension unloaded');
        } else {
          engine.register(nativeCardVariants[variant.current].definition);
          setStatus('Extension registered');
        }
        if (engine.save() !== json) throw new Error('Extension lifecycle changed author data');
      } else if (action === 'load-legacy') {
        const json = JSON.parse(engine.save());
        json.elements.source.version = 1;
        json.elements.source.props = { title: 'Legacy card' };
        engine.replaceDocument(JSON.stringify(json));
        setStatus('Legacy document loaded');
      } else if (action === 'remove-source') {
        engine.transaction('Remove source', (tx) => tx.remove('source'));
        if (engine.document.elements.source || engine.document.elements.wire) throw new Error('Source or bound wire survived removal');
        setStatus('Source and bound wire removed');
      } else if ((action === 'duplicate-selection' || action === 'remove-selection') && selected && base) {
        const target = engine.scene.elements[selected];
        if (action === 'duplicate-selection') {
          let copy: string | undefined;
          engine.transaction('Duplicate node', (tx) => { copy = tx.duplicate([selected], [32, 28]).roots[0]; });
          setStatus('Node duplicated');
          publish({ select: copy });
          return;
        }
        engine.transaction(target.connection ? 'Delete connection' : 'Delete node', (tx) => tx.removeMany([selected]));
        setStatus(target.connection ? 'Connection deleted' : 'Node deleted');
      } else if (action === 'reject-native-region') {
        const { definition, hash } = nativeCardVariants[variant.current];
        const unexpected = engine.stageDefinitionUpdate({ ...definition, nativeInput: { ...definition.nativeInput, regionKey: 'unavailable' } }, hash);
        engine.discardDefinitionUpdate(unexpected);
        throw new Error('Unexpected Native region acceptance');
      } else if (action === 'toggle-label-tool' || action === 'toggle-hold-tool') {
        const key = action === 'toggle-label-tool' ? cardLabelTool.key : cardLabelHoldTool.key;
        engine.selectTool(engine.activeTool?.key === key ? null : key);
        setStatus(engine.activeTool ? (engine.activeTool.gesture === 'tap' ? 'Label tool active' : 'Hold tool active') : 'Selection tool active');
      } else if (action === 'toggle-label-installation') {
        if (engine.hasTool(cardLabelTool.key)) {
          engine.unregisterTool(cardLabelTool.key);
          engine.unregisterTool(cardLabelHoldTool.key);
          engine.unregisterInputRoute(cardLabelRoute.key);
          engine.unregisterInputRoute(cardLabelHoldRoute.key);
          engine.unregisterCommand(cardLabelCommand.key);
          setStatus('Label tool unregistered');
        } else {
          registerLabelTool(engine);
          setStatus('Label tool registered');
        }
      } else if (action === 'mark-selection' && selected) {
        const { stamp: base, elements } = engine.scene;
        const target = elements[selected];
        if (!target) throw new Error('Selected card is unavailable');
        if (toolbarOrigin.current.documentGeneration !== base.documentGeneration) {
          toolbarOrigin.current = { documentGeneration: base.documentGeneration, sequence: 0 };
        }
        const extensionReceipt = engine.dispatchCommand({ key: cardLabelCommand.key, originId: 'consumer-toolbar',
          sequence: ++toolbarOrigin.current.sequence, base, extensionRevision: engine.extensionRevision,
          args: { elementId: selected, elementGeneration: target.elementGeneration } });
        publish({ extensionReceipt });
        return;
      } else if (action === 'toggle-route-installation') {
        const json = engine.save();
        if (engine.getConnectorRoute(cardConnectorRoute.key)) {
          engine.unregisterConnectorRoute(cardConnectorRoute.key);
          setStatus('Route unloaded');
        } else {
          engine.registerConnectorRoute(cardConnectorRoute);
          setStatus('Route registered');
        }
        if (engine.save() !== json) throw new Error('Route installation changed author data');
      } else if (action === 'use-group-route') {
        const elements = engine.document.elements;
        const wire = elements.wire;
        if (!elements.source || !elements.target || !wire || !isJsonObject(wire.props)) throw new Error('Connector is unavailable');
        const { routeControls: _routeControls, ...props } = wire.props;
        engine.transaction('Route through group boundaries', (tx) => {
          if (!elements['source-group']) tx.create({ id: 'source-group', type: 'frame', parentId: 'cards',
            transform: { matrix: [1, 0, 0, 1, 54, 85] }, props: { width: 175, height: 111, fill: '#1b263a' } });
          if (!elements['target-group']) tx.create({ id: 'target-group', type: 'frame', parentId: 'cards',
            transform: { matrix: [1, 0.15, -0.14, 1, 367, 220] }, props: { width: 173, height: 96, fill: '#1b263a' } });
          tx.reparent('source', 'source-group');
          tx.reparent('target', 'target-group');
          tx.reparent('wire', null, 'wire');
          tx.setProps('wire', { ...props, route: 'group-boundary' });
        });
        setStatus('Group route applied');
      } else if (action === 'switch-route' || action === 'edit-route-controls') {
        const id = action === 'switch-route' && base && selected ? selected : 'wire';
        const wire = engine.document.elements[id];
        if (!wire || !isJsonObject(wire.props)) throw new Error('Connector is unavailable');
        const { routeControls, ...props } = wire.props;
        const next = action === 'switch-route'
          ? { ...props, route: props.route === 'straight' ? cardConnectorRoute.key : 'straight' }
          : { ...props, ...(routeControls ? {} : { routeControls: alternateRouteControls }) };
        engine.transaction(action === 'switch-route' ? 'Change connector route' : 'Edit connector controls', (tx) => tx.setProps(id, next));
        setStatus(action === 'switch-route' ? 'Connector route changed' : 'Connector controls changed');
      }
    } catch (error) {
      setStatus(String(error));
    }
    publish();
  }, [engine, nativeHost, publish]);

  const request = (action: Action, toolbarTarget?: CanvasToolbarTarget) => {
    if (action === 'fit-all' || action === 'fit-selection') {
      const scene = engine.scene;
      if (toolbarTarget && (toolbarTarget.id !== selected || toolbarTarget.documentId !== scene.stamp.documentId
        || toolbarTarget.documentGeneration !== scene.stamp.documentGeneration
        || scene.elements[toolbarTarget.id]?.elementGeneration !== toolbarTarget.elementGeneration)) return;
      const target = action === 'fit-selection' ? selected : undefined;
      const bounds = action === 'fit-all' ? getSceneBounds(scene) : target ? getSceneBounds(scene, [target]) : null;
      if (!bounds) {
        setStatus('No visible content to fit');
        return;
      }
      const padding = Math.min(20, viewport[0] / 4, viewport[1] / 4);
      const pose = boundCamera(fitCameraToBounds(bounds, viewport, padding), viewport);
      scheduleOnUI(applyFit, action, pose, scene.stamp, target);
      return;
    }
    scheduleOnUI((command: Exclude<Action, 'fit-all' | 'fit-selection'>, toolbarTarget?: CanvasToolbarTarget) => {
      'worklet';
      const current = state.get();
      if (current.locked || current.drag.items.length || current.reconnect || touchSession.get()) return;
      const { stamp } = current.scene;
      if (toolbarTarget && (toolbarTarget.id !== current.selected || toolbarTarget.documentId !== stamp.documentId
        || toolbarTarget.documentGeneration !== stamp.documentGeneration
        || !current.scene.nodes.some(({ id, elementGeneration }) => id === toolbarTarget.id && elementGeneration === toolbarTarget.elementGeneration))) return;
      if (command === 'toggle-text-selection') {
        if (current.tool) return;
        if (current.textLayout) {
          state.set({ ...current, textLayout: undefined, textRange: undefined, revision: current.revision + 1 });
          scheduleOnRN(setStatus, 'Text selection closed');
          return;
        }
      }
      if (command === 'toggle-route-editor') {
        const node = current.scene.nodes.find(({ id }) => id === current.selectedConnection);
        if (!node?.connection || node.locked || !node.opacity || current.tool || !connectorControlHandles(node.connection).length) return;
        state.set({ ...current, editingRoute: current.editingRoute ? null : node.id, revision: current.revision + 1 });
        return;
      }
      if (command === 'zoom-in' || command === 'zoom-out') {
        const center: Point = [viewport[0] / 2, viewport[1] / 2];
        const pose = cameraPinch(camera.get(), center, center, command === 'zoom-in' ? 1.25 : 0.8, viewport);
        camera.set(pose);
        scheduleOnRN(reportCamera, command, pose);
        return;
      }
      const range = command === 'edit' && current.textLayout?.elementId === current.selected ? current.textRange : undefined;
      const initialSelection: readonly [number, number] | undefined = range ? [range.start, range.end] : undefined;
      state.set({ ...current, locked: true });
      scheduleOnRN(perform, command, current.selected, toolbarTarget || range ? stamp : undefined, initialSelection);
    }, action, toolbarTarget);
  };

  const requestDefinition = (action: DefinitionAction) => scheduleOnUI((action: DefinitionAction) => {
    'worklet';
    const current = state.get();
    if (current.locked || current.drag.items.length || current.reconnect || touchSession.get()) return;
    state.set({ ...current, locked: true });
    const next = definitionRequest.get() + 1;
    definitionRequest.set(next);
    scheduleOnRN(stageDefinition, next, action);
  }, action);

  const stallJs = () => {
    if (stallTimer.current) return;
    setStatus('JS stall armed');
    stallTimer.current = setTimeout(() => {
      console.info('[Canvexa UI hit]', JSON.stringify({ event: 'stall-start', now: Date.now() }));
      const deadline = performance.now() + 7_000;
      while (performance.now() < deadline) {
        // Keep only the author runtime occupied while the UI receives touches.
      }
      console.info('[Canvexa UI hit]', JSON.stringify({ event: 'stall-end', now: Date.now() }));
      stallTimer.current = null;
      setStatus('JS stall completed');
    }, 350);
  };

  const commitEdit = (session: TextEditSession) => {
    if (route.current?.session !== session) return;
    try {
      session.commit();
      console.info('[Canvexa native screen]', JSON.stringify({ event: 'committed', routeEpoch: session.snapshot.routeEpoch,
        documentRevision: engine.document.documentRevision }));
      publish({ completedEdit: session.snapshot.routeEpoch });
    } catch (error) {
      session.cancel();
      route.current = null;
      setEditor(null);
      setStatus(String(error));
      publish();
    }
  };

  const cancelEdit = (session: TextEditSession) => {
    if (route.current?.session !== session) return;
    route.current = null;
    setEditor(null);
    setStatus('Edit cancelled');
    publish();
  };

  const reportPanelShown = (active: NativePanelRoute) => {
    console.info('[Canvexa native controls]', JSON.stringify({ event: 'screen-open', routeEpoch: active.routeEpoch,
      documentGeneration: active.documentGeneration, elementGeneration: active.elementGeneration }));
  };

  const cancelPanel = useCallback((active: NativePanelRoute) => {
    if (panelRoute.current !== active) return;
    panelRoute.current = null;
    setPanel(null);
    setStatus(active.state === 'invalidated' ? 'Controls target changed' : 'Controls cancelled');
    console.info('[Canvexa native controls]', JSON.stringify({ event: 'screen-cancel', routeEpoch: active.routeEpoch,
      documentRevision: engine.document.documentRevision }));
    publish();
  }, [engine, publish]);

  const submitPanel = (active: NativePanelRoute, command: NativePanelCommand) => {
    if (panelRoute.current !== active || active.state !== 'active') return;
    try {
      if (panelOrigin.current.documentGeneration !== active.documentGeneration) {
        panelOrigin.current = { documentGeneration: active.documentGeneration, sequence: 0 };
      }
      const sequence = panelOrigin.current.sequence + 1;
      const receipt = active.submit(command, 'consumer-panel', sequence);
      if (!receipt) return;
      panelOrigin.current.sequence = sequence;
      if (receipt.status === 'rejected') {
        engine.acknowledgeExtensionCommand(receipt);
        throw new Error(receipt.reason);
      }
      console.info('[Canvexa native controls]', JSON.stringify({ event: 'committed', routeEpoch: active.routeEpoch,
        documentRevision: receipt.stamp.documentRevision, commandId: receipt.commandId }));
      publish({ panelReceipt: { routeEpoch: active.routeEpoch, receipt } });
    } catch (error) {
      active.cancel();
      cancelPanel(active);
      setStatus(String(error));
    }
  };

  const onFault = useCallback((stage: string, message: string) => setStatus(stage + ' · ' + message), []);
  const elements = published.document.elements;
  const source = Object.hasOwn(elements, 'source') ? elements.source : undefined;
  const label = source && isJsonObject(source.props) && typeof source.props.label === 'string' ? source.props.label : '';
  const connection = published.scene.elements.wire?.connection;
  const selectedElement = selected ? published.scene.elements[selected] : undefined;
  const toolbarTarget = selectedElement?.status === 'ready' && selectedElement.effectiveOpacity !== 0
    && selectedElement.worldBounds && (selectedElement.connection?.anchors || selectedElement.ports.length) ? {
      id: selectedElement.id, documentId: published.scene.stamp.documentId,
      documentGeneration: published.scene.stamp.documentGeneration, elementGeneration: selectedElement.elementGeneration,
    } : null;
  const alternate = elements.alternate?.props;
  const anchor = connection?.anchors?.[0].position;
  return { frame, camera, gesture, request, requestDefinition, stallJs, onFault, editor, commitEdit, cancelEdit, reportNativeInput,
    panel, cancelPanel, submitPanel, reportPanelShown,
    label, selected, status, hasRichText: !!elements['rich-text'], textSelecting,
    canSelectText: !!selectedElement?.draw.some((draw) => draw.kind === 'text' && !!draw.paragraph),
    sourceState: source ? published.scene.elements.source.status : 'removed' as const, revision: published.document.documentRevision,
    registryRevision: published.scene.stamp.registryRevision, sourceVersion: source?.version, position: source?.transform.matrix.slice(4) ?? [], anchor,
    runtimeHit: published.scene.elements.source?.runtimeHit?.id,
    routeRegistered: !!engine.getConnectorRoute(cardConnectorRoute.key),
    connectorRoute: connection?.route, usesPreparedRoute: !!connection?.routePlan,
    routeEditing, canEditRoutePath: !!selectedElement?.connection && !selectedElement.locked && selectedElement.effectiveOpacity !== 0
      && !engine.activeTool && connectorControlHandles(selectedElement.connection).length > 0,
    toolbarTarget, toolbarKind: selectedElement?.connection ? 'edge' : 'node',
    toolbarReadOnly: !!(selectedElement?.locked || selectedElement?.hasLockedDescendant),
    toolbarRoute: selectedElement?.connection?.route,
    routeControls: connection?.routePlan?.controls,
    wireTarget: connection && ('elementId' in connection.target ? connection.target.elementId : 'free'),
    labelToolInstalled: engine.hasTool(cardLabelTool.key), labelToolActive: engine.activeTool?.key === cardLabelTool.key,
    holdToolActive: engine.activeTool?.key === cardLabelHoldTool.key,
    canUndo: engine.canUndo, canRedo: engine.canRedo,
    accentLevel: isJsonObject(alternate) && typeof alternate.level === 'number' ? alternate.level : null,
    canOpenPanel: !!selected && published.scene.elements[selected]?.nativeInput?.componentKey === nativeControlsAdapter.componentKey
      && !published.scene.elements[selected].locked && !published.scene.elements[selected].hasLockedDescendant,
    canEdit: !!selected && !!published.scene.elements[selected]?.nativeInput && published.scene.elements[selected].textEditable };
}
