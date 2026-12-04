import {
  requestSemanticFocus as sdkRequestSemanticFocus,
  setCanvasAccessibilityFocusBridge,
  type AccessibilityFocusTarget,
  type CanvasAccessibilityFocusBridge,
  type CanvasSemanticFocusEvent,
} from '@canvexa/react-native';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

const androidFocus = Platform.OS === 'android'
  ? requireOptionalNativeModule<CanvasAccessibilityFocusBridge>('CanvexaAccessibility')
  : null;

setCanvasAccessibilityFocusBridge(androidFocus);

function logFocusEvent(event: CanvasSemanticFocusEvent) {
  if (event.event === 'focus-requested' || event.event === 'focus-confirmed') {
    console.info('[Canvexa semantics]', JSON.stringify(event));
  }
}

export function requestSemanticFocus(getTarget: () => AccessibilityFocusTarget | null, key: string): () => void {
  return sdkRequestSemanticFocus(getTarget, key, {
    bridge: androidFocus,
    onEvent: logFocusEvent,
  });
}
