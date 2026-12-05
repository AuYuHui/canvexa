import { useEffect } from 'react';
import { Platform } from 'react-native';
import { CanvasSemanticKeyboard, type CanvasHardwareKeyEvent } from '@canvexa/react-native';
import {
  subscribeNativeKeyShortcuts,
  subscribeNativeModifiers,
  type NativeModifiersEvent,
} from '../../modules/canvas-native-bridge';

export type BoardShortcutAction =
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'cut' }
  | { readonly kind: 'copy' }
  | { readonly kind: 'paste' }
  | { readonly kind: 'copy-style' }
  | { readonly kind: 'paste-style' }
  | { readonly kind: 'duplicate' }
  | { readonly kind: 'group' }
  | { readonly kind: 'ungroup' }
  | { readonly kind: 'lock'; readonly locked: boolean }
  | { readonly kind: 'zoom-in' }
  | { readonly kind: 'zoom-out' }
  | { readonly kind: 'zoom-reset' }
  | { readonly kind: 'reorder'; readonly operation: 'bring-forward' | 'send-backward' | 'bring-to-front' | 'send-to-back' }
  | { readonly kind: 'quick-look' }
  | { readonly kind: 'select-all' }
  | { readonly kind: 'delete' }
  | { readonly kind: 'find' }
  | { readonly kind: 'format'; readonly style: 'bold' | 'italic' | 'underline' }
  | { readonly kind: 'nudge'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'escape' };

/** Pure shortcut resolver for external / hardware keyboards (iPad, macOS, Android, Web). */
export function resolveBoardKeyboardShortcut(event: CanvasHardwareKeyEvent): BoardShortcutAction | null {
  const key = event.key ?? '';
  const lower = key.toLowerCase();
  const mod = Boolean(event.metaKey || event.ctrlKey);
  const shift = Boolean(event.shiftKey);
  const alt = Boolean(event.altKey);

  if (mod && alt) {
    if (lower === 'c') return { kind: 'copy-style' };
    if (lower === 'v') return { kind: 'paste-style' };
    if (lower === 'l') return { kind: 'lock', locked: false };
  }

  if (mod && !alt) {
    if (lower === 'z') return shift ? { kind: 'redo' } : { kind: 'undo' };
    if (lower === 'y') return { kind: 'redo' };
    if (lower === 'x') return { kind: 'cut' };
    if (lower === 'c') return { kind: 'copy' };
    if (lower === 'v') return { kind: 'paste' };
    if (lower === 'd') return { kind: 'duplicate' };
    if (lower === 'g') return shift ? { kind: 'ungroup' } : { kind: 'group' };
    if (lower === 'l') return { kind: 'lock', locked: true };
    if (lower === 'a') return { kind: 'select-all' };
    if (lower === 'f') return { kind: 'find' };
    if (lower === 'b') return { kind: 'format', style: 'bold' };
    if (lower === 'i') return { kind: 'format', style: 'italic' };
    if (lower === 'u') return { kind: 'format', style: 'underline' };
    if (key === '=' || key === '+') return { kind: 'zoom-in' };
    if (key === '-' || key === '_') return { kind: 'zoom-out' };
    if (key === '0') return { kind: 'zoom-reset' };
    if (key === ']' || key === '}') return { kind: 'reorder', operation: shift ? 'bring-to-front' : 'bring-forward' };
    if (key === '[' || key === '{') return { kind: 'reorder', operation: shift ? 'send-to-back' : 'send-backward' };
  }

  if (!mod && !alt) {
    if (key === ' ' || key === 'Spacebar' || key === 'Space') return { kind: 'quick-look' };
    if (key === 'Delete' || key === 'Backspace') return { kind: 'delete' };
    if (key === 'Escape' || key === 'UIKeyInputEscape') return { kind: 'escape' };
    const step = shift ? 10 : 1;
    if (key === 'ArrowLeft' || key === 'UIKeyInputLeftArrow') return { kind: 'nudge', dx: -step, dy: 0 };
    if (key === 'ArrowRight' || key === 'UIKeyInputRightArrow') return { kind: 'nudge', dx: step, dy: 0 };
    if (key === 'ArrowUp' || key === 'UIKeyInputUpArrow') return { kind: 'nudge', dx: 0, dy: -step };
    if (key === 'ArrowDown' || key === 'UIKeyInputDownArrow') return { kind: 'nudge', dx: 0, dy: step };
  }

  return null;
}

