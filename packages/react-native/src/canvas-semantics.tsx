import {
  getCanvasSemanticRelations, locateCanvasSemanticCursor, navigateCanvasSemanticCursor, projectCanvasSemantics,
  type CanvasDocument, type CanvasSemanticAction, type CanvasSemanticCursor, type CanvasSemanticIdentity,
  type CanvasSemanticNavigation, type CanvasSemanticNode, type SceneSnapshot, type TextEditSession,
} from '@canvexa/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  requestSemanticFocus,
  type CanvasAccessibilityFocusBridge, type CanvasSemanticFocusEvent,
} from './canvas-semantic-focus.js';
import {
  CanvasSemanticKeyboard,
  type CanvasKeyboardReceiverComponent, type CanvasNavigationKey,
} from './canvas-semantic-keyboard.js';
import type { InPlaceHostState } from './native-inplace-editor.js';
import { NativeFallbackTextEditor } from './native-screen-input.js';

export type CanvasSemanticOwner = 'canvas' | 'native-inplace' | 'screen-editor';

export interface CanvasSemanticFocusRestoration {
  readonly targetKey: string | null;
  readonly elementId: string | null;
  readonly reason: 'exact' | 'fallback' | 'empty';
}

export interface CanvasSemanticOwnerSnapshot {
  readonly owner: CanvasSemanticOwner;
  readonly activeEditingElementId: string | null;
  readonly activeEditingIdentity: CanvasSemanticIdentity | null;
  readonly suppressedElementIds: readonly string[];
  readonly cursor: CanvasSemanticCursor | null;
  readonly lastRestoredFocus: CanvasSemanticFocusRestoration | null;
}

export interface CanvasSemanticExitResult {
  readonly snapshot: CanvasSemanticOwnerSnapshot;
  readonly restoredNode: CanvasSemanticNode | null;
  readonly reason: 'exact' | 'fallback' | 'empty';
}

export interface CanvasSemanticOwnerController {
  getSnapshot(): CanvasSemanticOwnerSnapshot;
  subscribe(listener: (snapshot: CanvasSemanticOwnerSnapshot) => void): () => void;
  setCursor(cursor: CanvasSemanticCursor | null): CanvasSemanticOwnerSnapshot;
  syncNodes(nodes: readonly CanvasSemanticNode[]): CanvasSemanticNode | null;
  enterInPlaceEditing(identity: CanvasSemanticIdentity): CanvasSemanticOwnerSnapshot;
  enterScreenEditing(identity: CanvasSemanticIdentity): CanvasSemanticOwnerSnapshot;
  exitEditing(nextNodes: readonly CanvasSemanticNode[]): CanvasSemanticExitResult;
  isElementSuppressed(elementId: string): boolean;
  filterSemanticNodes(nodes: readonly CanvasSemanticNode[]): readonly CanvasSemanticNode[];
}

export interface EffectiveSemanticsOptions {
  readonly groupId?: string;
  readonly suppressedElementId?: string | null;
  readonly suppressedElementIds?: readonly string[];
  readonly ownerController?: CanvasSemanticOwnerController;
}

/**
 * Projects canvas semantic nodes while enforcing single semantic owner rules (§7.4 / §12.5):
 * any element actively owned by a Native in-place TextInput host is suppressed from the Skia semantic layer.
 */
export function projectEffectiveCanvasSemantics(
  scene: SceneSnapshot,
  elements: CanvasDocument['elements'],
  options?: EffectiveSemanticsOptions,
): readonly CanvasSemanticNode[] {
  const projected = projectCanvasSemantics(scene, elements, options?.groupId);
  const controllerFiltered = options?.ownerController ? options.ownerController.filterSemanticNodes(projected) : projected;
  const suppressed = new Set<string>(options?.suppressedElementIds ?? []);
  if (options?.suppressedElementId) suppressed.add(options.suppressedElementId);
  if (!suppressed.size) return controllerFiltered;
  return Object.freeze(controllerFiltered.filter((node) => !suppressed.has(node.elementId)));
}

