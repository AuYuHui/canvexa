import { CanvasControls, CanvasPortal, CanvasSelectionToolbar, CanvasToolbar, GraphiteCanvas, NativeScreenPanel, NativeScreenTextEditor,
  type CanvasToolbarAction } from '@canvexa/react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Skia } from 'react-native-skia';
import { useConsumerCanvas, worldHeight, worldWidth } from './use-consumer-canvas';

function Button({ label, testID, disabled, onPress }: { label: string; testID: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} testID={testID} disabled={disabled}
    onPress={onPress} style={[styles.button, disabled && styles.disabled]}><Text style={styles.text}>{label}</Text></Pressable>;
}

function Workspace() {
  const { width } = useWindowDimensions();
  const canvasWidth = Math.max(1, Math.min(430, width - 32));
  const canvasHeight = canvasWidth * worldHeight / worldWidth;
  const model = useConsumerCanvas(canvasWidth);
  const [showPortals, setShowPortals] = useState(false);
  const editing = model.editor !== null || model.panel !== null;
  const registered = model.sourceState === 'ready';
  const fit = { id: 'fit-selection', label: 'Fit', accessibilityLabel: 'Fit selection', testID: 'consumer-selection-fit' } as const;
  const nativeAction = model.canEdit ? { id: 'edit', label: 'Edit label', testID: 'consumer-portal-edit' } as const
    : model.canOpenPanel ? { id: 'native-controls', label: 'Settings', testID: 'consumer-selection-settings' } as const : null;
  const graphActions: readonly CanvasToolbarAction<Parameters<typeof model.request>[0]>[] = model.toolbarKind === 'edge' ? [
    fit,
    { id: 'switch-route', label: 'Route', accessibilityLabel: model.toolbarRoute === 'straight' ? 'Use custom route' : 'Use straight route',
      testID: 'consumer-selection-route', disabled: model.toolbarReadOnly },
    { id: 'toggle-route-editor', label: 'Path', accessibilityLabel: 'Edit route path',
      testID: 'consumer-selection-path', disabled: !model.canEditRoutePath },
    { id: 'remove-selection', label: 'Delete', accessibilityLabel: 'Delete connection',
      testID: 'consumer-selection-delete', disabled: model.toolbarReadOnly },
  ] : [
    fit, ...(nativeAction ? [nativeAction] : []),
    { id: 'duplicate-selection', label: 'Duplicate', accessibilityLabel: 'Duplicate node',
      testID: 'consumer-selection-duplicate', disabled: model.toolbarReadOnly },
    { id: 'remove-selection', label: 'Delete', accessibilityLabel: 'Delete node',
      testID: 'consumer-selection-delete', disabled: model.toolbarReadOnly },
  ];
  return <><SafeAreaView style={styles.workspace} accessibilityElementsHidden={editing} importantForAccessibility={editing ? 'no-hide-descendants' : 'auto'}>
    <Text accessibilityRole="header" style={styles.heading}>Canvexa Consumer</Text>
    <View style={styles.controls}>
      <CanvasToolbar actions={[
        { id: 'undo', label: 'Undo', testID: 'consumer-undo', disabled: !model.canUndo },
        { id: 'redo', label: 'Redo', testID: 'consumer-redo', disabled: !model.canRedo },
      ]} disabled={editing} onAction={model.request} style={styles.controls} buttonStyle={styles.button} labelStyle={styles.text} />
      <Button label={model.selected === 'rich-text' ? 'Edit text' : 'Edit label'}
        testID="consumer-edit" disabled={editing || !model.canEdit} onPress={() => model.request('edit')} />
      <Button label="Open controls" testID="consumer-native-controls" disabled={editing || !model.canOpenPanel}
        onPress={() => model.request('native-controls')} />
      <Button label="Save & reload" testID="consumer-reload" disabled={editing} onPress={() => model.request('reload')} />
      <Button label={registered ? 'Unload extension' : 'Register extension'} testID="consumer-toggle"
        disabled={editing || model.sourceState === 'removed'} onPress={() => model.request('toggle-extension')} />
      <Button label="Load v1" testID="consumer-legacy" disabled={editing || !registered} onPress={() => model.request('load-legacy')} />
      <Button label="Remove source" testID="consumer-remove" disabled={editing || model.sourceState === 'removed'}
        onPress={() => model.request('remove-source')} />
      <Button label="Swap definition" testID="consumer-swap-definition" disabled={editing || !registered}
        onPress={() => model.requestDefinition('swap-definition')} />
      <Button label="Reject definition ABI" testID="consumer-reject-definition" disabled={editing || !registered}
        onPress={() => model.requestDefinition('reject-definition')} />
      <Button label="Inset hit" testID="consumer-inset-hit" disabled={editing || !registered}
        onPress={() => model.requestDefinition('install-inset-hit')} />
      <Button label="Faulting hit" testID="consumer-faulting-hit" disabled={editing || !registered}
        onPress={() => model.requestDefinition('install-faulting-hit')} />
      <Button label="Slow hit" testID="consumer-slow-hit" disabled={editing || !registered}
        onPress={() => model.requestDefinition('install-slow-hit')} />
      <Button label="Reject capture" testID="consumer-reject-hit-capture" disabled={editing || !registered}
        onPress={() => model.requestDefinition('reject-hit-capture')} />
      <Button label="Stall JS 7 s" testID="consumer-stall-js" disabled={editing} onPress={model.stallJs} />
      <Button label="Reject native region" testID="consumer-reject-native-region" disabled={editing || !registered}
        onPress={() => model.request('reject-native-region')} />
      <Button label={model.labelToolActive ? 'Use selection' : 'Use label tool'} testID="consumer-label-tool"
        disabled={editing || !registered || !model.labelToolInstalled} onPress={() => model.request('toggle-label-tool')} />
      <Button label={model.holdToolActive ? 'Use selection' : 'Use hold tool'} testID="consumer-hold-tool"
        disabled={editing || !registered || !model.labelToolInstalled} onPress={() => model.request('toggle-hold-tool')} />
      <Button label="Mark selection" testID="consumer-mark-selection"
        disabled={editing || !model.canEdit || !model.labelToolInstalled} onPress={() => model.request('mark-selection')} />
      <Button label={model.labelToolInstalled ? 'Unload label tool' : 'Register label tool'} testID="consumer-label-installation"
        disabled={editing || !registered} onPress={() => model.request('toggle-label-installation')} />
      <Button label={model.connectorRoute === 'straight' ? 'Use custom route' : 'Use straight route'} testID="consumer-connector-route"
        disabled={editing || !model.connectorRoute} onPress={() => model.request('switch-route')} />
      <Button label="Edit waypoints" testID="consumer-route-controls" disabled={editing || !model.usesPreparedRoute}
        onPress={() => model.request('edit-route-controls')} />
      <Button label={model.routeRegistered ? 'Unload route' : 'Register route'} testID="consumer-route-install"
        disabled={editing} onPress={() => model.request('toggle-route-installation')} />
    </View>
    <View style={styles.controls}>
      <CanvasControls onAction={model.request} testID="consumer-camera" disabled={editing}
        canFitSelection={!!model.selected} />
      <Button label={showPortals ? 'Hide overlays' : 'Show overlays'} testID="consumer-overlays" disabled={editing}
        onPress={() => setShowPortals(!showPortals)} />
    </View>
    {Skia.gpu.isAvailable ?
      <View testID="consumer-stage" style={[styles.stage, { width: canvasWidth, height: canvasHeight }]}>
        <GestureDetector gesture={model.gesture}>
          <View collapsable={false} style={StyleSheet.absoluteFill}>
            <GraphiteCanvas frame={model.frame} onFault={model.onFault} />
          </View>
        </GestureDetector>
        {showPortals && <CanvasPortal space="screen" point={[12, canvasHeight - 56]} testID="consumer-screen-portal">
          <CanvasToolbar actions={[{ id: 'fit-all', label: 'Fit all', testID: 'consumer-portal-fit-all' }]}
            disabled={editing} onAction={model.request} buttonStyle={styles.screenPortal} />
        </CanvasPortal>}
        {showPortals && model.toolbarTarget && !model.routeEditing && <CanvasSelectionToolbar frame={model.frame} target={model.toolbarTarget}
          viewport={[canvasWidth, canvasHeight]} actions={graphActions} onAction={model.request} disabled={editing}
          testID={model.toolbarKind === 'edge' ? 'consumer-edge-toolbar' : 'consumer-world-portal'} buttonStyle={styles.worldPortal} />}
      </View>
      : <Text accessibilityRole="alert" style={styles.text}>Graphite unavailable</Text>}
    <ScrollView style={[styles.diagnostics, { width: canvasWidth }]} contentContainerStyle={styles.diagnosticContent}>
      {model.canEditRoutePath && <Button label={model.routeEditing ? 'Done editing path' : 'Edit route path'}
        testID="consumer-route-editor" disabled={editing} onPress={() => model.request('toggle-route-editor')} />}
      <Text accessibilityLiveRegion="polite" testID="consumer-status" style={styles.text}>{model.status}</Text>
      <Text testID="consumer-state" style={styles.text}>Revision {model.revision} · Registry {model.registryRevision} · {model.sourceState}</Text>
      <Text testID="consumer-source" style={styles.text}>
        {model.sourceState === 'removed' ? 'Source removed' : `${model.label} · v${model.sourceVersion} · ${model.position.map(Math.round).join(', ')}`}
      </Text>
      {model.canSelectText
        ? <Button label={model.textSelecting ? 'Done selecting text' : 'Select text'} testID="consumer-select-text"
          disabled={editing} onPress={() => model.request('toggle-text-selection')} />
        : <Button label="Add rich text" testID="consumer-rich-text" disabled={editing || model.hasRichText}
          onPress={() => model.request('add-rich-text')} />}
      {model.selected && <Text style={styles.text} testID="consumer-selection">Selected {model.selected}</Text>}
      {model.accentLevel !== null && <Text style={styles.text} testID="consumer-accent-level">Alternate accent {model.accentLevel}%</Text>}
      {model.anchor && <Text style={styles.text} testID="consumer-port">Output port {model.anchor.map(Math.round).join(', ')}</Text>}
      <Button label="Use group route" testID="consumer-group-route"
        disabled={editing || !registered || model.wireTarget !== 'target' || model.connectorRoute === 'group-boundary'}
        onPress={() => model.request('use-group-route')} />
      {model.connectorRoute && <Text style={styles.text} testID="consumer-route-state">
        {model.connectorRoute}{model.connectorRoute === 'straight' || model.connectorRoute === 'group-boundary'
          ? '' : model.usesPreparedRoute ? ' · prepared' : ' · fallback'}
      </Text>}
      {model.routeControls && <Text style={styles.text} testID="consumer-route-points">
        Waypoints {model.routeControls.map((point) => point.map((value) => value.toFixed(3)).join(', ')).join(' · ')}
      </Text>}
      {model.wireTarget && <Text style={styles.text} testID="consumer-wire-target">Wire target {model.wireTarget}</Text>}
      {model.runtimeHit && <Text style={styles.text} testID="consumer-runtime-hit">{model.runtimeHit}</Text>}
    </ScrollView>
  </SafeAreaView>
  {model.editor && <NativeScreenTextEditor key={model.editor.session.snapshot.routeEpoch} edit={model.editor}
    title={model.editor.session.snapshot.elementId === 'rich-text' ? 'Edit rich text' : 'Edit card label'}
    doneTestID="consumer-done" cancelTestID="consumer-cancel" onCommit={model.commitEdit} onCancel={model.cancelEdit} onEvent={model.reportNativeInput} />}
  {model.panel && <NativeScreenPanel key={model.panel.route.routeEpoch} edit={model.panel} title="Alternate card settings"
    cancelTestID="consumer-native-cancel" onShow={model.reportPanelShown} onCancel={model.cancelPanel} onSubmit={model.submitPanel} />}
  </>;
}

export function ConsumerApp() {
  return <GestureHandlerRootView style={styles.root}><SafeAreaProvider><Workspace /></SafeAreaProvider></GestureHandlerRootView>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#142135' },
  workspace: { flex: 1, alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  heading: { color: '#eff5ff', fontWeight: '700', fontSize: 22 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8 },
  button: { minHeight: 42, paddingHorizontal: 9, justifyContent: 'center', backgroundColor: '#27384d', borderRadius: 6 },
  disabled: { opacity: 0.45 },
  stage: { backgroundColor: '#101722', overflow: 'hidden' },
  screenPortal: { backgroundColor: '#31536a' },
  worldPortal: { backgroundColor: '#59466f' },
  diagnostics: { flex: 1 },
  diagnosticContent: { alignItems: 'center', gap: 6, paddingBottom: 8 },
  text: { color: '#eff5ff', fontSize: 14 },
});
