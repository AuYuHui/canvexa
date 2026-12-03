import {
  commitCanvasImageCrop, commitCanvasPathControl, CanvasError, canvasInspectorRequest,
  getCanvasInspector, getEditableCanvasImageCrop, isJsonObject, isScenePointVisible, screenToWorld,
  SELECTION_ARRANGEMENT_LABELS, type CanvasDocument, type CanvasEngine, type CanvasInspectorModel, type ExtensionCommandReceipt,
  type JsonObject, type Point, type SceneStamp, type TextEditSession,
} from '@canvexa/core';
import { channelSwapEffect } from '@canvexa/example-card/effect';
import { masonryLayout } from '@canvexa/example-card/layout';
import { ribbon } from '@canvexa/example-card/path-controls';
import { stripeShader } from '@canvexa/example-card/shader';
import { registerCanvasShaderEffect } from '@canvexa/react-native';
import { useCallback, type RefObject } from 'react';
import { AppState } from 'react-native';
import { WORLD_HEIGHT } from './fixtures/scene';
import { runSvgAction } from './sdk-svg-io';
import { applyB10FirstEffect, B10_INPUT_TARGET } from './fixtures/b10';
import { channelSwapReference } from './fixtures/advanced-paint';
import { flowModes, masonryFlow, measureFlowCard } from './fixtures/flow-layout';
import { layoutFrameLarge, layoutFrameSmall } from './fixtures/layout';
import { stripeReference } from './fixtures/path-edit';
import { b10LaunchElapsedMs, reportB10 } from './probes/presentation-probe';
import { runTransfer } from './sdk-transfer';
import { sameCanvasSceneStamp, type SceneHandoff } from '@canvexa/react-native/interaction';
import { editorPlacement } from './sdk-text-editor';
import { affineLabels, connectorRoutes, penPaint, type AuthorMessage, type AuthorRequest, type EditorRoute } from './sdk-interaction-state';
import type { PreparedB10Effect } from './probes/b10';
import type { SdkScene } from './sdk-scene';