/**
 * Pure state controller enforcing single semantic owner handoff between
 * Canvas semantics, ACTIVE in-place Native TextInput, and full-screen fallback editors.
 */
export function createSemanticOwnerController(initialCursor: CanvasSemanticCursor | null = null): CanvasSemanticOwnerController {
  const listeners = new Set<(snapshot: CanvasSemanticOwnerSnapshot) => void>();

  let owner: CanvasSemanticOwner = 'canvas';
  let activeEditingIdentity: CanvasSemanticIdentity | null = null;
  let cursor: CanvasSemanticCursor | null = initialCursor;
  let lastRestoredFocus: CanvasSemanticFocusRestoration | null = null;

  const buildSnapshot = (): CanvasSemanticOwnerSnapshot => {
    const activeEditingElementId = activeEditingIdentity?.elementId ?? null;
    const suppressedElementIds = activeEditingElementId ? Object.freeze([activeEditingElementId]) : Object.freeze([]);
    return Object.freeze({
      owner,
      activeEditingElementId,
      activeEditingIdentity,
      suppressedElementIds,
      cursor,
      lastRestoredFocus,
    });
  };

  const emit = () => {
    const snapshot = buildSnapshot();
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  };

  const controller: CanvasSemanticOwnerController = {
    getSnapshot: buildSnapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    setCursor(nextCursor) {
      cursor = nextCursor;
      return emit();
    },

    syncNodes(nodes) {
      const visible = controller.filterSemanticNodes(nodes);
      const index = locateCanvasSemanticCursor(visible, cursor);
      const node = index >= 0 ? visible[index] : null;
      if (node) {
        if (cursor?.key !== node.key || cursor.index !== index || cursor.documentGeneration !== node.documentGeneration) {
          cursor = { key: node.key, documentGeneration: node.documentGeneration, index };
          emit();
        }
      } else if (cursor !== null) {
        cursor = null;
        emit();
      }
      return node;
    },

    enterInPlaceEditing(identity) {
      owner = 'native-inplace';
      activeEditingIdentity = Object.freeze({ ...identity });
      lastRestoredFocus = null;
      return emit();
    },

    enterScreenEditing(identity) {
      owner = 'screen-editor';
      activeEditingIdentity = Object.freeze({ ...identity });
      lastRestoredFocus = null;
      return emit();
    },

    exitEditing(nextNodes) {
      const previousIdentity = activeEditingIdentity;
      owner = 'canvas';
      activeEditingIdentity = null;

      if (!nextNodes.length) {
        cursor = null;
        lastRestoredFocus = Object.freeze({ targetKey: null, elementId: null, reason: 'empty' });
        const snapshot = emit();
        return { snapshot, restoredNode: null, reason: 'empty' };
      }

      if (previousIdentity) {
        const exactIndex = nextNodes.findIndex((node) =>
          node.documentGeneration === previousIdentity.documentGeneration
          && node.elementId === previousIdentity.elementId
          && node.elementGeneration === previousIdentity.elementGeneration);
        if (exactIndex >= 0) {
          const restoredNode = nextNodes[exactIndex];
          cursor = { key: restoredNode.key, documentGeneration: restoredNode.documentGeneration, index: exactIndex };
          lastRestoredFocus = Object.freeze({ targetKey: restoredNode.key, elementId: restoredNode.elementId, reason: 'exact' });
          const snapshot = emit();
          return { snapshot, restoredNode, reason: 'exact' };
        }
      }

      const fallbackIndex = locateCanvasSemanticCursor(nextNodes, cursor);
      const restoredNode = fallbackIndex >= 0 ? nextNodes[fallbackIndex] : nextNodes[0];
      const resolvedIndex = fallbackIndex >= 0 ? fallbackIndex : 0;
      cursor = { key: restoredNode.key, documentGeneration: restoredNode.documentGeneration, index: resolvedIndex };
      lastRestoredFocus = Object.freeze({ targetKey: restoredNode.key, elementId: restoredNode.elementId, reason: 'fallback' });
      const snapshot = emit();
      return { snapshot, restoredNode, reason: 'fallback' };
    },

    isElementSuppressed(elementId) {
      return owner !== 'canvas' && activeEditingIdentity?.elementId === elementId;
    },

    filterSemanticNodes(nodes) {
      if (owner === 'canvas' || !activeEditingIdentity) return nodes;
      const hiddenId = activeEditingIdentity.elementId;
      return Object.freeze(nodes.filter((node) => node.elementId !== hiddenId));
    },
  };

  return controller;
}

