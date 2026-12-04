import type {
  CameraCenter, CameraPose, CanvasEngine, Commit, JsonValue, Point, Transaction,
} from '@canvexa/core';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useCanvasContext } from './canvas-provider.js';
import type {
  CanvasCommandInput, CanvasCommandResult, CanvasConnectionSnapshot, CanvasElementSnapshot,
  CanvasHistorySnapshot, CanvasRuntime, CanvasRuntimeTool, CanvasSelectionSnapshot, CanvasViewportSnapshot,
} from './canvas-runtime.js';

const NOOP_SUBSCRIBE = () => () => {};
const EMPTY_CONNECTIONS: readonly string[] = Object.freeze([]);

export interface UseCanvasResult {
  readonly engine: CanvasEngine;
  readonly runtime: CanvasRuntime;
  readonly dispatch: (command: CanvasCommandInput) => CanvasCommandResult;
  readonly setTool: (tool: CanvasRuntimeTool) => void;
  readonly select: (ids: readonly string[]) => void;
  readonly clearSelection: () => void;
  readonly beginTextEdit: CanvasRuntime['beginTextEdit'];
  readonly commitTextEdit: CanvasRuntime['commitTextEdit'];
  readonly cancelTextEdit: CanvasRuntime['cancelTextEdit'];
  readonly openInspector: CanvasRuntime['openInspector'];
  readonly closeInspector: CanvasRuntime['closeInspector'];
}

/** Accesses the active CanvasEngine and CanvasRuntime without subscribing to per-frame updates. */
export function useCanvas(): UseCanvasResult {
  const { engine, runtime } = useCanvasContext();
  return useMemo<UseCanvasResult>(() => ({
    engine,
    runtime,
    dispatch: (command) => runtime.dispatchCommand(command),
    setTool: (tool) => runtime.setTool(tool),
    select: (ids) => runtime.select(ids),
    clearSelection: () => runtime.clearSelection(),
    beginTextEdit: (elementId, options) => runtime.beginTextEdit(elementId, options),
    commitTextEdit: (session) => runtime.commitTextEdit(session),
    cancelTextEdit: (session) => runtime.cancelTextEdit(session),
    openInspector: (elementId) => runtime.openInspector(elementId),
    closeInspector: () => runtime.closeInspector(),
  }), [engine, runtime]);
}

