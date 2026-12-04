import type { CanvasSemanticNavigation } from '@canvexa/core';
import type { ComponentType } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

export type CanvasNavigationKey = CanvasSemanticNavigation | 'select' | 'edit' | 'close';

export interface CanvasHardwareKeyEvent {
  readonly key?: string;
  readonly keyCode?: number;
  readonly hidUsage?: number;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly repeat?: boolean;
}

export interface CanvasKeyboardReceiverProps extends ViewProps {
  readonly active: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly onNavigationKey: (event: { readonly nativeEvent: { readonly command: CanvasNavigationKey } }) => void;
  readonly onReceiverFocus: (event: { readonly nativeEvent: { readonly focused: boolean } }) => void;
}

export type CanvasKeyboardReceiverComponent = ComponentType<CanvasKeyboardReceiverProps>;

// Android KeyEvent constants (mirroring CanvasKeyboardView.kt).
export const ANDROID_KEYCODES = Object.freeze({
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  MOVE_HOME: 122,
  MOVE_END: 123,
  ENTER: 66,
  NUMPAD_ENTER: 160,
  E: 33,
  R: 46,
  ESCAPE: 111,
});

// iOS UIKeyboardHIDUsage constants (mirroring CanvasAccessibilityModule.swift).
export const IOS_HID_USAGES = Object.freeze({
  UP_ARROW: 82,
  DOWN_ARROW: 81,
  HOME: 74,
  END: 77,
  RETURN_OR_ENTER: 40,
  KEYPAD_ENTER: 88,
  E: 8,
  R: 21,
  ESCAPE: 41,
});

let registeredKeyboardView: CanvasKeyboardReceiverComponent | null = null;

/** Registers an optional native keyboard receiver view (e.g. CanvexaAccessibility Expo view). */
export function setCanvasSemanticKeyboardView(view: CanvasKeyboardReceiverComponent | null): void {
  registeredKeyboardView = view;
}

export function getCanvasSemanticKeyboardView(): CanvasKeyboardReceiverComponent | null {
  return registeredKeyboardView;
}

function normalizeBaseCommand(event: CanvasHardwareKeyEvent): CanvasNavigationKey | 'r-key' | null {
  if (event.key !== undefined) {
    switch (event.key) {
      case 'ArrowUp':
      case 'UIKeyInputUpArrow':
        return 'previous';
      case 'ArrowDown':
      case 'UIKeyInputDownArrow':
        return 'next';
      case 'Home':
        return 'first';
      case 'End':
        return 'last';
      case 'Enter':
      case 'Return':
        return 'select';
      case 'e':
      case 'E':
        return 'edit';
      case 'r':
      case 'R':
        return 'r-key';
      case 'Escape':
      case 'UIKeyInputEscape':
        return 'close';
      default:
        return null;
    }
  }

  if (event.hidUsage !== undefined) {
    switch (event.hidUsage) {
      case IOS_HID_USAGES.UP_ARROW: return 'previous';
      case IOS_HID_USAGES.DOWN_ARROW: return 'next';
      case IOS_HID_USAGES.HOME: return 'first';
      case IOS_HID_USAGES.END: return 'last';
      case IOS_HID_USAGES.RETURN_OR_ENTER:
      case IOS_HID_USAGES.KEYPAD_ENTER: return 'select';
      case IOS_HID_USAGES.E: return 'edit';
      case IOS_HID_USAGES.R: return 'r-key';
      case IOS_HID_USAGES.ESCAPE: return 'close';
      default: return null;
    }
  }

  switch (event.keyCode) {
    case ANDROID_KEYCODES.DPAD_UP:
      return 'previous';
    case ANDROID_KEYCODES.DPAD_DOWN:
      return 'next';
    case ANDROID_KEYCODES.MOVE_HOME:
      return 'first';
    case ANDROID_KEYCODES.MOVE_END:
      return 'last';
    case ANDROID_KEYCODES.ENTER:
    case ANDROID_KEYCODES.NUMPAD_ENTER:
      return 'select';
    case ANDROID_KEYCODES.E:
      return 'edit';
    case ANDROID_KEYCODES.R:
      return 'r-key';
    case ANDROID_KEYCODES.ESCAPE:
      return 'close';
    default:
      return null;
  }
}

/**
 * Maps hardware keyboard events (both Android KeyCodes and iOS/standard key strings)
 * into semantic canvas navigation commands.
 */
export function mapHardwareKeyToCanvasCommand(event: CanvasHardwareKeyEvent): CanvasNavigationKey | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const base = normalizeBaseCommand(event);
  if (!base) return null;
  const shifted = event.shiftKey === true;
  if (shifted && base !== 'r-key') return null;
  const command: CanvasNavigationKey = base === 'r-key' ? (shifted ? 'related-last' : 'related-first') : base;
  if (event.repeat && command !== 'previous' && command !== 'next') return null;
  return command;
}

export interface CanvasSemanticKeyboardProps {
  readonly active: boolean;
  readonly onKey: (command: CanvasNavigationKey) => void;
  readonly onFocus: (focused: boolean) => void;
  readonly nativeView?: CanvasKeyboardReceiverComponent | null;
}

/**
 * Hardware keyboard receiver for canvas semantic navigation across Android and iOS.
 * Uses an injected/registered native view when available, and degrades safely to a non-accessibility RN View otherwise.
 */
export function CanvasSemanticKeyboard({ active, onKey, onFocus, nativeView }: CanvasSemanticKeyboardProps) {
  const ReceiverView = nativeView !== undefined ? nativeView : registeredKeyboardView;

  if (ReceiverView) {
    return (
      <ReceiverView
        active={active}
        style={styles.receiver}
        onNavigationKey={({ nativeEvent }) => onKey(nativeEvent.command)}
        onReceiverFocus={({ nativeEvent }) => onFocus(nativeEvent.focused)}
      />
    );
  }

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      focusable={Platform.OS === 'android' ? active : undefined}
      style={styles.receiver}
    />
  );
}

export { CanvasSemanticKeyboard as SemanticKeyboard };

const styles = StyleSheet.create({
  receiver: { position: 'absolute', width: 1, height: 1 },
});
