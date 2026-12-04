import type { ConnectorRouteDefinition, CustomConnectorRouteKey } from './connector-route.js';
import { defineElement, type DefineElementInput } from './define-element.js';
import type { EffectPluginDefinition, EffectPluginKey } from './effect-plugin.js';
import type { CanvasEngine } from './engine.js';
import type { CanvasInputRouteDefinition, CanvasToolDefinition, ExtensionCommandDefinition } from './extensions.js';
import type { CanvasExporterPlugin, CanvasImporterPlugin, CanvasIoPluginKey } from './io-plugins.js';
import type { LayoutPluginDefinition, LayoutPluginKey } from './layout-plugin.js';
import type { NativeInputAdapterManifest } from './native-input.js';
import type {
  CameraConstraints, CanvasDocument, CompositeElementDefinition, ElementDefinition, JsonValue,
} from './types.js';
import { check, id, integer, isObject } from './validation.js';
import { CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM } from './view.js';

export interface AnyDrawElementDefinition {
  readonly type: string;
  readonly version: number;
  readonly defaults: JsonValue;
  readonly schema: (value: JsonValue) => boolean;
  readonly prepare: (props: never, context: import('./types.js').PreparationContext) => import('./types.js').PreparedElement;
}

export interface AnyCompositeElementDefinition {
  readonly type: string;
  readonly version: number;
  readonly defaults: JsonValue;
  readonly schema: (value: JsonValue) => boolean;
  readonly geometry: (props: never, context: import('./types.js').PreparationContext) => Omit<import('./types.js').PreparedElement, 'draw'>;
  readonly compose: (props: never, context: import('./types.js').PreparationContext) => import('./jsx-runtime.js').CanvasChild;
}

export type AnyElementDefinition =
  | AnyDrawElementDefinition
  | AnyCompositeElementDefinition;

export interface AnyExtensionCommandDefinition {
  readonly key: string;
  readonly label: string;
  readonly schema: (value: JsonValue) => boolean;
  readonly execute: (
    transaction: import('./types.js').Transaction,
    args: never,
    context: import('./extensions.js').ExtensionCommandContext,
  ) => void;
}

export interface AnyLayoutPluginDefinition {
  readonly key: LayoutPluginKey;
  readonly version: number;
  readonly schema: (value: JsonValue) => boolean;
  readonly layout: (input: import('./layout-plugin.js').LayoutPluginInput<never>) => import('./layout-plugin.js').LayoutPluginResult;
}

export interface AnyEffectPluginDefinition {
  readonly key: EffectPluginKey;
  readonly version: number;
  readonly schema: (value: JsonValue) => boolean;
  readonly prepare: (options: never) => import('./types.js').ShapeEffects;
}

export type NodeTypeRegistration =
  | AnyElementDefinition
  | (Omit<DefineElementInput<JsonValue>, 'type'> & { readonly type?: string });

export type EdgeTypeRegistration =
  | ConnectorRouteDefinition
  | (Omit<ConnectorRouteDefinition, 'key'> & { readonly key?: CustomConnectorRouteKey })
  | AnyElementDefinition;

export interface CanvasIoCodecs {
  readonly importers?: readonly CanvasImporterPlugin[];
  readonly exporters?: readonly CanvasExporterPlugin[];
}

export interface CanvasPlugin {
  readonly name: string;
  readonly version?: number;
  readonly nativeInputAdapters?: readonly NativeInputAdapterManifest[];
  readonly elements?: readonly AnyElementDefinition[];
  readonly nodeTypes?: Readonly<Record<string, NodeTypeRegistration>>;
  readonly edgeTypes?: Readonly<Record<string, EdgeTypeRegistration>>;
  readonly commands?: readonly AnyExtensionCommandDefinition[];
  readonly inputRoutes?: readonly CanvasInputRouteDefinition[];
  readonly tools?: readonly CanvasToolDefinition[];
  readonly connectorRoutes?: readonly ConnectorRouteDefinition[];
  readonly layoutPlugins?: readonly AnyLayoutPluginDefinition[];
  readonly effectPlugins?: readonly AnyEffectPluginDefinition[];
  readonly ioCodecs?: CanvasIoCodecs | readonly (CanvasImporterPlugin | CanvasExporterPlugin)[];
  readonly setup?: (engine: CanvasEngine) => void | (() => void);
}

