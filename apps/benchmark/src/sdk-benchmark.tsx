import { CanvasEngine, getEditableCanvasImageCrop, isCanvasDescendant, isJsonObject, prepareCameraOverview, prepareCameraTimeline, prepareTransformTimeline,
  SELECTION_ARRANGEMENT_LABELS, type SelectionArrangement } from '@canvexa/core';
import { exampleCard } from '@canvexa/example-card';
import { CANVAS_RULER_INSETS, CanvasInspector, CanvasMiniMap, CanvasScrollbars, prepareCanvasAppearance } from '@canvexa/react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Skia, useFont, useImage, useTypeface, type SkImage, type SkTypefaceFontProvider } from 'react-native-skia';
import { SafeAreaView } from 'react-native-safe-area-context';

import tileAsset from '../assets/fixture-tile.png';
import rulerAsset from '../assets/noto-sans-latin.ttf';
import cjkAsset from '../assets/noto-sans-sc-fixture.ttf';
import { Control } from './control';
import { createAdvancedPaintEngine } from './fixtures/advanced-paint';
import { createAppearanceEngine } from './fixtures/appearance';
import { BASIC_WORLD_COLOR } from './fixtures/basic';
import { B03_ELEMENT_COUNT, B03_IMAGE_COUNT, createB03Engine } from './fixtures/b03';
import { B04_ELEMENT_COUNT, createB04Engine } from './fixtures/b04';
import { B05_CARD_COUNT, B05_EDGE_COUNT, B05_ELEMENT_COUNT, createB05Engine } from './fixtures/b05';
import { B10_CJK_FONT, B10_LATIN_FONT, createB10Engine } from './fixtures/b10';
import { createContainerClipsEngine } from './fixtures/container-clips';
import { createContainerEngine } from './fixtures/containers';
import { createExportEngine } from './fixtures/export';
import { createSvgEngine } from './fixtures/svg';
import { createFlowLayoutEngine } from './fixtures/flow-layout';
import { createGroupEditEngine } from './fixtures/group-edit';
import { createImageCropEngine } from './fixtures/image-crop';
import { createImageEngine } from './fixtures/images';
import { createInspectorEngine } from './fixtures/inspector';
import { createLayoutEngine } from './fixtures/layout';
import { createPaintEngine } from './fixtures/paint';
import { createPathEditEngine } from './fixtures/path-edit';
import { createPathExtensionEngine } from './fixtures/path-extension';
import { BACKGROUND, WORLD_HEIGHT, WORLD_WIDTH } from './fixtures/scene';
import { createShapeEngine } from './fixtures/shapes';
import { createSdkTextEngine } from './fixtures/sdk-text';
import { createSmartGuideEngine } from './fixtures/smart-guides';
import {
  createFloatingOriginEngine,
  createP1PaintIsolationEngine,
  FLOATING_ORIGIN_NEGATIVE_ANCHOR,
  FLOATING_ORIGIN_POSITIVE_ANCHOR,
  floatingOriginCameraFor,
} from './fixtures/stage4-probes';
import { createTimelineEngine } from './fixtures/timeline';
import { createVectorElementsEngine } from './fixtures/vector-elements';
import { createVectorLoadEngine, prepareVectorLoadCamera, VECTOR_LOAD, type VectorLoad } from './fixtures/vector-load';
import { createTopologyEngine, topologyTitle, TOPOLOGY_PROFILES, type TopologyProfile } from './fixtures/topology';
import { GraphiteHost, type RecordingStage, type SdkFrameSample } from './hosts/graphite-host';
import { useB03Probe } from './probes/b03';
import { useB03Lod } from './probes/b03-lod';
import { useVectorReplayProbe } from './probes/vector-replay';
import { observeB10Frame, useB10EffectProbe, useB10Probe, type ColdStart } from './probes/b10';
import { b05EditorHandoffAtLaunch, b10EffectAtLaunch, b10LaunchElapsedMs, drawableProbeAtLaunch, editorHandoffProbeAtLaunch, reportB10, reportEditorHandoffProbe, usePresentationProbe } from './probes/presentation-probe';
import { useTopologyProbe } from './probes/topology';
import { useSdkInteraction } from './sdk-interaction';
import { useSdkExports } from './sdk-export-controls';
import { useSdkPersistence } from './sdk-persistence';
import type { SdkRenderFrame } from './sdk-scene';
import { SdkSemantics } from './sdk-semantics';
import { useSdkStall } from './sdk-stall';
import { SdkParagraphEditor, SdkTextEditor } from './sdk-text-editor';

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
    tx.create({ id: 'other-group', type: 'group', transform: { matrix: [1, 0, 0, 1, 388, 395] } });
    tx.create({ id: 'alternate', type: exampleCard.type, parentId: 'other-group',
      props: { label: 'Alternate card', allowOutput: true } });
    tx.create({ id: 'image', type: 'image', transform: { matrix: [1, 0, 0, 1, 76, 330] },
      props: { assetId: 'tile', width: 80, height: 80 } });
    tx.connect('wire', { elementId: 'source', portId: 'out' }, { elementId: 'target', portId: 'in' }, '0-wire', {
      label: 'Depends on', style: { arrowheads: 'target' },
    });
  });
  engine.replaceDocument(engine.save());
  return engine;
}

export type SdkMode = 'sdk' | 'topology' | 'shapes' | 'containers' | 'paint' | 'images' | 'b03' | 'b04' | 'b05' | 'b10' | VectorLoad
  | 'raster-pressure' | 'layout' | 'flow' | 'export' | 'text' | 'timeline' | 'vector' | 'advanced-paint' | 'p1-paint-isolation'
  | 'floating-origin' | 'container-clips'
  | 'camera-widgets' | 'smart-guides' | 'persistence' | 'transfer' | 'svg' | 'path-edit' | 'path-extension'
  | 'group-edit' | 'image-crop' | 'inspector' | 'appearance';

const modeTitle: Record<SdkMode, string> = {
  sdk: 'M1 SDK · GraphiteView', topology: 'B09 Topology', shapes: 'Standard shapes', containers: 'Containers', paint: 'Paint styles',
  images: 'Image assets', b03: 'B03 Images', b04: 'B04 Editor', layout: 'Layout constraints', flow: 'Flow layout',
  b02: 'B02 Standard', b05: 'B05 Native', b06: 'B06 High Refresh', b10: 'B10 Cold',
  'raster-pressure': 'B07 Raster pressure',
  export: 'Image export', text: 'Text paragraphs', timeline: 'Transform timeline', vector: 'Vector elements', 'advanced-paint': 'Advanced paint',
  'p1-paint-isolation': 'P1 Paint & Masks', 'floating-origin': 'Floating Origin ±1M',
  'container-clips': 'Container clips', 'camera-widgets': 'Camera widgets', 'smart-guides': 'Smart guides', persistence: 'Document autosave',
  transfer: 'Clipboard & package', svg: 'SVG exchange', 'path-edit': 'Path editing',
  'group-edit': 'Group editing',
  'image-crop': 'Image cropping', 'path-extension': 'Custom control points', inspector: 'Custom Inspector', appearance: 'Appearance timeline',
};