interface AuthorActionsOptions {
  readonly engine: CanvasEngine;
  readonly width: number;
  readonly fit: number;
  readonly canObservePresentation: boolean;
  readonly observeColdEffect?: (effect: PreparedB10Effect, publish: () => void) => void;
  readonly prepare: () => SdkScene;
  readonly publish: (update: AuthorMessage) => void;
  readonly handoff: SceneHandoff<AuthorMessage>;
  readonly release: () => void;
  readonly setDocument: (document: CanvasDocument) => void;
  readonly setStatus: (status: string) => void;
  readonly setTransferBusy: (busy: boolean) => void;
  readonly setEditor: (editor: EditorRoute | null) => void;
  readonly setInspector: (inspector: CanvasInspectorModel | null) => void;
  readonly routeRef: RefObject<EditorRoute | null>;
  readonly inspectorRouteRef: RefObject<CanvasInspectorModel | null>;
  readonly inspectorOriginRef: RefObject<{ generation: number; sequence: number }>;
  readonly nextGroupIdRef: RefObject<number>;
  readonly nextPenIdRef: RefObject<number>;
}
export function useSdkAuthorActions({
  engine, width, fit, canObservePresentation, observeColdEffect, prepare, publish, handoff, release,
  setDocument, setStatus, setTransferBusy, setEditor, setInspector, routeRef, inspectorRouteRef, inspectorOriginRef, nextGroupIdRef, nextPenIdRef,
}: AuthorActionsOptions) {
  const closeEditor = useCallback(() => {
    routeRef.current = null;
    setEditor(null);
    release();
  }, [release, routeRef, setEditor]);

  const onAuthorRequest = useCallback((request: AuthorRequest) => {
    try {
      if (request.kind === 'appearance') {
        const commit = engine.commitAppearanceTimeline(request.command);
        if (!commit) {
          release();
          setStatus('Appearance unchanged');
          return;
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        setStatus('Appearance committed');
        console.info('[Canvexa appearance]', JSON.stringify({ event: 'committed', documentRevision: engine.document.documentRevision }));
        return;
      }
      if (request.kind === 'inspect') {
        const model = sameCanvasSceneStamp(request.stamp, engine.scene.stamp) ? getCanvasInspector(engine, request.target.id) : null;
        if (!model || model.elementGeneration !== request.target.elementGeneration || AppState.currentState === 'background') {
          setStatus('Inspector target is unavailable');
          release();
          return;
        }
        inspectorRouteRef.current = model;
        setInspector(model);
        setStatus('');
        return;
      }
      if (request.kind === 'path-edit' || request.kind === 'image-crop') {
        let commit;
        try {
          commit = request.kind === 'path-edit' ? commitCanvasPathControl(engine, request.command) : commitCanvasImageCrop(engine, request.command);
        } catch (error) {
          release();
          setStatus(String(error));
          return;
        }
        if (!commit) {
          release();
          setStatus(request.kind === 'path-edit' ? 'Path unchanged' : 'Image crop unchanged');
          return;
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        if (request.kind === 'path-edit') {
          setStatus('Path point moved');
          console.info('[Canvexa path]', JSON.stringify({ event: 'committed', address: request.command.address, controlId: request.command.controlId, world: request.command.world,
            revision: engine.document.documentRevision }));
        } else {
          setStatus('Image cropped');
          const { id, gesture, world } = request.command;
          console.info('[Canvexa crop]', JSON.stringify({ event: 'committed', id, gesture, world,
            crop: getEditableCanvasImageCrop(engine, id)?.crop, revision: engine.document.documentRevision }));
        }
        return;
      }
      if (request.kind === 'pen-create') {
        if (!sameCanvasSceneStamp(engine.scene.stamp, request.stamp)) {
          setStatus('The scene changed before the stroke could be saved');
          release();
          return;
        }
        let id: string;
        const existing = Object.values(engine.document.elements);
        do id = 'zz-pen-' + String(++nextPenIdRef.current).padStart(6, '0');
        while (engine.document.elements[id] || existing.some((record) => record.parentId === null && record.order === id));
        const { origin, points, pressures } = request.draft;
        engine.transaction('Draw pen stroke', (tx) => tx.create({ id, type: 'pen', transform: { matrix: [1, 0, 0, 1, ...origin] },
          props: { points, stroke: penPaint, ...(pressures ? { pressures } : {}) } }));
        setStatus('Pen stroke saved');
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
        setDocument(engine.document);
        console.info('[Canvexa pen]', JSON.stringify({ event: 'committed', id, origin, points: points.length, finish: request.finishedAt,
          committedAt: Date.now(), documentRevision: engine.document.documentRevision, lastPoint: points[points.length - 1],
          ...(pressures ? { pressureRange: [Math.min(...pressures), Math.max(...pressures)] } : {}) }));
        return;
      }
      if (request.kind === 'edit') {
        const { elementId, pose, stamp } = request;
        const scene = engine.scene;
        const target = scene.elements[elementId];
        if (!target?.textEditable || stamp.documentGeneration !== scene.stamp.documentGeneration
          || stamp.sceneRevision !== scene.stamp.sceneRevision) {
          setStatus('The text is no longer available for editing.');
          release();
          return;
        }
        const multiline = target.draw.some((draw) => draw.kind === 'text' && !!draw.paragraph);
        const shapedClip = target.clipChain?.some((id) => scene.elements[id].clipShape);
        if (multiline || shapedClip || request.source === 'semantics') {
          const session = engine.beginTextEdit(elementId);
          const opened = { session, placement: null, retiringTo: null, source: request.source, multiline };
          routeRef.current = opened;
          setEditor(opened);
          setStatus('');
          return;
        }
        if (!canObservePresentation) {
          setStatus('A native presentation probe is required for in-place editing.');
          release();
          return;
        }
        const placement = editorPlacement(target, pose, width, fit * WORLD_HEIGHT);
        if (!placement) {
          setStatus('Bring the card fully into view before editing its label.');
          release();
          return;
        }
        if (target.effectiveOpacity !== undefined) {
          setStatus('In-place editing requires a fully opaque element.');
          release();
          return;
        }
        if (target.clipChain?.length) {
          const { left, top, width: inputWidth, height: inputHeight } = placement;
          const corners: readonly Point[] = [[left, top], [left + inputWidth, top],
            [left, top + inputHeight], [left + inputWidth, top + inputHeight]];
          if (!corners.every((corner) => isScenePointVisible(scene, elementId, screenToWorld(pose, corner)))) {
            setStatus('The in-place editor is clipped by a container.');
            release();
            return;
          }
        }
        const session = engine.beginTextEdit(elementId);
        const opened = { session, placement, retiringTo: null, source: request.source, multiline };
        routeRef.current = opened;
        setEditor(opened);
        setStatus('Use Done to commit the label.');
        return;
      }
      if (request.kind === 'selection-edit' || request.kind === 'affine-edit' || request.kind === 'arrange') {
        const live = engine.scene.stamp;
        if (live.documentGeneration !== request.stamp.documentGeneration || live.sceneRevision !== request.stamp.sceneRevision) {
          setStatus('Selection changed before the edit command');
          release();
          return;
        }
        let select: readonly string[];
        if (request.kind === 'arrange') {
          const commit = engine.arrangeSelection(request.ids, request.operation, request.stamp);
          select = request.ids;
          setStatus(commit ? SELECTION_ARRANGEMENT_LABELS[request.operation] : 'Selection unchanged');
        } else if (request.kind === 'affine-edit') {
          const commit = engine.transaction(request.label, (tx) => tx.transformSelection(request.ids, request.matrix, request.pivot));
          select = request.ids;
          setStatus(commit ? request.label : 'Selection unchanged');
          if (commit && request.label === affineLabels.skew) {
            console.info('[Canvexa skew]', JSON.stringify({ event: 'committed', documentRevision: engine.document.documentRevision,
              matrix: request.matrix, pivot: request.pivot,
              targets: request.ids.map((id) => ({ id, worldMatrix: engine.scene.elements[id].worldMatrix })) }));
          }
        } else if (request.command === 'group') {
          let groupId: string;
          do groupId = 'editor-group-' + ++nextGroupIdRef.current;
          while (engine.document.elements[groupId]);
          engine.transaction('Group selection', (tx) => tx.group(groupId, request.ids));
          select = [groupId];
          setStatus('Selection grouped');
        } else if (request.command === 'ungroup') {
          select = [];
          engine.transaction('Ungroup selection', (tx) => { select = tx.ungroup(request.ids[0]); });
          setStatus('Selection ungrouped');
        } else if (request.command === 'duplicate') {
          select = [];
          engine.transaction('Duplicate selection', (tx) => { select = tx.duplicate(request.ids, [32, 28]).roots; });
          setStatus('Selection duplicated');
        } else if (request.command === 'delete') {
          engine.transaction('Delete selection', (tx) => tx.removeMany(request.ids));
          select = [];
          setStatus('Selection deleted');
        } else {
          const locked = request.command === 'lock';
          engine.transaction(locked ? 'Lock selection' : 'Unlock selection', (tx) => tx.setLocked(request.ids, locked));
          select = request.ids;
          setStatus(locked ? 'Selection locked' : 'Selection unlocked');
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false, select });
        setDocument(engine.document);
        return;
      }
      if (request.kind === 'reconnect') {
        const receipt = engine.commitReconnect(request.command);
        const publication = engine.getPublication();
        const incorporated = publication.reconnectCoverage?.some((entry) =>
          entry.receipt.commandId === receipt.commandId && entry.disposition === 'incorporated');
        publish({ kind: 'reconnect', scene: prepare(), receipt });
        setStatus(receipt.status === 'rejected' ? 'Reconnect rejected · ' + receipt.reason
          : incorporated ? 'Connector reconnected' : 'Reconnect superseded');
      } else if (request.kind === 'action') {
        const { action } = request;
        if (action === 'b10-effect') {
          if (!observeColdEffect || engine.document.elements[B10_INPUT_TARGET]?.effect) {
            release();
            return;
          }
          const started = performance.now();
          const launchElapsedMs = b10LaunchElapsedMs();
          reportB10({ event: 'effect-requested', launchElapsedMs, effect: stripeShader.key });
          registerCanvasShaderEffect(engine, stripeShader);
          const installed = performance.now();
          applyB10FirstEffect(engine);
          const projected = performance.now();
          const { worldBounds, draw } = engine.scene.elements[B10_INPUT_TARGET];
          if (!worldBounds || draw[0]?.kind !== 'shape' || !draw[0].shaderFill) throw new Error('B10 shader projection is unavailable');
          const scene = prepare();
          const effect = { started, launchElapsedMs, stamp: scene.stamp, bounds: worldBounds,
            installMs: installed - started, projectionMs: projected - installed, pictureMs: performance.now() - projected };
          reportB10({ event: 'effect-prepared', effect: stripeShader.key, ...effect });
          observeColdEffect(effect, () => {
            try {
              publish({ kind: 'replace', scene, retainEditor: false });
              setDocument(engine.document);
            } catch (error) {
              release();
              reportB10({ event: 'effect-publication-failed', reason: String(error) });
            }
          });
          return;
        }
        if (action === 'save-svg' || action === 'clear-svg' || action === 'open-svg'
          || action === 'save-svg-plugin' || action === 'open-svg-plugin') {
          setTransferBusy(true);
          void runSvgAction(engine, action).then(({ status, changed }) => {
            if (changed) {
              publish({ kind: 'replace', scene: prepare(), retainEditor: false, select: [] });
              setDocument(engine.document);
            } else release();
            setStatus(status);
          }).catch((error: unknown) => {
            release();
            setStatus('SVG failed · ' + String(error));
          }).finally(() => setTransferBusy(false));
          return;
        } else if (action === 'copy-transfer' || action === 'paste-transfer' || action === 'save-transfer' || action === 'open-transfer') {
          setTransferBusy(true);
          void runTransfer(engine, action).then(({ status, select }) => {
            if (select) {
              publish({ kind: 'replace', scene: prepare(), retainEditor: false, select });
              setDocument(engine.document);
            } else release();
            setStatus(status);
          }).catch((error: unknown) => {
            release();
            setStatus('Transfer failed · ' + String(error));
          }).finally(() => setTransferBusy(false));
          return;
        } else if (action === 'reload') {
          engine.replaceDocument(engine.save());
          setStatus('JSON saved and reloaded');
        } else if (action === 'toggle-path-extension') {
          const installed = engine.scene.elements.source?.status === 'ready';
          if (installed) engine.unregister(ribbon.type);
          else engine.register(ribbon);
          setStatus(installed ? 'Controls unloaded' : 'Controls registered');
        } else if (action === 'toggle-shader') {
          const unavailable = engine.scene.elements.source.effectPluginUnavailable;
          if (unavailable) registerCanvasShaderEffect(engine, stripeShader);
          else engine.unregisterEffectPlugin(stripeShader.key);
          setStatus(unavailable ? 'Shader active' : 'Shader unavailable · Authored paint');
        } else if (action === 'change-shader-palette') {
          const effect = engine.document.elements.source.effect ?? stripeReference;
          const palette = isJsonObject(effect.options) && effect.options.palette === 'cool' ? 'warm' : 'cool';
          engine.transaction('Change shader palette', (tx) => tx.setEffect('source', { ...effect, options: { palette, band: 24 } }));
          setStatus('Shader palette · ' + palette);
        } else if (action === 'reject-shader') {
          const probes = [
            { definition: { ...stripeShader, key: 'example.invalid-sksl' as const, source: 'half4 main(float2 p) { return undeclared; }' },
              code: 'SHADER_COMPILATION_FAILED' },
            { definition: { ...stripeShader, key: 'example.invalid-shader-abi' as const,
              uniforms: [{ name: 'unknownColor', size: 3 as const }, ...stripeShader.uniforms.slice(1)] }, code: 'SHADER_ABI_MISMATCH' },
          ];
          for (const { definition, code } of probes) {
            try {
              registerCanvasShaderEffect(engine, definition);
              engine.unregisterEffectPlugin(definition.key);
              throw new Error('Invalid shader was installed');
            } catch (error) {
              if (!(error instanceof CanvasError) || error.code !== code) throw error;
            }
          }
          setStatus('Rejected invalid source and uniform layout');
        } else if (action === 'cycle-connector-route') {
          const wire = engine.document.elements.wire;
          const route = engine.scene.elements.wire?.connection?.route;
          if (!wire || !route || !isJsonObject(wire.props)) {
            release();
            return;
          }
          const props = wire.props;
          const next = connectorRoutes[(connectorRoutes.indexOf(route) + 1) % connectorRoutes.length];
          engine.transaction('Change connector route', (tx) => {
            tx.setProps(wire.id, { ...props, route: next });
          });
          setStatus('');
        } else if (action === 'replace-image') {
          const photo = engine.document.assets.photo;
          if (photo) engine.transaction('Replace photo', (tx) => tx.putAsset({ ...photo, version: photo.version + 1,
            contentId: 'sample-photo-b', uri: 'asset:replacement-photo', thumbnailUri: 'asset:damaged-photo' }));
          setStatus('Image replaced');
        } else if (action === 'remove-images') {
          engine.transaction('Remove photo uses', (tx) => {
            for (const id of ['source', 'contained', 'windows']) if (engine.document.elements[id]) tx.remove(id);
            if (engine.document.assets.photo) tx.removeAsset('photo');
          });
          setStatus('Shared image removed');
        } else if (action === 'resize-layout-frame') {
          const props = engine.document.elements.frame?.props;
          if (isJsonObject(props)) {
            const size = props.width === layoutFrameSmall.width ? layoutFrameLarge : layoutFrameSmall;
            engine.transaction('Resize layout frame', (tx) => tx.setProps('frame', { ...props, ...size }));
          }
          setStatus('Frame resized');
        } else if (action === 'apply-source-layout') {
          engine.transaction('Apply layout', (tx) => tx.applyLayout('source'));
          setStatus('Layout applied');
        } else if (action === 'cycle-flow') {
          const mode = engine.document.elements.frame.layout?.flow?.mode;
          const next = flowModes[(flowModes.findIndex((flow) => flow.mode === mode) + 1) % flowModes.length];
          engine.transaction('Change flow mode', (tx) => tx.setLayout('frame', { flow: next }));
          setStatus('Flow changed · ' + next.mode);
        } else if (action === 'toggle-layout-plugin') {
          if (engine.document.elements.frame.layout?.flow?.mode !== 'plugin') {
            engine.transaction('Use masonry layout', (tx) => tx.setLayout('frame', { flow: masonryFlow }));
          } else if (engine.scene.elements.frame.layoutPluginUnavailable) {
            engine.registerLayoutPlugin(masonryLayout);
          } else {
            engine.unregisterLayoutPlugin(masonryLayout.key);
          }
          setStatus(engine.scene.elements.frame.layoutPluginUnavailable ? 'Layout plugin unavailable · Built-in fallback' : 'Layout plugin active');
        } else if (action === 'measure-flow') {
          const props = engine.document.elements.source.props;
          if (isJsonObject(props) && typeof props.label === 'string') {
            const measurement = measureFlowCard(props.label);
            engine.applyMeasurements(engine.scene.stamp, { source: measurement });
            console.info('[Canvexa flow]', JSON.stringify({ event: 'measurement', measurement, stamp: engine.scene.stamp,
              frame: engine.scene.elements.frame.bounds, grid: engine.scene.elements.grid.worldMatrix.slice(4) }));
            setStatus('Measured text');
          }
        } else if (action === 'apply-flow') {
          engine.transaction('Apply flow', (tx) => tx.applyLayout('frame'));
          setStatus('Flow applied');
        } else if (action === 'move-persistence-source') {
          engine.transaction('Move source', (tx) => tx.transformSelection(['source'], [1, 0, 0, 1, 16, 0]));
          setStatus('Source moved');
        } else if (action === 'toggle-persistence-image') {
          const hasImage = !!engine.document.elements.image;
          engine.transaction(hasImage ? 'Remove image and asset' : 'Restore image and asset', (tx) => {
            if (hasImage) {
              tx.remove('image');
              tx.removeAsset('tile');
            } else {
              tx.putAsset({ id: 'tile', contentId: 'canvexa-fixture-tile', uri: 'asset:fixture-tile', version: 1 });
              tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
                props: { assetId: 'tile', width: 80, height: 80 } });
            }
          });
          setStatus(hasImage ? 'Image removed' : 'Image restored');
        } else if (action === 'toggle-frame-collapse') {
          const frame = engine.document.elements.frame;
          if (!frame) {
            release();
            return;
          }
          const collapsed = !frame.collapsed;
          const message = collapsed ? 'Collapse frame' : 'Expand frame';
          engine.transaction(message, (tx) => tx.setCollapsed('frame', collapsed));
          setStatus(collapsed ? 'Frame collapsed' : 'Frame expanded');
        } else if (action === 'cycle-stroke-alignment') {
          const props = engine.document.elements.source?.props;
          if (props && isJsonObject(props) && props.stroke && isJsonObject(props.stroke)) {
            const stroke = props.stroke;
            const alignment = stroke.alignment === 'inside' ? 'outside' : 'inside';
            engine.transaction('Change stroke alignment', (tx) => tx.setProps('source', { ...props, stroke: { ...stroke, alignment } }));
            setStatus('Stroke · ' + alignment);
          }
        } else if (action === 'cycle-paint-effects') {
          const blurred = engine.document.elements.blurred?.props, top = engine.document.elements['blend-top']?.props;
          if (blurred && isJsonObject(blurred) && top && isJsonObject(top)) {
            const currentEffects = blurred.effects;
            const inverted = currentEffects && isJsonObject(currentEffects) && currentEffects.filter === 'invert';
            const filter = inverted ? 'grayscale' : 'invert';
            const blend = inverted ? 'multiply' : 'screen';
            engine.transaction('Change paint effects', (tx) => {
              tx.setProps('blurred', { ...blurred, effects: { blur: 6, filter } });
              tx.setProps('blend-top', { ...top, effects: { blend } });
            });
            setStatus('Effects · ' + filter + ' / ' + blend);
          }
        } else if (action === 'toggle-effect-plugin') {
          if (!engine.document.elements.masked.effect) {
            engine.transaction('Apply channel swap effect', (tx) => {
              tx.setEffect('masked', channelSwapReference);
              tx.setEffect('shadow', channelSwapReference);
            });
          } else if (engine.scene.elements.masked.effectPluginUnavailable) {
            engine.registerEffectPlugin(channelSwapEffect);
          } else {
            engine.unregisterEffectPlugin(channelSwapEffect.key);
          }
          setStatus(engine.scene.elements.masked.effectPluginUnavailable ? 'Effect plugin unavailable · Authored paint' : 'Effect plugin active');
        } else if (action === 'cycle-star-tips' || action === 'reverse-arrow') {
          const element = engine.document.elements[action === 'cycle-star-tips' ? 'source' : 'arrow'];
          if (element && isJsonObject(element.props)) {
            const props = element.props;
            if (action === 'cycle-star-tips') {
              const tips = props.tips === 5 ? 8 : 5;
              engine.transaction('Change star tips', (tx) => tx.setProps(element.id, { ...props, tips }));
              setStatus('Star tips · ' + tips);
            } else {
              engine.transaction('Reverse arrow', (tx) => tx.setProps(element.id, { ...props, from: props.to, to: props.from }));
              setStatus('Arrow reversed');
            }
          }
        } else {
          engine[action]();
          setStatus('');
        }
        publish({ kind: 'replace', scene: prepare(), retainEditor: false });
      } else {
        const receipt = engine.commitTransform(request.command);
        const { coverage } = engine.getPublication();
        const incorporated = coverage.some((entry) => entry.receipt.commandId === receipt.commandId &&
          entry.disposition === 'incorporated');
        publish({ kind: 'drag', scene: prepare(), delivery: { receipt, incorporated } });
        console.info('[Canvexa M1]', JSON.stringify({
          event: 'drag-receipt', timestamp: Date.now(), sequence: receipt.sequence,
          status: receipt.status, documentRevision: engine.document.documentRevision,
        }));
        if (receipt.status === 'rejected') setStatus(receipt.reason);
      }
      setDocument(engine.document);
    } catch (error) {
      if (request.kind === 'edit' || request.kind === 'inspect'
        || (request.kind === 'appearance' && sameCanvasSceneStamp(request.command.base, engine.scene.stamp))
        || ((request.kind === 'selection-edit' || request.kind === 'affine-edit' || request.kind === 'pen-create')
        && engine.scene.stamp.sceneRevision === request.stamp.sceneRevision)) {
        release();
      } else {
        publish({ kind: 'fault', scene: prepare() });
        setDocument(engine.document);
      }
      setStatus(String(error));
    }
  }, [canObservePresentation, engine, fit, inspectorRouteRef, nextGroupIdRef, nextPenIdRef, observeColdEffect,
    prepare, publish, release, routeRef, setDocument, setEditor, setInspector, setStatus, setTransferBusy, width]);

  const cancelInspector = (model: CanvasInspectorModel) => {
    if (inspectorRouteRef.current !== model) return;
    inspectorRouteRef.current = null;
    setInspector(null);
    setStatus('Property edit cancelled');
    release();
  };

  const applyInspector = (model: CanvasInspectorModel, changes: JsonObject): string | undefined => {
    if (inspectorRouteRef.current !== model || handoff.stalled || handoff.stats.ordered) return 'The Inspector is unavailable.';
    if (!sameCanvasSceneStamp(model.stamp, engine.scene.stamp) || model.extensionRevision !== engine.extensionRevision) {
      return 'The canvas changed. Close and reopen Inspector.';
    }
    const { documentGeneration } = model.stamp;
    if (inspectorOriginRef.current.generation !== documentGeneration) inspectorOriginRef.current = { generation: documentGeneration, sequence: 0 };
    const sequence = inspectorOriginRef.current.sequence + 1;
    let receipt: ExtensionCommandReceipt;
    try {
      receipt = engine.dispatchCommand(canvasInspectorRequest(model, changes, 'benchmark-inspector', sequence));
    } catch (error) { return String(error); }
    inspectorOriginRef.current.sequence = sequence;
    if (receipt.status === 'rejected') {
      engine.acknowledgeExtensionCommand(receipt);
      return receipt.reason === 'INVALID_PROPS' ? 'These values are incompatible with the card.' : `Cannot apply properties (${receipt.reason}).`;
    }
    inspectorRouteRef.current = null;
    setInspector(null);
    if (receipt.commit) {
      try {
        publish({ kind: 'replace', scene: prepare(), retainEditor: false, inspectorReceipt: receipt });
        setStatus('Properties applied');
      } catch (error) {
        engine.acknowledgeExtensionCommand(receipt);
        release();
        setStatus(`Properties saved. Scene refresh failed (${String(error)}).`);
      }
      setDocument(engine.document);
    } else {
      engine.acknowledgeExtensionCommand(receipt);
      setStatus('Properties unchanged');
      release();
    }
    return undefined;
  };

  const commitEdit = (session: TextEditSession) => {
    if (handoff.stalled) return;
    const current = routeRef.current;
    if (current?.session !== session || current.retiringTo) return;
    try {
      const commit = session.commit();
      if (!commit) {
        setStatus('Label unchanged');
        closeEditor();
        return;
      }
      if (!current.placement) {
        const scene = prepare();
        routeRef.current = null;
        setEditor(null);
        setDocument(engine.document);
        setStatus(current.multiline ? 'Paragraph committed' : 'Label committed');
        publish({ kind: 'replace', scene, retainEditor: false });
        return;
      }
      const retiring = { ...current, retiringTo: engine.scene.stamp };
      routeRef.current = retiring;
      setEditor(retiring);
      setDocument(engine.document);
      publish({ kind: 'replace', scene: prepare(), retainEditor: true });
    } catch (error) {
      setStatus(String(error));
    }
  };

  const cancelEdit = () => {
    const current = routeRef.current;
    if (!current || current.retiringTo) return;
    current.session.cancel();
    setStatus('Label edit cancelled');
    closeEditor();
  };

  const onEditorActivationFailure = useCallback((session: TextEditSession, reason: string) => {
    const current = routeRef.current;
    if (current?.session !== session || current.retiringTo) return;
    if (session.snapshot.draftRevision === 0) {
      session.cancel();
      closeEditor();
    }
    setStatus(reason);
  }, [closeEditor, routeRef, setStatus]);

  const onEditorSceneObserved = useCallback((stamp: SceneStamp, routeEpoch: number) => {
    const current = routeRef.current;
    const expected = current?.retiringTo;
    const live = engine.scene.stamp;
    if (!current || !expected || expected.documentGeneration !== stamp.documentGeneration
      || expected.sceneRevision !== stamp.sceneRevision
      || live.documentGeneration !== stamp.documentGeneration || live.sceneRevision !== stamp.sceneRevision
      || routeEpoch !== current.session.snapshot.routeEpoch) return false;
    setStatus('Label committed');
    closeEditor();
    return true;
  }, [closeEditor, engine, routeRef, setStatus]);

  return { onAuthorRequest, cancelInspector, applyInspector, commitEdit, cancelEdit, onEditorActivationFailure, onEditorSceneObserved };
}
