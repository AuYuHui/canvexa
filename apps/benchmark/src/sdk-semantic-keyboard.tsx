import {
  CanvasSemanticKeyboard,
  setCanvasSemanticKeyboardView,
  type CanvasKeyboardReceiverProps,
  type CanvasNavigationKey,
} from '@canvexa/react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';

export type { CanvasNavigationKey };

const KeyboardView = requireOptionalNativeModule('CanvexaAccessibility')
  ? requireNativeView<CanvasKeyboardReceiverProps>('CanvexaAccessibility')
  : null;

setCanvasSemanticKeyboardView(KeyboardView);

export function SemanticKeyboard({ active, onKey, onFocus }: {
  active: boolean;
  onKey: (command: CanvasNavigationKey) => void;
  onFocus: (focused: boolean) => void;
}) {
  return (
    <CanvasSemanticKeyboard
      active={active}
      onKey={onKey}
      onFocus={onFocus}
      nativeView={KeyboardView}
    />
  );
}
