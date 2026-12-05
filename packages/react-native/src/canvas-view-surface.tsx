import type { CanvasEngine, Point } from '@canvexa/core';
import { useCallback, useMemo, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import {
  GestureDetector, type useCompetingGestures, type useManualGesture, type useSimultaneousGestures,
} from 'react-native-gesture-handler';
import type {
  CanvasEditingSnapshot, CanvasRuntime, CanvasSelectionSnapshot,
} from './canvas-runtime.js';
import { CanvasSemantics } from './canvas-semantics.js';
import { resolveInPlaceEditorAppearance } from './canvas-view-edit-tools.js';
import { GraphiteCanvas, type GraphiteCanvasProps } from './graphite-canvas.js';
import {
  NativeInPlaceTextEditor, type InPlaceEditorActions, type InPlaceFallbackDescriptor,
} from './native-inplace-editor.js';

export interface CanvasViewSurfaceProps extends Omit<GraphiteCanvasProps, 'frame' | 'onFault'> {
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly onFault?: GraphiteCanvasProps['onFault'];
}

export interface CanvasSurfaceDropPayload {
  readonly screenPoint: Point;
  readonly uris: readonly string[];
  readonly text?: string;
}

export interface CanvasViewFrameProps extends CanvasViewSurfaceProps {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly gesture?: ReturnType<typeof useCompetingGestures> | ReturnType<typeof useManualGesture>
    | ReturnType<typeof useSimultaneousGestures>;
}

const ignoreFault: GraphiteCanvasProps['onFault'] = () => {};

interface WebPointerEventLike {
  readonly preventDefault?: () => void;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly currentTarget?: { readonly getBoundingClientRect?: () => { readonly left: number; readonly top: number } };
  readonly nativeEvent?: {
    readonly offsetX?: number;
    readonly offsetY?: number;
    readonly locationX?: number;
    readonly locationY?: number;
    readonly dataTransfer?: {
      readonly files?: ArrayLike<{ readonly name?: string }>;
      readonly getData?: (type: string) => string;
    };
  };
  readonly dataTransfer?: {
    readonly files?: ArrayLike<{ readonly name?: string }>;
    readonly getData?: (type: string) => string;
  };
}

function resolveSurfacePoint(event: WebPointerEventLike): Point {
  const native = event.nativeEvent;
  if (typeof native?.offsetX === 'number' && typeof native?.offsetY === 'number') {
    return [native.offsetX, native.offsetY];
  }
  if (typeof native?.locationX === 'number' && typeof native?.locationY === 'number') {
    return [native.locationX, native.locationY];
  }
  const rect = event.currentTarget?.getBoundingClientRect?.();
  if (rect && typeof event.clientX === 'number' && typeof event.clientY === 'number') {
    return [event.clientX - rect.left, event.clientY - rect.top];
  }
  return [0, 0];
}

export function CanvasSurface({
  style, children, testID, gesture, onLayout, onSurfaceContextMenu, onSurfaceExternalDrop, onFault = ignoreFault, ...graphite
}: CanvasViewFrameProps & {
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onSurfaceContextMenu?: (screenPoint: Point) => void;
  readonly onSurfaceExternalDrop?: (payload: CanvasSurfaceDropPayload) => void;
}) {
  const surface = <GraphiteCanvas {...graphite} onFault={onFault} />;
  const gestureTarget = <View collapsable={false} style={StyleSheet.absoluteFill}>{surface}</View>;
  const canvas = !gesture ? surface : <GestureDetector gesture={gesture}>{gestureTarget}</GestureDetector>;
  const webPointerProps = useMemo(() => {
    if (Platform.OS !== 'web' && !onSurfaceContextMenu && !onSurfaceExternalDrop) return undefined;
    const props: Record<string, unknown> = {};
    if (onSurfaceContextMenu) {
      props.onContextMenu = (event: WebPointerEventLike) => {
        event.preventDefault?.();
        onSurfaceContextMenu(resolveSurfacePoint(event));
      };
    }
    if (onSurfaceExternalDrop) {
      props.onDragOver = (event: WebPointerEventLike) => {
        event.preventDefault?.();
      };
      props.onDrop = (event: WebPointerEventLike) => {
        event.preventDefault?.();
        const dt = event.dataTransfer ?? event.nativeEvent?.dataTransfer;
        const uris: string[] = [];
        const urlList = dt?.getData?.('text/uri-list') ?? '';
        if (urlList) {
          for (const line of urlList.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#')) uris.push(trimmed);
          }
        }
        const files = dt?.files;
        const createObjectUrl = (globalThis as { readonly URL?: { readonly createObjectURL?: (f: unknown) => string } })
          .URL?.createObjectURL;
        if (files && files.length > 0 && typeof createObjectUrl === 'function') {
          for (let i = 0; i < files.length; i += 1) {
            try { uris.push(createObjectUrl(files[i])); } catch { /* ignore */ }
          }
        }
        const text = dt?.getData?.('text/plain') || undefined;
        onSurfaceExternalDrop({ screenPoint: resolveSurfacePoint(event), uris, ...(text ? { text } : {}) });
      };
    }
    return props;
  }, [onSurfaceContextMenu, onSurfaceExternalDrop]);
  return (
    <View style={[styles.viewport, style]} testID={testID} onLayout={onLayout} {...(webPointerProps as object)}>
      {canvas}
      {children}
    </View>
  );
}

export function useCanvasRuntimeSnapshots(runtime: CanvasRuntime) {
  const selectionSnap = useSyncExternalStore(
    useCallback((cb: () => void) => runtime.subscribeSelection(cb), [runtime]),
    useCallback(() => runtime.getSelection(), [runtime]),
  );
  const editingSnap = useSyncExternalStore(
    useCallback((cb: () => void) => runtime.subscribeEditing(cb), [runtime]),
    useCallback(() => runtime.getEditing(), [runtime]),
  );
  const toolSnap = useSyncExternalStore(
    useCallback((cb: () => void) => runtime.subscribeTool(cb), [runtime]),
    useCallback(() => runtime.getTool(), [runtime]),
  );
  const backgroundSnap = useSyncExternalStore(
    useCallback((cb: () => void) => runtime.subscribeBackground(cb), [runtime]),
    useCallback(() => runtime.getBackground(), [runtime]),
  );
  return { selectionSnap, editingSnap, toolSnap, backgroundSnap };
}

export function mergeCanvasImageDemand(
  imagesEnabled: boolean,
  adaptiveImages: boolean,
  imageDemand: GraphiteCanvasProps['imageDemand'],
  requestViewportImages: NonNullable<GraphiteCanvasProps['imageDemand']>['onDemand'],
): GraphiteCanvasProps['imageDemand'] {
  if (!imagesEnabled || !adaptiveImages) return imageDemand;
  if (!imageDemand) return { onDemand: requestViewportImages };
  return {
    onDemand: (next) => {
      requestViewportImages(next);
      imageDemand.onDemand(next);
    },
    onDrawTier: imageDemand.onDrawTier,
  };
}

export interface CanvasViewOverlaysProps {
  readonly engine: CanvasEngine;
  readonly runtime: CanvasRuntime;
  readonly editingSnap: CanvasEditingSnapshot;
  readonly selectionSnap: CanvasSelectionSnapshot;
  readonly enableInPlaceEditing: boolean;
  readonly borderlessInPlace?: boolean;
  readonly showSemantics: boolean;
  readonly inPlaceActionsRef: Ref<InPlaceEditorActions>;
  readonly suppressBuiltInFallback: boolean;
  readonly onFallback: (fallback: InPlaceFallbackDescriptor) => void;
  readonly onSemanticEdit: (elementId: string) => void;
  readonly onInPlaceSelectionChange?: (selection: { readonly elementId: string; readonly start: number; readonly end: number } | null) => void;
}

export function CanvasViewOverlays({
  engine, runtime, editingSnap, selectionSnap, enableInPlaceEditing, borderlessInPlace = false, showSemantics,
  inPlaceActionsRef, suppressBuiltInFallback, onFallback, onSemanticEdit, onInPlaceSelectionChange,
}: CanvasViewOverlaysProps) {
  const activeElement = editingSnap.elementId ? engine.scene.elements[editingSnap.elementId] : undefined;
  const activeRecord = editingSnap.elementId ? engine.document.elements[editingSnap.elementId] : undefined;
  const inPlaceAppearance = resolveInPlaceEditorAppearance(activeElement, activeRecord);
  const currentViewport = runtime.getViewport().viewport;

  return (
    <>
      {enableInPlaceEditing && (editingSnap.active || editingSnap.hostSnapshot.state === 'RETIRING') && editingSnap.session && (
        <NativeInPlaceTextEditor
          key={editingSnap.session.snapshot.routeEpoch}
          controller={runtime.inPlaceHost}
          session={editingSnap.session}
          actionsRef={inPlaceActionsRef}
          multiline={editingSnap.multiline}
          commitOnBlur
          coverColor={inPlaceAppearance.coverColor}
          textColor={inPlaceAppearance.textColor}
          borderColor={inPlaceAppearance.borderColor}
          borderless={borderlessInPlace}
          textAlign={inPlaceAppearance.textAlign}
          suppressBuiltInFallback={suppressBuiltInFallback}
          viewport={{ width: currentViewport[0], height: currentViewport[1] }}
          element={activeElement}
          scene={engine.scene}
          camera={runtime.getCamera()}
          onCommit={(session) => runtime.commitTextEdit(session)}
          onCancel={(session) => runtime.cancelTextEdit(session)}
          onFallback={onFallback}
          onSelectionChange={onInPlaceSelectionChange}
        />
      )}
      {showSemantics && (
        <View pointerEvents="box-none" style={styles.semanticsAnchor}>
          <CanvasSemantics
            scene={engine.scene}
            elements={engine.document.elements}
            selectedIds={selectionSnap.ids}
            ownerController={runtime.semanticOwner}
            inPlaceEditing={{
              state: editingSnap.hostSnapshot.state,
              identity: editingSnap.hostSnapshot.identity
                ? {
                  elementId: editingSnap.hostSnapshot.identity.elementId,
                  elementGeneration: editingSnap.hostSnapshot.identity.elementGeneration,
                  documentGeneration: editingSnap.hostSnapshot.identity.documentGeneration,
                }
                : null,
            }}
            onAction={(target, action) => {
              if (action === 'select') runtime.select([target.elementId]);
              else if (action === 'edit') onSemanticEdit(target.elementId);
            }}
          />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  viewport: { overflow: 'hidden' },
  semanticsAnchor: { position: 'absolute', bottom: 12, left: 12 },
});
