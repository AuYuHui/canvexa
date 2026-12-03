import { requireOptionalNativeModule } from 'expo';
import { AccessibilityInfo, findNodeHandle, Platform } from 'react-native';

type AccessibilityTarget = Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0];

const androidFocus = Platform.OS === 'android'
  ? requireOptionalNativeModule<{ focus(tag: number): Promise<'focused' | 'inactive' | 'unready'> }>('CanvexaAccessibility')
  : null;
const focusWindowMs = 600;

export function requestSemanticFocus(getTarget: () => AccessibilityTarget | null, key: string): () => void {
  const deadline = performance.now() + focusWindowMs;
  let frame: number;
  let cancelled = false;
  const attempt = async () => {
    if (cancelled) return;
    const target = getTarget();
    if (!androidFocus) {
      if (target) {
        AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
        console.info('[Canvexa semantics]', JSON.stringify({ event: 'focus-requested', target: key }));
      }
      return;
    }
    const tag = target && findNodeHandle(target);
    const result = tag ? await androidFocus.focus(tag).catch(() => 'unready' as const) : 'unready';
    if (cancelled) return;
    if (result === 'focused') console.info('[Canvexa semantics]', JSON.stringify({ event: 'focus-confirmed', target: key }));
    if (result === 'unready' && performance.now() < deadline) frame = requestAnimationFrame(attempt);
  };
  frame = requestAnimationFrame(attempt);
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
  };
}
