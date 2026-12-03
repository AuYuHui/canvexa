import { isJsonObject, type ElementDefinition, type JsonObject, type JsonValue, type NativeInputAdapterManifest,
  type TextSpan, type TextSpanStyle } from '@canvexa/core';
import type { NativeScreenInputProps } from '@canvexa/react-native';
import { StyleSheet, TextInput } from 'react-native';

type Props = JsonObject & { readonly label: string; readonly spans: readonly TextSpan[] };

export const richTextAdapter: NativeInputAdapterManifest = {
  adapterKey: 'example.rich-text.input', adapterVersion: 1, componentKey: 'example.rich-text.editor', regionKey: 'rich-text-input',
  componentKind: 'rn-core', regionModel: 'native-child-rect', gestureBindingKey: 'screen-modal',
  supportedTransforms: ['screen'], supportedClips: ['none'], supportsOriginalTouchStream: true, supportEvidenceId: 'WP13.rich-text-screen',
};

const label = 'Canvexa 中文\nمرحبا بالعالم 👋🏽\nBold and italic';
const span = (phrase: string, style: TextSpanStyle): TextSpan => {
  const start = label.indexOf(phrase);
  return { start, end: start + phrase.length, style };
};

export const richTextExample: ElementDefinition<Props> = {
  type: 'rich-text-example', version: 1,
  defaults: { label, spans: [
    span('Canvexa', { color: '#80dfff', size: 29, fontWeight: 700 }),
    span('中文', { color: '#ffc88a', size: 25 }),
    span('مرحبا بالعالم', { color: '#ffe08b', size: 26, decoration: 'underline' }),
    span('Bold', { color: '#80dfff', fontWeight: 700 }),
    span('italic', { color: '#9eefa1', fontSlant: 'italic', decoration: 'underline' }),
  ] },
  textProperty: 'label', textSpansProperty: 'spans',
  nativeInput: { mode: 'screen', componentKey: richTextAdapter.componentKey,
    inputAdapterKey: richTextAdapter.adapterKey, regionKey: richTextAdapter.regionKey },
  schema: (value: JsonValue): value is Props => isJsonObject(value) && typeof value.label === 'string' && Array.isArray(value.spans),
  prepare: ({ label, spans }) => ({
    bounds: [0, 0, 300, 148],
    draw: [
      { kind: 'rect', rect: [0, 0, 300, 148], fill: '#1b2a40' },
      { kind: 'text', at: [12, 8], text: label, spans, size: 22, color: '#e8f1ff',
        paragraph: { width: 276, height: 132, lineHeight: 38, align: 'start', direction: 'rtl' } },
    ],
    semantics: { label },
  }),
};

export function RichTextInput({ inputRef, inputProps, regionKey }: NativeScreenInputProps) {
  return <TextInput {...inputProps} ref={inputRef} testID={regionKey} accessibilityLabel="Rich text content"
    style={styles.input} multiline maxLength={4096} returnKeyType="default" submitBehavior="newline" />;
}

const styles = StyleSheet.create({
  input: { color: '#172337', minHeight: 152, padding: 12, backgroundColor: '#fff', borderWidth: 1,
    borderColor: '#6584a8', borderRadius: 8, fontSize: 18, textAlignVertical: 'top' },
});
