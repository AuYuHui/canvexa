import { useEffect } from 'react';
import { Platform } from 'react-native';
import { CanvasSemanticKeyboard, type CanvasHardwareKeyEvent } from '@canvexa/react-native';

export type BoardShortcutAction =
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'copy' }
  | { readonly kind: 'paste' }
  | { readonly kind: 'copy-style' }
  | { readonly kind: 'paste-style' }
  | { readonly kind: 'duplicate' }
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
  }

  if (mod && !alt) {
    if (lower === 'z') return shift ? { kind: 'redo' } : { kind: 'undo' };
    if (lower === 'y') return { kind: 'redo' };
    if (lower === 'c') return { kind: 'copy' };
    if (lower === 'v') return { kind: 'paste' };
    if (lower === 'd') return { kind: 'duplicate' };
    if (lower === 'a') return { kind: 'select-all' };
    if (lower === 'f') return { kind: 'find' };
    if (lower === 'b') return { kind: 'format', style: 'bold' };
    if (lower === 'i') return { kind: 'format', style: 'italic' };
    if (lower === 'u') return { kind: 'format', style: 'underline' };
  }

  if (!mod && !alt) {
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
}

type KeyTarget = {
  addEventListener?: (type: string, listener: (e: unknown) => void) => void;
  removeEventListener?: (type: string, listener: (e: unknown) => void) => void;
};

/**
 * Bridges external/hardware keyboard shortcuts for Canvexa Boards alongside CanvasSemanticKeyboard.
 * Automatically suspends when `enabled` is false (e.g. while editing text in a TextInput).
 */
export function BoardKeyboardShortcuts({ enabled, onAction }: BoardKeyboardShortcutsProps) {
  useEffect(() => {
    if (!enabled) return;
    if (Platform.OS !== 'web') return;
    const host = globalThis as unknown as KeyTarget;
    if (typeof host.addEventListener !== 'function') return;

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
      host.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [enabled, onAction]);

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
