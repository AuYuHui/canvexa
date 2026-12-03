import {
  locateCanvasSemanticCursor, projectCanvasSemantics, type CanvasDocument, type CanvasSemanticAction, type CanvasSemanticCursor,
  type CanvasSemanticIdentity, type SceneSnapshot, type TextEditSession,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Control } from './control';
import { requestSemanticFocus } from './sdk-semantic-focus';
import { SdkScreenTextEditor } from './sdk-text-editor';

interface Props {
  scene: SceneSnapshot;
  elements: CanvasDocument['elements'];
  selectedIds: readonly string[];
  groupId?: string;
  disabled: boolean;
  status: string;
  editor: { readonly session: TextEditSession; readonly multiline: boolean } | null;
  onAction: (target: CanvasSemanticIdentity, action: CanvasSemanticAction) => void;
  onCancel: () => void;
  onCommit: (session: TextEditSession) => void;
  onActivationFailure: (session: TextEditSession, reason: string) => void;
}

const actionLabels = { activate: 'Select element', edit: 'Edit text', next: 'Next element', previous: 'Previous element' };

export function SdkSemantics({ scene, elements, selectedIds, groupId, disabled, status, editor, onAction, onCancel, onCommit, onActivationFailure }: Props) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState<CanvasSemanticCursor | null>(null);
  const launcher = useRef<ComponentRef<typeof View>>(null);
  const proxy = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const closePending = useRef(false);
  const cancelLauncherFocus = useRef<(() => void) | null>(null);
  const nodes = useMemo(() => open ? projectCanvasSemantics(scene, elements, groupId) : [], [open, scene, elements, groupId]);
  const index = locateCanvasSemanticCursor(nodes, cursor);
  const node = nodes[index];
  const key = node?.key;
  const generation = node?.documentGeneration;

  if (key !== undefined && generation !== undefined && (cursor?.key !== key || cursor.index !== index)) {
    setCursor({ key, documentGeneration: generation, index });
  }

  useEffect(() => {
    if (!open || !ready || editor) return;
    return requestSemanticFocus(() => key === undefined ? heading.current : proxy.current, key ?? 'empty canvas');
  }, [editor, key, open, ready]);

  const restoreLauncher = useCallback(() => {
    if (!closePending.current) return;
    closePending.current = false;
    cancelLauncherFocus.current?.();
    cancelLauncherFocus.current = requestSemanticFocus(() => launcher.current, 'canvas elements');
  }, []);

  useEffect(() => {
    if (open || Platform.OS === 'ios' || !closePending.current) return;
    restoreLauncher();
  }, [open, restoreLauncher]);

  useEffect(() => () => cancelLauncherFocus.current?.(), []);

  const openBrowser = () => {
    closePending.current = false;
    cancelLauncherFocus.current?.();
    setReady(false);
    setOpen(true);
  };

  const close = () => {
    if (editor) {
      onCancel();
      return;
    }
    closePending.current = true;
    setOpen(false);
  };
  const select = () => {
    if (node?.actions.includes('select')) onAction(node, 'select');
  };
  const edit = () => {
    if (node?.actions.includes('edit')) onAction(node, 'edit');
  };
  const move = (offset: number) => {
    const next = nodes[index + offset];
    if (next) setCursor({ key: next.key, documentGeneration: next.documentGeneration, index: index + offset });
  };
  const actions: Array<keyof typeof actionLabels> = [];
  if (node?.actions.includes('select')) actions.push('activate');
  if (node?.actions.includes('edit')) actions.push('edit');
  if (index > 0) actions.push('previous');
  if (node && index + 1 < nodes.length) actions.push('next');
  const related = node?.relatedIds.flatMap((id) => {
    const item = nodes.find(({ elementId }) => elementId === id);
    return item ? [item.label] : [];
  });
  const selected = !!node && selectedIds.includes(node.elementId);

  return <>
    <Pressable ref={launcher} accessible accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      testID="sdk-semantics-open" onPress={openBrowser} style={[styles.launcher, disabled && styles.disabled]}>
      <Text style={styles.actionText}>Canvas elements</Text>
    </Pressable>
    <Modal visible={open} onRequestClose={close} onDismiss={restoreLauncher} onShow={() => setReady(true)}>
      {editor ? <SdkScreenTextEditor key={editor.session.snapshot.routeEpoch} {...editor} ready={ready}
        onCancel={onCancel} onCommit={onCommit} onActivationFailure={onActivationFailure} />
        : <SafeAreaView style={styles.screen}>
          <View style={styles.toolbar}>
            <Text ref={heading} accessible accessibilityRole="header" style={styles.title}>Canvas elements</Text>
            <Control label="Close" testID="sdk-semantics-close" onPress={close} />
          </View>
          {node ? <>
            <Pressable key={node.key} ref={proxy} accessible accessibilityRole={node.role} accessibilityLabel={node.label}
              nativeID={`canvas-semantic-${node.documentGeneration}-${node.elementGeneration}-${node.elementId}`}
              accessibilityHint={[
                `Element ${index + 1} of ${nodes.length}`,
                node.hasVisibleBounds ? null : 'Outside the visible drawing',
                related?.length ? 'Related to ' + related.join(', ') : null,
              ].filter(Boolean).join('. ')}
              accessibilityState={{ ...node.state, selected }}
              accessibilityActions={actions.map((name) => ({ name, label: actionLabels[name] }))}
              onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                if (actionName === 'activate') select();
                else if (actionName === 'edit') edit();
                else if (actionName === 'next') move(1);
                else if (actionName === 'previous') move(-1);
              }}
              onPress={select} style={[styles.node, selected && styles.selected]} testID="sdk-semantics-element">
              <Text style={styles.actionText} numberOfLines={3}>{node.label}</Text>
            </Pressable>
            <Text style={styles.text} importantForAccessibility="no" accessibilityElementsHidden>{index + 1} of {nodes.length}</Text>
            <View style={styles.controls}>
              <Control label="Previous" testID="sdk-semantics-previous" disabled={index <= 0} onPress={() => move(-1)} />
              <Control label="Next" testID="sdk-semantics-next" disabled={index + 1 >= nodes.length} onPress={() => move(1)} />
              <Control label="Select" testID="sdk-semantics-select" disabled={!node.actions.includes('select')} onPress={select} />
              {node.actions.includes('edit') && <Control label="Edit text" testID="sdk-semantics-edit" onPress={edit} />}
            </View>
          </> : <Text style={styles.text}>No canvas elements</Text>}
          {status ? <Text accessibilityLiveRegion="polite" style={styles.text}>{status}</Text> : null}
        </SafeAreaView>}
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  launcher: { minHeight: 42, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 6, backgroundColor: '#27384d' },
  actionText: { color: '#eff5ff', fontWeight: '600' },
  disabled: { opacity: 0.45 },
  screen: { flex: 1, gap: 12, paddingHorizontal: 16, backgroundColor: '#142135' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: '#eff5ff', fontSize: 20, fontWeight: '700' },
  node: { minHeight: 54, padding: 12, justifyContent: 'center', borderRadius: 6, backgroundColor: '#27384d' },
  selected: { backgroundColor: '#416495' },
  text: { color: '#d3e0ef' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
