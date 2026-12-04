import type { CameraPose, SceneElement, TextEditSession } from '@canvexa/core';
import {
  createInPlaceHostController,
  editorPlacement as sdkEditorPlacement,
  IN_PLACE_FOCUS_TIMEOUT_MS,
  IN_PLACE_PREPARE_TIMEOUT_MS,
  NativeFallbackTextEditor,
  type EditorPlacement as SdkEditorPlacement,
} from '@canvexa/react-native';
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef, type Ref } from 'react';
import { Modal, PixelRatio, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Control } from './control';
import { reportEditorHandoffProbe } from './probes/presentation-probe';
import { requestSemanticFocus } from './sdk-semantic-focus';

export type EditorPlacement = Omit<SdkEditorPlacement, 'insetVersion'> & { readonly insetVersion?: number };

export function editorPlacement(
  element: SceneElement, camera: CameraPose, width: number, height: number,
): EditorPlacement | null {
  return sdkEditorPlacement(element, camera, width, height);
}

interface EditorActions {
  finish(): void;
}

interface EditorProps {
  actionsRef?: Ref<EditorActions>;
  session: TextEditSession;
  placement: EditorPlacement | null;
  multiline?: boolean;
  retiring: boolean;
  probeText?: string;
  observe?: (event: string, fields: Record<string, unknown>) => void;
  onCommit: (session: TextEditSession) => void;
  onActivationFailure: (session: TextEditSession, reason: string) => void;
}