export interface CanvasEngineOptions {
  readonly id?: string;
  readonly document?: CanvasDocument | string;
  readonly camera?: Partial<CameraConstraints>;
  readonly plugins?: readonly CanvasPlugin[];
  readonly nodeTypes?: Readonly<Record<string, NodeTypeRegistration>>;
  readonly edgeTypes?: Readonly<Record<string, EdgeTypeRegistration>>;
}

export interface InstalledPluginRecord {
  readonly name: string;
  readonly teardown: () => void;
}

export function normalizeCameraConstraints(partial?: Partial<CameraConstraints>): CameraConstraints {
  if (partial === undefined) {
    return Object.freeze({ minZoom: CAMERA_MIN_ZOOM, maxZoom: CAMERA_MAX_ZOOM });
  }
  check(isObject(partial), 'INVALID_CAMERA', 'Expected camera constraints object');
  const minZoom = partial.minZoom ?? CAMERA_MIN_ZOOM;
  const maxZoom = partial.maxZoom ?? CAMERA_MAX_ZOOM;
  check(typeof minZoom === 'number' && Number.isFinite(minZoom) && minZoom >= CAMERA_MIN_ZOOM && minZoom <= CAMERA_MAX_ZOOM
    && typeof maxZoom === 'number' && Number.isFinite(maxZoom) && maxZoom >= CAMERA_MIN_ZOOM && maxZoom <= CAMERA_MAX_ZOOM
    && minZoom <= maxZoom,
  'INVALID_CAMERA', `Camera zoom constraints must lie within [${CAMERA_MIN_ZOOM}, ${CAMERA_MAX_ZOOM}] with minZoom <= maxZoom`);
  return Object.freeze({ minZoom, maxZoom });
}

function isConnectorRouteRegistration(value: EdgeTypeRegistration): value is ConnectorRouteDefinition | Omit<ConnectorRouteDefinition, 'key'> {
  return isObject(value) && typeof (value as { kind?: unknown }).kind === 'string'
    && Array.isArray((value as { controls?: unknown }).controls) && !('schema' in value);
}

/**
 * Registers xyflow-style nodeTypes directly into the engine's single ElementRegistry (zero second store).
 */
export function registerNodeTypes(
  engine: CanvasEngine,
  nodeTypes: Readonly<Record<string, NodeTypeRegistration>>,
): readonly string[] {
  check(isObject(nodeTypes), 'INVALID_DEFINITION', 'Expected a nodeTypes map');
  const registered: string[] = [];
  try {
    for (const [key, entry] of Object.entries(nodeTypes)) {
      id(key, 'node type');
      check(isObject(entry), 'INVALID_DEFINITION', `Invalid nodeType registration for '${key}'`);
      const existingType = (entry as { readonly type?: unknown }).type;
      check(existingType === undefined || existingType === key, 'INVALID_DEFINITION',
        `nodeType key '${key}' must match definition.type '${String(existingType)}'`);
      const candidate = entry as DefineElementInput<JsonValue>;
      const capabilities = { selectable: true, draggable: true, connectable: true, ...(candidate.capabilities ?? {}) };
      const defined = defineElement({ ...candidate, type: key, capabilities } as DefineElementInput<JsonValue>);
      engine.register(defined);
      registered.push(key);
    }
    return Object.freeze(registered);
  } catch (error) {
    for (const key of registered.reverse()) {
      try { engine.unregister(key); } catch { /* Best-effort rollback on failed batch. */ }
    }
    throw error;
  }
}

/**
 * Registers xyflow-style edgeTypes directly into the engine's ConnectorRoute registry or ElementRegistry (zero second store).
 */