const ACTION_LABELS = {
  activate: 'Select element',
  edit: 'Edit text',
  next: 'Next element',
  previous: 'Previous element',
  'related-first': 'First related element',
  'related-last': 'Last related element',
} as const;

export interface CanvasSemanticsProps {
  readonly scene: SceneSnapshot;
  readonly elements: CanvasDocument['elements'];
  readonly selectedIds: readonly string[];
  readonly groupId?: string;
  readonly disabled?: boolean;
  readonly status?: string;
  readonly editor?: { readonly session: TextEditSession; readonly multiline?: boolean } | null;
  readonly inPlaceEditing?: { readonly state: InPlaceHostState; readonly identity: CanvasSemanticIdentity | null } | null;
  readonly ownerController?: CanvasSemanticOwnerController;
  readonly focusBridge?: CanvasAccessibilityFocusBridge | null;
  readonly keyboardView?: CanvasKeyboardReceiverComponent | null;
  readonly launcherLabel?: string;
  readonly title?: string;
  readonly testIDPrefix?: string;
  readonly launcherStyle?: StyleProp<ViewStyle>;
  readonly onAction: (target: CanvasSemanticIdentity, action: CanvasSemanticAction) => void;
  readonly onCancel?: () => void;
  readonly onCommit?: (session: TextEditSession) => void;
  readonly onFocusEvent?: (event: CanvasSemanticFocusEvent) => void;
}

