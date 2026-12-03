import { CanvasError, matchesNativeInput, type CanvasEngine, type JsonValue, type NativeInputAdapterManifest,
  type TextEditSession, type TextInputUpdate } from '@canvexa/core';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ComponentType, type Ref } from 'react';
import { AppState, Modal, Pressable, StyleSheet, Text, View, type TextInput, type TextInputProps } from 'react-native';
import { NativePanelRoute, type NativePanelCommand } from './native-panel-route.js';
import { NativeTextRoute } from './native-text-route.js';

export interface NativeScreenInputProps {
  readonly inputRef: Ref<ComponentRef<typeof TextInput>>;
  readonly regionKey: string;
  readonly inputProps: Pick<TextInputProps, 'value' | 'onChange' | 'onSelectionChange' | 'onFocus' | 'onBlur'
    | 'onEndEditing' | 'onSubmitEditing' | 'onLayout' | 'returnKeyType' | 'submitBehavior'>;
}

export interface NativeScreenInputBinding {
  readonly manifest: NativeInputAdapterManifest;
  readonly Component: ComponentType<NativeScreenInputProps>;
}

export interface NativeScreenPanelInputProps {
  readonly regionKey: string;
  readonly initialProps: JsonValue;
  readonly disabled: boolean;
  readonly onSubmit: (command: NativePanelCommand) => void;
}

export interface NativeScreenPanelEdit {
  readonly binding: NativeScreenPanelBinding;
  readonly route: NativePanelRoute;
}

interface NativeScreenPanelBinding {
  readonly manifest: NativeInputAdapterManifest;
  readonly Component: ComponentType<NativeScreenPanelInputProps>;
}

type RegisteredBinding = (NativeScreenInputBinding & { readonly kind: 'text' })
  | (NativeScreenPanelBinding & { readonly kind: 'panel' });

export class NativeScreenInputHost {
  readonly #bindings = new Map<string, RegisteredBinding>();
  #text?: TextEditSession;
  #panel?: NativePanelRoute;
  #panelEpoch = 0;

  constructor(readonly engine: CanvasEngine) {}

  register(manifest: NativeInputAdapterManifest, Component: NativeScreenInputBinding['Component']): void {
    this.#register({ kind: 'text', manifest, Component });
  }

  registerPanel(manifest: NativeInputAdapterManifest, Component: NativeScreenPanelBinding['Component']): void {
    this.#register({ kind: 'panel', manifest, Component });
  }

  unregister(adapterKey: string): void {
    this.engine.unregisterNativeInputAdapter(adapterKey);
    this.#bindings.delete(adapterKey);
  }

  open(elementId: string, initialSelection?: TextInputUpdate['selection']): NativeScreenEdit {
    const binding = this.#available(elementId);
    if (binding.kind !== 'text') throw new CanvasError('UNAVAILABLE_NATIVE_INPUT', 'Target requires a Native panel');
    const session = this.engine.beginTextEdit(elementId);
    if (initialSelection) {
      const { draft, routeEpoch } = session.snapshot;
      try {
        session.receive({ routeEpoch, sequence: 1, text: draft, selection: initialSelection, composing: 'inactive' });
      } catch (error) {
        session.cancel();
        throw error;
      }
    }
    this.#text = session;
    return { binding, session, ...(initialSelection ? { initialSelection } : {}) };
  }

  openPanel(elementId: string): NativeScreenPanelEdit {
    const binding = this.#available(elementId);
    if (binding.kind !== 'panel') throw new CanvasError('UNAVAILABLE_NATIVE_INPUT', 'Target requires a Native text editor');
    this.#panel = new NativePanelRoute(this.engine, binding.manifest, elementId, ++this.#panelEpoch);
    return { binding, route: this.#panel };
  }

  #register(binding: RegisteredBinding): void {
    if (typeof binding.Component !== 'function') throw new CanvasError('INVALID_NATIVE_COMPONENT', 'Expected a Native input component');
    if (binding.kind !== (binding.manifest.inputKind ?? 'text')) {
      throw new CanvasError('INVALID_NATIVE_COMPONENT', 'Native component and manifest input kinds must match');
    }
    const manifest = this.engine.registerNativeInputAdapter(binding.manifest);
    this.#bindings.set(manifest.adapterKey, { ...binding, manifest });
  }

  #available(elementId: string): RegisteredBinding {
    if (this.#text?.snapshot.state === 'editing' || this.#panel?.state === 'active' || this.#panel?.state === 'submitting') {
      throw new CanvasError('ENGINE_BUSY', 'A Native screen input is already active');
    }
    const descriptor = this.engine.scene.elements[elementId]?.nativeInput;
    const binding = descriptor && this.#bindings.get(descriptor.inputAdapterKey);
    if (!descriptor || !binding || this.engine.getNativeInputAdapter(descriptor.inputAdapterKey) !== binding.manifest
      || !matchesNativeInput(descriptor, binding.manifest)) {
      throw new CanvasError('UNAVAILABLE_NATIVE_INPUT', 'Native screen input is unavailable for this element');
    }
    return binding;
  }
}

export interface NativeScreenEdit {
  readonly binding: NativeScreenInputBinding;
  readonly session: TextEditSession;
  readonly initialSelection?: TextInputUpdate['selection'];
}

export interface NativeScreenInputEvent {
  readonly event: 'layout' | 'focus' | 'input' | 'end-editing' | 'cancel';
  readonly routeEpoch: number;
  readonly documentGeneration: number;
  readonly elementGeneration: number;
  readonly nativeEventCount?: number;
  readonly finishing?: boolean;
}

