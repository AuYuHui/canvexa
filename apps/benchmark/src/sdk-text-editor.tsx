import type { CameraPose, SceneElement, TextEditSession } from '@canvexa/core';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, type TextInputProps, type ViewStyle } from 'react-native';

const prepareTimeoutMs = 2000;
const focusTimeoutMs = 1000;

export interface EditorPlacement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
}

export function editorPlacement(
  element: SceneElement, camera: CameraPose, width: number, height: number,
): EditorPlacement | null {
  const [a, b, c, d, x, y] = element.worldMatrix;
  const bounds = element.bounds;
  if (!bounds || a <= 0 || a !== d || b !== 0 || c !== 0) return null;
  const [localX, localY, localWidth, localHeight] = bounds;
  const scale = a * camera.zoom;
  const left = camera.x + x * camera.zoom + (localX + 8) * scale;
  const top = camera.y + y * camera.zoom + (localY + 5) * scale;
  const editWidth = (localWidth - 16) * scale;
  const editHeight = (localHeight - 10) * scale;
  if (left < 0 || top < 0 || editWidth < 55 || editHeight < 24 || left + editWidth > width
    || top + editHeight > height || scale > 3) return null;
  return { left, top, width: editWidth, height: editHeight, fontSize: Math.max(12, 16 * scale) };
}

interface EditorProps {
  session: TextEditSession;
  placement: EditorPlacement;
  retiring: boolean;
  onCommit: (session: TextEditSession) => void;
  onActivationFailure: (session: TextEditSession, reason: string) => void;
}

export function SdkTextEditor({ session, placement, retiring, onCommit, onActivationFailure }: EditorProps) {
  const [initialText] = useState(() => session.snapshot.draft);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const nativeEventCount = useRef(-1);
  const submit = useRef(false);
  const firstFocus = useRef(false);
  const [layoutReady, setLayoutReady] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (retiring || focused) return;
    if (layoutReady) input.current?.focus();
    const timeout = setTimeout(() => {
      if (!firstFocus.current) {
        onActivationFailure(session, layoutReady ? 'Native focus timed out' : 'Native layout timed out');
      }
    }, layoutReady ? focusTimeoutMs : prepareTimeoutMs);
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
    if (receive(text, session.snapshot.selection, 'inactive') && shouldCommit) onCommit(session);
  };

  const { fontSize, ...region } = placement;
  return (
    <TextInput
      ref={input}
      accessibilityLabel="Card label editor"
      accessibilityElementsHidden={retiring || !layoutReady}
      importantForAccessibility={retiring || !layoutReady ? 'no' : 'auto'}
      defaultValue={initialText}
      editable={!retiring}
      pointerEvents={layoutReady && !retiring ? 'auto' : 'none'}
      maxLength={120}
      onChange={onChange}
      onEndEditing={onEndEditing}
      onFocus={() => {
        if (!firstFocus.current) {
          firstFocus.current = true;
          setFocused(true);
          input.current?.setSelection(initialText.length, initialText.length);
        }
        receive(session.snapshot.draft, session.snapshot.selection, 'unknown');
      }}
      onLayout={({ nativeEvent: { layout } }) => {
        if (Math.abs(layout.x - region.left) <= 1 && Math.abs(layout.y - region.top) <= 1
          && Math.abs(layout.width - region.width) <= 1 && Math.abs(layout.height - region.height) <= 1) {
          setLayoutReady(true);
        }
      }}
      onSelectionChange={onSelectionChange}
      onSubmitEditing={() => {
        submit.current = true;
        input.current?.blur();
      }}
      returnKeyType="done"
      style={[styles.editor, region satisfies ViewStyle, { fontSize, opacity: layoutReady ? 1 : 0 }]}
      submitBehavior="submit"
      testID="sdk-text-editor"
      underlineColorAndroid="transparent"
    />
  );
}

const styles = StyleSheet.create({
  editor: {
    position: 'absolute', paddingHorizontal: 5, paddingVertical: 0,
    backgroundColor: '#253459', color: '#eef5ff', borderColor: '#7695ba', borderWidth: 1,
  },
});