export function SdkTextEditor({
  actionsRef, session, placement, multiline = false, retiring, probeText, observe, onCommit, onActivationFailure,
}: EditorProps) {
  const [initialText] = useState(() => probeText ?? session.snapshot.draft);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const nativeEventCount = useRef(-1);
  const submit = useRef(false);
  const firstFocus = useRef(false);
  const [layoutReady, setLayoutReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const probeSubmitted = useRef(false);
  const cancelAccessibilityFocus = useRef<(() => void) | null>(null);
  // Mirror lifecycle transitions through the shared SDK InPlaceHostController for state/budget consistency.
  const controller = useMemo(
    () => createInPlaceHostController({
      prepareTimeoutMs: IN_PLACE_PREPARE_TIMEOUT_MS,
      focusTimeoutMs: IN_PLACE_FOCUS_TIMEOUT_MS,
    }),
    [],
  );

  useEffect(() => () => {
    cancelAccessibilityFocus.current?.();
    controller.dispose();
  }, [controller]);

  const report = useCallback((event: string, fields: Record<string, unknown> = {}) => {
    if (!observe) return;
    const { elementId, elementGeneration, documentGeneration, routeEpoch } = session.snapshot;
    observe(event, { elementId, elementGeneration, documentGeneration, routeEpoch, ...fields });
  }, [observe, session]);

  useEffect(() => {
    if (!observe) return;
    report('editor-mounted');
    return () => report('editor-unmounted');
  }, [observe, report]);

  useEffect(() => {
    if (retiring) {
      controller.requestRetire('retiring');
      report('editor-retiring');
    }
  }, [controller, report, retiring]);

  useImperativeHandle(actionsRef, () => ({
    finish() {
      if (retiring || !input.current?.isFocused()) return;
      submit.current = true;
      input.current.blur();
    },
  }), [retiring]);

  useEffect(() => {
    if (probeText === undefined || !focused || retiring || probeSubmitted.current) return;
    probeSubmitted.current = true;
    reportEditorHandoffProbe('editor-focused', { routeEpoch: session.snapshot.routeEpoch });
    submit.current = true;
    input.current?.blur();
  }, [focused, probeText, retiring, session]);

  useEffect(() => {
    if (retiring || focused) return;
    if (layoutReady) input.current?.focus();
    const timeout = setTimeout(() => {
      if (!firstFocus.current) {
        onActivationFailure(session, layoutReady ? 'Native focus timed out' : 'Native layout timed out');
      }
    }, layoutReady ? IN_PLACE_FOCUS_TIMEOUT_MS : IN_PLACE_PREPARE_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [focused, layoutReady, onActivationFailure, retiring, session]);

  const receive = (text: string, selection: readonly [number, number], composing: 'unknown' | 'inactive') => {
    const { routeEpoch, sequence } = session.snapshot;
    return session.receive({ routeEpoch, sequence: sequence + 1, text, composing, selection: [
      Math.min(text.length, selection[0]), Math.min(text.length, selection[1]),
    ] });
  };

  const onChange: NonNullable<TextInputProps['onChange']> = ({ nativeEvent: { text, eventCount } }) => {
    if (eventCount <= nativeEventCount.current) return;
    nativeEventCount.current = eventCount;
    receive(text, session.snapshot.selection, 'unknown');
  };

  const onSelectionChange: NonNullable<TextInputProps['onSelectionChange']> = ({ nativeEvent: { selection } }) => {
    const { draft, composing } = session.snapshot;
    receive(draft, [selection.start, selection.end], composing === 'inactive' ? 'inactive' : 'unknown');
  };

  const onEndEditing: NonNullable<TextInputProps['onEndEditing']> = ({ nativeEvent: { text } }) => {
    const shouldCommit = submit.current;
    submit.current = false;
    report('native-edit-ended', { shouldCommit, textLength: text.length });
    if (receive(text, session.snapshot.selection, 'inactive') && shouldCommit) onCommit(session);
  };

  const fontSize = placement?.fontSize ?? 18;
  // Snap the offset and size before Yoga rounds absolute edges on the device pixel grid.
  const region = placement && {
    left: PixelRatio.roundToNearestPixel(placement.left), top: PixelRatio.roundToNearestPixel(placement.top),
    width: PixelRatio.roundToNearestPixel(placement.width), height: PixelRatio.roundToNearestPixel(placement.height),
  };
  return (
    <TextInput
      ref={input}
      accessibilityLabel={multiline ? 'Paragraph editor' : 'Card label editor'}
      accessibilityElementsHidden={retiring || !layoutReady}
      importantForAccessibility={retiring || !layoutReady ? 'no' : 'auto'}
      defaultValue={initialText}
      editable={!retiring}
      pointerEvents={layoutReady && !retiring ? 'auto' : 'none'}
      maxLength={multiline ? 4096 : 120}
      multiline={multiline}
      onChange={onChange}
      onEndEditing={onEndEditing}
      onFocus={() => {
        if (!firstFocus.current) {
          firstFocus.current = true;
          setFocused(true);
          report('native-focus');
          input.current?.setSelection(initialText.length, initialText.length);
          if (!placement) cancelAccessibilityFocus.current = requestSemanticFocus(() => input.current, 'text editor');
        }
        receive(session.snapshot.draft, session.snapshot.selection, 'unknown');
      }}
      onLayout={({ nativeEvent: { layout } }) => {
        if (observe && placement && !layoutReady) {
          const dpError = Math.max(Math.abs(layout.x - placement.left), Math.abs(layout.y - placement.top),
            Math.abs(layout.width - placement.width), Math.abs(layout.height - placement.height));
          report('native-layout', { layout, placement, dpError });
        }
        if (placement ? Math.abs(layout.x - placement.left) <= 1 && Math.abs(layout.y - placement.top) <= 1
          && Math.abs(layout.width - placement.width) <= 1 && Math.abs(layout.height - placement.height) <= 1
          : layout.width > 0 && layout.height > 0) {
          setLayoutReady(true);
        }
      }}
      onSelectionChange={onSelectionChange}
      onSubmitEditing={() => {
        submit.current = true;
        input.current?.blur();
      }}
      returnKeyType={multiline ? 'default' : 'done'}
      style={[styles.editor, placement ? styles.inline : styles.screenField, multiline && styles.multiline, region,
        { fontSize, opacity: layoutReady ? 1 : 0 }]}
      submitBehavior={multiline ? 'newline' : 'submit'}
      testID="sdk-text-editor"
      underlineColorAndroid="transparent"
    />
  );
}

type ScreenEditorProps = Pick<EditorProps, 'session' | 'multiline' | 'onCommit' | 'onActivationFailure'> & { onCancel: () => void };

export function SdkScreenTextEditor({ ready, onCancel, ...editor }: ScreenEditorProps & { ready: boolean }) {
  const actions = useRef<EditorActions>(null);
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.toolbar}>
        <Text accessibilityRole="header" style={styles.title}>{editor.multiline ? 'Edit paragraph' : 'Edit label'}</Text>
        <Control label="Cancel" testID="sdk-cancel-text" onPress={onCancel} />
        <Control label="Done" testID="sdk-finish-text" onPress={() => actions.current?.finish()} />
      </View>
      {ready && <SdkTextEditor {...editor} actionsRef={actions} placement={null} retiring={false} />}
    </SafeAreaView>
  );
}

export function SdkParagraphEditor(editor: ScreenEditorProps) {
  return (
    <Modal onRequestClose={editor.onCancel}>
      <NativeFallbackTextEditor
        session={editor.session}
        multiline={editor.multiline}
        modal={false}
        ready
        onCancel={editor.onCancel}
        onCommit={editor.onCommit}
        onFocusTarget={(getTarget) => requestSemanticFocus(getTarget, 'text editor')}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  editor: {
    backgroundColor: '#253459', color: '#eef5ff', borderColor: '#7695ba', borderWidth: 1,
  },
  inline: { position: 'absolute', paddingHorizontal: 5, paddingVertical: 0 },
  screenField: { minHeight: 48, padding: 12 },
  multiline: { minHeight: 160, textAlignVertical: 'top' },
  screen: { flex: 1, gap: 12, paddingHorizontal: 16, backgroundColor: '#142135' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: '#eff5ff', fontSize: 20, fontWeight: '700' },
});