export interface BoardKeyboardShortcutsProps {
  readonly enabled: boolean;
  readonly onAction: (action: BoardShortcutAction) => void;
  readonly onModifiersChange?: (modifiers: NativeModifiersEvent) => void;
}

type KeyTarget = {
  addEventListener?: (type: string, listener: (e: unknown) => void) => void;
  removeEventListener?: (type: string, listener: (e: unknown) => void) => void;
};

const EMPTY_MODIFIERS: NativeModifiersEvent = Object.freeze({
  shift: false,
  alt: false,
  meta: false,
  space: false,
});

/**
 * Bridges external/hardware keyboard shortcuts for Canvexa Boards alongside CanvasSemanticKeyboard.
 * Subscribes to native iOS/Android hardware keyboards via `canvas-native-bridge` and Web `keydown`.
 * Automatically suspends when `enabled` is false (e.g. while editing text in a TextInput).
 */
export function BoardKeyboardShortcuts({ enabled, onAction, onModifiersChange }: BoardKeyboardShortcutsProps) {
  useEffect(() => {
    if (!enabled) return;

    const unsubscribeNative = subscribeNativeKeyShortcuts((nativeEvt) => {
      const action = resolveBoardKeyboardShortcut({
        key: nativeEvt.key,
        shiftKey: nativeEvt.shift,
        altKey: nativeEvt.alt,
        metaKey: nativeEvt.meta,
        ctrlKey: nativeEvt.ctrl,
      });
      if (action) onAction(action);
    });

    if (Platform.OS !== 'web') {
      return unsubscribeNative;
    }

    const host = globalThis as unknown as KeyTarget;
    if (typeof host.addEventListener !== 'function') {
      return unsubscribeNative;
    }

    const handleKeyDown = (raw: unknown) => {
      if (typeof raw !== 'object' || raw === null) return;
      const evt = raw as CanvasHardwareKeyEvent & {
        readonly target?: { readonly tagName?: string; readonly isContentEditable?: boolean };
        readonly preventDefault?: () => void;
      };
      const tag = evt.target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || evt.target?.isContentEditable) return;
      const action = resolveBoardKeyboardShortcut(evt);
      if (!action) return;
      evt.preventDefault?.();
      onAction(action);
    };

    host.addEventListener('keydown', handleKeyDown);
    return () => {
      unsubscribeNative();
      host.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [enabled, onAction]);

  useEffect(() => {
    if (!onModifiersChange) return;
    if (!enabled) {
      onModifiersChange(EMPTY_MODIFIERS);
      return;
    }

    const unsubscribeNativeMods = subscribeNativeModifiers(onModifiersChange);
    if (Platform.OS !== 'web') {
      return () => {
        unsubscribeNativeMods();
        onModifiersChange(EMPTY_MODIFIERS);
      };
    }

    const host = globalThis as unknown as KeyTarget;
    if (typeof host.addEventListener !== 'function') {
      return unsubscribeNativeMods;
    }

    let spaceDown = false;
    const emitFromWeb = (raw: unknown, isDown: boolean) => {
      if (typeof raw !== 'object' || raw === null) return;
      const evt = raw as CanvasHardwareKeyEvent;
      if (evt.key === ' ' || evt.key === 'Spacebar') {
        spaceDown = isDown;
      }
      onModifiersChange({
        shift: Boolean(evt.shiftKey),
        alt: Boolean(evt.altKey),
        meta: Boolean(evt.metaKey || evt.ctrlKey),
        space: spaceDown,
      });
    };
    const handleDown = (raw: unknown) => emitFromWeb(raw, true);
    const handleUp = (raw: unknown) => emitFromWeb(raw, false);
    const handleBlur = () => {
      spaceDown = false;
      onModifiersChange(EMPTY_MODIFIERS);
    };

    host.addEventListener('keydown', handleDown);
    host.addEventListener('keyup', handleUp);
    host.addEventListener('blur', handleBlur);
    return () => {
      unsubscribeNativeMods();
      host.removeEventListener?.('keydown', handleDown);
      host.removeEventListener?.('keyup', handleUp);
      host.removeEventListener?.('blur', handleBlur);
      onModifiersChange(EMPTY_MODIFIERS);
    };
  }, [enabled, onModifiersChange]);

  return (
    <CanvasSemanticKeyboard
      active={enabled}
      onKey={(command) => {
        if (command === 'close') onAction({ kind: 'escape' });
      }}
      onFocus={() => undefined}
    />
  );
}