/** Subscribes finely to a single element's document record and prepared scene node. */
export function useElement(id: string | null | undefined): CanvasElementSnapshot | null {
  const { runtime } = useCanvasContext();
  const subscribe = useCallback(
    (listener: () => void) => (id ? runtime.subscribeElement(id, listener) : NOOP_SUBSCRIBE()),
    [id, runtime],
  );
  const getSnapshot = useCallback(
    () => (id ? runtime.getElement(id) : null),
    [id, runtime],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Subscribes finely to one property on one element; unrelated mutations and camera ticks never rerender. */
export function useElementProperty<Value extends JsonValue = JsonValue>(
  id: string | null | undefined,
  key: string,
): Value | undefined {
  const { runtime } = useCanvasContext();
  const subscribe = useCallback(
    (listener: () => void) => (id ? runtime.subscribeElementProperty(id, key, listener) : NOOP_SUBSCRIBE()),
    [id, key, runtime],
  );
  const getSnapshot = useCallback(
    () => (id ? (runtime.getElementProperty(id, key) as Value | undefined) : undefined),
    [id, key, runtime],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Subscribes finely to the connector element IDs attached to a given element. */
export function useElementConnections(id: string | null | undefined): readonly string[] {
  const { runtime } = useCanvasContext();
  const subscribe = useCallback(
    (listener: () => void) => (id ? runtime.subscribeElementConnections(id, listener) : NOOP_SUBSCRIBE()),
    [id, runtime],
  );
  const getSnapshot = useCallback(
    () => (id ? runtime.getElementConnections(id) : EMPTY_CONNECTIONS),
    [id, runtime],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export interface UseSelectionResult extends CanvasSelectionSnapshot {
  readonly select: (ids: readonly string[]) => void;
  readonly toggleSelect: (id: string) => void;
  readonly clearSelection: () => void;
  readonly selectAll: () => void;
}

/** Subscribes to the active element selection slice. */
export function useSelection(): UseSelectionResult {
  const { runtime } = useCanvasContext();
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeSelection(listener), [runtime]),
    useCallback(() => runtime.getSelection(), [runtime]),
    useCallback(() => runtime.getSelection(), [runtime]),
  );
  return useMemo<UseSelectionResult>(() => ({
    ...snapshot,
    select: (ids) => runtime.select(ids),
    toggleSelect: (id) => runtime.toggleSelect(id),
    clearSelection: () => runtime.clearSelection(),
    selectAll: () => runtime.selectAll(),
  }), [runtime, snapshot]);
}

export interface UseViewportResult extends CanvasViewportSnapshot {
  readonly setCamera: (pose: CameraPose, options?: { readonly immediate?: boolean }) => ReturnType<CanvasRuntime['setCamera']>;
  readonly panBy: (dx: number, dy: number) => ReturnType<CanvasRuntime['panBy']>;
  readonly zoomBy: (factor: number, focus?: Point) => ReturnType<CanvasRuntime['zoomBy']>;
  readonly zoomIn: (factor?: number) => ReturnType<CanvasRuntime['zoomIn']>;
  readonly zoomOut: (factor?: number) => ReturnType<CanvasRuntime['zoomOut']>;
  readonly fitAll: (padding?: number) => ReturnType<CanvasRuntime['fitAll']>;
  readonly fitSelection: (padding?: number) => ReturnType<CanvasRuntime['fitSelection']>;
  readonly navigateToCenter: (center: CameraCenter) => ReturnType<CanvasRuntime['navigateToCenter']>;
}

/** Subscribes to the throttled/event-bounded viewport & camera summary without blocking UI-thread gestures. */
export function useViewport(): UseViewportResult {
  const { runtime } = useCanvasContext();
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeViewport(listener), [runtime]),
    useCallback(() => runtime.getViewport(), [runtime]),
    useCallback(() => runtime.getViewport(), [runtime]),
  );
  return useMemo<UseViewportResult>(() => ({
    ...snapshot,
    setCamera: (pose, options) => runtime.setCamera(pose, options),
    panBy: (dx, dy) => runtime.panBy(dx, dy),
    zoomBy: (factor, focus) => runtime.zoomBy(factor, focus),
    zoomIn: (factor) => runtime.zoomIn(factor),
    zoomOut: (factor) => runtime.zoomOut(factor),
    fitAll: (padding) => runtime.fitAll(padding),
    fitSelection: (padding) => runtime.fitSelection(padding),
    navigateToCenter: (center) => runtime.navigateToCenter(center),
  }), [runtime, snapshot]);
}

export interface UseHistoryResult extends CanvasHistorySnapshot {
  readonly undo: () => CanvasCommandResult;
  readonly redo: () => CanvasCommandResult;
}

/** Subscribes to Document undo/redo availability and revision counts. */
export function useHistory(): UseHistoryResult {
  const { runtime } = useCanvasContext();
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeHistory(listener), [runtime]),
    useCallback(() => runtime.getHistory(), [runtime]),
    useCallback(() => runtime.getHistory(), [runtime]),
  );
  return useMemo<UseHistoryResult>(() => ({
    ...snapshot,
    undo: () => runtime.undo(),
    redo: () => runtime.redo(),
  }), [runtime, snapshot]);
}

export interface UseCommandResult {
  readonly dispatch: (command: CanvasCommandInput) => CanvasCommandResult;
  readonly transaction: (label: string, run: (tx: Transaction) => void) => Commit | null;
  readonly undo: () => CanvasCommandResult;
  readonly redo: () => CanvasCommandResult;
}

/** Provides stable Command Dispatcher bindings routed directly into CanvasEngine. */
export function useCommand(): UseCommandResult {
  const { engine, runtime } = useCanvasContext();
  return useMemo<UseCommandResult>(() => ({
    dispatch: (command) => runtime.dispatchCommand(command),
    transaction: (label, run) => engine.transaction(label, run),
    undo: () => runtime.undo(),
    redo: () => runtime.redo(),
  }), [engine, runtime]);
}

export interface UseConnectionStateResult extends CanvasConnectionSnapshot {
  readonly isConnecting: boolean;
  readonly isReconnecting: boolean;
  readonly isActive: boolean;
}

/** Subscribes to live port-connecting and connector-reconnecting interaction state. */
export function useConnectionState(): UseConnectionStateResult {
  const { runtime } = useCanvasContext();
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => runtime.subscribeConnectionState(listener), [runtime]),
    useCallback(() => runtime.getConnectionState(), [runtime]),
    useCallback(() => runtime.getConnectionState(), [runtime]),
  );
  return useMemo<UseConnectionStateResult>(() => ({
    ...snapshot,
    isConnecting: snapshot.status === 'connecting',
    isReconnecting: snapshot.status === 'reconnecting',
    isActive: snapshot.status !== 'idle',
  }), [snapshot]);
}
