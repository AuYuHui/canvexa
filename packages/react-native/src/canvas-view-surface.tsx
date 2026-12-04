import type { CanvasEngine } from '@canvexa/core';
import type { ReactNode, Ref } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import {
  GestureDetector, type useCompetingGestures, type useManualGesture,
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

export interface CanvasViewFrameProps extends CanvasViewSurfaceProps {
  readonly frame: GraphiteCanvasProps['frame'];
  readonly gesture?: ReturnType<typeof useCompetingGestures> | ReturnType<typeof useManualGesture>;
}

const ignoreFault: GraphiteCanvasProps['onFault'] = () => {};

export function CanvasSurface({
  style, children, testID, gesture, onLayout, onFault = ignoreFault, ...graphite
}: CanvasViewFrameProps & { readonly onLayout?: (event: LayoutChangeEvent) => void }) {
  const surface = <GraphiteCanvas {...graphite} onFault={onFault} />;
  const gestureTarget = <View collapsable={false} style={StyleSheet.absoluteFill}>{surface}</View>;
  const canvas = !gesture ? surface : <GestureDetector gesture={gesture}>{gestureTarget}</GestureDetector>;
  return (
    <View style={[styles.viewport, style]} testID={testID} onLayout={onLayout}>
      {canvas}
      {children}
    </View>
  );
}

export interface CanvasViewOverlaysProps {
  readonly engine: CanvasEngine;
  readonly runtime: CanvasRuntime;
  readonly editingSnap: CanvasEditingSnapshot;
  readonly selectionSnap: CanvasSelectionSnapshot;
  readonly enableInPlaceEditing: boolean;
  readonly showSemantics: boolean;
  readonly inPlaceActionsRef: Ref<InPlaceEditorActions>;
  readonly suppressBuiltInFallback: boolean;
  readonly onFallback: (fallback: InPlaceFallbackDescriptor) => void;
  readonly onSemanticEdit: (elementId: string) => void;
}

export function CanvasViewOverlays({
  engine, runtime, editingSnap, selectionSnap, enableInPlaceEditing, showSemantics,
  inPlaceActionsRef, suppressBuiltInFallback, onFallback, onSemanticEdit,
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
          textAlign={inPlaceAppearance.textAlign}
          suppressBuiltInFallback={suppressBuiltInFallback}
          viewport={{ width: currentViewport[0], height: currentViewport[1] }}
          element={activeElement}
          scene={engine.scene}
          camera={runtime.getCamera()}
          onCommit={(session) => runtime.commitTextEdit(session)}
          onCancel={(session) => runtime.cancelTextEdit(session)}
          onFallback={onFallback}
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
