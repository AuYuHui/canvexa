import {
  boundCamera, canvasInspectorRequest, centerCameraAt, fitCameraToBounds, getCanvasInspector,
  getSceneBounds, isJsonObject, panCamera, zoomCameraAt,
  type CameraCenter, type CameraConstraints, type CameraPose, type CanvasDocumentSnapshot, type CanvasEngine,
  type CanvasInspectorModel, type Commit, type ConnectorAnchor, type ConnectorSide,
  type ElementRecord, type ExtensionCommandReceipt, type ExtensionCommandRequest,
  type JsonObject, type JsonValue, type Point, type Rect, type SceneElement,
  type SceneSnapshot, type SceneStamp, type SelectionArrangement, type TextEditSession, type Transaction,
} from '@canvexa/core';
import { gridLevel, type CanvasBackgroundConfig, type GridLOD } from './canvas-background.js';
import {
  applyCanvasFlip, applyCanvasReorder, buildSelectionSnapshot, readElementPropertyValue,
  sameConnection, sameSceneElement, sameStringArray, selectionBounds, viewportWorldBounds,
  type CanvasFlipAxis, type CanvasReorderOperation,
} from './canvas-runtime-commands.js';
import {
  createSemanticOwnerController,
  type CanvasSemanticOwnerController,
} from './canvas-semantics.js';
import {
  createInPlaceHostController,
  type EditorPlacementOptions, type InPlaceCameraMotionState, type InPlaceHostController,
  type InPlaceHostSnapshot, type InPlaceNavigationResult, type InPlaceOpenResult,
  type InPlaceViewportInsets,
} from './native-inplace-editor.js';
import { CanvasResourceLedger } from './resource-ledger.js';
import { initialQualityEnvelope, type QualityEnvelopeState } from './sdk-image-quality.js';

export type CanvasRuntimeTool = 'select' | 'pan' | 'marquee' | 'connect' | 'pen' | 'eraser' | 'lasso' | (string & {});

export interface CanvasViewportSnapshot {
  readonly camera: CameraPose;
  readonly viewport: Point;
  readonly bounds: Rect;
  readonly version: number;
}

export interface CanvasSelectionSnapshot {
  readonly ids: readonly string[];
  readonly primaryId: string | null;
  readonly count: number;
  readonly hasSelection: boolean;
  readonly selectedMap: Readonly<Record<string, true>>;
  readonly version: number;
}

export interface CanvasHistorySnapshot {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoCount: number;
  readonly redoCount: number;
  readonly documentRevision: number;
  readonly documentGeneration: number;
}

export interface CanvasElementSnapshot {
  readonly id: string;
  readonly record: ElementRecord;
  readonly scene: SceneElement | undefined;
  readonly documentGeneration: number;
  readonly sceneRevision: number;
}

export interface CanvasConnectionSnapshot {
  readonly status: 'idle' | 'connecting' | 'reconnecting';
  readonly sourceElementId: string | null;
  readonly sourcePortId: string | null;
  readonly connectorId: string | null;
  readonly side: ConnectorSide | null;
  readonly anchor: ConnectorAnchor | null;
  readonly candidateElementId: string | null;
  readonly candidatePortId: string | null;
  readonly valid: boolean;
}

export interface CanvasToolSnapshot {
  readonly activeTool: CanvasRuntimeTool;
  readonly engineToolKey: string | null;
}

export interface CanvasBackgroundSnapshot {
  readonly config: CanvasBackgroundConfig | null;
  readonly lod: GridLOD | null;
}

export interface CanvasEditingSnapshot {
  readonly active: boolean;
  readonly mode: 'idle' | 'in-place' | 'screen-fallback';
  readonly elementId: string | null;
  readonly multiline: boolean;
  readonly session: TextEditSession | null;
  readonly hostSnapshot: InPlaceHostSnapshot;
  readonly fallbackReason: string | null;
}

export interface CanvasInspectorSnapshot {
  readonly model: CanvasInspectorModel | null;
}

export type CanvasBuiltinCommand =
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'delete'; readonly ids?: readonly string[] }
  | { readonly kind: 'duplicate'; readonly ids?: readonly string[]; readonly offset?: Point }
  | { readonly kind: 'group'; readonly ids?: readonly string[]; readonly groupId?: string }
  | { readonly kind: 'ungroup'; readonly groupId?: string }
  | { readonly kind: 'lock'; readonly ids?: readonly string[]; readonly locked: boolean }
  | { readonly kind: 'arrange'; readonly operation: SelectionArrangement; readonly ids?: readonly string[] }
  | { readonly kind: 'reorder'; readonly operation: CanvasReorderOperation; readonly ids?: readonly string[] }
  | { readonly kind: 'flip'; readonly axis: CanvasFlipAxis; readonly ids?: readonly string[] }
  | { readonly kind: 'zoom-in'; readonly factor?: number }
  | { readonly kind: 'zoom-out'; readonly factor?: number }
  | { readonly kind: 'fit-all'; readonly padding?: number }
  | { readonly kind: 'fit-selection'; readonly padding?: number }
  | { readonly kind: 'select'; readonly ids: readonly string[] }
  | { readonly kind: 'toggle-select'; readonly id: string }
  | { readonly kind: 'select-all' }
  | { readonly kind: 'clear-selection' }
  | { readonly kind: 'set-tool'; readonly tool: CanvasRuntimeTool }
  | { readonly kind: 'edit-text'; readonly elementId?: string; readonly multiline?: boolean }
  | { readonly kind: 'open-inspector'; readonly elementId?: string }
  | { readonly kind: 'transaction'; readonly label: string; readonly run: (tx: Transaction) => void };

