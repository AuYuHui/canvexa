import { prepareCanvasPaste } from './canvas-fragment.js';
import { compileAppearanceTimeline, type CanvasAppearanceCommit, type PreparedCanvasAppearance } from './appearance-timeline.js';
import { sameEndpoint } from './connector.js';
import { normalizeConnectorRoute, type ConnectorRouteDefinition } from './connector-route.js';
import { PREPARED_DEFINITION_ABI, sameRuntimeHit, type DefinitionInstallReceipt, type PreparedDefinitionUpdate } from './definition-install.js';
import { draftCommands, elementLocks, elementsHiddenByCollapse, finishDocument, isConnector, makeDraft, migrateDocument, readDocument, type Draft } from './document.js';
import { prepareEffectPlugin, type EffectPluginDefinition, type EffectPluginKey, type RegisteredEffectPlugin } from './effect-plugin.js';
import { CanvasExtensions, type CanvasInputRouteDefinition, type CanvasToolDefinition, type CanvasToolGesture, type CanvasToolTap,
  type ExtensionCommandDefinition, type ExtensionCommandReceipt, type ExtensionCommandRequest } from './extensions.js';
import type { ExportScopeOptions } from './export.js';
import { addElement, applyElementPatch, createElementHandle, findElements, groupElements, removeElements,
  ungroupElements, type ElementHandle, type ElementPatch, type ElementPredicate, type ElementQuery, type GroupOptions } from './handle.js';
import { applyHistory, changeSet, History } from './history.js';
import type { CanvasIoJob } from './io-job.js';
import { CanvasIoPlugins, type CanvasExporterPlugin, type CanvasImporterPlugin, type CanvasIoData, type CanvasIoPluginKey,
  type CanvasPluginExportResult, type CanvasPluginExportSnapshot } from './io-plugins.js';
import { prepareLayoutPlugin, type LayoutPluginDefinition, type LayoutPluginKey, type RegisteredLayoutPlugin } from './layout-plugin.js';
import { point } from './math.js';
import { matchesNativeInput, normalizeNativeInputAdapter, type NativeInputAdapterManifest } from './native-input.js';
import { assertPathControlProjection, planPathControlEdit, type PathControlCommand } from './path-edit.js';
import { parseEngineInit, registerEdgeTypes, registerNodeTypes, unuseCanvasPlugin, useCanvasPlugin,
  type CanvasEngineOptions, type CanvasPlugin, type EdgeTypeRegistration, type InstalledPluginRecord,
  type NodeTypeRegistration } from './plugin.js';
import { builtInDefinitions, endpoint, prepareDefinition, prepareRecord, type Definitions } from './registry.js';
import { connectedIds, projectScene } from './scene.js';
import { planSelectionArrangement, SELECTION_ARRANGEMENT_LABELS, type SelectionArrangement } from './selection-arrangement.js';
import { prepareShaderEffect, type CanvasShaderInstaller, type ShaderEffectDefinition } from './shader-effect.js';
import { TextEditSession } from './text-edit.js';
import { captureTransformGuard, formatTransformLabel, resolveCommandGuards, resolveCommandOperation, sameGuard, transformOperationMatrix } from './transform-commit.js';
import type {
  CameraConstraints, CanvasDocument, CanvasDocumentSnapshot, CommandIdentity, Commit, CompositeElementDefinition,
  CreateElementSugarInput, ElementDefinition, ElementMeasurement,
  ConnectCommand, ConnectConstraint, ConnectPort, ConnectReceipt,
  DuplicateResult, JsonValue, Point, ReconnectCommand, ReconnectReceipt,
  ScenePublication, SceneSnapshot, SceneStamp, Transaction, TransactionOptions, TransformCommand, TransformGuard, TransformReceipt,
} from './types.js';
import { CanvasError, check, id, integer, isJsonObject, isObject } from './validation.js';
import { hitAffineRect, hitAffineShape, isScenePointVisible, singleShape } from './view.js';

interface EngineState {
  document: CanvasDocument;
  scene: SceneSnapshot;
  generations: ReadonlyMap<string, number>;
  measurements: ReadonlyMap<string, ElementMeasurement>;
  elementGeneration: number;
}

interface BuildOptions {
  reset?: boolean;
  prune?: boolean;
  keepDocument?: boolean;
  measurements?: ReadonlyMap<string, ElementMeasurement>;
  regenerate?: ReadonlySet<string>;
  connectorRoutes?: ReadonlyMap<string, ConnectorRouteDefinition>;
  layoutPlugins?: ReadonlyMap<string, RegisteredLayoutPlugin>;
  effectPlugins?: ReadonlyMap<string, RegisteredEffectPlugin>;
}

interface DefinitionCandidate {
  readonly handle: PreparedDefinitionUpdate;
  readonly base: EngineState;
  readonly state: EngineState;
  readonly definitions: Map<string, ReturnType<typeof prepareDefinition>>;
  readonly history: History;
  readonly baseUndo: History['undo'];
  readonly baseRedo: History['redo'];
}

interface Origin {
  kind: 'transform' | 'connect' | 'reconnect' | 'extension';
  lastSequence: number;
  pending: Map<number, EngineReceipt>;
}

type EngineReceipt = TransformReceipt | ConnectReceipt | ReconnectReceipt | ExtensionCommandReceipt;
const MAX_ORIGINS = 16;
const MAX_PENDING_RECEIPTS = 64;

export class CanvasEngine {
  #state: EngineState;
  readonly #sceneObservers = new Set<(scene: SceneSnapshot) => void>();
  readonly #documentObservers = new Set<(snapshot: CanvasDocumentSnapshot) => void>();
  readonly #extensions = new CanvasExtensions();
  readonly #ioPlugins = new CanvasIoPlugins();
  #definitions = builtInDefinitions();
  #connectorRoutes = new Map<string, ConnectorRouteDefinition>();
  #layoutPlugins = new Map<string, RegisteredLayoutPlugin>();
  #effectPlugins = new Map<string, RegisteredEffectPlugin>();
  #builtInTypes = new Set(this.#definitions.keys());
  readonly #nativeInputAdapters = new Map<string, NativeInputAdapterManifest>();
  readonly #plugins = new Map<string, InstalledPluginRecord>();
  readonly #cameraConstraints: CameraConstraints;
  #history = new History();
  #origins = new Map<string, Origin>();
  #pendingReceipts = 0;
  #definitionInstallId = 0;
  #definitionCandidate: DefinitionCandidate | undefined;
  #routeEpoch = 0;
  #textEdit: TextEditSession | undefined;
  #busy = false;

