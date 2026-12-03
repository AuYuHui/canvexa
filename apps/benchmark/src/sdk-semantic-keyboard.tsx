import type { CanvasSemanticNavigation } from '@canvexa/core';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { StyleSheet, type ViewProps } from 'react-native';

export type CanvasNavigationKey = CanvasSemanticNavigation | 'select' | 'edit' | 'close';

interface ReceiverProps extends ViewProps {
  readonly active: boolean;
  readonly onNavigationKey: (event: { readonly nativeEvent: { readonly command: CanvasNavigationKey } }) => void;
  readonly onReceiverFocus: (event: { readonly nativeEvent: { readonly focused: boolean } }) => void;
}

const KeyboardView = requireOptionalNativeModule('CanvexaAccessibility')
  ? requireNativeView<ReceiverProps>('CanvexaAccessibility') : null;

export function SemanticKeyboard({ active, onKey, onFocus }: {
  active: boolean; onKey: (command: CanvasNavigationKey) => void; onFocus: (focused: boolean) => void;
}) {
  return KeyboardView && <KeyboardView active={active} style={styles.receiver}
    onNavigationKey={({ nativeEvent }) => onKey(nativeEvent.command)}
    onReceiverFocus={({ nativeEvent }) => onFocus(nativeEvent.focused)} />;
}

const styles = StyleSheet.create({
  receiver: { position: 'absolute', width: 1, height: 1 },
});