export type CanvasCommandInput = CanvasBuiltinCommand | ExtensionCommandRequest;

export interface CanvasCommandResult {
  readonly ok: boolean;
  readonly deferred?: 'DEFERRED_COMPOSITION';
  readonly commit?: Commit | null;
  readonly receipt?: ExtensionCommandReceipt;
  readonly openResult?: InPlaceOpenResult;
  readonly reason?: string;
}

export interface CanvasRuntimeOptions {
  readonly initialCamera?: CameraPose;
  readonly initialViewport?: Point;
  readonly initialTool?: CanvasRuntimeTool;
  readonly initialBackground?: CanvasBackgroundConfig | null;
  readonly cameraConstraints?: Partial<CameraConstraints>;
  readonly viewportThrottleMs?: number;
  readonly resourceLedger?: CanvasResourceLedger;
  readonly now?: () => number;
  readonly scheduleTimer?: (callback: () => void, ms: number) => unknown;
  readonly cancelTimer?: (handle: unknown) => void;
}

type Listener = () => void;

const DEFAULT_CAMERA: CameraPose = Object.freeze({ x: 0, y: 0, zoom: 1 });
const DEFAULT_VIEWPORT: Point = Object.freeze([1, 1] as const);
const IDLE_CONNECTION: CanvasConnectionSnapshot = Object.freeze({
  status: 'idle',
  sourceElementId: null,
  sourcePortId: null,
  connectorId: null,
  side: null,
  anchor: null,
  candidateElementId: null,
  candidatePortId: null,
  valid: false,
});

/**
 * Single engine-backed runtime coordinating camera, selection, tool, connection preview,
 * text editing, background LOD, quality envelope, and fine-grained per-slice subscriptions.
 * Never duplicates Document or Element storage: CanvasEngine remains the sole authority.
 */
export class CanvasRuntime {
  readonly engine: CanvasEngine;
  readonly resourceLedger: CanvasResourceLedger;
  readonly inPlaceHost: InPlaceHostController;
  readonly semanticOwner: CanvasSemanticOwnerController;

  readonly #now: () => number;
  readonly #scheduleTimer: (callback: () => void, ms: number) => unknown;
  readonly #cancelTimer: (handle: unknown) => void;
  readonly #viewportThrottleMs: number;

  readonly #viewportListeners = new Set<Listener>();
  readonly #selectionListeners = new Set<Listener>();
  readonly #historyListeners = new Set<Listener>();
  readonly #connectionListeners = new Set<Listener>();
  readonly #toolListeners = new Set<Listener>();
  readonly #backgroundListeners = new Set<Listener>();
  readonly #editingListeners = new Set<Listener>();
  readonly #qualityListeners = new Set<Listener>();
  readonly #inspectorListeners = new Set<Listener>();

