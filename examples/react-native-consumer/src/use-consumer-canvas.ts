import {
  CanvasEngine, diagnoseExportElements, isJsonObject,
  type TextEditSession,
} from '@canvexa/core';
import { exampleCard, exampleCardPlugin, exampleNoteElement } from '@canvexa/example-card';
import { cardConnectorRoute } from '@canvexa/example-card/connector-route';
import { cardLabelAdapter, ExampleCardLabelInput } from '@canvexa/example-card/native-screen';
import {
  NativeScreenInputHost,
  type NativePanelCommand, type NativePanelRoute, type NativeScreenEdit, type NativeScreenPanelEdit,
} from '@canvexa/react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyNativeLevel, NativeControls, nativeControlsAdapter, nativeControlsCard } from './native-controls';
import { RichTextInput, richTextAdapter, richTextExample } from './rich-text';

export const worldWidth = 640;
export const worldHeight = 420;

function createConsumerFixture() {
  const engine = new CanvasEngine('release-consumer');
  engine.use(exampleCardPlugin);
  const nativeHost = new NativeScreenInputHost(engine);
  nativeHost.register(cardLabelAdapter, ExampleCardLabelInput);
  nativeHost.registerPanel(nativeControlsAdapter, NativeControls);
  nativeHost.register(richTextAdapter, RichTextInput);
  engine.register(nativeControlsCard);
  engine.register(richTextExample);
  engine.registerCommand(applyNativeLevel);

  engine.transaction('Create external cards', (tx) => {
    tx.create({ id: 'cards', type: 'group' });
    tx.create(exampleCard.type, {
      id: 'source',
      parentId: 'cards',
      x: 72,
      y: 112,
      props: { label: 'Source card', allowOutput: true },
    });
    tx.create(exampleCard.type, {
      id: 'target',
      parentId: 'cards',
      x: 384,
      y: 248,
      props: { label: 'Target card', allowOutput: false },
    });
    tx.create(exampleNoteElement.type, {
      id: 'note',
      parentId: 'cards',
      x: 72,
      y: 256,
      props: { text: 'Defined note', color: '#2b3e5c' },
    });
    tx.create(nativeControlsCard.type, {
      id: 'alternate',
      parentId: 'cards',
      x: 422,
      y: 72,
    });
    tx.connect({
      id: 'wire',
      source: { elementId: 'source', portId: 'out' },
      target: { elementId: 'target', portId: 'in' },
      order: '0-wire',
    });
  });
  engine.replaceDocument(engine.save());
  return { engine, nativeHost };
}