  constructor(idOrOptions: string | CanvasEngineOptions = 'canvas') {
    const { documentId, cameraConstraints, options } = parseEngineInit(idOrOptions);
    this.#cameraConstraints = cameraConstraints;
    const stamp: SceneStamp = Object.freeze({
      documentId, documentGeneration: 1, documentRevision: 0, sceneRevision: 0, registryRevision: 1, metricsRevision: 0,
    });
    this.#state = this.#buildState(makeDraft(), stamp, this.#definitions);
    for (const plugin of options?.plugins ?? []) this.use(plugin);
    if (options?.nodeTypes) this.registerNodeTypes(options.nodeTypes);
    if (options?.edgeTypes) this.registerEdgeTypes(options.edgeTypes);
    if (options?.document !== undefined) {
      const parsed = readDocument(typeof options.document === 'string' ? options.document : JSON.stringify(options.document));
      if (options.id !== undefined) check(parsed.id === options.id, 'INVALID_DOCUMENT', 'Document ID does not match engine options.id');
      migrateDocument(parsed.draft, this.#definitions);
      const loadedStamp = Object.freeze({
        ...this.scene.stamp,
        documentId: parsed.id,
        documentRevision: parsed.revision,
        sceneRevision: Math.max(1, this.scene.stamp.sceneRevision),
      });
      this.#state = this.#buildState(parsed.draft, loadedStamp, this.#definitions, { reset: true });
    }
  }

  get document(): CanvasDocument { return this.#state.document; }
  get scene(): SceneSnapshot { return this.#state.scene; }
  get cameraConstraints(): CameraConstraints { return this.#cameraConstraints; }
  get canUndo(): boolean { return this.#history.undo !== undefined; }
  get canRedo(): boolean { return this.#history.redo !== undefined; }
  get activeTool() { return this.#extensions.activeTool; }
  get extensionRevision(): number { return this.#extensions.revision; }
  get historyPinnedAssetIds(): readonly string[] { return Object.freeze([...this.#history.referencedAssetIds()]); }
  getPinnedAssetIds(): readonly string[] {
    return Object.freeze([...new Set([...Object.keys(this.document.assets), ...this.#history.referencedAssetIds()])]);
  }

  use(plugin: CanvasPlugin): this { useCanvasPlugin(this, plugin, this.#plugins); return this; }
  unuse(name: string): void { unuseCanvasPlugin(name, this.#plugins); }
  hasPlugin(name: string): boolean { return this.#plugins.has(name); }
  registerNodeTypes(nodeTypes: Readonly<Record<string, NodeTypeRegistration>>): void { registerNodeTypes(this, nodeTypes); }
  registerEdgeTypes(edgeTypes: Readonly<Record<string, EdgeTypeRegistration>>): void { registerEdgeTypes(this, edgeTypes); }
  get(elementId: string): ElementHandle | null { return Object.hasOwn(this.document.elements, elementId) ? createElementHandle(this, elementId) : null; }
  set(elementId: string, patch: ElementPatch): Commit | null { return applyElementPatch(this, elementId, patch); }
  add(type: string, input?: CreateElementSugarInput): ElementHandle { return addElement(this, type, input); }
  remove(ids: string | readonly string[]): Commit | null { return removeElements(this, ids); }
  find(predicateOrQuery: ElementPredicate | ElementQuery): readonly ElementHandle[] { return findElements(this, predicateOrQuery); }
  group(ids: readonly string[], options?: GroupOptions): ElementHandle { return groupElements(this, ids, options); }
  ungroup(groupId: string): readonly ElementHandle[] { return ungroupElements(this, groupId); }

  registerImporter(plugin: CanvasImporterPlugin): void { this.#exclusive(() => this.#ioPlugins.registerImporter(plugin)); }
  unregisterImporter(key: CanvasIoPluginKey): void { this.#exclusive(() => this.#ioPlugins.unregisterImporter(key)); }
  registerExporter(plugin: CanvasExporterPlugin): void { this.#exclusive(() => this.#ioPlugins.registerExporter(plugin)); }
  unregisterExporter(key: CanvasIoPluginKey): void { this.#exclusive(() => this.#ioPlugins.unregisterExporter(key)); }

  startImport(key: CanvasIoPluginKey, input: CanvasIoData, offset?: Point): CanvasIoJob<DuplicateResult> {
    return this.#ioPlugins.startImport(this, key, input, offset);
  }

  capturePluginExport(key: CanvasIoPluginKey, options: ExportScopeOptions): CanvasPluginExportSnapshot {
    return this.#ioPlugins.captureExport(this, key, options);
  }

  startPluginExport(snapshot: CanvasPluginExportSnapshot): CanvasIoJob<CanvasPluginExportResult> {
    return this.#ioPlugins.startExport(snapshot);
  }

  getConnectorRoute(key: string): ConnectorRouteDefinition | undefined {
    return this.#connectorRoutes.get(key);
  }

  registerConnectorRoute(definition: ConnectorRouteDefinition): void {
    this.#exclusive(() => {
      const checked = normalizeConnectorRoute(definition);
      check(!this.#connectorRoutes.has(checked.key), 'DUPLICATE_CONNECTOR_ROUTE', 'Connector route is already registered');
      this.#installConnectorRoutes(new Map(this.#connectorRoutes).set(checked.key, checked));
    });
  }

  unregisterConnectorRoute(key: string): void {
    this.#exclusive(() => {
      const routes = new Map(this.#connectorRoutes);
      check(routes.delete(key), 'UNKNOWN_CONNECTOR_ROUTE', 'Connector route is not registered');
      this.#installConnectorRoutes(routes);
    });
  }

  #installConnectorRoutes(routes: Map<string, ConnectorRouteDefinition>): void {
    this.#state = this.#projectRegistryChange({ connectorRoutes: routes });
    this.#connectorRoutes = routes;
  }

  registerLayoutPlugin<P extends JsonValue>(definition: LayoutPluginDefinition<P>): void {
    this.#exclusive(() => {
      const plugin = prepareLayoutPlugin(definition);
      check(!this.#layoutPlugins.has(plugin.key), 'DUPLICATE_LAYOUT_PLUGIN', 'Layout plugin is already registered');
      const plugins = new Map(this.#layoutPlugins).set(plugin.key, plugin);
      this.#state = this.#projectRegistryChange({ layoutPlugins: plugins });
      this.#layoutPlugins = plugins;
    });
  }

  unregisterLayoutPlugin(key: LayoutPluginKey): void {
    this.#exclusive(() => {
      const plugins = new Map(this.#layoutPlugins);
      check(plugins.delete(key), 'UNKNOWN_LAYOUT_PLUGIN', 'Layout plugin is not registered');
      this.#state = this.#projectRegistryChange({ layoutPlugins: plugins });
      this.#layoutPlugins = plugins;
    });
  }

  registerEffectPlugin<P extends JsonValue>(definition: EffectPluginDefinition<P>): void {
    this.#exclusive(() => this.#installEffectPlugin(definition.key, () => prepareEffectPlugin(definition)));
  }

  registerShaderEffect<P extends JsonValue>(definition: ShaderEffectDefinition<P>, install: CanvasShaderInstaller): void {
    this.#exclusive(() => this.#installEffectPlugin(definition.key, () => prepareShaderEffect(definition, install)));
  }

  #installEffectPlugin(key: EffectPluginKey, prepare: () => RegisteredEffectPlugin): void {
    check(!this.#effectPlugins.has(key), 'DUPLICATE_EFFECT_PLUGIN', 'Effect plugin is already registered');
    const plugin = prepare();
    const plugins = new Map(this.#effectPlugins).set(plugin.key, plugin);
    this.#state = this.#projectRegistryChange({ effectPlugins: plugins });
    this.#effectPlugins = plugins;
  }

  unregisterEffectPlugin(key: EffectPluginKey): void {
    this.#exclusive(() => {
      const plugins = new Map(this.#effectPlugins);
      check(plugins.delete(key), 'UNKNOWN_EFFECT_PLUGIN', 'Effect plugin is not registered');
      this.#state = this.#projectRegistryChange({ effectPlugins: plugins });
      this.#effectPlugins = plugins;
    });
  }

  #projectRegistryChange(options: Pick<BuildOptions, 'connectorRoutes' | 'layoutPlugins' | 'effectPlugins'>): EngineState {
    const stamp = this.scene.stamp;
    const next = Object.freeze({ ...stamp, registryRevision: stamp.registryRevision + 1, sceneRevision: stamp.sceneRevision + 1 });
    return this.#buildState(makeDraft(this.document), next, this.#definitions, { keepDocument: true, ...options });
  }

  hasTool(key: string): boolean { return this.#extensions.hasTool(key); }

  /** Connector IDs in scene order, including persisted connections waiting for a port definition. */
  getConnections(elementId: string, portId?: string): readonly string[] {
    return connectedIds(this.scene, elementId, portId);
  }

  transaction(label: string, run: (transaction: Transaction) => void, options?: TransactionOptions): Commit | null {
    return this.#exclusive(() => this.#write(label, run, undefined, options));
  }

  /** Prepares stable-geometry appearance keyframes on the author runtime. */
  prepareAppearanceTimeline(elementId: string): PreparedCanvasAppearance | null {
    return this.#compileAppearance(elementId)?.program ?? null;
  }

  /** Commits the last appearance keyframe and its optional world transform as one history entry. */
  commitAppearanceTimeline({ id: elementId, elementGeneration, base, affine }: CanvasAppearanceCommit): Commit | null {
    return this.#exclusive(() => {
      const { stamp } = this.scene;
      check(base && (Object.keys(stamp) as (keyof SceneStamp)[]).every((key) => stamp[key] === base[key]),
        'STALE_APPEARANCE_TIMELINE', 'Appearance timeline targets an earlier Scene');
      const compiled = this.#compileAppearance(elementId);
      check(compiled?.program.elementGeneration === elementGeneration, 'UNAVAILABLE_APPEARANCE_TARGET', 'Appearance target was replaced');
      const { props, effect, program } = compiled;
      const expected = program.frames[program.frames.length - 1].draw;
      return this.#write('Play appearance timeline', (transaction) => {
        transaction.setProps(elementId, props);
        if (effect) transaction.setEffect(elementId, effect);
        if (affine) transaction.transformSelection([elementId], affine.matrix, affine.pivot);
      }, (scene) => {
        const current = scene.elements[elementId];
        check(current && JSON.stringify([current.bounds, current.draw]) === JSON.stringify([program.bounds, expected]),
          'APPEARANCE_PROJECTION_CONFLICT', 'Committed appearance differs from the prepared final keyframe');
      });
    });
  }

  #compileAppearance(elementId: string) {
    const record = this.document.elements[elementId];
    if (!record?.appearanceAnimation) return null;
    const definition = this.#definitions.get(record.type);
    const measurement = this.#state.measurements.get(elementId);
    return compileAppearanceTimeline(record, record.appearanceAnimation, this.scene.elements[elementId], this.scene.stamp,
      (candidate) => prepareRecord(candidate, definition, candidate.props === record.props ? measurement : undefined, this.#effectPlugins));
  }

  commitPathControl(command: PathControlCommand): Commit | null {
    return this.#exclusive(() => {
      const edit = planPathControlEdit(this, command);
      if (!edit) return null;
      const { id } = command;
      const before = this.scene;
      return this.#write('Move path control point', (tx) => tx.setProps(id, edit.nextProps),
        edit.control ? (scene) => assertPathControlProjection(id, before, scene, edit.preview) : undefined);
    });
  }

  /** Arrange independent selection roots in world space as one undoable edit. */
  arrangeSelection(elementIds: readonly string[], operation: SelectionArrangement, expected?: SceneStamp): Commit | null {
    return this.#exclusive(() => {
      const { stamp } = this.scene;
      if (expected) check((Object.keys(stamp) as (keyof SceneStamp)[]).every((key) => stamp[key] === expected[key]),
        'ARRANGEMENT_CONFLICT', 'Scene changed before arranging the selection');
      const changes = planSelectionArrangement(this.scene, elementIds, operation);
      return this.#write(SELECTION_ARRANGEMENT_LABELS[operation], (tx) => {
        for (const { id, delta: [dx, dy] } of changes) {
          if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) tx.transformSelection([id], [1, 0, 0, 1, dx, dy]);
        }
      });
    });
  }

  registerCommand<P extends JsonValue>(definition: ExtensionCommandDefinition<P>): void {
    this.#exclusive(() => this.#extensions.registerCommand(definition));
  }

  registerInputRoute(definition: CanvasInputRouteDefinition): void {
    this.#exclusive(() => {
      check(this.#definitions.has(definition.targetType), 'UNKNOWN_TYPE', 'Input route targets an unregistered element type');
      this.#extensions.registerRoute(definition);
    });
  }

  registerTool(definition: CanvasToolDefinition): void {
    this.#exclusive(() => this.#extensions.registerTool(definition));
  }

  unregisterCommand(key: string): void { this.#exclusive(() => this.#extensions.unregisterCommand(key)); }
  unregisterInputRoute(key: string): void { this.#exclusive(() => this.#extensions.unregisterRoute(key)); }
  unregisterTool(key: string): void { this.#exclusive(() => this.#extensions.unregisterTool(key)); }

  selectTool(key: string | null) {
    return this.#exclusive(() => this.#extensions.selectTool(key));
  }

  dispatchCommand(request: ExtensionCommandRequest): ExtensionCommandReceipt {
    check(isObject(request) && isObject(request.base), 'INVALID_COMMAND', 'Expected an extension command and Scene baseline');
    return this.#dispatchExtension(request, () => [request.key, request.args]);
  }

  dispatchToolTap(request: CanvasToolTap): ExtensionCommandReceipt {
    return this.dispatchToolGesture({ ...request, gesture: 'tap' });
  }

  dispatchToolGesture(request: CanvasToolGesture): ExtensionCommandReceipt {
    check(isObject(request) && isObject(request.base) && isObject(request.tool),
      'INVALID_COMMAND', 'Expected a tool gesture and Scene baseline');
    return this.#dispatchExtension(request, () => {
      const route = this.#extensions.resolveToolRoute(request.tool);
      check(request.gesture === route.gesture, 'GESTURE_ROUTE_MISMATCH', 'Gesture does not match the active tool route');
      id(request.elementId, 'route target ID');
      const element = this.scene.elements[request.elementId];
      const record = this.document.elements[request.elementId];
      const tap = point(request.point, 'tool gesture point');
      check(record?.type === route.targetType && element?.status === 'ready'
        && element.elementGeneration === request.elementGeneration && element.bounds && element.worldBounds
        && isScenePointVisible(this.scene, request.elementId, tap),
      'UNAVAILABLE_TOOL_TARGET', 'Tool target is outside the active route');
      const shape = singleShape(element.draw);
      check(shape ? hitAffineShape(shape, element.worldBounds, element.worldMatrix, ...tap)
        : hitAffineRect(element.bounds, element.worldBounds, element.worldMatrix, ...tap),
      'UNAVAILABLE_TOOL_TARGET', 'Tool target is outside the active route');
      return [route.commandKey, { elementId: request.elementId, elementGeneration: request.elementGeneration, point: tap }];
    });
  }

  #dispatchExtension(
    { originId, sequence, base, extensionRevision }: Pick<ExtensionCommandRequest, 'originId' | 'sequence' | 'base' | 'extensionRevision'>,
    resolve: () => readonly [key: string, args: JsonValue],
  ): ExtensionCommandReceipt {
    const receipt = this.#receiveCommand('extension', originId, sequence, base, (identityFields) => {
      const { stamp } = this.scene;
      check(base.sceneRevision === stamp.sceneRevision && base.documentRevision === stamp.documentRevision
        && base.registryRevision === stamp.registryRevision && base.metricsRevision === stamp.metricsRevision,
      'STALE_EXTENSION_SCENE', 'Extension request targets an earlier Scene');
      const [key, args] = resolve();
      check(extensionRevision === this.extensionRevision, 'STALE_EXTENSION_REGISTRY', 'Extension request targets an earlier registry');
      id(key, 'extension command key');
      const command = this.#extensions.command(key);
      const context = Object.freeze({ document: this.document, scene: this.scene });
      const commit = this.#write(command.label, (transaction) => command.run(transaction, args, context));
      return Object.freeze({ ...identityFields, kind: 'extension', status: 'accepted', stamp: this.scene.stamp, commit });
    });
    check('kind' in receipt && receipt.kind === 'extension', 'INVALID_COMMAND', 'Origin belongs to another command type');
    return receipt;
  }

  undo(): Commit | null {
    return this.#exclusive(() => this.#undoOrRedo('undo'));
  }

  redo(): Commit | null {
    return this.#exclusive(() => this.#undoOrRedo('redo'));
  }

  save(): string { return JSON.stringify(this.document); }

  captureDocument(): CanvasDocumentSnapshot {
    return Object.freeze({ document: this.document, documentGeneration: this.scene.stamp.documentGeneration });
  }

  /** Observe committed author documents, including replacement and definition migrations. */
  subscribeDocument(observer: (snapshot: CanvasDocumentSnapshot) => void): () => void {
    this.#documentObservers.add(observer);
    return () => { this.#documentObservers.delete(observer); };
  }

  /** Observe published projections, including registry and measurement changes. */
  subscribeScene(observer: (scene: SceneSnapshot) => void): () => void {
    this.#sceneObservers.add(observer);
    return () => { this.#sceneObservers.delete(observer); };
  }

  replaceDocument(serialized: string): SceneSnapshot {
    return this.#exclusive(() => {
      const { id: documentId, revision, draft } = readDocument(serialized);
      migrateDocument(draft, this.#definitions);
      const current = this.scene.stamp;
      const stamp = Object.freeze({
        ...current, documentId, documentGeneration: current.documentGeneration + 1,
        documentRevision: revision, sceneRevision: 1,
      });
      this.#state = this.#buildState(draft, stamp, this.#definitions, { reset: true });
      this.#history = new History();
      this.#origins.clear();
      this.#pendingReceipts = 0;
      this.#extensions.selectTool(null);
      return this.scene;
    });
  }

  /** Paste a resolved fragment into the active document as one undoable transaction. */
  pasteDocument(serialized: string, roots: readonly string[], offset: Point = [24, 24], expected = this.captureDocument()): DuplicateResult {
    return this.#exclusive(() => {
      check(this.document === expected.document && this.scene.stamp.documentGeneration === expected.documentGeneration,
        'CLIPBOARD_CONFLICT', 'Document changed before paste');
      const { id, revision, draft } = readDocument(serialized);
      migrateDocument(draft, this.#definitions);
      const prepared = prepareCanvasPaste(this.document, finishDocument(id, revision, draft), roots, offset);
      this.#recordDraft('Paste selection', prepared.draft, false);
      return prepared.result;
    });
  }

  register<P extends JsonValue>(definition: ElementDefinition<P> | CompositeElementDefinition<P>): void {
    this.#exclusive(() => {
      id(definition.type, 'element type');
      check(!this.#definitions.has(definition.type), 'DUPLICATE_TYPE', 'Element type already registered');
      const next = new Map(this.#definitions);
      next.set(definition.type, this.#bindDefinition(definition));
      this.#updateDefinitions(next);
    });
  }

  registerNativeInputAdapter(manifest: NativeInputAdapterManifest): NativeInputAdapterManifest {
    return this.#exclusive(() => {
      const checked = normalizeNativeInputAdapter(manifest);
      check(!this.#nativeInputAdapters.has(checked.adapterKey), 'DUPLICATE_NATIVE_ADAPTER', 'Native adapter key is already registered');
      check(![...this.#nativeInputAdapters.values()].some(({ componentKey }) => componentKey === checked.componentKey),
        'DUPLICATE_NATIVE_COMPONENT', 'Native component key is already registered');
      this.#nativeInputAdapters.set(checked.adapterKey, checked);
      return checked;
    });
  }

  unregisterNativeInputAdapter(adapterKey: string): void {
    this.#exclusive(() => {
      check(!this.#definitionCandidate && ![...this.#definitions.values()].some(({ nativeInput }) => nativeInput?.inputAdapterKey === adapterKey),
        'NATIVE_ADAPTER_IN_USE', 'Native adapter is referenced by an installed or pending definition');
      check(this.#nativeInputAdapters.delete(adapterKey), 'UNKNOWN_NATIVE_ADAPTER', 'Native adapter is not registered');
    });
  }

  getNativeInputAdapter(adapterKey: string): NativeInputAdapterManifest | undefined {
    return this.#nativeInputAdapters.get(adapterKey);
  }

  #bindDefinition<P extends JsonValue>(definition: ElementDefinition<P> | CompositeElementDefinition<P>, installRuntime = false) {
    const bound = prepareDefinition(definition, installRuntime);
    const native = bound.nativeInput;
    check(!native || matchesNativeInput(native, this.#nativeInputAdapters.get(native.inputAdapterKey)),
      'UNSUPPORTED_NATIVE_REGION', 'Native component, adapter or region is unavailable');
    return bound;
  }

  unregister(type: string): void {
    this.#exclusive(() => {
      check(!this.#builtInTypes.has(type), 'BUILTIN_TYPE', 'Built-in types are always installed');
      check(this.#definitions.has(type), 'UNKNOWN_TYPE', 'Unregistered element type ' + type);
      const next = new Map(this.#definitions);
      next.delete(type);
      this.#updateDefinitions(next);
    });
  }

  stageDefinitionUpdate<P extends JsonValue>(
    definition: ElementDefinition<P> | CompositeElementDefinition<P>, definitionHash: string,
  ): PreparedDefinitionUpdate {
    return this.#exclusive(() => {
      check(!this.#definitionCandidate, 'DEFINITION_INSTALL_BUSY', 'A definition update is already staged');
      const { type, version } = definition;
      const previous = this.#definitions.get(type);
      check(previous && !this.#builtInTypes.has(type), 'DEFINITION_UPDATE_UNAVAILABLE', 'Expected a registered external type');
      check(version >= previous.version, 'DEFINITION_VERSION', 'Definition schema cannot move backwards');
      check(typeof definitionHash === 'string' && /^[a-f0-9]{64}$/.test(definitionHash),
        'INVALID_DEFINITION_HASH', 'Expected the lowercase SHA-256 of the definition artifact');
      const next = this.#bindDefinition(definition, true);
      const definitions = new Map(this.#definitions);
      definitions.set(type, next);
      const base = this.#state;
      const draft = makeDraft(base.document);
      const migrated = new Map<CanvasDocument['elements'][string], CanvasDocument['elements'][string]>();
      const migrate = (record: CanvasDocument['elements'][string]) => {
        if (version === previous.version || record.type !== type || record.version >= version) return record;
        const known = migrated.get(record);
        if (known) return known;
        check(next.migrate, 'MIGRATION_REQUIRED', 'Definition update requires a migration for ' + type);
        const changed = Object.freeze({ ...record, version, props: next.migrate(record.props, record.version) });
        migrated.set(record, changed);
        return changed;
      };
      let documentChanged = false;
      for (const [id, record] of Object.entries(draft.elements)) {
        const changed = migrate(record);
        draft.elements[id] = changed;
        documentChanged ||= changed !== record;
      }
      const history = version > previous.version ? this.#history.rebaseElements(migrate) : this.#history;
      const regenerate = new Set<string>();
      for (const id of base.scene.order) {
        const element = base.scene.elements[id];
        if (draft.elements[id].type === type || (element.parentId !== null && regenerate.has(element.parentId))) regenerate.add(id);
      }
      for (const id of [...regenerate]) {
        for (const connectorId of connectedIds(base.scene, id)) regenerate.add(connectorId);
      }
      const stamp: SceneStamp = Object.freeze({ ...base.scene.stamp, registryRevision: base.scene.stamp.registryRevision + 1,
        sceneRevision: base.scene.stamp.sceneRevision + 1, documentRevision: base.scene.stamp.documentRevision + (documentChanged ? 1 : 0) });
      const state = this.#buildState(draft, stamp, definitions, { keepDocument: !documentChanged, regenerate });
      const manifest = Object.freeze({ installId: ++this.#definitionInstallId, type, schemaVersion: version,
        definitionHash, abiVersion: PREPARED_DEFINITION_ABI, registryRevision: stamp.registryRevision,
        ...(next.runtimeHit ? { runtimeHit: next.runtimeHit } : {}) });
      const handle: PreparedDefinitionUpdate = Object.freeze({
        manifest, base: base.scene.stamp, document: state.document, scene: state.scene,
        getConnections: (elementId: string, portId?: string) => connectedIds(state.scene, elementId, portId),
        captureTransform: (elementId: string) => captureTransformGuard(state.document, state.scene, elementId),
      });
      this.#definitionCandidate = { handle, base, state, definitions, history, baseUndo: this.#history.undo, baseRedo: this.#history.redo };
      return handle;
    });
  }

  activateDefinitionUpdate(handle: PreparedDefinitionUpdate, receipt: DefinitionInstallReceipt): SceneSnapshot {
    return this.#exclusive(() => {
      const candidate = this.#definitionCandidate;
      check(candidate?.handle === handle, 'DEFINITION_INSTALL_STALE', 'Definition candidate is unavailable');
      this.#definitionCandidate = undefined;
      check(candidate.base === this.#state && candidate.baseUndo === this.#history.undo && candidate.baseRedo === this.#history.redo,
        'DEFINITION_INSTALL_STALE', 'Document, history or Scene changed during installation');
      const { manifest } = handle;
      check(receipt?.runtime === 'ui' && receipt.installId === manifest.installId && receipt.type === manifest.type
        && receipt.schemaVersion === manifest.schemaVersion && receipt.definitionHash === manifest.definitionHash
        && receipt.abiVersion === manifest.abiVersion && receipt.registryRevision === manifest.registryRevision
        && sameRuntimeHit(manifest.runtimeHit, receipt.runtimeHit),
      'DEFINITION_INSTALL_REJECTED', 'UI did not acknowledge the prepared definition and ABI');
      this.#definitions = candidate.definitions;
      this.#history = candidate.history;
      this.#state = candidate.state;
      this.#textEdit?.suspend();
      return this.scene;
    });
  }

  discardDefinitionUpdate(handle: PreparedDefinitionUpdate): boolean {
    return this.#exclusive(() => {
      if (this.#definitionCandidate?.handle !== handle) return false;
      this.#definitionCandidate = undefined;
      return true;
    });
  }

  applyMeasurements(base: SceneStamp, updates: Readonly<Record<string, ElementMeasurement>>): boolean {
    return this.#exclusive(() => {
      const stamp = this.scene.stamp;
      if (base.documentId !== stamp.documentId || base.documentGeneration !== stamp.documentGeneration
        || base.sceneRevision !== stamp.sceneRevision) return false;
      const next = new Map(this.#state.measurements);
      let changed = false;
      for (const [id, size] of Object.entries(updates)) {
        check(this.scene.elements[id]?.status === 'ready' && !isConnector(this.document.elements[id]),
          'UNAVAILABLE_TARGET', 'Measurement target is unavailable');
        const [width, height] = point(size, 'measured size');
        check(width >= 0 && height >= 0, 'INVALID_GEOMETRY', 'Measured size must be nonnegative');
        const previous = next.get(id);
        if (previous?.[0] === width && previous[1] === height) continue;
        next.set(id, Object.freeze([width, height]));
        changed = true;
      }
      if (changed) {
        this.#state = this.#buildState(makeDraft(this.document), Object.freeze({
          ...stamp, sceneRevision: stamp.sceneRevision + 1, metricsRevision: stamp.metricsRevision + 1,
        }), this.#definitions, { measurements: next, keepDocument: true });
      }
      return true;
    });
  }

  beginTextEdit(elementId: string): TextEditSession {
    return this.#exclusive(() => {
      const state = this.#textEdit?.snapshot.state;
      check(state !== 'editing' && state !== 'committing', 'ENGINE_BUSY', 'A text edit is already active');
      const element = this.document.elements[elementId];
      const prepared = this.scene.elements[elementId];
      check(!prepared?.locked && !prepared?.hasLockedDescendant, 'ELEMENT_LOCKED', 'Element cannot edit text while its subtree is locked');
      const definition = element && this.#definitions.get(element.type);
      const property = definition?.textProperty;
      check(prepared?.status === 'ready' && !prepared.hiddenByCollapse && property && isJsonObject(element.props)
        && typeof element.props[property] === 'string', 'UNAVAILABLE_TARGET', 'Element has no editable text property');
      const spanKey = definition.textSpansProperty;
      const session = new TextEditSession(this, {
        elementId, elementGeneration: prepared.elementGeneration, documentGeneration: this.scene.stamp.documentGeneration,
        registryRevision: this.scene.stamp.registryRevision, routeEpoch: ++this.#routeEpoch,
      }, property, element.props[property], spanKey ? { key: spanKey, authored: element.props[spanKey] } : undefined);
      this.#textEdit = session;
      return session;
    });
  }