interface ActionButtonProps {
  readonly label: string;
  readonly testID?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

function SemanticActionButton({ label, testID, disabled = false, onPress }: ActionButtonProps) {
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={[styles.actionButton, disabled && styles.disabled]}
    >
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Public Accessibility & Semantics Bridge for Canvexa.
 * Projects a bounded, virtualized semantic browser over Document/Scene elements, supports hardware
 * keyboard navigation on Android & iOS, and enforces single semantic owner handoff during Native editing.
 */
export function CanvasSemantics({
  scene,
  elements,
  selectedIds,
  groupId,
  disabled = false,
  status = '',
  editor = null,
  inPlaceEditing = null,
  ownerController: externalOwnerController,
  focusBridge,
  keyboardView,
  launcherLabel = 'Canvas elements',
  title = 'Canvas elements',
  testIDPrefix = 'canvas-semantics',
  launcherStyle,
  onAction,
  onCancel,
  onCommit,
  onFocusEvent,
}: CanvasSemanticsProps) {
  const [internalController] = useState(() => createSemanticOwnerController());
  const ownerController = externalOwnerController ?? internalController;
  const [ownerSnapshot, setOwnerSnapshot] = useState<CanvasSemanticOwnerSnapshot>(() => ownerController.getSnapshot());
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const requestedCursor = useRef<CanvasSemanticCursor | null>(null);
  const launcher = useRef<ComponentRef<typeof View>>(null);
  const proxy = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const closePending = useRef(false);
  const cancelLauncherFocus = useRef<(() => void) | null>(null);
  const wasInPlaceActive = useRef(false);

  useEffect(() => ownerController.subscribe(setOwnerSnapshot), [ownerController]);

  const rawNodes = useMemo(
    () => (open || inPlaceEditing ? projectCanvasSemantics(scene, elements, groupId) : []),
    [elements, groupId, inPlaceEditing, open, scene],
  );

  // Enforce single semantic owner handoff when an in-place Native TextInput enters/exits ACTIVE state.
  useEffect(() => {
    const isActive = inPlaceEditing?.state === 'ACTIVE' && inPlaceEditing.identity !== null;
    if (isActive && !wasInPlaceActive.current && inPlaceEditing.identity) {
      wasInPlaceActive.current = true;
      ownerController.enterInPlaceEditing(inPlaceEditing.identity);
    } else if (!isActive && wasInPlaceActive.current) {
      wasInPlaceActive.current = false;
      const result = ownerController.exitEditing(rawNodes);
      requestedCursor.current = result.snapshot.cursor;
    }
  }, [inPlaceEditing?.identity, inPlaceEditing?.state, ownerController, rawNodes]);

  const nodes = useMemo(
    () => (open ? ownerController.filterSemanticNodes(rawNodes) : []),
    [open, ownerController, rawNodes],
  );
  const cursor = ownerSnapshot.cursor;
  const index = locateCanvasSemanticCursor(nodes, cursor);
  const node = nodes[index];
  const relations = useMemo(() => (node ? getCanvasSemanticRelations(nodes, node) : []), [node, nodes]);
  const key = node?.key;
  const generation = node?.documentGeneration;

  useEffect(() => {
    if (!open) return;
    if (key !== undefined && generation !== undefined && (cursor?.key !== key || cursor.index !== index)) {
      ownerController.setCursor({ key, documentGeneration: generation, index });
    }
  }, [cursor?.index, cursor?.key, generation, index, key, open, ownerController]);

  useEffect(() => {
    if (!open || !ready || editor || ownerSnapshot.owner !== 'canvas') return;
    return requestSemanticFocus(() => (key === undefined ? heading.current : proxy.current), key ?? 'empty canvas', {
      bridge: focusBridge,
      onEvent: onFocusEvent,
    });
  }, [editor, focusBridge, key, onFocusEvent, open, ownerSnapshot.owner, ready]);

  const restoreLauncher = useCallback(() => {
    if (!closePending.current) return;
    closePending.current = false;
    cancelLauncherFocus.current?.();
    cancelLauncherFocus.current = requestSemanticFocus(() => launcher.current, launcherLabel, {
      bridge: focusBridge,
      onEvent: onFocusEvent,
    });
  }, [focusBridge, launcherLabel, onFocusEvent]);

  useEffect(() => {
    if (open || Platform.OS === 'ios' || !closePending.current) return;
    restoreLauncher();
  }, [open, restoreLauncher]);

  useEffect(() => () => { cancelLauncherFocus.current?.(); }, []);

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
      onCancel?.();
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
    if (next) ownerController.setCursor(next);
  };

  const onKey = (command: CanvasNavigationKey) => {
    if (!open || !ready || editor || disabled || ownerSnapshot.owner !== 'canvas') return;
    if (command === 'close') close();
    else if (command === 'select') select();
    else if (command === 'edit') edit();
    else move(command);
  };

  const actions: Array<keyof typeof ACTION_LABELS> = [];
  if (node?.actions.includes('select')) actions.push('activate');
  if (node?.actions.includes('edit')) actions.push('edit');
  if (index > 0) actions.push('previous');
  if (node && index + 1 < nodes.length) actions.push('next');
  if (relations.length) actions.push('related-first');
  if (relations.length > 1) actions.push('related-last');
  const selected = !!node && selectedIds.includes(node.elementId);

  return (
    <>
      <Pressable
        ref={launcher}
        accessible
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={`${testIDPrefix}-open`}
        onPress={openBrowser}
        style={[styles.launcher, launcherStyle, disabled && styles.disabled]}
      >
        <Text style={styles.actionText}>{launcherLabel}</Text>
      </Pressable>
      <Modal visible={open} onRequestClose={close} onDismiss={restoreLauncher} onShow={() => setReady(true)}>
        {editor ? (
          <NativeFallbackTextEditor
            key={editor.session.snapshot.routeEpoch}
            session={editor.session}
            multiline={editor.multiline}
            modal={false}
            ready={ready}
            onCancel={() => onCancel?.()}
            onCommit={(committed) => onCommit?.(committed)}
            onFocusTarget={(getTarget) => requestSemanticFocus(getTarget, 'text editor', {
              bridge: focusBridge,
              onEvent: onFocusEvent,
            })}
          />
        ) : (
          <SafeAreaView style={styles.screen}>
            <CanvasSemanticKeyboard
              active={open && ready && !disabled && ownerSnapshot.owner === 'canvas'}
              onKey={onKey}
              onFocus={setKeyboardFocused}
              nativeView={keyboardView}
            />
            <View style={styles.toolbar}>
              <Text ref={heading} accessible accessibilityRole="header" style={styles.title}>{title}</Text>
              <SemanticActionButton label="Close" testID={`${testIDPrefix}-close`} onPress={close} />
            </View>
            {node ? (
              <>
                <Pressable
                  key={node.key}
                  ref={proxy}
                  accessible
                  accessibilityRole={node.role}
                  accessibilityLabel={node.label}
                  nativeID={`canvas-semantic-${node.documentGeneration}-${node.elementGeneration}-${node.elementId}`}
                  accessibilityHint={[
                    `Element ${index + 1} of ${nodes.length}`,
                    node.hasVisibleBounds ? null : 'Outside the visible drawing',
                    relations.length ? `Related to ${relations.map(({ label }) => label).join(', ')}` : null,
                  ].filter(Boolean).join('. ')}
                  accessibilityState={{ ...node.state, selected }}
                  accessibilityActions={actions.map((name) => ({ name, label: ACTION_LABELS[name] }))}
                  onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                    if (actionName === 'activate') select();
                    else if (actionName === 'edit') edit();
                    else if (actionName === 'next' || actionName === 'previous'
                      || actionName === 'related-first' || actionName === 'related-last') move(actionName);
                  }}
                  onPress={select}
                  style={[styles.node, selected && styles.selected]}
                  testID={`${testIDPrefix}-element`}
                >
                  <Text style={styles.actionText} numberOfLines={3}>{node.label}</Text>
                </Pressable>
                <Text style={styles.text} importantForAccessibility="no" accessibilityElementsHidden>
                  {index + 1} of {nodes.length}
                </Text>
                <View style={styles.controls}>
                  <SemanticActionButton label="Previous" testID={`${testIDPrefix}-previous`} disabled={index <= 0} onPress={() => move('previous')} />
                  <SemanticActionButton label="Next" testID={`${testIDPrefix}-next`} disabled={index + 1 >= nodes.length} onPress={() => move('next')} />
                  <SemanticActionButton label="Select" testID={`${testIDPrefix}-select`} disabled={!node.actions.includes('select')} onPress={select} />
                  {node.actions.includes('edit') && (
                    <SemanticActionButton label="Edit text" testID={`${testIDPrefix}-edit`} onPress={edit} />
                  )}
                </View>
              </>
            ) : (
              <Text style={styles.text}>No canvas elements</Text>
            )}
            {keyboardFocused && (
              <Text style={styles.text} testID={`${testIDPrefix}-keys`}>
                Arrow keys browse · Enter selects · E edits · R or Shift+R follows a relation · Esc closes
              </Text>
            )}
            {status ? <Text accessibilityLiveRegion="polite" style={styles.text}>{status}</Text> : null}
          </SafeAreaView>
        )}
      </Modal>
    </>
  );
}

const ANDROID_MODAL_TOP_INSET = Platform?.OS === 'android' ? Math.max(StatusBar?.currentHeight ?? 0, 24) : 0;

const styles = StyleSheet.create({
  launcher: { minHeight: 42, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 6, backgroundColor: '#27384d' },
  actionButton: { minHeight: 42, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 6, backgroundColor: '#27384d' },
  actionText: { color: '#eff5ff', fontWeight: '600' },
  disabled: { opacity: 0.45 },
  screen: { flex: 1, gap: 12, paddingHorizontal: 16, paddingTop: 12 + ANDROID_MODAL_TOP_INSET, paddingBottom: 12, backgroundColor: '#142135' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: '#eff5ff', fontSize: 20, fontWeight: '700' },
  node: { minHeight: 54, padding: 12, justifyContent: 'center', borderRadius: 6, backgroundColor: '#27384d' },
  selected: { backgroundColor: '#416495' },
  text: { color: '#d3e0ef' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