export function registerEdgeTypes(
  engine: CanvasEngine,
  edgeTypes: Readonly<Record<string, EdgeTypeRegistration>>,
): { readonly routes: readonly string[]; readonly elements: readonly string[] } {
  check(isObject(edgeTypes), 'INVALID_DEFINITION', 'Expected an edgeTypes map');
  const routes: string[] = [];
  const elements: string[] = [];
  try {
    for (const [key, entry] of Object.entries(edgeTypes)) {
      id(key, 'edge type');
      check(isObject(entry), 'INVALID_DEFINITION', `Invalid edgeType registration for '${key}'`);
      if (isConnectorRouteRegistration(entry)) {
        const existingKey = (entry as { readonly key?: unknown }).key;
        check(existingKey === undefined || existingKey === key, 'INVALID_CONNECTOR_ROUTE',
          `edgeType key '${key}' must match route.key '${String(existingKey)}'`);
        engine.registerConnectorRoute({ ...entry, key: key as CustomConnectorRouteKey });
        routes.push(key);
      } else {
        const existingType = (entry as { readonly type?: unknown }).type;
        check(existingType === undefined || existingType === key, 'INVALID_DEFINITION',
          `edgeType key '${key}' must match definition.type '${String(existingType)}'`);
        const defined = defineElement({ ...(entry as DefineElementInput<JsonValue>), type: key } as DefineElementInput<JsonValue>);
        engine.register(defined);
        elements.push(key);
      }
    }
    return Object.freeze({ routes: Object.freeze(routes), elements: Object.freeze(elements) });
  } catch (error) {
    for (const key of routes.reverse()) {
      try { engine.unregisterConnectorRoute(key); } catch { /* Best-effort rollback. */ }
    }
    for (const key of elements.reverse()) {
      try { engine.unregister(key); } catch { /* Best-effort rollback. */ }
    }
    throw error;
  }
}

function normalizeIoCodecs(ioCodecs: CanvasPlugin['ioCodecs']): {
  readonly importers: readonly CanvasImporterPlugin[];
  readonly exporters: readonly CanvasExporterPlugin[];
} {
  if (!ioCodecs) return { importers: [], exporters: [] };
  if (Array.isArray(ioCodecs)) {
    const importers: CanvasImporterPlugin[] = [];
    const exporters: CanvasExporterPlugin[] = [];
    for (const codec of ioCodecs) {
      check(isObject(codec), 'INVALID_IO_PLUGIN', 'Expected an IO codec plugin');
      if (typeof codec.decode === 'function') importers.push(codec as unknown as CanvasImporterPlugin);
      else if (typeof codec.encode === 'function') exporters.push(codec as unknown as CanvasExporterPlugin);
      else check(false, 'INVALID_IO_PLUGIN', 'IO codec must define decode or encode');
    }
    return { importers, exporters };
  }
  check(isObject(ioCodecs), 'INVALID_IO_PLUGIN', 'Expected an ioCodecs object or array');
  const typed = ioCodecs as { readonly importers?: readonly CanvasImporterPlugin[]; readonly exporters?: readonly CanvasExporterPlugin[] };
  return {
    importers: typed.importers ?? [],
    exporters: typed.exporters ?? [],
  };
}

/**
 * Atomically installs a CanvasPlugin on a CanvasEngine, rolling back on failure (§13.1).
 */
