import {
  getCanvasSemanticRelations, locateCanvasSemanticCursor, navigateCanvasSemanticCursor, projectCanvasSemantics,
  type CanvasDocument, type CanvasSemanticAction, type CanvasSemanticCursor, type CanvasSemanticIdentity, type CanvasSemanticNavigation,
  type SceneSnapshot, type TextEditSession,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Control } from './control';
import { requestSemanticFocus } from './sdk-semantic-focus';
import { SemanticKeyboard, type CanvasNavigationKey } from './sdk-semantic-keyboard';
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

const actionLabels = { activate: 'Select element', edit: 'Edit text', next: 'Next element', previous: 'Previous element',
  'related-first': 'First related element', 'related-last': 'Last related element' };

export function SdkSemantics({ scene, elements, selectedIds, groupId, disabled, status, editor, onAction, onCancel, onCommit, onActivationFailure }: Props) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState<CanvasSemanticCursor | null>(null);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const requestedCursor = useRef<CanvasSemanticCursor | null>(null);
  const launcher = useRef<ComponentRef<typeof View>>(null);
  const proxy = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const closePending = useRef(false);
  const cancelLauncherFocus = useRef<(() => void) | null>(null);
  const nodes = useMemo(() => open ? projectCanvasSemantics(scene, elements, groupId) : [], [open, scene, elements, groupId]);
  const index = locateCanvasSemanticCursor(nodes, cursor);
  const node = nodes[index];
  const relations = useMemo(() => node ? getCanvasSemanticRelations(nodes, node) : [], [node, nodes]);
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
    setKeyboardFocused(false);
    requestedCursor.current = cursor;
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
  const activate = (action: CanvasSemanticAction) => {
    const target = nodes[locateCanvasSemanticCursor(nodes, requestedCursor.current ?? cursor)];
    if (target?.actions.includes(action)) onAction(target, action);
  };
  const select = () => activate('select');
  const edit = () => activate('edit');
  const move = (direction: CanvasSemanticNavigation) => {
    const next = navigateCanvasSemanticCursor(nodes, requestedCursor.current ?? cursor, direction);
    requestedCursor.current = next;
    if (next) setCursor(next);
  };
  const onKey = (command: CanvasNavigationKey) => {
    if (!open || !ready || editor || disabled) return;
    if (command === 'close') close();
    else if (command === 'select') select();
    else if (command === 'edit') edit();
    else move(command);
  };
  const actions: Array<keyof typeof actionLabels> = [];
  if (node?.actions.includes('select')) actions.push('activate');
  if (node?.actions.includes('edit')) actions.push('edit');
  if (index > 0) actions.push('previous');
  if (node && index + 1 < nodes.length) actions.push('next');
  if (relations.length) actions.push('related-first');
  if (relations.length > 1) actions.push('related-last');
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
          <SemanticKeyboard active={open && ready && !disabled} onKey={onKey} onFocus={setKeyboardFocused} />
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
                relations.length ? 'Related to ' + relations.map(({ label }) => label).join(', ') : null,
              ].filter(Boolean).join('. ')}
              accessibilityState={{ ...node.state, selected }}
              accessibilityActions={actions.map((name) => ({ name, label: actionLabels[name] }))}
              onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                if (actionName === 'activate') select();
                else if (actionName === 'edit') edit();
                else if (actionName === 'next' || actionName === 'previous' || actionName === 'related-first' || actionName === 'related-last') move(actionName);
              }}
              onPress={select} style={[styles.node, selected && styles.selected]} testID="sdk-semantics-element">
              <Text style={styles.actionText} numberOfLines={3}>{node.label}</Text>
            </Pressable>
            <Text style={styles.text} importantForAccessibility="no" accessibilityElementsHidden>{index + 1} of {nodes.length}</Text>
            <View style={styles.controls}>
              <Control label="Previous" testID="sdk-semantics-previous" disabled={index <= 0} onPress={() => move('previous')} />
              <Control label="Next" testID="sdk-semantics-next" disabled={index + 1 >= nodes.length} onPress={() => move('next')} />
              <Control label="Select" testID="sdk-semantics-select" disabled={!node.actions.includes('select')} onPress={select} />
              {node.actions.includes('edit') && <Control label="Edit text" testID="sdk-semantics-edit" onPress={edit} />}
            </View>
          </> : <Text style={styles.text}>No canvas elements</Text>}
          {keyboardFocused && <Text style={styles.text} testID="sdk-semantics-keys">
            Arrow keys browse · Enter selects · E edits · R or Shift+R follows a relation · Esc closes
          </Text>}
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
