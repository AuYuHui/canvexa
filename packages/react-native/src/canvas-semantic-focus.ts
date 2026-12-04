import { AccessibilityInfo, findNodeHandle, Platform } from 'react-native';

export type AccessibilityFocusTarget = Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0];
export type CanvasNativeFocusResult = 'focused' | 'inactive' | 'unready';

export interface CanvasAccessibilityFocusBridge {
  focus(tag: number): Promise<CanvasNativeFocusResult>;
}

export interface CanvasSemanticFocusEvent {
  readonly event: 'focus-requested' | 'focus-confirmed' | 'focus-inactive' | 'focus-timeout';
  readonly target: string;
}

export interface CanvasSemanticFocusOptions {
  readonly bridge?: CanvasAccessibilityFocusBridge | null;
  readonly focusWindowMs?: number;
  readonly onEvent?: (event: CanvasSemanticFocusEvent) => void;
  readonly now?: () => number;
  readonly scheduleFrame?: (callback: () => void) => unknown;
  readonly cancelFrame?: (handle: unknown) => void;
  readonly platformOS?: string;
  readonly resolveTag?: (target: AccessibilityFocusTarget) => number | null;
  readonly sendAccessibilityFocus?: (target: AccessibilityFocusTarget) => void;
}

export const DEFAULT_SEMANTIC_FOCUS_WINDOW_MS = 600;

let registeredFocusBridge: CanvasAccessibilityFocusBridge | null = null;

/** Registers an optional native accessibility focus bridge (e.g. Android CanvexaAccessibility module). */
export function setCanvasAccessibilityFocusBridge(bridge: CanvasAccessibilityFocusBridge | null): void {
  registeredFocusBridge = bridge;
}

export function getCanvasAccessibilityFocusBridge(): CanvasAccessibilityFocusBridge | null {
  return registeredFocusBridge;
}

function defaultScheduleFrame(callback: () => void): unknown {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback);
  return setTimeout(callback, 16);
}

function defaultCancelFrame(handle: unknown): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle as number);
    return;
  }
  clearTimeout(handle as ReturnType<typeof setTimeout>);
}

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * Requests TalkBack / VoiceOver focus on a mounted target view.
 * Uses an injected Android native focus bridge with bounded retry when available,
 * and falls back cleanly to standard React Native AccessibilityInfo focus events.
 */
export function requestSemanticFocus(
  getTarget: () => AccessibilityFocusTarget | null,
  key: string,
  options: CanvasSemanticFocusOptions = {},
): () => void {
  const now = options.now ?? defaultNow;
  const focusWindowMs = options.focusWindowMs ?? DEFAULT_SEMANTIC_FOCUS_WINDOW_MS;
  const scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;
  const cancelFrame = options.cancelFrame ?? defaultCancelFrame;
  const platformOS = options.platformOS ?? Platform.OS;
  const bridge = options.bridge !== undefined ? options.bridge : registeredFocusBridge;
  const resolveTag = options.resolveTag ?? ((target) => findNodeHandle(target));
  const sendAccessibilityFocus = options.sendAccessibilityFocus
    ?? ((target) => AccessibilityInfo.sendAccessibilityEvent(target, 'focus'));
  const deadline = now() + focusWindowMs;

  let frame: unknown = null;
  let cancelled = false;

  const attempt = async () => {
    if (cancelled) return;
    const target = getTarget();
    if (platformOS !== 'android' || !bridge) {
      if (target) {
        sendAccessibilityFocus(target);
        options.onEvent?.({ event: 'focus-requested', target: key });
      }
      return;
    }

    const tag = target ? resolveTag(target) : null;
    const result: CanvasNativeFocusResult = tag
      ? await bridge.focus(tag).catch(() => 'unready' as const)
      : 'unready';

    if (cancelled) return;
    if (result === 'focused') {
      options.onEvent?.({ event: 'focus-confirmed', target: key });
      return;
    }
    if (result === 'inactive') {
      options.onEvent?.({ event: 'focus-inactive', target: key });
      return;
    }
    if (now() < deadline) {
      frame = scheduleFrame(() => { void attempt(); });
    } else {
      options.onEvent?.({ event: 'focus-timeout', target: key });
    }
  };

  frame = scheduleFrame(() => { void attempt(); });

  return () => {
    cancelled = true;
    if (frame !== null) {
      cancelFrame(frame);
      frame = null;
    }
  };
}
