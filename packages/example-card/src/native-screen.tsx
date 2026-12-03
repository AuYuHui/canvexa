/** @jsxImportSource react */
import type { NativeInputAdapterManifest, NativeInputDescriptor } from '@canvexa/core';
import type { ComponentRef, Ref } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { exampleCardVariants } from './index.js';

export const cardLabelAdapter: NativeInputAdapterManifest = {
  adapterKey: 'example.card.label-input', adapterVersion: 1, componentKey: 'example.card.label-editor', regionKey: 'card-label',
  componentKind: 'rn-core', regionModel: 'native-child-rect', gestureBindingKey: 'screen-modal',
  supportedTransforms: ['screen'], supportedClips: ['none'], supportsOriginalTouchStream: true, supportEvidenceId: 'WP16.screen-text',
};

const nativeInput: NativeInputDescriptor = {
  componentKey: cardLabelAdapter.componentKey, inputAdapterKey: cardLabelAdapter.adapterKey, regionKey: cardLabelAdapter.regionKey, mode: 'screen',
};

export const nativeCardVariants = exampleCardVariants.map(({ definition, hash }) => ({ definition: { ...definition, nativeInput }, hash }));

export function ExampleCardLabelInput({ inputRef, inputProps, regionKey }: {
  readonly inputRef: Ref<ComponentRef<typeof TextInput>>;
  readonly inputProps: TextInputProps;
  readonly regionKey: string;
}) {
  return <View style={styles.panel}>
    <Text style={styles.caption}>Card label</Text>
    <TextInput {...inputProps} ref={inputRef} testID={regionKey} accessibilityLabel="Card label"
      style={styles.input} maxLength={120} />
    <Pressable accessibilityRole="button" testID="card-dismiss-keyboard" onPress={Keyboard.dismiss} style={styles.dismiss}>
      <Text style={styles.caption}>Dismiss keyboard</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: 8 },
  caption: { color: '#21324c', fontSize: 15, fontWeight: '600' },
  input: { color: '#172337', minHeight: 48, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1,
    borderColor: '#6584a8', borderRadius: 8, fontSize: 18 },
  dismiss: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
