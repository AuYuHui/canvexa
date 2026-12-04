import {
  Background, CanvasPortal, CanvasProvider, CanvasToolbar, CanvasView, Controls,
  NativeScreenPanel, NativeScreenTextEditor, SelectionToolbar,
  useCanvas, useCommand, useConnectionState, useElement, useElementConnections,
  useElementProperty, useHistory, useSelection, useViewport,
} from '@canvexa/react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useConsumerFixture, worldHeight, worldWidth } from './use-consumer-canvas';

function ActionButton({
  label, testID, disabled, onPress,
}: {
  readonly label: string;
  readonly testID: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}
    >
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

function ConsumerWorkspace({
  fixture,
  canvasWidth,
  canvasHeight,
}: {
  readonly fixture: ReturnType<typeof useConsumerFixture>;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}) {
  const { engine, beginTextEdit } = useCanvas();
  const { dispatch } = useCommand();
  const selection = useSelection();
  const viewport = useViewport();
  const history = useHistory();
  const connection = useConnectionState();
  const sourceElement = useElement('source');
  const sourceLabel = useElementProperty<string>('source', 'label');
  const sourceConnections = useElementConnections('source');
  const alternateLevel = useElementProperty<number>('alternate', 'level');
  const richTextElement = useElement('rich-text');
  const [showPortals, setShowPortals] = useState(true);

  const modalOpen = fixture.screenEdit !== null || fixture.panelEdit !== null;
  const primaryId = selection.primaryId;
  const canEditInPlace = !!primaryId && !!engine.scene.elements[primaryId]?.textEditable && primaryId !== 'rich-text';

  return (
    <>
      <SafeAreaView
        style={styles.workspace}
        accessibilityElementsHidden={modalOpen}
        importantForAccessibility={modalOpen ? 'no-hide-descendants' : 'auto'}
      >
        <Text accessibilityRole="header" style={styles.heading}>Canvexa Consumer</Text>

        <View style={styles.controls}>
          <CanvasToolbar
            actions={[
              { id: 'undo', label: 'Undo', testID: 'consumer-undo', disabled: !history.canUndo },
              { id: 'redo', label: 'Redo', testID: 'consumer-redo', disabled: !history.canRedo },
            ]}
            disabled={modalOpen}
            style={styles.controls}
            buttonStyle={styles.button}
            labelStyle={styles.text}
          />
          <ActionButton
            label="Edit label"
            testID="consumer-edit"
            disabled={modalOpen || !canEditInPlace}
            onPress={() => {
              if (!primaryId) return;
              const result = beginTextEdit(primaryId);
              fixture.setStatus(result.ok ? `Editing ${primaryId} (${result.mode})` : result.reason);
            }}
          />
          <ActionButton
            label="Open controls"
            testID="consumer-native-controls"
            disabled={modalOpen}
            onPress={() => fixture.openSettingsPanel('alternate')}
          />
          <ActionButton
            label="Save & reload"
            testID="consumer-reload"
            disabled={modalOpen}
            onPress={fixture.reloadDocument}
          />
          <ActionButton
            label={fixture.pluginInstalled ? 'Unload plugin' : 'Install plugin'}
            testID="consumer-toggle"
            disabled={modalOpen}
            onPress={fixture.togglePlugin}
          />
          <ActionButton
            label="Load v1"
            testID="consumer-legacy"
            disabled={modalOpen || !fixture.pluginInstalled}
            onPress={fixture.loadLegacyV1}
          />
          <ActionButton
            label="Switch route"
            testID="consumer-connector-route"
            disabled={modalOpen || !fixture.pluginInstalled}
            onPress={fixture.toggleWireRoute}
          />
          <ActionButton
            label={richTextElement ? 'Edit rich text' : 'Add rich text'}
            testID="consumer-rich-text"
            disabled={modalOpen}
            onPress={richTextElement ? fixture.openRichTextEditor : fixture.addRichText}
          />
          <ActionButton
            label="Export check"
            testID="consumer-export"
            disabled={modalOpen}
            onPress={fixture.runExportDiagnostic}
          />
          <ActionButton
            label="Stall JS 7 s"
            testID="consumer-stall-js"
            disabled={modalOpen}
            onPress={fixture.stallJs}
          />
        </View>

        <View style={styles.controls}>
          <Controls testID="consumer-camera" disabled={modalOpen} />
          <ActionButton
            label={showPortals ? 'Hide overlays' : 'Show overlays'}
            testID="consumer-overlays"
            disabled={modalOpen}
            onPress={() => setShowPortals((prev) => !prev)}
          />
        </View>

        <CanvasView
          engine={engine}
          testID="consumer-stage"
          style={[styles.stage, { width: canvasWidth, height: canvasHeight }]}
          enableInPlaceEditing
          showSemantics
          onFault={(stage, message) => fixture.setStatus(`Fault (${stage}): ${message}`)}
          onExportRecovery={(serialized) => fixture.setStatus(`Recovered export (${serialized.length} bytes)`)}
        >
          <Background variant="dots" gap={24} majorGap={4} />
          {showPortals && (
            <CanvasPortal space="screen" point={[12, canvasHeight - 56]} testID="consumer-screen-portal">
              <CanvasToolbar
                actions={[{ id: 'fit-all', label: 'Fit all', testID: 'consumer-portal-fit-all' }]}
                disabled={modalOpen}
                onAction={() => { dispatch({ kind: 'fit-all' }); }}
                buttonStyle={styles.screenPortal}
              />
            </CanvasPortal>
          )}
          {showPortals && <SelectionToolbar testID="consumer-world-portal" buttonStyle={styles.worldPortal} />}
        </CanvasView>

        <ScrollView style={[styles.diagnostics, { width: canvasWidth }]} contentContainerStyle={styles.diagnosticContent}>
          <Text accessibilityLiveRegion="polite" testID="consumer-status" style={styles.text}>{fixture.status}</Text>
          <Text testID="consumer-state" style={styles.text}>
            Rev {history.documentRevision} · Gen {history.documentGeneration} · Zoom {viewport.camera.zoom.toFixed(2)}×
          </Text>
          <Text testID="consumer-source" style={styles.text}>
            {sourceElement
              ? `${sourceLabel ?? 'Source'} · v${sourceElement.record.version} · ${sourceConnections.length} edge(s)`
              : 'Source removed'}
          </Text>
          {primaryId && <Text testID="consumer-selection" style={styles.text}>Selected {primaryId}</Text>}
          {alternateLevel !== undefined && (
            <Text testID="consumer-accent-level" style={styles.text}>Alternate accent {alternateLevel}%</Text>
          )}
          {connection.isActive && (
            <Text testID="consumer-connection" style={styles.text}>
              {connection.status} ({connection.valid ? 'valid' : 'seeking port'})
            </Text>
          )}
        </ScrollView>
      </SafeAreaView>

      {fixture.screenEdit && (
        <NativeScreenTextEditor
          key={fixture.screenEdit.session.snapshot.routeEpoch}
          edit={fixture.screenEdit}
          title="Edit rich text"
          doneTestID="consumer-done"
          cancelTestID="consumer-cancel"
          onCommit={fixture.commitScreenEdit}
          onCancel={fixture.cancelScreenEdit}
        />
      )}
      {fixture.panelEdit && (
        <NativeScreenPanel
          key={fixture.panelEdit.route.routeEpoch}
          edit={fixture.panelEdit}
          title="Alternate card settings"
          cancelTestID="consumer-native-cancel"
          onCancel={fixture.cancelPanel}
          onSubmit={fixture.submitPanel}
        />
      )}
    </>
  );
}

function Workspace() {
  const { width } = useWindowDimensions();
  const canvasWidth = Math.max(1, Math.min(430, width - 32));
  const canvasHeight = canvasWidth * worldHeight / worldWidth;
  const fixture = useConsumerFixture();

  return (
    <CanvasProvider
      engine={fixture.engine}
      initialCamera={{ x: 0, y: 0, zoom: canvasWidth / worldWidth }}
      initialViewport={[canvasWidth, canvasHeight]}
    >
      <ConsumerWorkspace fixture={fixture} canvasWidth={canvasWidth} canvasHeight={canvasHeight} />
    </CanvasProvider>
  );
}

export function ConsumerApp() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <Workspace />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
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