  captureTransform(id: string): TransformGuard {
    return captureTransformGuard(this.document, this.scene, id);
  }

  captureTransforms(ids: readonly string[]): readonly TransformGuard[] {
    check(Array.isArray(ids) && ids.length > 0, 'INVALID_GUARD', 'Expected at least one target ID');
    const seen = new Set<string>();
    return Object.freeze(ids.map((targetId) => {
      check(!seen.has(targetId), 'INVALID_GUARD', 'Duplicate target ID in captureTransforms');
      seen.add(targetId);
      return captureTransformGuard(this.document, this.scene, targetId);
    }));
  }

  commitTransform(command: TransformCommand): TransformReceipt {
    check(isObject(command) && isObject(command.guard), 'INVALID_GUARD', 'Expected a transform command and guard');
    const { originId, sequence, guard } = command;
    const receipt = this.#receiveCommand('transform', originId, sequence, guard, (identityFields) => {
      const guards = resolveCommandGuards(command);
      const operation = resolveCommandOperation(command);
      let rebased = false;
      const targetIds: string[] = [];
      for (const entry of guards) {
        const targetId = entry.chain[0].id;
        const current = this.captureTransform(targetId);
        check(sameGuard(current, entry) && entry.documentRevision <= current.documentRevision,
          'TRANSFORM_CONFLICT', 'Target transform, ancestry or definition has changed');
        if (entry.documentRevision !== current.documentRevision) rebased = true;
        targetIds.push(targetId);
      }
      const worldMatrixDelta = transformOperationMatrix(operation);
      const label = formatTransformLabel(targetIds, operation);
      this.#write(label, (tx) => tx.transformSelection(targetIds, worldMatrixDelta));
      const updatedTargets = Object.freeze(targetIds.map((targetId) => this.captureTransform(targetId)));
      return Object.freeze({
        ...identityFields, status: rebased ? 'rebased' : 'accepted',
        stamp: this.scene.stamp, target: updatedTargets[0],
        ...(command.guards !== undefined || updatedTargets.length > 1 ? { targets: updatedTargets } : {}),
      });
    });
    check(!('kind' in receipt), 'INVALID_COMMAND', 'Origin belongs to another command type');
    return receipt;
  }

  #connectEndpoint(port: ConnectPort): ConnectPort['endpoint'] {
    check(isObject(port), 'INVALID_CONNECTION', 'Expected a port target');
    const next = endpoint(port.endpoint);
    check('elementId' in next, 'INVALID_CONNECTION', 'Expected a bound port');
    const element = this.scene.elements[next.elementId];
    check(!element?.locked, 'ELEMENT_LOCKED', 'Port owner is locked');
    check(element?.status === 'ready' && !element.hiddenByCollapse && element.elementGeneration === port.elementGeneration
      && element.ports.some(({ id, position }) => id === next.portId && isScenePointVisible(this.scene, element.id, position)),
    'UNAVAILABLE_TARGET', 'The endpoint port is unavailable');
    return next;
  }

  commitConnect(command: ConnectCommand, accepts?: ConnectConstraint): ConnectReceipt {
    check(isObject(command) && isObject(command.base), 'INVALID_GUARD', 'Expected a connection command and scene stamp');
    const { originId, sequence, base, connectorId } = command;
    const receipt = this.#receiveCommand('connect', originId, sequence, base, (identityFields) => {
      const current = this.scene.stamp;
      check(base.sceneRevision === current.sceneRevision && base.documentRevision === current.documentRevision
        && base.registryRevision === current.registryRevision && base.metricsRevision === current.metricsRevision,
      'CONNECTION_CONFLICT', 'The connection scene has changed');
      id(connectorId, 'connector ID');
      const source = this.#connectEndpoint(command.source);
      const target = this.#connectEndpoint(command.target);
      if (accepts) {
        let accepted;
        try {
          accepted = accepts(source, target, this.document);
        } catch {
          throw new CanvasError('CONNECTION_CONSTRAINT_FAILED', 'The connection constraint could not be evaluated');
        }
        check(accepted === true, 'CONNECTION_REJECTED', 'The connection violates a business constraint');
      }
      this.#write('Connect ' + connectorId, (tx) => tx.connect(connectorId, source, target), (scene) => {
        check(scene.elements[connectorId]?.status === 'ready', 'UNAVAILABLE_TARGET', 'The new connector is not ready');
      });
      return Object.freeze({
        ...identityFields, kind: 'connect', status: 'accepted', stamp: this.scene.stamp,
        connectorId, elementGeneration: this.scene.elements[connectorId].elementGeneration, source, target,
      });
    });
    check('kind' in receipt && receipt.kind === 'connect', 'INVALID_COMMAND', 'Origin belongs to another command type');
    return receipt;
  }

  commitReconnect(command: ReconnectCommand): ReconnectReceipt {
    check(isObject(command) && isObject(command.base), 'INVALID_GUARD', 'Expected a connection command and scene stamp');
    const { originId, sequence, base, connectorId, elementGeneration, side } = command;
    const receipt = this.#receiveCommand('reconnect', originId, sequence, base, (identityFields) => {
      check(base.sceneRevision === this.scene.stamp.sceneRevision, 'CONNECTION_CONFLICT', 'The connection scene has changed');
      const connector = this.scene.elements[connectorId];
      check(!connector?.locked, 'ELEMENT_LOCKED', 'Connector is locked');
      check(connector?.connection && connector.status === 'ready' && !connector.hiddenByCollapse && connector.elementGeneration === elementGeneration,
        'UNAVAILABLE_TARGET', 'Connector is unavailable');
      check(side === 'source' || side === 'target', 'INVALID_CONNECTION', 'Invalid connector endpoint side');
      const next = endpoint(command.next);
      if ('elementId' in next) {
        const element = this.scene.elements[next.elementId];
        check(element?.status === 'ready' && !element.connection && element.ports.some(({ id, position }) =>
          id === next.portId && isScenePointVisible(this.scene, element.id, position)),
          'UNAVAILABLE_TARGET', 'The endpoint port is unavailable');
      }
      this.#write('Reconnect ' + connectorId, (tx) => tx.reconnect(connectorId, side, next));
      return Object.freeze({
        ...identityFields, kind: 'reconnect', status: 'accepted', stamp: this.scene.stamp,
        connectorId, elementGeneration, side, endpoint: next,
      });
    });
    check('kind' in receipt && receipt.kind === 'reconnect', 'INVALID_COMMAND', 'Origin belongs to another command type');
    return receipt;
  }

  acknowledgeTransform(identity: CommandIdentity): boolean { return this.#acknowledge('transform', identity); }

  acknowledgeConnect(identity: CommandIdentity): boolean { return this.#acknowledge('connect', identity); }

  acknowledgeReconnect(identity: CommandIdentity): boolean { return this.#acknowledge('reconnect', identity); }

  acknowledgeExtensionCommand(identity: CommandIdentity): boolean { return this.#acknowledge('extension', identity); }

  #acknowledge(kind: Origin['kind'], { originId, sequence, documentGeneration }: CommandIdentity): boolean {
    return this.#exclusive(() => {
      const origin = this.#origins.get(originId);
      if (documentGeneration !== this.scene.stamp.documentGeneration
        || origin?.kind !== kind || !origin.pending.delete(sequence)) return false;
      this.#pendingReceipts -= 1;
      return true;
    });
  }

  getPublication(): ScenePublication {
    const coverage: ScenePublication['coverage'][number][] = [];
    const connectCoverage: NonNullable<ScenePublication['connectCoverage']>[number][] = [];
    const reconnectCoverage: NonNullable<ScenePublication['reconnectCoverage']>[number][] = [];
    for (const origin of this.#origins.values()) {
      for (const receipt of origin.pending.values()) {
        if (receipt.status === 'rejected') continue;
        if ('kind' in receipt) {
          if (receipt.kind === 'extension') continue;
          const connector = this.scene.elements[receipt.connectorId];
          const connection = connector?.status === 'ready' && connector.elementGeneration === receipt.elementGeneration
            ? connector.connection : undefined;
          if (receipt.kind === 'connect') {
            const incorporated = connection && sameEndpoint(connection.source, receipt.source) && sameEndpoint(connection.target, receipt.target);
            connectCoverage.push(Object.freeze({ receipt, disposition: incorporated ? 'incorporated' : 'superseded' }));
          } else {
            const incorporated = connection && sameEndpoint(connection[receipt.side], receipt.endpoint);
            reconnectCoverage.push(Object.freeze({ receipt, disposition: incorporated ? 'incorporated' : 'superseded' }));
          }
          continue;
        }
        const targets = receipt.targets ?? [receipt.target];
        const incorporated = targets.every((expected) => {
          const { id: key, elementGeneration } = expected.chain[0];
          const current = this.scene.elements[key];
          return current?.status === 'ready' && !current.locked && !current.hasLockedDescendant && !current.hiddenByCollapse
            && current.elementGeneration === elementGeneration
            && sameGuard(this.captureTransform(key), expected);
        });
        coverage.push(Object.freeze({ receipt, disposition: incorporated ? 'incorporated' : 'superseded' }));
      }
    }
    return Object.freeze({
      scene: this.scene, coverage: Object.freeze(coverage),
      ...(connectCoverage.length ? { connectCoverage: Object.freeze(connectCoverage) } : {}),
      ...(reconnectCoverage.length ? { reconnectCoverage: Object.freeze(reconnectCoverage) } : {}),
    });
  }

  #receiveCommand(
    kind: Origin['kind'], originId: string, sequence: number, base: Pick<SceneStamp, 'documentId' | 'documentGeneration'>,
    run: (identity: CommandIdentity & { readonly commandId: string }) => EngineReceipt,
  ): EngineReceipt {
    return this.#exclusive(() => {
      id(originId, 'origin ID');
      integer(sequence, 1, 'command sequence');
      const { documentId, documentGeneration } = this.scene.stamp;
      check(base.documentId === documentId && base.documentGeneration === documentGeneration,
        'STALE_DOCUMENT', 'Command targets another document generation');
      const origin: Origin = this.#origins.get(originId) ?? { kind, lastSequence: 0, pending: new Map() };
      check(origin.kind === kind, 'INVALID_COMMAND', 'Origin belongs to another command type');
      const cached = origin.pending.get(sequence);
      if (cached) return cached;
      check(sequence > origin.lastSequence, 'STALE_SEQUENCE', 'Sequence was already acknowledged');
      check(sequence === origin.lastSequence + 1, 'SEQUENCE_GAP', 'Earlier sequence is missing');
      check(this.#pendingReceipts < MAX_PENDING_RECEIPTS
        && (this.#origins.has(originId) || this.#origins.size < MAX_ORIGINS), 'ENGINE_BUSY', 'Command ledger is at capacity');
      const identity = { originId, sequence, documentGeneration, commandId: originId + ':' + sequence };
      let receipt: EngineReceipt;
      try {
        receipt = run(identity);
      } catch (error) {
        if (!(error instanceof CanvasError)) throw error;
        const rejected = { ...identity, status: 'rejected' as const, reason: error.code };
        receipt = Object.freeze(kind === 'transform' ? rejected : { ...rejected, kind });
      }
      origin.pending.set(sequence, receipt);
      origin.lastSequence = sequence;
      this.#origins.set(originId, origin);
      this.#pendingReceipts += 1;
      return receipt;
    });
  }

  #exclusive<T>(run: () => T): T {
    check(!this.#busy, 'ENGINE_BUSY', 'Engine writes cannot be nested');
    const before = this.document;
    const sceneBefore = this.scene;
    this.#busy = true;
    try {
      return run();
    } finally {
      if (before !== this.document && this.#documentObservers.size) {
        const snapshot = this.captureDocument();
        for (const observer of [...this.#documentObservers]) {
          if (!this.#documentObservers.has(observer)) continue;
          try { observer(snapshot); } catch { /* Observer failures do not affect committed author data. */ }
        }
      }
      if (sceneBefore !== this.scene && this.#sceneObservers.size) {
        const scene = this.scene;
        for (const observer of [...this.#sceneObservers]) {
          if (!this.#sceneObservers.has(observer)) continue;
          try { observer(scene); } catch { /* Observer failures do not affect committed author data. */ }
        }
      }
      this.#busy = false;
    }
  }

  #write(label: string, run: (transaction: Transaction) => void, validateScene?: (scene: SceneSnapshot) => void, options?: TransactionOptions): Commit | null {
    check(typeof label === 'string' && label.length > 0 && label.length <= 256, 'INVALID_LABEL', 'Invalid transaction label');
    const draft = makeDraft(this.document);
    draftCommands(draft, { definitions: this.#definitions, layoutPlugins: this.#layoutPlugins, effectPlugins: this.#effectPlugins }, (record) => {
      const previous = this.document.elements[record.id];
      if (!draft.removed.has(record.id) && previous?.props === record.props && previous.version === record.version) {
        return this.#state.measurements.get(record.id);
      }
      return undefined;
    }, run);
    return this.#recordDraft(label, draft, true, validateScene, options);
  }

  #recordDraft(label: string, draft: Draft, prune: boolean, validateScene?: (scene: SceneSnapshot) => void, options?: TransactionOptions): Commit | null {
    const result = this.#commit(label, draft, prune, validateScene);
    if (!result) return null;
    this.#history.record(result.entry, options);
    void this.#textEdit?.snapshot;
    return result.commit;
  }

  #traverseHistory(direction: 'undo' | 'redo'): Commit | null {
    const entry = this.#history[direction];
    if (!entry) return null;
    const draft = makeDraft(this.document);
    applyHistory(draft, entry, direction === 'undo' ? 'before' : 'after');
    const result = this.#commit((direction === 'undo' ? 'Undo ' : 'Redo ') + entry.label, draft, false);
    this.#history.move(direction);
    return result?.commit ?? null;
  }

  #undoOrRedo(direction: 'undo' | 'redo'): Commit | null {
    const result = this.#traverseHistory(direction);
    if (result) this.#textEdit?.suspend();
    return result;
  }

  #commit(label: string, draft: Draft, prune: boolean, validateScene?: (scene: SceneSnapshot) => void) {
    const initial = changeSet(label, this.document, draft);
    if (!initial.elements.length && !initial.assets.length) return null;
    const previous = this.#state;
    const oldStamp = previous.scene.stamp;
    const stamp = Object.freeze({
      ...oldStamp, documentRevision: oldStamp.documentRevision + 1, sceneRevision: oldStamp.sceneRevision + 1,
    });
    const next = this.#buildState(draft, stamp, this.#definitions, {
      prune, measurements: initial.assets.length ? new Map() : undefined,
    });
    validateScene?.(next.scene);
    const entry = changeSet(label, previous.document, draft);
    if (!entry.elements.length && !entry.assets.length) return null;
    const revoked: Commit['revoked'][number][] = [];
    for (const [id, elementGeneration] of previous.generations) {
      if (elementGeneration !== next.generations.get(id)) revoked.push(Object.freeze({ id, elementGeneration }));
    }
    const commit: Commit = Object.freeze({
      label, stamp: next.scene.stamp, changed: Object.freeze(entry.elements.map(({ id }) => id)),
      assetsChanged: Object.freeze(entry.assets.map(({ id }) => id)), revoked: Object.freeze(revoked),
    });
    this.#state = next;
    return { commit, entry };
  }

  #updateDefinitions(definitions: Map<string, ReturnType<typeof prepareDefinition>>) {
    const old = this.scene.stamp;
    const stamp = Object.freeze({ ...old, registryRevision: old.registryRevision + 1, sceneRevision: old.sceneRevision + 1 });
    this.#state = this.#buildState(makeDraft(this.document), stamp, definitions, { measurements: new Map(), keepDocument: true });
    this.#definitions = definitions;
  }

  #buildState(draft: Draft, stamp: SceneStamp, definitions: Definitions, options: BuildOptions = {}): EngineState {
    const { reset, prune, keepDocument, regenerate } = options;
    const previous = this.#state;
    const locks = elementLocks(draft.elements);
    const hiddenByCollapse = elementsHiddenByCollapse(draft.elements);
    const generations = new Map<string, number>();
    let lastGeneration = previous?.elementGeneration ?? 0;
    for (const id of Object.keys(draft.elements)) {
      const prior = previous?.scene.elements[id];
      const eligibilityChanged = Boolean(prior?.locked) !== locks.locked.has(id)
        || Boolean(prior?.hasLockedDescendant) !== locks.ancestors.has(id)
        || Boolean(prior?.hiddenByCollapse) !== hiddenByCollapse.has(id);
      const old = reset || draft.removed.has(id) || eligibilityChanged || regenerate?.has(id) ? undefined : previous?.generations.get(id);
      generations.set(id, old ?? ++lastGeneration);
    }
    const measurements = new Map<string, ElementMeasurement>();
    for (const [id, size] of options.measurements ?? previous?.measurements ?? []) {
      const record = draft.elements[id];
      const old = previous?.document.elements[id];
      if (!reset && record && !draft.removed.has(id) && !regenerate?.has(id) && old?.props === record.props && old.version === record.version) {
        measurements.set(id, size);
      }
    }
    const removedMeasurement = previous && measurements.size < previous.measurements.size;
    const sceneStamp = removedMeasurement && previous.scene.stamp.metricsRevision === stamp.metricsRevision
      ? Object.freeze({ ...stamp, metricsRevision: stamp.metricsRevision + 1 }) : stamp;
    const { scene, pruned } = projectScene({
      elements: draft.elements, assets: draft.assets, definitions, connectorRoutes: options.connectorRoutes ?? this.#connectorRoutes,
      layoutPlugins: options.layoutPlugins ?? this.#layoutPlugins,
      effectPlugins: options.effectPlugins ?? this.#effectPlugins,
      generations, locks, hiddenByCollapse, measurements, stamp: sceneStamp,
      canPrune: prune && previous ? (record) => {
        const prior = previous.scene.elements[record.id];
        if (previous.document.elements[record.id] !== record || prior?.status !== 'ready' || record.locked) return false;
        const connection = prior.connection;
        return !connection || [connection.source, connection.target].every((end) =>
          !('elementId' in end) || !locks.locked.has(end.elementId));
      } : undefined,
    });
    for (const id of pruned) {
      delete draft.elements[id];
      generations.delete(id);
      measurements.delete(id);
    }
    const document = keepDocument ? previous.document : finishDocument(stamp.documentId, stamp.documentRevision, draft);
    return { document, scene, generations, measurements, elementGeneration: lastGeneration };
  }
}