export interface NativeScreenTextEditorProps {
  readonly edit: NativeScreenEdit;
  readonly title: string;
  readonly onCommit: (session: TextEditSession) => void;
  readonly onCancel: (session: TextEditSession) => void;
  readonly onEvent?: (event: NativeScreenInputEvent) => void;
  readonly doneTestID?: string;
  readonly cancelTestID?: string;
}

export function NativeScreenTextEditor({ edit, title, onCommit, onCancel, onEvent, doneTestID, cancelTestID }: NativeScreenTextEditorProps) {
  const { binding: { Component, manifest }, session } = edit;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [route] = useState(() => new NativeTextRoute(session));
  const [, refresh] = useState(0);
  const render = () => refresh((revision) => revision + 1);
  const layoutReported = useRef(false);
  const initialSelectionApplied = useRef(false);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) route.cancel();
      });
    };
  }, [route]);

  const report = (event: NativeScreenInputEvent['event'], nativeEventCount?: number, finishing?: boolean) => {
    const { routeEpoch, documentGeneration, elementGeneration } = session.snapshot;
    onEvent?.({ event, routeEpoch, documentGeneration, elementGeneration, nativeEventCount, finishing });
  };
  const cancel = () => {
    if (!route.cancel()) return;
    report('cancel');
    onCancel(session);
  };
  const finish = () => {
    if (!input.current) return;
    const next = route.requestFinish();
    if (next === 'commit') onCommit(session);
    if (next === 'blur') {
      input.current.blur();
      render();
    }
  };

  const inputProps: NativeScreenInputProps['inputProps'] = {
    value: session.snapshot.draft,
    onChange: ({ nativeEvent: { eventCount, text } }) => {
      if (!route.change(eventCount, text)) return;
      report('input', eventCount);
      render();
    },
    onSelectionChange: ({ nativeEvent: { selection: { start, end } } }) => route.select(start, end),
    onLayout: ({ nativeEvent: { layout } }) => {
      if (layout.width <= 0 || layout.height <= 0 || layoutReported.current) return;
      layoutReported.current = true;
      report('layout');
    },
    onFocus: () => {
      if (!route.focus()) return;
      if (edit.initialSelection && !initialSelectionApplied.current) {
        initialSelectionApplied.current = true;
        input.current?.setSelection(...edit.initialSelection);
      }
      report('focus');
      render();
    },
    onBlur: () => {
      route.blur();
      render();
    },
    onEndEditing: ({ nativeEvent: { text } }) => {
      const action = route.endEditing(text);
      if (!action) return;
      report('end-editing', undefined, action === 'commit');
      if (action === 'commit') onCommit(session);
      else render();
    },
    onSubmitEditing: finish,
    returnKeyType: 'done',
    submitBehavior: 'submit',
  };

  return <Modal visible animationType="none" onRequestClose={cancel} presentationStyle="fullScreen">
    <View style={styles.screen} accessibilityViewIsModal>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <Component inputRef={input} inputProps={inputProps} regionKey={manifest.regionKey} />
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" testID={cancelTestID} onPress={cancel} style={styles.button}><Text>Cancel</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !route.canFinish }} testID={doneTestID}
          disabled={!route.canFinish} onPress={finish} style={[styles.button, !route.canFinish && styles.disabled]}><Text>Done</Text></Pressable>
      </View>
    </View>
  </Modal>;
}

export interface NativeScreenPanelProps {
  readonly edit: NativeScreenPanelEdit;
  readonly title: string;
  readonly onSubmit: (route: NativePanelRoute, command: NativePanelCommand) => void;
  readonly onCancel: (route: NativePanelRoute) => void;
  readonly onShow?: (route: NativePanelRoute) => void;
  readonly cancelTestID?: string;
}

export function NativeScreenPanel({ edit, title, onSubmit, onCancel, onShow, cancelTestID }: NativeScreenPanelProps) {
  const { binding: { Component, manifest }, route } = edit;
  const [shown, setShown] = useState(false);
  const announced = useRef(false);
  const dismissed = useRef(false);
  const mounted = useRef(false);
  const state = route.state;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) route.cancel();
      });
    };
  }, [route]);

  const cancel = useCallback(() => {
    if (dismissed.current || (!route.cancel() && route.state !== 'invalidated')) return;
    dismissed.current = true;
    onCancel(route);
  }, [onCancel, route]);

  useEffect(() => {
    if (state === 'invalidated') cancel();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') cancel();
    });
    return () => subscription.remove();
  }, [cancel, state]);
  const activate = () => {
    if (announced.current || route.state !== 'active') return;
    announced.current = true;
    setShown(true);
    onShow?.(route);
  };
  const submit = (command: NativePanelCommand) => {
    if (shown && route.state === 'active') onSubmit(route, command);
  };

  return <Modal visible animationType="none" onShow={activate} onRequestClose={cancel} presentationStyle="fullScreen">
    <View style={styles.screen} accessibilityViewIsModal>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <Component regionKey={manifest.regionKey} initialProps={route.initialProps} disabled={!shown || state !== 'active'} onSubmit={submit} />
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" testID={cancelTestID} disabled={state === 'committed'} onPress={cancel}
          style={styles.button}><Text>Cancel</Text></Pressable>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingTop: 80, paddingBottom: 24, paddingHorizontal: 24, gap: 20, backgroundColor: '#eff5ff' },
  title: { fontSize: 22, fontWeight: '700', color: '#172337' },
  controls: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end' },
  button: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', backgroundColor: '#d4e5fb', borderRadius: 8 },
  disabled: { opacity: 0.5 },
});