const basicSurface = Skia.Color(BASIC_WORLD_COLOR);
const selectionTransition = { translation: [44, 16], rotation: Math.PI / 10, scale: [1.08, 0.96] } as const;
const cameraTour = prepareCameraTimeline([
  { center: [134, 184], zoom: 2.4, durationMs: 1_050, holdMs: 600 },
  { center: [457, 301], zoom: 2.8, durationMs: 1_500, holdMs: 500 },
  { center: [296, 247], zoom: 0.9, durationMs: 1_250 },
]);
const arrangementButtons = [
  ['align-left', 'Left'], ['align-center-x', 'Center X'], ['align-right', 'Right'],
  ['align-top', 'Top'], ['align-center-y', 'Center Y'], ['align-bottom', 'Bottom'],
  ['distribute-x', 'Equal X gap'], ['distribute-y', 'Equal Y gap'],
] as const satisfies readonly (readonly [SelectionArrangement, string])[];

function SdkStage({ width, tile, onBack, mode, profile, onNextProfile, onSwitchTopology, persistence, transfer, cold }: {
  width: number; tile: SkImage; onBack: () => void; mode: SdkMode; profile?: TopologyProfile;
  onNextProfile?: () => void; onSwitchTopology?: () => void;
  persistence?: ReturnType<typeof useSdkPersistence>;
  transfer?: { readonly engine: CanvasEngine; readonly destination: boolean; readonly onSwitch: () => void };
  cold?: { readonly start: ColdStart; readonly fonts: SkTypefaceFontProvider };
}) {
  const rasterPressure = mode === 'raster-pressure';
  const cameraWidgets = mode === 'camera-widgets';
  const smartGuides = mode === 'smart-guides';
  const rulerFont = useFont(cameraWidgets ? rulerAsset : null, 10);
  const hasImageLoad = mode === 'b03' || rasterPressure;
  const isB05 = mode === 'b05';
  const vectorLoad = mode === 'b02' || mode === 'b06' ? mode : null;
  const vectorLoadCamera = useMemo(() => vectorLoad ? prepareVectorLoadCamera(width) : null, [vectorLoad, width]);
  const imageProfile = rasterPressure ? 'B07 raster' : 'B03';
  const [{ engine, seedMs }] = useState(() => {
    if (transfer) return { engine: transfer.engine, seedMs: 0 };
    if (persistence?.session) return { engine: persistence.session.engine, seedMs: 0 };
    if (profile) return { engine: createTopologyEngine(profile), seedMs: 0 };
    if (cold) {
      const start = performance.now();
      const engine = createB10Engine();
      return { engine, seedMs: performance.now() - start };
    }
    if (vectorLoad) {
      const start = performance.now();
      const engine = createVectorLoadEngine(vectorLoad);
      return { engine, seedMs: performance.now() - start };
    }
    if (hasImageLoad || isB05 || mode === 'b04') {
      const start = performance.now();
      const engine = hasImageLoad ? createB03Engine() : isB05 ? createB05Engine() : createB04Engine();
      return { engine, seedMs: performance.now() - start };
    }
    const make = mode === 'containers' ? createContainerEngine : mode === 'paint' ? createPaintEngine
      : mode === 'layout' ? createLayoutEngine : mode === 'flow' ? createFlowLayoutEngine : mode === 'export' ? createExportEngine
        : mode === 'svg' ? createSvgEngine
        : mode === 'path-edit' ? createPathEditEngine : mode === 'path-extension' ? createPathExtensionEngine
          : mode === 'group-edit' ? createGroupEditEngine
          : mode === 'image-crop' ? createImageCropEngine : mode === 'inspector' ? createInspectorEngine
      : mode === 'images' ? createImageEngine : mode === 'shapes' ? createShapeEngine : mode === 'text' ? createSdkTextEngine
        : mode === 'timeline' ? createTimelineEngine : mode === 'appearance' ? createAppearanceEngine : mode === 'vector' ? createVectorElementsEngine
          : mode === 'advanced-paint' ? createAdvancedPaintEngine
            : mode === 'p1-paint-isolation' ? createP1PaintIsolationEngine
              : mode === 'floating-origin' ? createFloatingOriginEngine
            : mode === 'container-clips' ? createContainerClipsEngine : mode === 'smart-guides' ? createSmartGuideEngine : makeDocument;
    return { engine: make(), seedMs: 0 };
  });
  const isB04 = mode === 'b04';
  const selectionLoad = profile?.kind === 'selection';
  const groupTools = mode === 'sdk' || mode === 'containers' || mode === 'shapes' || mode === 'layout' || mode === 'flow'
    || mode === 'text' || mode === 'timeline' || mode === 'appearance' || mode === 'vector' || mode === 'container-clips' || mode === 'svg'
    || mode === 'path-edit' || mode === 'path-extension' || mode === 'group-edit' || mode === 'image-crop' || mode === 'inspector'
    || smartGuides || isB04 || selectionLoad;
  const selectionTools = groupTools || mode === 'images';
  const topologyProfile = isB04 ? 'editor-100' : profile?.id;
  const topologyFixture = isB04 ? 'B04' : 'B09';
  const probe = usePresentationProbe();
  const { effectPhase, observeEffect } = useB10EffectProbe(probe.sample);
  const {
    resourceLedger,
    frame, gesture, camera, navigateCamera, requestCameraPlayback, document, status, transferBusy, imageStatus, prepareMs, zoom, motionLabel, editor, selectedIds, gridEnabled,
    requestCamera, requestCameraPose, toggleGrid, toggleSnap, snapEnabled, toggleMultiSelect, multiSelectEnabled, selectParentGroup, requestSelectionEdit, requestArrangement,
    groupPath, requestGroupEditing,
    tool, toggleEditorTool, flipSelection, transitioning, startSelectionTransition, cancelSelectionTransition, controlTimeline, timelineState,
    runLod, requestOriginals, pinImages, requestAction, requestEdit, requestSemanticAction, requestDefinitionUpdate,
    requestProjectionBurst, projectionPressure, producerHoldUntil, observeProjection,
    commitEdit, cancelEdit, inspector, requestInspector, applyInspector, cancelInspector,
    onEditorActivationFailure, onEditorSceneObserved,
  } = useSdkInteraction(engine, width, tile, probe.available, topologyProfile, topologyFixture,
    hasImageLoad || isB04 || isB05 || selectionLoad || vectorLoad !== null, selectionTools,
    rasterPressure ? { bytes: 16 * 1024 * 1024, encodedBytes: 96 * 1024 } : undefined, smartGuides, cold?.fonts, cold ? observeEffect : undefined);
  const pendingLimit = useVectorReplayProbe(vectorLoad, probe.parent, motionLabel,
    () => { if (vectorLoadCamera) requestCameraPlayback('play', vectorLoadCamera); });
  const coldPhase = useB10Probe(cold?.start, probe.sample, seedMs, prepareMs, selectedIds);
  const autoEffectRequested = useRef(false);
  useEffect(() => {
    if (!cold || !b10EffectAtLaunch || coldPhase !== 'normal-quality' || autoEffectRequested.current) return;
    autoEffectRequested.current = true;
    reportB10({ event: 'effect-probe-trigger', source: 'launch-diagnostic' });
    requestAction('b10-effect');
  }, [cold, coldPhase, requestAction]);
  const reportColdLayout = useCallback(() => {
    if (cold) reportB10({ event: 'host-layout', elapsedMs: performance.now() - cold.start.started,
      launchElapsedMs: b10LaunchElapsedMs() });
  }, [cold]);
  const canExport = mode === 'export' || mode === 'advanced-paint' || mode === 'p1-paint-isolation' || mode === 'container-clips' || mode === 'svg'
    || mode === 'image-crop' || mode === 'path-edit';
  const exports = useSdkExports(engine, tile, pinImages, canExport, resourceLedger);
  const { stall, armed, report, onSubmit } = useSdkStall();
  const { onFrame: onTopologyFrame, summary } = useTopologyProbe(topologyProfile, topologyFixture);
  const b03 = useB03Probe(hasImageLoad, imageProfile);
  const observeLod = useB03Lod(hasImageLoad, requestOriginals, imageProfile);
  const sampleB03 = b03.onFrame;
  const onB03Frame = useCallback((frame: SdkRenderFrame, observed: SdkFrameSample) => {
    'worklet';
    observeLod(frame, observed);
    sampleB03(frame, observed);
    if (rasterPressure) observeProjection(frame, observed);
  }, [observeLod, observeProjection, rasterPressure, sampleB03]);
  useEffect(() => {
    if (!prepareMs) return;
    if (hasImageLoad) console.info(`[Canvexa ${imageProfile}]`, JSON.stringify({ event: 'prepared', seedMs, prepareMs, elements: B03_ELEMENT_COUNT }));
    if (isB04) console.info('[Canvexa B04]', JSON.stringify({ event: 'prepared', seedMs, prepareMs, elements: B04_ELEMENT_COUNT }));
    if (isB05) console.info('[Canvexa B05]', JSON.stringify({ event: 'prepared', seedMs, prepareMs,
      elements: B05_ELEMENT_COUNT, visibleCards: B05_CARD_COUNT, edges: B05_EDGE_COUNT }));
    if (vectorLoad) {
      const { elements, columns, rows, edges } = VECTOR_LOAD[vectorLoad];
      console.info(`[Canvexa ${vectorLoad.toUpperCase()}]`, JSON.stringify({ event: 'prepared',
        elements, initialVisibleShapes: columns * rows, edges, seedMs, prepareMs }));
    }
  }, [hasImageLoad, imageProfile, isB04, isB05, prepareMs, seedMs, vectorLoad]);
  const injectFailure = useSharedValue<RecordingStage | null>(null);
  const [failure, setFailure] = useState('');
  const onFault = useCallback((stage: string, detail: string) => setFailure(stage + ' · ' + detail), []);
  const onStats = useCallback(() => {}, []);
  const source = document.elements.source;
  const animation = source?.animation;
  const timeline = useMemo(() => animation ? prepareTransformTimeline(animation) : undefined, [animation]);
  const matrix = source?.transform.matrix;
  const sourceProps = source && isJsonObject(source.props) ? source.props : null;
  const label = source && isJsonObject(source.props) ? source.props.label : null;
  const wire = document.elements.wire;
  const connectorRoute = wire && isJsonObject(wire.props) ? wire.props.route : null;
  const selected = document.elements[selectedIds[0]];
  const canCropImage = selectionTools && selectedIds.length === 1 && !!selected && !!getEditableCanvasImageCrop(engine, selected.id);
  const scene = engine.scene;
  const appearance = useMemo(() => {
    if (mode !== 'appearance' || scene.elements.source?.locked || !scene.elements.source) return null;
    return prepareCanvasAppearance(engine, 'source');
  }, [engine, mode, scene]);
  const duration = Math.max(timeline?.durationMs ?? 0, appearance?.durationMs ?? 0);
  const activeFlow = document.elements.frame?.layout?.flow;
  const flowFallback = scene.elements.frame?.layoutPluginUnavailable;
  const hasEffectPlugin = document.elements.masked?.effect;
  const effectFallback = scene.elements.masked?.effectPluginUnavailable;
  const shaderFallback = scene.elements.source?.effectPluginUnavailable;
  const overview = useMemo(() => cameraWidgets ? prepareCameraOverview(scene) : null, [cameraWidgets, scene]);
  const viewport = [width, width * WORLD_HEIGHT / WORLD_WIDTH] as const;
  const scope = groupPath?.documentGeneration === scene.stamp.documentGeneration ? groupPath : null;
  const activeGroup = scope?.groups.at(-1);
  const groupId = activeGroup && scene.elements[activeGroup.id]?.elementGeneration === activeGroup.elementGeneration ? activeGroup.id : undefined;
  const sourceInScope = groupId === undefined || isCanvasDescendant(document.elements, 'source', groupId);
  const sourceProtected = scene.elements.source?.locked || scene.elements.source?.hasLockedDescendant;
  const canChangeSelection = selectedIds.length > 0 && selectedIds.every((id) => {
    const element = scene.elements[id];
    return element && !element.locked && !element.hasLockedDescendant;
  });
  const unlocking = selectedIds.length > 0 && selectedIds.every((id) => document.elements[id]?.locked);
  const canToggleLock = unlocking ? selectedIds.every((id) => {
    for (let parent = document.elements[id].parentId; parent !== null; parent = document.elements[parent].parentId) {
      if (document.elements[parent].locked && !selectedIds.includes(parent)) return false;
    }
    return true;
  }) : selectedIds.length > 0 && selectedIds.every((id) => scene.elements[id] && !scene.elements[id].locked);
  const canGroup = selectedIds.length > 1 && selected !== undefined && selectedIds.every((id) => {
    const record = document.elements[id];
    return record && record.type !== 'connector' && record.parentId === selected.parentId;
  });
  const canUngroup = selectedIds.length === 1 && selected?.type === 'group' && selected.version === 1
    && isJsonObject(selected.props) && (selected.props.opacity === undefined || selected.props.opacity === 1);
  const canEnterGroup = selectedIds.length === 1 && selected?.type === 'group' && selected.version === 1 && tool !== 'pen'
    && scene.elements[selected.id]?.status === 'ready' && !scene.elements[selected.id].locked && scene.elements[selected.id].effectiveOpacity !== 0;
  let parentGroup = groupTools && selectedIds.length === 1 && selected?.parentId ? document.elements[selected.parentId] : undefined;
  while (parentGroup && (parentGroup.type !== 'group' || parentGroup.version !== 1)) {
    parentGroup = parentGroup.parentId ? document.elements[parentGroup.parentId] : undefined;
  }
  if (parentGroup?.id === groupId) parentGroup = undefined;
  const editing = editor !== null || inspector !== null;
  const journal = persistence?.status;
  const touring = motionLabel === 'Tour' || motionLabel === 'Tour paused';
  const retiringTo = editor?.retiringTo;
  const routeEpoch = editor?.session.snapshot.routeEpoch;
  const retiring = retiringTo != null;
  const sample = probe.sample;
  const editorProbe = (editorHandoffProbeAtLaunch && mode === 'sdk') || (b05EditorHandoffAtLaunch && isB05);
  const observeB05Editor = useCallback((event: string, fields: Record<string, unknown>) => {
    console.info('[Canvexa B05]', JSON.stringify({ event, ...fields }));
    if (b05EditorHandoffAtLaunch) reportEditorHandoffProbe(event, fields);
  }, []);
  const probeStarted = useRef(false);
  useEffect(() => {
    if (!editorProbe) return;
    const start = (state: typeof AppState.currentState) => {
      if (state !== 'active' || probeStarted.current) return;
      probeStarted.current = true;
      requestEdit('source');
    };
    const listener = AppState.addEventListener('change', start);
    start(AppState.currentState);
    return () => listener.remove();
  }, [editorProbe, requestEdit]);
  useEffect(() => {
    if (editorProbe && probeStarted.current && !editing && document.documentRevision > 1) {
      reportEditorHandoffProbe('editor-overlay-removed', { documentRevision: document.documentRevision });
    }
  }, [document.documentRevision, editing, editorProbe]);
  useEffect(() => {
    if (drawableProbeAtLaunch && !cold) sample(undefined, 'drawable');
  }, [cold, sample]);
  const checkEditorPresentation = useCallback(() => {
    if (!retiringTo || routeEpoch === undefined) return;
    sample({ stamp: retiringTo, routeEpoch, onObserved: onEditorSceneObserved });
  }, [onEditorSceneObserved, retiringTo, routeEpoch, sample]);
  useEffect(checkEditorPresentation, [checkEditorPresentation]);
  return (
    <>
      <View style={styles.controls}>
        <Control label="Back" testID="sdk-back" disabled={editing || transferBusy} onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title} testID={profile ? 'b09-profile' : undefined}>
          {profile ? 'B09 · ' + topologyTitle(profile) : modeTitle[mode]}
        </Text>
      </View>
      <View style={styles.controls}>
        <Control label="Undo" testID="sdk-undo" disabled={editing || !engine.canUndo} onPress={() => requestAction('undo')} />
        <Control label="Redo" testID="sdk-redo" disabled={editing || !engine.canRedo} onPress={() => requestAction('redo')} />
        <Control label="Stall JS 8 s" testID="sdk-stall" disabled={editing || armed} onPress={stall} />
      </View>
      <View style={styles.commandControls}>
        {mode === 'inspector' && <Control label="Inspect selection" testID="sdk-open-inspector"
          disabled={editing || armed || selectedIds.length !== 1 || !selected || !scene.elements[selected.id]?.inspector}
          onPress={requestInspector} />}
        {profile && onNextProfile ? <Control label="Next load" testID="b09-next" disabled={armed} onPress={onNextProfile} />
          : editor ? editor.placement && <Control label="Cancel edit" testID="sdk-cancel-text" disabled={retiring} onPress={cancelEdit} />
          : (mode === 'sdk' || mode === 'text' || isB05 || cameraWidgets) &&
            <Control label={mode === 'text' ? 'Edit source text' : 'Edit source label'} testID="sdk-edit-text"
              disabled={armed || sourceProtected || !sourceInScope} onPress={() => requestEdit('source')} />}
        {profile && onSwitchTopology && <Control label={selectionLoad ? 'Degree & depth' : 'Selection loads'} testID="b09-switch-loads"
          disabled={armed} onPress={onSwitchTopology} />}
        {mode === 'layout' && <>
          <Control label="Resize frame" testID="layout-resize" disabled={editing || armed || !!groupId || !scene.elements.frame
            || scene.elements.frame.locked || scene.elements.frame.hasLockedDescendant} onPress={() => requestAction('resize-layout-frame')} />
          <Control label="Apply layout" testID="layout-apply" disabled={editing || armed || !!groupId || !source?.layout || sourceProtected}
            onPress={() => requestAction('apply-source-layout')} />
        </>}
        {mode === 'flow' && <>
          <Control label="Cycle flow" testID="flow-cycle" disabled={editing || armed || !!groupId || !document.elements.frame?.layout?.flow}
            onPress={() => requestAction('cycle-flow')} />
          <Control label="Measure text" testID="flow-measure" disabled={editing || armed || !!groupId || !source}
            onPress={() => requestAction('measure-flow')} />
          <Control label="Apply flow" testID="flow-apply" disabled={editing || armed || !!groupId || !activeFlow || flowFallback}
            onPress={() => requestAction('apply-flow')} />
          <Control label={activeFlow?.mode !== 'plugin' ? 'Use masonry layout' : flowFallback ? 'Register layout plugin' : 'Unload layout plugin'}
            testID="flow-plugin" disabled={editing || armed || !!groupId} onPress={() => requestAction('toggle-layout-plugin')} />
        </>}
        {(mode === 'timeline' || mode === 'appearance') && duration > 0 && <>
          <Control label={timelineState === 'playing' ? 'Pause timeline' : timelineState === 'paused' ? 'Resume timeline' : 'Play timeline'}
            testID="timeline-play" disabled={armed || sourceProtected || !sourceInScope}
            onPress={() => controlTimeline('source', timeline, timelineState === 'playing' ? 'pause' : 'play', 0, appearance ?? undefined)} />
          <Control label="Seek 50%" testID="timeline-seek" disabled={armed || sourceProtected || !sourceInScope}
            onPress={() => controlTimeline('source', timeline, 'seek', duration / 2, appearance ?? undefined)} />
          <Control label="Cancel timeline" testID="timeline-cancel" disabled={timelineState === 'idle' || armed}
            onPress={cancelSelectionTransition} />
        </>}
        {(mode === 'path-edit' || mode === 'path-extension') && <Control
          label={mode === 'path-edit' ? 'Edit path points' : 'Edit custom controls'} testID="path-edit-tool" selected={tool === 'path'}
          disabled={armed || scene.elements.source?.status !== 'ready'} onPress={() => toggleEditorTool('path')} />}
        {mode === 'path-edit' && <>
          <Control label={shaderFallback ? 'Register shader' : 'Unload shader'} testID="path-shader-toggle"
            disabled={armed || !!groupId || !source} onPress={() => requestAction('toggle-shader')} />
          <Control label="Change shader palette" testID="path-shader-palette" disabled={armed || !!shaderFallback || sourceProtected}
            onPress={() => requestAction('change-shader-palette')} />
          <Control label="Reject invalid shaders" testID="path-shader-reject" disabled={armed}
            onPress={() => requestAction('reject-shader')} />
          <Control label="Export shader PNG" testID="path-shader-export" disabled={exports.pending || armed}
            onPress={() => exports.start('region')} />
        </>}
        {mode === 'path-extension' && <Control label={scene.elements.source?.status === 'ready' ? 'Unload controls' : 'Register controls'}
          testID="path-extension-toggle" disabled={armed || !!groupId} onPress={() => requestAction('toggle-path-extension')} />}
        {mode === 'image-crop' && <Control label="Export crop PNG" testID="crop-export" disabled={editing || armed || exports.pending}
          onPress={() => exports.start('region')} />}
        {mode === 'vector' && <>
          <Control label={tool === 'pen' ? 'Select' : 'Draw pen'} testID="vector-pen" selected={tool === 'pen'}
            disabled={armed || !!groupId} onPress={() => toggleEditorTool('pen')} />
          <Control label="Change star tips" testID="vector-star" disabled={armed || !!groupId || sourceProtected}
            onPress={() => requestAction('cycle-star-tips')} />
          <Control label="Reverse arrow" testID="vector-arrow" disabled={armed || !!groupId || scene.elements.arrow?.locked}
            onPress={() => requestAction('reverse-arrow')} />
        </>}
        {mode === 'advanced-paint' && <>
          <Control label="Change stroke alignment" testID="advanced-stroke" disabled={armed || sourceProtected}
            onPress={() => requestAction('cycle-stroke-alignment')} />
          <Control label="Change effects" testID="advanced-effects"
            disabled={armed || scene.elements.blurred?.locked || scene.elements['blend-top']?.locked}
            onPress={() => requestAction('cycle-paint-effects')} />
          <Control label="Export paint PNG" testID="advanced-export" disabled={exports.pending || armed}
            onPress={() => exports.start('region')} />
          <Control label={!hasEffectPlugin ? 'Apply effect plugin' : effectFallback ? 'Register effect plugin' : 'Unload effect plugin'}
            testID="advanced-effect-plugin" disabled={armed || scene.elements.masked?.locked || scene.elements.shadow?.locked}
            onPress={() => requestAction('toggle-effect-plugin')} />
        </>}
        {mode === 'p1-paint-isolation' && (
          <Control label="Export P1 Paint PNG" testID="p1-paint-export" disabled={exports.pending || armed}
            onPress={() => exports.start('region')} />
        )}
        {mode === 'floating-origin' && <>
          <Control label="+1M @ 1×" testID="floating-origin-pos-1x" disabled={editing || armed}
            onPress={() => requestCameraPose(floatingOriginCameraFor(FLOATING_ORIGIN_POSITIVE_ANCHOR, 1, viewport[0], viewport[1]))} />
          <Control label="+1M @ 32×" testID="floating-origin-pos-32x" disabled={editing || armed}
            onPress={() => requestCameraPose(floatingOriginCameraFor(FLOATING_ORIGIN_POSITIVE_ANCHOR, 32, viewport[0], viewport[1]))} />
          <Control label="+1M @ 1/64×" testID="floating-origin-pos-min" disabled={editing || armed}
            onPress={() => requestCameraPose(floatingOriginCameraFor(FLOATING_ORIGIN_POSITIVE_ANCHOR, 1 / 64, viewport[0], viewport[1]))} />
          <Control label="-1M @ 32×" testID="floating-origin-neg-32x" disabled={editing || armed}
            onPress={() => requestCameraPose(floatingOriginCameraFor(FLOATING_ORIGIN_NEGATIVE_ANCHOR, 32, viewport[0], viewport[1]))} />
        </>}
        {mode === 'container-clips' && <>
          <Control label={document.elements.frame?.collapsed ? 'Expand frame' : 'Collapse frame'} testID="clip-collapse"
            disabled={editing || armed || !!groupId || !scene.elements.frame || scene.elements.frame.locked || scene.elements.frame.hasLockedDescendant}
            onPress={() => requestAction('toggle-frame-collapse')} />
          <Control label="Export clip PNG" testID="clip-export" disabled={exports.pending || editing || armed}
            onPress={() => exports.start('region')} />
        </>}
        {cameraWidgets && <>
          <Control label="Play tour" testID="camera-tour-play" disabled={editing || armed}
            onPress={() => requestCameraPlayback('play', cameraTour)} />
          <Control label={motionLabel === 'Tour paused' ? 'Resume tour' : 'Pause tour'} testID="camera-tour-pause"
            disabled={editing || armed || !touring}
            onPress={() => requestCameraPlayback(motionLabel === 'Tour paused' ? 'resume' : 'pause', cameraTour)} />
          <Control label="Seek 50%" testID="camera-tour-seek" disabled={editing || armed || !touring}
            onPress={() => requestCameraPlayback('seek', cameraTour, cameraTour.durationMs / 2)} />
        </>}
        {journal && <>
          <Control label="Move source" testID="persistence-move" disabled={editing || armed || sourceProtected}
            onPress={() => requestAction('move-persistence-source')} />
          <Control label={document.elements.image ? 'Remove image' : 'Restore image'} testID="persistence-image" disabled={editing || armed}
            onPress={() => requestAction('toggle-persistence-image')} />
          {journal.phase === 'error' && <Control label="Retry save" testID="persistence-retry"
            onPress={() => { void persistence?.session?.autosave.flush().catch(() => {}); }} />}
        </>}
        {transfer && <>
          <Control label={transfer.destination ? 'Source board' : 'Target board'} testID="transfer-switch"
            disabled={editing || transferBusy || armed} onPress={transfer.onSwitch} />
          {transfer.destination ? <>
            <Control label="Paste sample" testID="transfer-paste" disabled={editing || transferBusy || armed}
              onPress={() => requestAction('paste-transfer')} />
            <Control label="Open package" testID="transfer-open" disabled={editing || transferBusy || armed}
              onPress={() => requestAction('open-transfer')} />
          </> : <>
            <Control label="Copy sample" testID="transfer-copy" disabled={editing || transferBusy || armed}
              onPress={() => requestAction('copy-transfer')} />
            <Control label="Save package" testID="transfer-save" disabled={editing || transferBusy || armed}
              onPress={() => requestAction('save-transfer')} />
          </>}
        </>}
        <Control label="Save & reload" testID="sdk-reload" disabled={editing || armed} onPress={() => requestAction('reload')} />
        <SdkSemantics scene={scene} elements={document.elements} selectedIds={selectedIds} groupId={groupId} disabled={editing || armed}
          status={status} editor={editor?.source === 'semantics' ? editor : null} onAction={requestSemanticAction}
          onCancel={cancelEdit} onCommit={commitEdit} onActivationFailure={onEditorActivationFailure} />
      </View>
      {journal && <Text style={styles.text} testID="persistence-status" accessibilityLiveRegion="polite">
        {journal.phase === 'error' ? `Autosave failed · ${String(journal.error)}` : journal.phase === 'saved'
          ? `Saved Revision ${journal.persistedRevision} · Journal ${journal.sequence} · ${journal.records} records · ${journal.lastWrite}`
          : journal.phase === 'writing' ? 'Saving document' : 'Save pending'}
      </Text>}
      {transfer && <Text testID="transfer-state" style={styles.text}>
        {transfer.destination ? 'Target' : 'Source'} · Revision {document.documentRevision} · {Object.keys(document.elements).length} elements
        {' · '}{Object.keys(document.assets).length} assets · {imageStatus.ready} local images ready
      </Text>}
      {mode === 'sdk' && <View style={styles.commandControls}>
        <Control label="Swap card definition" testID="sdk-definition-swap" disabled={editing || armed}
          onPress={() => requestDefinitionUpdate(false)} />
        <Control label="Reject card definition" testID="sdk-definition-reject" disabled={editing || armed}
          onPress={() => requestDefinitionUpdate(true)} />
      </View>}
      {(mode === 'images' || mode === 'export') && <View style={styles.controls}>
        <Control label="Replace photo" testID="sdk-replace-image" disabled={armed || !document.assets.photo}
          onPress={() => requestAction('replace-image')} />
        <Control label="Remove photo" testID="sdk-remove-images" disabled={armed || !document.assets.photo}
          onPress={() => requestAction('remove-images')} />
      </View>}
      {mode === 'export' && <View style={styles.cameraControls}>
        <Control label="PNG region" testID="export-region" disabled={exports.pending || editing} onPress={() => exports.start('region')} />
        <Control label="JPEG element" testID="export-element" disabled={exports.pending || editing} onPress={() => exports.start('element')} />
        <Control label="WebP region" testID="export-webp" disabled={exports.pending || editing} onPress={() => exports.start('webp')} />
        <Control label="Placeholder" testID="export-placeholder" disabled={exports.pending || editing}
          onPress={() => exports.start('placeholder')} />
        <Control label="Short wait" testID="export-deadline" disabled={exports.pending || editing} onPress={() => exports.start('deadline')} />
        {exports.pending && <Control label="Cancel export" testID="export-cancel" onPress={exports.cancel} />}
      </View>}
      {mode === 'svg' && <>
        <View style={styles.cameraControls}>
          <Control label="Save SVG" testID="svg-save" disabled={exports.pending || editing || transferBusy || !!groupId} onPress={() => requestAction('save-svg')} />
          <Control label="Clear" testID="svg-clear" disabled={exports.pending || editing || transferBusy || !!groupId} onPress={() => requestAction('clear-svg')} />
          <Control label="Import saved SVG" testID="svg-open" disabled={exports.pending || editing || transferBusy || !!groupId} onPress={() => requestAction('open-svg')} />
          <Control label="Save via plugin" testID="svg-plugin-save" disabled={exports.pending || editing || transferBusy || !!groupId}
            onPress={() => requestAction('save-svg-plugin')} />
          <Control label="Import via plugin" testID="svg-plugin-open" disabled={exports.pending || editing || transferBusy || !!groupId}
            onPress={() => requestAction('open-svg-plugin')} />
        </View>
        <View style={styles.cameraControls}>
          <Control label="PNG region" testID="export-region" disabled={exports.pending || editing || transferBusy} onPress={() => exports.start('region')} />
          <Control label="Lossless WebP" testID="export-webp" disabled={exports.pending || editing || transferBusy} onPress={() => exports.start('webp')} />
          <Control label="Lossy WebP" testID="export-webp-lossy" disabled={exports.pending || editing || transferBusy}
            onPress={() => exports.start('webp-lossy')} />
        </View>
      </>}
      {hasImageLoad && <View style={styles.controls}>
        <Control label={b03.running ? 'Sampling' : 'Sample 8 s'} testID="b03-sample"
          disabled={b03.running || imageStatus.ready !== B03_IMAGE_COUNT} onPress={b03.start} />
        <Control label="Run LOD check" testID="b03-lod-check" disabled={b03.running || imageStatus.ready !== B03_IMAGE_COUNT}
          onPress={() => { b03.start(); runLod(); }} />
        {rasterPressure && <Control label="Run projection burst" testID="b07-projection"
          disabled={b03.running || projectionPressure === 'running' || imageStatus.ready !== B03_IMAGE_COUNT} onPress={() => requestProjectionBurst()} />}
        {rasterPressure && <Control label="Test expired delta" testID="b07-expired-delta"
          disabled={b03.running || projectionPressure === 'running' || imageStatus.ready !== B03_IMAGE_COUNT}
          onPress={() => requestProjectionBurst('expired-delta')} />}
        {rasterPressure && <Control label="Test missing ACK" testID="b07-missing-ack"
          disabled={b03.running || projectionPressure === 'running' || imageStatus.ready !== B03_IMAGE_COUNT}
          onPress={() => requestProjectionBurst('missing-ack')} />}
      </View>}
      {probe.available && !cold && (
        retiring
          ? <Control label="Retry presentation check" testID="sdk-retry-window"
              disabled={probe.sampling} onPress={checkEditorPresentation} />
          : <Control label="Sample window scene" testID="sdk-sample-scene"
              disabled={probe.sampling || editing || armed} onPress={() => sample()} />
      )}
      {smartGuides && <>
        <View style={styles.cameraControls}>
          <Control label="Box select" testID="sdk-box-select" selected={tool === 'marquee'} disabled={armed}
            onPress={() => toggleEditorTool('marquee')} />
          <Control label="Transform" testID="sdk-transform" selected={tool === 'transform'} disabled={armed}
            onPress={() => toggleEditorTool('transform')} />
          <Control label="Snap" testID="sdk-snap" selected={snapEnabled} disabled={armed} onPress={toggleSnap} />
        </View>
        <View style={styles.cameraControls}>
          {arrangementButtons.map(([operation, label]) => <Control key={operation} testID={operation} label={label}
            accessibilityLabel={SELECTION_ARRANGEMENT_LABELS[operation]}
            disabled={armed || !canChangeSelection || selectedIds.length < (operation.startsWith('distribute') ? 3 : 2)}
            onPress={() => requestArrangement(operation)} />)}
        </View>
      </>}
      {vectorLoadCamera && <Control label="Run 25 s pan and zoom" testID="sdk-vector-load-play"
        disabled={editing || armed} onPress={() => requestCameraPlayback('play', vectorLoadCamera)} />}
      <View style={[styles.stage, { width, height: width * WORLD_HEIGHT / WORLD_WIDTH }]} testID="sdk-stage"
        onLayout={cold ? reportColdLayout : undefined}>
        <GestureDetector gesture={gesture}>
          <View ref={probe.parent} collapsable={false} style={StyleSheet.absoluteFill}>
            <GraphiteHost frame={frame} injectFailure={injectFailure} onFault={onFault} onStats={onStats} onSdkSubmit={onSubmit}
              onSdkFrameSample={cold && (effectPhase === 'idle' || effectPhase === 'pending') ? observeB10Frame
                : topologyProfile ? onTopologyFrame : hasImageLoad ? onB03Frame : undefined}
              producerHoldUntil={rasterPressure ? producerHoldUntil : undefined} rulerFont={rulerFont}
              probeTarget={probe.target} onProbeSubmitted={probe.onSubmitted}
              surfaceColor={cold ? basicSurface : undefined} showPorts={!cold} pendingLimit={pendingLimit} />
          </View>
        </GestureDetector>
        {overview && <>
          <CanvasScrollbars testID="camera-scroll" camera={camera} viewport={viewport} bounds={overview.bounds}
            startInsets={CANVAS_RULER_INSETS} onNavigate={navigateCamera} disabled={editing} />
          <CanvasMiniMap testID="camera-minimap" camera={camera} viewport={viewport} overview={overview}
            onNavigate={navigateCamera} disabled={editing} style={styles.minimap} />
        </>}
        {editor?.placement && <SdkTextEditor key={editor.session.snapshot.routeEpoch} session={editor.session} placement={editor.placement}
          retiring={retiring} probeText={editorProbe ? (isB05 ? 'Card 01 ok' : 'Metal handoff probe') : undefined}
          observe={isB05 ? observeB05Editor : undefined}
          onCommit={commitEdit} onActivationFailure={onEditorActivationFailure} />}
      </View>
      {cold && <>
        <Text style={styles.text} testID="b10-state" accessibilityLiveRegion="polite">
          {coldPhase === 'interactive' ? 'Pointer selection displayed'
            : coldPhase === 'normal-quality' ? 'Tap the first rectangle at the upper left' : 'Waiting for the graph'}
        </Text>
        <Control label={effectPhase === 'visible' ? 'Stripe shader displayed'
          : effectPhase === 'pending' ? 'Preparing stripe shader'
            : effectPhase === 'unconfirmed' ? 'Stripe shader presentation unconfirmed' : 'Apply first stripe shader'}
          testID="b10-first-effect" disabled={coldPhase !== 'interactive' || effectPhase !== 'idle' || armed}
          onPress={() => requestAction('b10-effect')} />
      </>}
      {editor && !editor.placement && editor.source === 'canvas' &&
        <SdkParagraphEditor key={editor.session.snapshot.routeEpoch} session={editor.session} multiline={editor.multiline}
        onCancel={cancelEdit} onCommit={commitEdit} onActivationFailure={onEditorActivationFailure} />}
      {inspector && <CanvasInspector model={inspector}
        onApply={(changes) => applyInspector(inspector, changes)} onCancel={() => cancelInspector(inspector)} />}
      {failure || status ? <Text style={styles.text} testID="sdk-status" accessibilityLiveRegion="polite">{failure || status}</Text> : null}
      {vectorLoadCamera && motionLabel && <Text style={styles.text} testID="sdk-vector-load-motion">{motionLabel}</Text>}
      {mode === 'path-extension' && Array.isArray(sourceProps?.crest) && Array.isArray(sourceProps.tail) && <Text
        style={styles.text} testID="custom-control-coordinates">
        Crest {sourceProps.crest.join(', ')} · Tail {sourceProps.tail.join(', ')}
      </Text>}
      {canExport && exports.status
        ? <Text style={styles.text} testID="export-result" accessibilityLiveRegion="polite">{exports.status}</Text> : null}
      {(tool === 'crop' || canCropImage) && <View style={styles.cameraControls}>
        <Control label={tool === 'crop' ? 'Done cropping' : 'Crop image'} testID="sdk-crop" selected={tool === 'crop'}
          disabled={editing || armed} onPress={() => toggleEditorTool('crop')} />
        {tool === 'crop' && <Text style={styles.text}>Drag the source window or its handles</Text>}
      </View>}
      {mode === 'layout' && scene.elements.source && <Text style={styles.text} testID="layout-position">
        {source?.layout ? 'Anchored' : 'Free'} · World {scene.elements.source.worldMatrix.slice(4).map(Math.round).join(', ')}
      </Text>}
      {mode === 'flow' && scene.elements.source && <Text style={styles.text} testID="flow-position">
        {flowFallback ? 'fallback' : activeFlow?.mode ?? 'baked'} · Frame {scene.elements.frame.bounds?.slice(2).join(' × ')}
        {' · Source '}{scene.elements.source.worldMatrix.slice(4).map(Math.round).join(', ')}
        {' · Grid '}{scene.elements.grid.worldMatrix.slice(4).map(Math.round).join(', ')}
      </Text>}
      {(!profile || selectionLoad) && !hasImageLoad && !smartGuides && <View style={styles.cameraControls}>
        <Control label="Fit All" testID="sdk-fit-all" disabled={editing || armed} onPress={() => requestCamera('fit-all')} />
        <Control label="Fit Selection" testID="sdk-fit-selection" disabled={editing || armed || !selectedIds.length}
          onPress={() => requestCamera('fit-selection')} />
        <Control label={source ? 'Zoom to Source' : 'Zoom to Element'} testID="sdk-zoom-to-element"
          disabled={editing || armed || (!source && selectedIds.length !== 1)}
          onPress={() => requestCamera('zoom-to-element', source ? 'source' : selectedIds[0])} />
        <Control label="Grid" testID="sdk-grid" disabled={editing || armed} selected={gridEnabled} onPress={toggleGrid} />
      </View>}
      {groupTools && !smartGuides && mode !== 'timeline' && mode !== 'appearance' && tool !== 'pen' && tool !== 'crop' && tool !== 'path'
        && <View style={styles.cameraControls}>
        <Control label="Multi-select" testID="sdk-multi-select" disabled={editing || armed} selected={multiSelectEnabled}
          onPress={toggleMultiSelect} />
        <Control label="Box select" testID="sdk-box-select" disabled={editing || armed} selected={tool === 'marquee'}
          onPress={() => toggleEditorTool('marquee')} />
        <Control label="Transform" testID="sdk-transform" disabled={editing || armed} selected={tool === 'transform'}
          onPress={() => toggleEditorTool('transform')} />
        <Control label="Skew" testID="sdk-skew" disabled={editing || armed || (tool !== 'skew' && !canChangeSelection)}
          selected={tool === 'skew'} onPress={() => toggleEditorTool('skew')} />
        {tool === 'skew' ? <Control label="Snap" testID="sdk-snap" disabled={editing || armed} selected={snapEnabled} onPress={toggleSnap} />
          : tool === 'transform' ? <>
          <Control label={transitioning ? 'Cancel' : 'Animate'} testID="sdk-element-motion" minWidth={80}
            disabled={editing || armed || !canChangeSelection}
            onPress={transitioning ? cancelSelectionTransition : () => startSelectionTransition(selectionTransition, 280)} />
          <Control label="Snap" testID="sdk-snap" disabled={editing || armed} selected={snapEnabled} onPress={toggleSnap} />
          <Control label="Flip X" testID="sdk-flip-x" disabled={editing || armed || !canChangeSelection} onPress={() => flipSelection('x')} />
          <Control label="Flip Y" testID="sdk-flip-y" disabled={editing || armed || !canChangeSelection} onPress={() => flipSelection('y')} />
        </> : <>
          <Control label="Select Group" testID="sdk-select-group" disabled={editing || armed || !parentGroup}
            onPress={selectParentGroup} />
          <Control label="Group" testID="sdk-group" disabled={editing || armed || !canChangeSelection || !canGroup} onPress={() => requestSelectionEdit('group')} />
          <Control label="Ungroup" testID="sdk-ungroup" disabled={editing || armed || !canChangeSelection || !canUngroup} onPress={() => requestSelectionEdit('ungroup')} />
          <Control label="Duplicate" testID="sdk-duplicate" disabled={editing || armed || !canChangeSelection}
            onPress={() => requestSelectionEdit('duplicate')} />
          <Control label="Delete" testID="sdk-delete" disabled={editing || armed || !canChangeSelection}
            onPress={() => requestSelectionEdit('delete')} />
          <Control label={unlocking ? 'Unlock' : 'Lock'} testID="sdk-lock" disabled={editing || armed || !canToggleLock}
            onPress={() => requestSelectionEdit(unlocking ? 'unlock' : 'lock')} />
        </>}
      </View>}
      {groupTools && (groupId || canEnterGroup) && <View style={styles.cameraControls}>
        {groupId && <>
          <Text style={styles.text} accessibilityLiveRegion="polite" testID="sdk-active-group">
            Editing group · {scope?.groups.map(({ id }) => id).join(' / ')}
          </Text>
          <Control label="Exit group" testID="sdk-exit-group" disabled={editing || armed} onPress={() => requestGroupEditing('exit')} />
        </>}
        {canEnterGroup && <Control label="Enter group" testID="sdk-enter-group" disabled={editing || armed}
          onPress={() => requestGroupEditing('enter')} />}
      </View>}
      {groupTools && selectedIds.length > 0 && <Text style={styles.text} testID="sdk-selection">
        {mode === 'group-edit' ? 'Selected · ' + selectedIds.join(', ') : canUngroup ? 'Group selected' : selectedIds.length + ' selected'}
      </Text>}
      <Text style={styles.text} testID="sdk-position">
        Revision {document.documentRevision}{matrix ? ' · Source ' + Math.round(matrix[4]) + ', ' + Math.round(matrix[5]) : ''}
      </Text>
      {smartGuides && <Text style={styles.text} testID="guide-positions">
        {['source', 'middle', 'right', 'gap', 'center'].map((id) => {
          const [, , , , x, y] = scene.elements[id].worldMatrix;
          return `${id} ${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' · ')}
      </Text>}
      {(mode === 'timeline' || mode === 'appearance') && <Text style={styles.text} testID="timeline-state">Timeline {timelineState}</Text>}
      {mode === 'appearance' && sourceProps && <Text style={styles.text} testID="appearance-author">{`Face ${sourceProps.face} · Accent ${sourceProps.accent}`}</Text>}
      {mode === 'vector' && <Text style={styles.text} testID="vector-stroke-count">
        Pen strokes · {Object.values(document.elements).filter(({ type }) => type === 'pen').length}
      </Text>}
      {mode === 'inspector' && sourceProps && <Text style={styles.text} testID="inspector-saved">
        {`${sourceProps.width} wide · ${sourceProps.accent} · ${sourceProps.appearance} · Indicator ${sourceProps.showIndicator ? 'on' : 'off'}`}
      </Text>}
      {selectionLoad && summary ? <Text style={styles.text} testID="b09-result" accessibilityLiveRegion="polite">{summary}</Text> : null}
      {typeof label === 'string' && <Text style={styles.text} testID="sdk-committed-label">Label · {label}</Text>}
      <Text style={styles.text} testID="sdk-zoom">Zoom {zoom.toFixed(2)}×{motionLabel === 'Idle' ? '' : ' · ' + motionLabel}</Text>
      {(mode === 'images' || mode === 'image-crop' || hasImageLoad) && <Text style={styles.text} testID="sdk-image-status">
        {imageStatus.ready} ready · {imageStatus.pending} loading · {imageStatus.failed} unavailable
      </Text>}
      {hasImageLoad && <Text style={styles.text} testID="b03-originals">{imageStatus.originals} originals cached</Text>}
      {rasterPressure && <Text style={styles.text} testID="b07-projection-status">Projection {projectionPressure}</Text>}
      <View style={styles.controls}>
        {typeof connectorRoute === 'string' && <Control label={'Route · ' + connectorRoute} testID="sdk-connector-route"
          disabled={editing || armed || !!groupId || scene.elements.wire?.locked} onPress={() => requestAction('cycle-connector-route')} />}
        {probe.drawableAvailable && <Control label="Sample Metal drawable" testID="sdk-sample-drawable"
          disabled={probe.sampling || editing || armed} onPress={() => probe.sample(undefined, 'drawable')} />}
      </View>
      {probe.result ? <Text style={styles.text} testID="sdk-sample-result">{probe.result}</Text> : null}
      {report ? <Text style={styles.text} testID="sdk-stall-result">{report}</Text> : null}
      {!selectionLoad && summary ? <Text style={styles.text} testID={isB04 ? 'b04-result' : 'b09-result'} accessibilityLiveRegion="polite">{summary}</Text> : null}
      {b03.result ? <Text style={styles.text} testID="b03-result" accessibilityLiveRegion="polite">{b03.result}</Text> : null}
    </>
  );
}

function ColdSdkBenchmark({ onBack }: { onBack: () => void }) {
  const { width } = useWindowDimensions();
  const [start] = useState<ColdStart>(() => ({ started: performance.now(), launchElapsedMs: b10LaunchElapsedMs() }));
  const [error, setError] = useState('');
  const onError = useCallback((failure: Error) => setError(failure.message), []);
  const tile = useImage(tileAsset, onError);
  const latin = useTypeface(rulerAsset, onError);
  const cjk = useTypeface(cjkAsset, onError);
  const fonts = useMemo(() => {
    if (!latin || !cjk) return null;
    const provider = Skia.TypefaceFontProvider.Make();
    provider.registerFont(latin, B10_LATIN_FONT);
    provider.registerFont(cjk, B10_CJK_FONT);
    return provider;
  }, [cjk, latin]);
  const cold = useMemo(() => fonts && { start, fonts }, [fonts, start]);
  useEffect(() => {
    reportB10({ event: 'load-requested', launchElapsedMs: start.launchElapsedMs });
  }, [start]);
  useEffect(() => {
    if (tile && fonts) reportB10({ event: 'assets-ready', elapsedMs: performance.now() - start.started,
      imageSize: [tile.width(), tile.height()], fontFamilies: [B10_LATIN_FONT, B10_CJK_FONT] });
  }, [fonts, start, tile]);
  return (
    <SafeAreaView style={styles.screen}>
      {tile && cold
        ? <SdkStage width={Math.max(1, Math.min(width - 32, 430))} tile={tile} onBack={onBack} mode="b10" cold={cold} />
        : <>
            <Control label="Back" testID="sdk-back" onPress={onBack} />
            <Text style={styles.text} testID="b10-state">{error || 'Loading the benchmark image and fonts'}</Text>
          </>}
    </SafeAreaView>
  );
}

export function SdkBenchmark({ onBack, mode }: { onBack: () => void; mode: SdkMode }) {
  if (mode !== 'b10') return <GeneralSdkBenchmark mode={mode} onBack={onBack} />;
  if (Skia.gpu.isAvailable) return <ColdSdkBenchmark onBack={onBack} />;
  return <SafeAreaView style={styles.screen}>
    <Control label="Back" testID="sdk-back" onPress={onBack} />
    <Text style={styles.text} testID="b10-state">Graphite GPU unavailable</Text>
  </SafeAreaView>;
}

function GeneralSdkBenchmark({ onBack, mode }: { onBack: () => void; mode: SdkMode }) {
  const { width } = useWindowDimensions();
  const [profileIndex, setProfileIndex] = useState(0);
  const profile = mode === 'topology' ? TOPOLOGY_PROFILES[profileIndex] : undefined;
  const stageWidth = Math.max(1, Math.min(width - 32, 430));
  const tile = useImage(tileAsset);
  const available = Skia.gpu.isAvailable;
  const persist = mode === 'persistence';
  const persistence = useSdkPersistence(persist && available && !!tile, makeDocument);
  const [boards] = useState(() => {
    if (mode !== 'transfer') return undefined;
    const destination = new CanvasEngine('clipboard-target');
    destination.register(exampleCard);
    return { source: makeDocument(), destination };
  });
  const [destination, showDestination] = useState(false);
  const transfer = boards && { engine: destination ? boards.destination : boards.source, destination,
    onSwitch: () => showDestination((current) => !current) };
  return (
    <SafeAreaView style={styles.screen}>
      {available && tile && (!persist || persistence.session)
        ? <SdkStage key={profile?.id ?? (transfer ? (destination ? 'transfer-destination' : 'transfer-source') : mode)}
          width={stageWidth} tile={tile} onBack={onBack} mode={mode} profile={profile}
          persistence={persist ? persistence : undefined} transfer={transfer}
          onSwitchTopology={() => setProfileIndex(profile?.kind === 'selection' ? 0 : TOPOLOGY_PROFILES.findIndex((item) => item.kind === 'selection'))}
          onNextProfile={() => setProfileIndex((index) => (index + 1) % TOPOLOGY_PROFILES.length)} />
        : <>
            <Control label="Back" testID="sdk-back" onPress={onBack} />
            <Text style={styles.text} testID={persist ? 'persistence-open' : undefined}>
              {persistence.openError || (available ? (tile && persist ? 'Opening saved document' : 'Loading benchmark assets') : 'Graphite GPU unavailable')}
            </Text>
          </>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  controls: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  commandControls: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cameraControls: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stage: { backgroundColor: BACKGROUND, overflow: 'hidden' },
  minimap: { position: 'absolute', bottom: 26, right: 26 },
  title: { color: '#f1f5fa', fontSize: 20, fontWeight: '700' },
  text: { color: '#d3e0ef' },
});