export function installCanvasPlugin(engine: CanvasEngine, plugin: CanvasPlugin): InstalledPluginRecord {
  check(isObject(plugin), 'INVALID_PLUGIN', 'Expected a CanvasPlugin object');
  id(plugin.name, 'plugin name');
  if (plugin.version !== undefined) integer(plugin.version, 1, 'plugin version');
  check(plugin.setup === undefined || typeof plugin.setup === 'function', 'INVALID_PLUGIN', 'Expected plugin.setup to be a function');

  const rollbacks: (() => void)[] = [];
  const push = (fn: () => void) => { rollbacks.push(fn); };
  const rollbackAll = () => {
    for (let i = rollbacks.length - 1; i >= 0; i -= 1) {
      try { rollbacks[i](); } catch { /* Rollback remaining registrations cleanly. */ }
    }
  };

  try {
    for (const adapter of plugin.nativeInputAdapters ?? []) {
      const installed = engine.registerNativeInputAdapter(adapter);
      push(() => engine.unregisterNativeInputAdapter(installed.adapterKey));
    }
    for (const route of plugin.connectorRoutes ?? []) {
      engine.registerConnectorRoute(route);
      push(() => engine.unregisterConnectorRoute(route.key));
    }
    for (const layout of plugin.layoutPlugins ?? []) {
      engine.registerLayoutPlugin(layout as unknown as LayoutPluginDefinition<JsonValue>);
      push(() => engine.unregisterLayoutPlugin(layout.key as LayoutPluginKey));
    }
    for (const effect of plugin.effectPlugins ?? []) {
      engine.registerEffectPlugin(effect as unknown as EffectPluginDefinition<JsonValue>);
      push(() => engine.unregisterEffectPlugin(effect.key as EffectPluginKey));
    }
    for (const element of plugin.elements ?? []) {
      engine.register(element as unknown as ElementDefinition<JsonValue> | CompositeElementDefinition<JsonValue>);
      push(() => engine.unregister(element.type));
    }
    if (plugin.nodeTypes) {
      const keys = registerNodeTypes(engine, plugin.nodeTypes);
      for (const key of keys) push(() => engine.unregister(key));
    }
    if (plugin.edgeTypes) {
      const { routes, elements } = registerEdgeTypes(engine, plugin.edgeTypes);
      for (const key of routes) push(() => engine.unregisterConnectorRoute(key));
      for (const key of elements) push(() => engine.unregister(key));
    }
    for (const command of plugin.commands ?? []) {
      engine.registerCommand(command as unknown as ExtensionCommandDefinition<JsonValue>);
      push(() => engine.unregisterCommand(command.key));
    }
    for (const route of plugin.inputRoutes ?? []) {
      engine.registerInputRoute(route);
      push(() => engine.unregisterInputRoute(route.key));
    }
    for (const tool of plugin.tools ?? []) {
      engine.registerTool(tool);
      push(() => engine.unregisterTool(tool.key));
    }
    const { importers, exporters } = normalizeIoCodecs(plugin.ioCodecs);
    for (const importer of importers) {
      engine.registerImporter(importer);
      push(() => engine.unregisterImporter(importer.key as CanvasIoPluginKey));
    }
    for (const exporter of exporters) {
      engine.registerExporter(exporter);
      push(() => engine.unregisterExporter(exporter.key as CanvasIoPluginKey));
    }
    const setupDispose = plugin.setup?.(engine);
    if (typeof setupDispose === 'function') push(setupDispose);

    let disposed = false;
    return Object.freeze({
      name: plugin.name,
      teardown: () => {
        if (disposed) return;
        disposed = true;
        rollbackAll();
      },
    });
  } catch (error) {
    rollbackAll();
    throw error;
  }
}

export function parseEngineInit(idOrOptions: string | CanvasEngineOptions): {
  readonly documentId: string;
  readonly cameraConstraints: CameraConstraints;
  readonly options?: CanvasEngineOptions;
} {
  if (typeof idOrOptions === 'string') {
    id(idOrOptions, 'document ID');
    return { documentId: idOrOptions, cameraConstraints: normalizeCameraConstraints() };
  }
  check(isObject(idOrOptions), 'INVALID_OPTIONS', 'Expected a document ID or CanvasEngineOptions');
  const options = idOrOptions as CanvasEngineOptions;
  const cameraConstraints = normalizeCameraConstraints(options.camera);
  let documentId = options.id;
  if (documentId === undefined) {
    const initialDoc = options.document;
    documentId = isObject(initialDoc) && typeof initialDoc.id === 'string' ? initialDoc.id : 'canvas';
  }
  id(documentId, 'document ID');
  return { documentId, cameraConstraints, options };
}

export function useCanvasPlugin(
  engine: CanvasEngine,
  plugin: CanvasPlugin,
  installed: Map<string, InstalledPluginRecord>,
): void {
  check(isObject(plugin) && typeof plugin.name === 'string', 'INVALID_PLUGIN', 'Expected a CanvasPlugin with a valid name');
  check(!installed.has(plugin.name), 'DUPLICATE_PLUGIN', `Plugin '${plugin.name}' is already installed`);
  const record = installCanvasPlugin(engine, plugin as CanvasPlugin);
  installed.set(record.name, record);
}

export function unuseCanvasPlugin(name: string, installed: Map<string, InstalledPluginRecord>): void {
  const record = installed.get(name);
  check(record, 'UNKNOWN_PLUGIN', `Plugin '${name}' is not installed`);
  installed.delete(name);
  record.teardown();
}