  readonly #elementSubs = new Map<string, { readonly listeners: Set<Listener>; snapshot: CanvasElementSnapshot | null }>();
  readonly #propertySubs = new Map<string, {
    readonly id: string;
    readonly key: string;
    readonly listeners: Set<Listener>;
    value: JsonValue | undefined;
  }>();
  readonly #connectionsSubs = new Map<string, { readonly listeners: Set<Listener>; ids: readonly string[] }>();

  #camera: CameraPose;
  #cameraConstraints: Partial<CameraConstraints> | undefined;
  #viewport: Point;
  #viewportVersion = 0;
  #viewportSnapshot: CanvasViewportSnapshot;
  #viewportDirtyTimer: unknown = null;
  #lastViewportEmitAt = 0;

  #selectionVersion = 0;
  #selectionSnapshot: CanvasSelectionSnapshot;
  #historySnapshot: CanvasHistorySnapshot;
  #connectionSnapshot: CanvasConnectionSnapshot = IDLE_CONNECTION;
  #toolSnapshot: CanvasToolSnapshot;
  #backgroundSnapshot: CanvasBackgroundSnapshot;
  #qualitySnapshot: QualityEnvelopeState = initialQualityEnvelope;
  #inspectorSnapshot: CanvasInspectorSnapshot = Object.freeze({ model: null });

  #editingSession: TextEditSession | null = null;
  #editingMultiline = false;
  #editingSnapshot: CanvasEditingSnapshot;
  #nextGroupSeq = 0;
  #pendingHistoryOp: 'undo' | 'redo' | null = null;
  #disposed = false;

  readonly #unsubDocument: () => void;
  readonly #unsubScene: () => void;
  readonly #unsubHost: () => void;

  constructor(engine: CanvasEngine, options: CanvasRuntimeOptions = {}) {
    this.engine = engine;
    this.#now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.#scheduleTimer = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#cancelTimer = options.cancelTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.#viewportThrottleMs = Math.max(0, options.viewportThrottleMs ?? 50);
    this.resourceLedger = options.resourceLedger ?? new CanvasResourceLedger(this.#now);
    this.semanticOwner = createSemanticOwnerController();
    this.inPlaceHost = createInPlaceHostController({
      now: this.#now,
      scheduleTimer: this.#scheduleTimer,
      cancelTimer: this.#cancelTimer,
    });

    this.#viewport = options.initialViewport ?? DEFAULT_VIEWPORT;
    this.#cameraConstraints = options.cameraConstraints;
    this.#camera = boundCamera(options.initialCamera ?? DEFAULT_CAMERA, this.#viewport, this.#cameraConstraints);
    this.#viewportSnapshot = Object.freeze({
      camera: this.#camera,
      viewport: this.#viewport,
      bounds: viewportWorldBounds(this.#camera, this.#viewport),
      version: 0,
    });
    this.#selectionSnapshot = buildSelectionSnapshot([], 0);
    this.#historySnapshot = Object.freeze({
      canUndo: engine.canUndo,
      canRedo: engine.canRedo,
      undoCount: engine.canUndo ? 1 : 0,
      redoCount: engine.canRedo ? 1 : 0,
      documentRevision: engine.document.documentRevision,
      documentGeneration: engine.scene.stamp.documentGeneration,
    });
    this.#toolSnapshot = Object.freeze({
      activeTool: options.initialTool ?? 'select',
      engineToolKey: engine.activeTool?.key ?? null,
    });
    const bgConfig = options.initialBackground ?? null;
    this.#backgroundSnapshot = Object.freeze({
      config: bgConfig,
      lod: bgConfig && bgConfig.variant !== 'none' ? gridLevel(null, this.#camera.zoom, this.#now(), bgConfig) : null,
    });
    this.#editingSnapshot = this.#buildEditingSnapshot(this.inPlaceHost.getSnapshot());

    this.#unsubHost = this.inPlaceHost.subscribe((hostSnap) => {
      if (hostSnap.state === 'ACTIVE' && hostSnap.identity) {
        this.semanticOwner.enterInPlaceEditing({
          elementId: hostSnap.identity.elementId,
          elementGeneration: hostSnap.identity.elementGeneration,
          documentGeneration: hostSnap.identity.documentGeneration,
        });
      } else if (hostSnap.state === 'UNMOUNTED' && this.semanticOwner.getSnapshot().owner === 'native-inplace') {
        this.semanticOwner.exitEditing([]);
      }
      this.#editingSnapshot = this.#buildEditingSnapshot(hostSnap);
      this.#notify(this.#editingListeners);
    });

    this.#unsubDocument = engine.subscribeDocument((docSnap) => this.#onDocumentUpdate(docSnap));
    this.#unsubScene = engine.subscribeScene((sceneSnap) => this.#onSceneUpdate(sceneSnap));
  }

  // ---- Snapshot getters (stable references for useSyncExternalStore) ----

  getViewport(): CanvasViewportSnapshot { return this.#viewportSnapshot; }
  getCamera(): CameraPose { return this.#camera; }
  getCameraConstraints(): Partial<CameraConstraints> | undefined { return this.#cameraConstraints; }
  getSelection(): CanvasSelectionSnapshot { return this.#selectionSnapshot; }
  getHistory(): CanvasHistorySnapshot { return this.#historySnapshot; }
  getConnectionState(): CanvasConnectionSnapshot { return this.#connectionSnapshot; }
  getTool(): CanvasToolSnapshot { return this.#toolSnapshot; }
  getBackground(): CanvasBackgroundSnapshot { return this.#backgroundSnapshot; }
  getEditing(): CanvasEditingSnapshot { return this.#editingSnapshot; }
  getQuality(): QualityEnvelopeState { return this.#qualitySnapshot; }
  getInspector(): CanvasInspectorSnapshot { return this.#inspectorSnapshot; }

  getElement(id: string): CanvasElementSnapshot | null {
    const sub = this.#elementSubs.get(id);
    if (sub) return sub.snapshot;
    return this.#readElementSnapshot(id);
  }

  getElementProperty(id: string, key: string): JsonValue | undefined {
    const compositeKey = `${id}\0${key}`;
    const sub = this.#propertySubs.get(compositeKey);
    if (sub) return sub.value;
    return readElementPropertyValue(this.engine.document.elements[id], key);
  }

  getElementConnections(id: string): readonly string[] {
    const sub = this.#connectionsSubs.get(id);
    if (sub) return sub.ids;
    return Object.freeze([...this.engine.getConnections(id)]);
  }

  // ---- Fine-grained per-slice subscriptions ----

  subscribeViewport(listener: Listener): () => void { return this.#addListener(this.#viewportListeners, listener); }
  subscribeSelection(listener: Listener): () => void { return this.#addListener(this.#selectionListeners, listener); }
  subscribeHistory(listener: Listener): () => void { return this.#addListener(this.#historyListeners, listener); }
  subscribeConnectionState(listener: Listener): () => void { return this.#addListener(this.#connectionListeners, listener); }
  subscribeTool(listener: Listener): () => void { return this.#addListener(this.#toolListeners, listener); }
  subscribeBackground(listener: Listener): () => void { return this.#addListener(this.#backgroundListeners, listener); }
  subscribeEditing(listener: Listener): () => void { return this.#addListener(this.#editingListeners, listener); }
  subscribeQuality(listener: Listener): () => void { return this.#addListener(this.#qualityListeners, listener); }
  subscribeInspector(listener: Listener): () => void { return this.#addListener(this.#inspectorListeners, listener); }

  subscribeElement(id: string, listener: Listener): () => void {
    let entry = this.#elementSubs.get(id);
    if (!entry) {
      entry = { listeners: new Set(), snapshot: this.#readElementSnapshot(id) };
      this.#elementSubs.set(id, entry);
    }
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0) this.#elementSubs.delete(id);
    };
  }

  subscribeElementProperty(id: string, key: string, listener: Listener): () => void {
    const compositeKey = `${id}\0${key}`;
    let entry = this.#propertySubs.get(compositeKey);
    if (!entry) {
      entry = { id, key, listeners: new Set(), value: readElementPropertyValue(this.engine.document.elements[id], key) };
      this.#propertySubs.set(compositeKey, entry);
    }
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0) this.#propertySubs.delete(compositeKey);
    };
  }

  subscribeElementConnections(id: string, listener: Listener): () => void {
    let entry = this.#connectionsSubs.get(id);
    if (!entry) {
      entry = { listeners: new Set(), ids: Object.freeze([...this.engine.getConnections(id)]) };
      this.#connectionsSubs.set(id, entry);
    }
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0) this.#connectionsSubs.delete(id);
    };
  }

  // ---- Camera & Viewport actions (throttled summary, composition-safe) ----

  setCameraConstraints(constraints?: Partial<CameraConstraints>): void {
    const prev = this.#cameraConstraints;
    if (prev?.minZoom === constraints?.minZoom && prev?.maxZoom === constraints?.maxZoom) return;
    this.#cameraConstraints = constraints ? Object.freeze({ ...constraints }) : undefined;
    const bounded = boundCamera(this.#camera, this.#viewport, this.#cameraConstraints);
    if (bounded.x !== this.#camera.x || bounded.y !== this.#camera.y || bounded.zoom !== this.#camera.zoom) {
      const zoomChanged = bounded.zoom !== this.#camera.zoom;
      this.#camera = bounded;
      if (zoomChanged) this.#advanceBackgroundLod(bounded.zoom);
      this.#publishViewport(true);
    }
  }

  setViewport(size: Point): void {
    if (size[0] <= 0 || size[1] <= 0) return;
    if (size[0] === this.#viewport[0] && size[1] === this.#viewport[1]) return;
    this.#viewport = Object.freeze([size[0], size[1]] as const);
    this.#camera = boundCamera(this.#camera, this.#viewport, this.#cameraConstraints);
    this.#publishViewport(true);
  }

  setCamera(nextPose: CameraPose, options?: { readonly immediate?: boolean; readonly fromGesture?: boolean }): InPlaceNavigationResult | null {
    if (!options?.fromGesture && this.#editingSnapshot.active) {
      const nav = this.inPlaceHost.requestNavigation('camera-animation');
      if (nav.status === 'DEFERRED_COMPOSITION') return nav;
    }
    const bounded = boundCamera(nextPose, this.#viewport, this.#cameraConstraints);
    if (bounded.x === this.#camera.x && bounded.y === this.#camera.y && bounded.zoom === this.#camera.zoom) return null;
    const zoomChanged = bounded.zoom !== this.#camera.zoom;
    this.#camera = bounded;
    if (zoomChanged) this.#advanceBackgroundLod(bounded.zoom);
    this.#publishViewport(options?.immediate === true);
    return null;
  }

  panBy(dx: number, dy: number): InPlaceNavigationResult | null {
    return this.setCamera(panCamera(this.#camera, [dx, dy]));
  }

  zoomBy(factor: number, focus?: Point): InPlaceNavigationResult | null {
    const anchor: Point = focus ?? [this.#viewport[0] / 2, this.#viewport[1] / 2];
    return this.setCamera(zoomCameraAt(this.#camera, anchor, factor, this.#cameraConstraints), { immediate: true });
  }

  zoomIn(factor = 1.25): InPlaceNavigationResult | null { return this.zoomBy(factor); }
  zoomOut(factor = 0.8): InPlaceNavigationResult | null { return this.zoomBy(factor); }

  fitAll(padding = 36): InPlaceNavigationResult | null {
    const bounds = getSceneBounds(this.engine.scene);
    if (!bounds) return null;
    return this.setCamera(fitCameraToBounds(bounds, this.#viewport, padding, this.#cameraConstraints), { immediate: true });
  }

  fitSelection(padding = 36): InPlaceNavigationResult | null {
    const bounds = selectionBounds(this.engine.scene, this.#selectionSnapshot.ids);
    if (!bounds) return null;
    return this.setCamera(fitCameraToBounds(bounds, this.#viewport, padding, this.#cameraConstraints), { immediate: true });
  }

  navigateToCenter(center: CameraCenter): InPlaceNavigationResult | null {
    return this.setCamera(centerCameraAt(this.#camera, this.#viewport, center), { immediate: true });
  }

  // ---- Selection, Tool, Connection, Background, Quality, Inspector ----

  select(ids: readonly string[]): void {
    const valid = ids.filter((id) => Object.hasOwn(this.engine.document.elements, id));
    if (sameStringArray(valid, this.#selectionSnapshot.ids)) return;
    this.#selectionVersion += 1;
    this.#selectionSnapshot = buildSelectionSnapshot(valid, this.#selectionVersion);
    this.#notify(this.#selectionListeners);
  }

  toggleSelect(id: string): void {
    if (!Object.hasOwn(this.engine.document.elements, id)) return;
    const current = this.#selectionSnapshot.ids;
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    this.select(next);
  }

  clearSelection(): void { this.select([]); }

  selectAll(): void {
    this.select(this.engine.scene.order.filter((id) => {
      const el = this.engine.scene.elements[id];
      return el && el.effectiveOpacity !== 0 && !el.hiddenByCollapse;
    }));
  }

  setTool(tool: CanvasRuntimeTool): void {
    const engineKey = this.engine.hasTool(tool) ? tool : null;
    if (engineKey !== this.engine.activeTool?.key) this.engine.selectTool(engineKey);
    if (this.#toolSnapshot.activeTool === tool && this.#toolSnapshot.engineToolKey === engineKey) return;
    this.#toolSnapshot = Object.freeze({ activeTool: tool, engineToolKey: engineKey });
    this.#notify(this.#toolListeners);
  }

  setConnectionState(next: CanvasConnectionSnapshot): void {
    if (sameConnection(this.#connectionSnapshot, next)) return;
    this.#connectionSnapshot = Object.freeze(next);
    this.#notify(this.#connectionListeners);
  }

  clearConnectionState(): void { this.setConnectionState(IDLE_CONNECTION); }

  setBackground(config: CanvasBackgroundConfig | null): void {
    const lod = config && config.variant !== 'none'
      ? gridLevel(this.#backgroundSnapshot.lod, this.#camera.zoom, this.#now(), config)
      : null;
    this.#backgroundSnapshot = Object.freeze({ config, lod });
    this.#notify(this.#backgroundListeners);
  }

  setQuality(quality: QualityEnvelopeState): void {
    if (this.#qualitySnapshot === quality) return;
    this.#qualitySnapshot = quality;
    this.#notify(this.#qualityListeners);
  }

  openInspector(elementId?: string): CanvasInspectorModel | null {
    const targetId = elementId ?? this.#selectionSnapshot.primaryId;
    const model = targetId ? getCanvasInspector(this.engine, targetId) : null;
    this.#inspectorSnapshot = Object.freeze({ model });
    this.#notify(this.#inspectorListeners);
    return model;
  }

  closeInspector(): void {
    if (!this.#inspectorSnapshot.model) return;
    this.#inspectorSnapshot = Object.freeze({ model: null });
    this.#notify(this.#inspectorListeners);
  }

  applyInspectorChanges(changes: JsonObject): string | undefined {
    const model = this.#inspectorSnapshot.model;
    if (!model) return 'Inspector is not open.';
    try {
      const request = canvasInspectorRequest(model, changes, 'canvas-inspector', Date.now());
      try {
        const receipt = this.engine.dispatchCommand(request);
        if (receipt.status === 'rejected') return receipt.reason;
      } catch {
        // Fallback when host app has not explicitly registered canvasInspectorCommand on the engine.
        const current = this.engine.document.elements[model.elementId];
        if (!current || !isJsonObject(current.props)) return 'Inspector target is unavailable.';
        this.engine.transaction(`Edit ${model.title}`, (tx) => {
          tx.setProps(model.elementId, { ...(current.props as JsonObject), ...changes });
        });
      }
      this.closeInspector();
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  // ---- Text Editing (P0 In-Place + Automatic Screen Fallback + DEFERRED_COMPOSITION) ----

  beginTextEdit(
    elementId: string,
    options?: {
      readonly multiline?: boolean;
      readonly allowMultilineInPlace?: boolean;
      readonly cameraMotion?: InPlaceCameraMotionState;
      readonly insets?: InPlaceViewportInsets;
      readonly placementOptions?: Omit<EditorPlacementOptions, 'insets' | 'insetVersion'>;
    },
  ): InPlaceOpenResult {
    const element = this.engine.scene.elements[elementId];
    const multiline = options?.multiline ?? !!element?.draw.some((draw) => draw.kind === 'text' && !!draw.paragraph);
    const session = this.engine.beginTextEdit(elementId);
    const result = this.inPlaceHost.requestOpen({
      session,
      element,
      scene: this.engine.scene,
      camera: this.#camera,
      viewport: { width: this.#viewport[0], height: this.#viewport[1] },
      insets: options?.insets,
      cameraMotion: options?.cameraMotion,
      multiline,
      allowMultilineInPlace: options?.allowMultilineInPlace,
      placementOptions: options?.placementOptions,
    });
    if (!result.ok) {
      session.cancel();
      return result;
    }
    this.#editingSession = session;
    this.#editingMultiline = multiline;
    this.#editingSnapshot = this.#buildEditingSnapshot(this.inPlaceHost.getSnapshot());
    this.#notify(this.#editingListeners);
    return result;
  }

  commitTextEdit(session?: TextEditSession): Commit | null {
    const target = session ?? this.#editingSession;
    if (!target) return null;
    let commit: Commit | null = null;
    if (target.snapshot.state === 'editing') {
      if (target.snapshot.composing === 'unknown') {
        const snap = target.snapshot;
        target.receive({
          routeEpoch: snap.routeEpoch,
          sequence: snap.sequence + 1,
          text: snap.draft,
          selection: snap.selection,
          composing: 'inactive',
        });
      }
      if (target.snapshot.composing === 'inactive') {
        commit = target.commit();
      }
    }
    if (commit && this.inPlaceHost.getSnapshot().mode === 'in-place') {
      // Keep the opaque cover mounted in RETIRING until platform presentation confirms the committed SceneStamp.
      this.#editingSession = target;
      this.inPlaceHost.requestRetire('committed', this.engine.scene.stamp);
      this.#editingSnapshot = this.#buildEditingSnapshot(this.inPlaceHost.getSnapshot());
      this.#notify(this.#editingListeners);
    } else {
      this.#clearEditingSession('committed');
    }
    return commit;
  }

  confirmInPlacePresentation(stamp: SceneStamp, routeEpoch?: number): boolean {
    const result = this.inPlaceHost.confirmPresentation(stamp, routeEpoch);
    if (result.accepted && this.inPlaceHost.getSnapshot().state === 'UNMOUNTED') {
      this.#editingSession = null;
      this.#editingMultiline = false;
      this.#editingSnapshot = this.#buildEditingSnapshot(this.inPlaceHost.getSnapshot());
      this.#notify(this.#editingListeners);
    }
    return result.accepted;
  }

  cancelTextEdit(session?: TextEditSession): void {
    const target = session ?? this.#editingSession;
    target?.cancel();
    this.#clearEditingSession('cancelled');
  }

  // ---- History & Unified Command Dispatcher ----

  undo(): CanvasCommandResult {
    if (this.#editingSnapshot.active) {
      const nav = this.inPlaceHost.requestNavigation('document-undo');
      if (nav.status === 'DEFERRED_COMPOSITION') return { ok: false, deferred: 'DEFERRED_COMPOSITION' };
    }
    if (!this.engine.canUndo) return { ok: false, commit: null, reason: 'NOTHING_TO_UNDO' };
    this.#pendingHistoryOp = 'undo';
    try {
      const commit = this.engine.undo();
      return { ok: commit !== null, commit };
    } finally {
      this.#pendingHistoryOp = null;
    }
  }

  redo(): CanvasCommandResult {
    if (this.#editingSnapshot.active) {
      const nav = this.inPlaceHost.requestNavigation('document-undo');
      if (nav.status === 'DEFERRED_COMPOSITION') return { ok: false, deferred: 'DEFERRED_COMPOSITION' };
    }
    if (!this.engine.canRedo) return { ok: false, commit: null, reason: 'NOTHING_TO_REDO' };
    this.#pendingHistoryOp = 'redo';
    try {
      const commit = this.engine.redo();
      return { ok: commit !== null, commit };
    } finally {
      this.#pendingHistoryOp = null;
    }
  }

  dispatchCommand(command: CanvasCommandInput): CanvasCommandResult {
    if (!('kind' in command)) {
      const receipt = this.engine.dispatchCommand(command);
      return { ok: receipt.status !== 'rejected', receipt, ...(receipt.status === 'rejected' ? { reason: receipt.reason } : {}) };
    }
    const targetIds = 'ids' in command && command.ids ? command.ids : this.#selectionSnapshot.ids;
    switch (command.kind) {
      case 'undo': return this.undo();
      case 'redo': return this.redo();
      case 'zoom-in': {
        const res = this.zoomIn(command.factor);
        return res?.status === 'DEFERRED_COMPOSITION' ? { ok: false, deferred: 'DEFERRED_COMPOSITION' } : { ok: true };
      }
      case 'zoom-out': {
        const res = this.zoomOut(command.factor);
        return res?.status === 'DEFERRED_COMPOSITION' ? { ok: false, deferred: 'DEFERRED_COMPOSITION' } : { ok: true };
      }
      case 'fit-all': {
        const res = this.fitAll(command.padding);
        return res?.status === 'DEFERRED_COMPOSITION' ? { ok: false, deferred: 'DEFERRED_COMPOSITION' } : { ok: true };
      }
      case 'fit-selection': {
        const res = this.fitSelection(command.padding);
        return res?.status === 'DEFERRED_COMPOSITION' ? { ok: false, deferred: 'DEFERRED_COMPOSITION' } : { ok: true };
      }
      case 'select': this.select(command.ids); return { ok: true };
      case 'toggle-select': this.toggleSelect(command.id); return { ok: true };
      case 'select-all': this.selectAll(); return { ok: true };
      case 'clear-selection': this.clearSelection(); return { ok: true };
      case 'set-tool': this.setTool(command.tool); return { ok: true };
      case 'delete': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        const commit = this.engine.transaction('Delete selection', (tx) => tx.removeMany(targetIds));
        this.clearSelection();
        return { ok: commit !== null, commit };
      }
      case 'duplicate': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        let roots: readonly string[] = [];
        const commit = this.engine.transaction('Duplicate selection', (tx) => {
          roots = tx.duplicate(targetIds, command.offset ?? [24, 24]).roots;
        });
        if (roots.length) this.select(roots);
        return { ok: commit !== null, commit };
      }
      case 'group': {
        if (targetIds.length < 2) return { ok: false, reason: 'INSUFFICIENT_SELECTION' };
        let groupId = command.groupId;
        if (!groupId) {
          do groupId = `group-${++this.#nextGroupSeq}`;
          while (Object.hasOwn(this.engine.document.elements, groupId));
        }
        const commit = this.engine.transaction('Group selection', (tx) => tx.group(groupId, targetIds));
        this.select([groupId]);
        return { ok: commit !== null, commit };
      }
      case 'ungroup': {
        const groupId = command.groupId ?? this.#selectionSnapshot.primaryId;
        if (!groupId) return { ok: false, reason: 'NO_GROUP_SELECTED' };
        let children: readonly string[] = [];
        const commit = this.engine.transaction('Ungroup selection', (tx) => { children = tx.ungroup(groupId); });
        this.select(children);
        return { ok: commit !== null, commit };
      }
      case 'lock': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        const commit = this.engine.transaction(command.locked ? 'Lock selection' : 'Unlock selection', (tx) => {
          tx.setLocked(targetIds, command.locked);
        });
        return { ok: commit !== null, commit };
      }
      case 'arrange': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        const commit = this.engine.arrangeSelection(targetIds, command.operation, this.engine.scene.stamp);
        return { ok: commit !== null, commit };
      }
      case 'reorder': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        const commit = applyCanvasReorder(this.engine, targetIds, command.operation);
        return { ok: commit !== null, commit };
      }
      case 'flip': {
        if (!targetIds.length) return { ok: false, reason: 'EMPTY_SELECTION' };
        const commit = applyCanvasFlip(this.engine, targetIds, command.axis);
        return { ok: commit !== null, commit };
      }
      case 'edit-text': {
        const elementId = command.elementId ?? this.#selectionSnapshot.primaryId;
        if (!elementId) return { ok: false, reason: 'NO_TARGET' };
        const openResult = this.beginTextEdit(elementId, { multiline: command.multiline });
        return { ok: openResult.ok, openResult, ...(!openResult.ok ? { reason: openResult.reason } : {}) };
      }
      case 'open-inspector': {
        const model = this.openInspector(command.elementId);
        return { ok: model !== null, ...(model === null ? { reason: 'INSPECTOR_UNAVAILABLE' } : {}) };
      }
      case 'transaction': {
        const commit = this.engine.transaction(command.label, command.run);
        return { ok: commit !== null, commit };
      }
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#viewportDirtyTimer !== null) {
      this.#cancelTimer(this.#viewportDirtyTimer);
      this.#viewportDirtyTimer = null;
    }
    this.#unsubDocument();
    this.#unsubScene();
    this.#unsubHost();
    this.#editingSession?.cancel();
    this.#editingSession = null;
    this.inPlaceHost.dispose();
    this.#viewportListeners.clear();
    this.#selectionListeners.clear();
    this.#historyListeners.clear();
    this.#connectionListeners.clear();
    this.#toolListeners.clear();
    this.#backgroundListeners.clear();
    this.#editingListeners.clear();
    this.#qualityListeners.clear();
    this.#inspectorListeners.clear();
    this.#elementSubs.clear();
    this.#propertySubs.clear();
    this.#connectionsSubs.clear();
  }

  // ---- Internal synchronization ----

  #addListener(set: Set<Listener>, listener: Listener): () => void {
    set.add(listener);
    return () => { set.delete(listener); };
  }

  #notify(set: Set<Listener>): void {
    for (const listener of [...set]) listener();
  }

  #publishViewport(immediate: boolean): void {
    const commitViewport = () => {
      this.#viewportDirtyTimer = null;
      this.#lastViewportEmitAt = this.#now();
      this.#viewportVersion += 1;
      this.#viewportSnapshot = Object.freeze({
        camera: this.#camera,
        viewport: this.#viewport,
        bounds: viewportWorldBounds(this.#camera, this.#viewport),
        version: this.#viewportVersion,
      });
      this.#notify(this.#viewportListeners);
    };

    const elapsed = this.#now() - this.#lastViewportEmitAt;
    if (immediate || this.#viewportThrottleMs === 0 || elapsed >= this.#viewportThrottleMs) {
      if (this.#viewportDirtyTimer !== null) {
        this.#cancelTimer(this.#viewportDirtyTimer);
        this.#viewportDirtyTimer = null;
      }
      commitViewport();
      return;
    }
    if (this.#viewportDirtyTimer === null) {
      this.#viewportDirtyTimer = this.#scheduleTimer(commitViewport, this.#viewportThrottleMs - elapsed);
    }
  }

  #advanceBackgroundLod(zoom: number): void {
    const config = this.#backgroundSnapshot.config;
    if (!config || config.variant === 'none') return;
    const nextLod = gridLevel(this.#backgroundSnapshot.lod, zoom, this.#now(), config);
    if (nextLod === this.#backgroundSnapshot.lod) return;
    this.#backgroundSnapshot = Object.freeze({ config, lod: nextLod });
    this.#notify(this.#backgroundListeners);
  }

  #clearEditingSession(reason: string): void {
    this.#editingSession = null;
    this.#editingMultiline = false;
    const snap = this.inPlaceHost.getSnapshot();
    if (snap.state !== 'UNMOUNTED') {
      this.inPlaceHost.requestRetire(reason);
      this.inPlaceHost.completeRetire();
    }
    this.#editingSnapshot = this.#buildEditingSnapshot(this.inPlaceHost.getSnapshot());
    this.#notify(this.#editingListeners);
  }

  #buildEditingSnapshot(hostSnapshot: InPlaceHostSnapshot): CanvasEditingSnapshot {
    const active = this.#editingSession !== null && this.#editingSession.snapshot.state === 'editing';
    const retiring = !active && hostSnapshot.state === 'RETIRING' && this.#editingSession !== null;
    return Object.freeze({
      active,
      mode: active || retiring ? (hostSnapshot.mode === 'idle' ? 'screen-fallback' : hostSnapshot.mode) : 'idle',
      elementId: active || retiring ? this.#editingSession!.snapshot.elementId : null,
      multiline: active || retiring ? this.#editingMultiline : false,
      session: active || retiring ? this.#editingSession : null,
      hostSnapshot,
      fallbackReason: hostSnapshot.fallback?.reason ?? null,
    });
  }

  #readElementSnapshot(id: string): CanvasElementSnapshot | null {
    const record = this.engine.document.elements[id];
    if (!record) return null;
    const scene = this.engine.scene.elements[id];
    return Object.freeze({
      id,
      record,
      scene,
      documentGeneration: this.engine.scene.stamp.documentGeneration,
      sceneRevision: this.engine.scene.stamp.sceneRevision,
    });
  }

  #onDocumentUpdate(docSnap: CanvasDocumentSnapshot): void {
    const prev = this.#historySnapshot;
    const canUndo = this.engine.canUndo;
    const canRedo = this.engine.canRedo;
    let undoCount = prev.undoCount;
    let redoCount = prev.redoCount;

    if (docSnap.documentGeneration !== prev.documentGeneration) {
      undoCount = canUndo ? 1 : 0;
      redoCount = canRedo ? 1 : 0;
    } else if (this.#pendingHistoryOp === 'undo') {
      undoCount = canUndo ? Math.max(1, prev.undoCount - 1) : 0;
      redoCount = canRedo ? prev.redoCount + 1 : 0;
    } else if (this.#pendingHistoryOp === 'redo') {
      redoCount = canRedo ? Math.max(1, prev.redoCount - 1) : 0;
      undoCount = canUndo ? prev.undoCount + 1 : 0;
    } else if (docSnap.document.documentRevision !== prev.documentRevision) {
      if (!canRedo && canUndo) {
        undoCount = Math.min(64, prev.undoCount + 1);
        redoCount = 0;
      } else {
        undoCount = canUndo ? Math.max(1, prev.undoCount) : 0;
        redoCount = canRedo ? Math.max(1, prev.redoCount) : 0;
      }
    }

    if (canUndo !== prev.canUndo || canRedo !== prev.canRedo || undoCount !== prev.undoCount || redoCount !== prev.redoCount
      || docSnap.document.documentRevision !== prev.documentRevision || docSnap.documentGeneration !== prev.documentGeneration) {
      this.#historySnapshot = Object.freeze({
        canUndo,
        canRedo,
        undoCount,
        redoCount,
        documentRevision: docSnap.document.documentRevision,
        documentGeneration: docSnap.documentGeneration,
      });
      this.#notify(this.#historyListeners);
    }

    // Prune deleted elements from selection.
    const liveSelected = this.#selectionSnapshot.ids.filter((id) => Object.hasOwn(docSnap.document.elements, id));
    if (!sameStringArray(liveSelected, this.#selectionSnapshot.ids)) {
      this.#selectionVersion += 1;
      this.#selectionSnapshot = buildSelectionSnapshot(liveSelected, this.#selectionVersion);
      this.#notify(this.#selectionListeners);
    }

    // Update fine-grained property subscriptions (only notify when the exact property value changed).
    for (const entry of this.#propertySubs.values()) {
      const nextValue = readElementPropertyValue(docSnap.document.elements[entry.id], entry.key);
      if (!Object.is(nextValue, entry.value)) {
        entry.value = nextValue;
        this.#notify(entry.listeners);
      }
    }
  }

  #onSceneUpdate(sceneSnap: SceneSnapshot): void {
    // Update fine-grained element subscriptions (only notify when that element's record or scene node changed).
    for (const [id, entry] of this.#elementSubs.entries()) {
      const record = this.engine.document.elements[id];
      const sceneEl = sceneSnap.elements[id];
      const prev = entry.snapshot;
      if (!record) {
        if (prev !== null) {
          entry.snapshot = null;
          this.#notify(entry.listeners);
        }
        continue;
      }
      const changed = !prev
        || prev.record !== record
        || !sameSceneElement(prev.scene, sceneEl)
        || prev.documentGeneration !== sceneSnap.stamp.documentGeneration;
      if (changed) {
        entry.snapshot = Object.freeze({
          id,
          record,
          scene: sceneEl,
          documentGeneration: sceneSnap.stamp.documentGeneration,
          sceneRevision: sceneSnap.stamp.sceneRevision,
        });
        this.#notify(entry.listeners);
      }
    }

    // Update fine-grained per-element connections subscriptions.
    for (const [id, entry] of this.#connectionsSubs.entries()) {
      const nextIds = Object.freeze([...this.engine.getConnections(id)]);
      if (!sameStringArray(nextIds, entry.ids)) {
        entry.ids = nextIds;
        this.#notify(entry.listeners);
      }
    }
  }
}

export function createCanvasRuntime(engine: CanvasEngine, options?: CanvasRuntimeOptions): CanvasRuntime {
  return new CanvasRuntime(engine, options);
}