export function useConsumerFixture() {
  const [{ engine, nativeHost }] = useState(createConsumerFixture);
  const [status, setStatus] = useState('Ready');
  const [screenEdit, setScreenEdit] = useState<NativeScreenEdit | null>(null);
  const [panelEdit, setPanelEdit] = useState<NativeScreenPanelEdit | null>(null);
  const [pluginInstalled, setPluginInstalled] = useState(true);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelSeq = useRef(0);

  useEffect(() => () => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
  }, []);

  const reloadDocument = useCallback(() => {
    const serialized = engine.save();
    engine.replaceDocument(serialized);
    setStatus(`Saved & reloaded (${serialized.length} bytes)`);
  }, [engine]);

  const loadLegacyV1 = useCallback(() => {
    const parsed = JSON.parse(engine.save()) as {
      elements: Record<string, { version: number; props: Record<string, unknown> }>;
    };
    if (parsed.elements.source) {
      parsed.elements.source = {
        ...parsed.elements.source,
        version: 1,
        props: { title: 'Migrated v1 card', custom: 'preserved' },
      };
    }
    engine.replaceDocument(JSON.stringify(parsed));
    setStatus('Migrated example.card v1 -> v2');
  }, [engine]);

  const togglePlugin = useCallback(() => {
    if (engine.hasPlugin(exampleCardPlugin.name)) {
      engine.unuse(exampleCardPlugin.name);
      setPluginInstalled(false);
      setStatus('Unloaded exampleCardPlugin (raw data preserved)');
    } else {
      engine.use(exampleCardPlugin);
      setPluginInstalled(true);
      setStatus('Re-installed exampleCardPlugin');
    }
  }, [engine]);

  const toggleWireRoute = useCallback(() => {
    const wire = engine.document.elements.wire;
    if (!wire || !isJsonObject(wire.props)) return;
    const wireProps = wire.props;
    const currentRoute = wireProps.route === cardConnectorRoute.key ? 'straight' : cardConnectorRoute.key;
    engine.transaction('Switch connector route', (tx) => {
      tx.setProps('wire', { ...wireProps, route: currentRoute });
    });
    setStatus(`Connector route -> ${currentRoute}`);
  }, [engine]);

  const addRichText = useCallback(() => {
    if (engine.document.elements['rich-text']) return;
    engine.transaction('Add rich text', (tx) => {
      tx.create(richTextExample.type, { id: 'rich-text', x: 180, y: 18 });
    });
    setStatus('Added multilingual rich-text element');
  }, [engine]);

  const openRichTextEditor = useCallback(() => {
    if (!engine.document.elements['rich-text']) return;
    try {
      setScreenEdit(nativeHost.open('rich-text'));
      setStatus('Editing rich text');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }, [engine, nativeHost]);

  const openSettingsPanel = useCallback((elementId = 'alternate') => {
    if (!engine.document.elements[elementId]) return;
    try {
      setPanelEdit(nativeHost.openPanel(elementId));
      setStatus('Opened native controls panel');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }, [engine, nativeHost]);

  const commitScreenEdit = useCallback((session: TextEditSession) => {
    try {
      session.commit();
      setStatus('Committed rich text');
    } finally {
      setScreenEdit(null);
    }
  }, []);

  const cancelScreenEdit = useCallback((session: TextEditSession) => {
    session.cancel();
    setScreenEdit(null);
    setStatus('Cancelled rich text edit');
  }, []);

  const submitPanel = useCallback((route: NativePanelRoute, command: NativePanelCommand) => {
    const receipt = route.submit(command, 'consumer-panel', ++panelSeq.current);
    setPanelEdit(null);
    if (!receipt) {
      setStatus('Panel submission ignored');
      return;
    }
    setStatus(receipt.status === 'rejected' ? `Panel rejected: ${receipt.reason}` : 'Applied card settings');
  }, []);

  const cancelPanel = useCallback((route: NativePanelRoute) => {
    route.cancel();
    setPanelEdit(null);
    setStatus('Cancelled card settings');
  }, []);

  const runExportDiagnostic = useCallback(() => {
    const diagnostics = diagnoseExportElements(engine, { target: { region: [0, 0, worldWidth, worldHeight] } });
    const snapshot = engine.save();
    setStatus(`Export ready (${snapshot.length} bytes, ${diagnostics.length} unsupported diagnostics)`);
  }, [engine]);

  const stallJs = useCallback(() => {
    setStatus('Stalling JS thread for 7s (UI-thread drag stays responsive)');
    stallTimer.current = setTimeout(() => {
      const end = Date.now() + 7000;
      while (Date.now() < end) {
        // Intentional busy-wait for M1 JS-stall resilience verification.
      }
      setStatus('JS thread resumed after 7s stall');
    }, 50);
  }, []);

  return {
    engine,
    status,
    setStatus,
    pluginInstalled,
    screenEdit,
    panelEdit,
    reloadDocument,
    loadLegacyV1,
    togglePlugin,
    toggleWireRoute,
    addRichText,
    openRichTextEditor,
    openSettingsPanel,
    commitScreenEdit,
    cancelScreenEdit,
    submitPanel,
    cancelPanel,
    runExportDiagnostic,
    stallJs,
  };
}
