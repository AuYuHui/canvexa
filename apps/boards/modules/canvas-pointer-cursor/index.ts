import { requireOptionalNativeModule } from 'expo';

interface CanvasPointerCursorNativeModule {
  setCursor(cursor: string): void;
}

const DEFAULT_CURSOR = 'default';

let resolvedNative = false;
let cachedNative: CanvasPointerCursorNativeModule | null = null;
let lastAppliedCursor: string = DEFAULT_CURSOR;

function getNativeModule(): CanvasPointerCursorNativeModule | null {
  if (resolvedNative) return cachedNative;
  resolvedNative = true;
  try {
    const mod = requireOptionalNativeModule<CanvasPointerCursorNativeModule>('CanvasPointerCursor');
    cachedNative = mod && typeof mod.setCursor === 'function' ? mod : null;
  } catch {
    cachedNative = null;
  }
  return cachedNative;
}

/**
 * Sets the active native OS pointer cursor (iPadOS UIPointerInteraction / Android PointerIcon).
 * Deduplicates consecutive identical cursor values and gracefully no-ops when the native
 * module is unavailable (e.g. Node/Vitest or unlinked runtime).
 */
export function setCanvasPointerCursor(cursor: string): void {
  const next = cursor || DEFAULT_CURSOR;
  if (next === lastAppliedCursor) return;
  lastAppliedCursor = next;
  const nativeMod = getNativeModule();
  if (!nativeMod) return;
  try {
    nativeMod.setCursor(next);
  } catch {
    // Never fail UI hover/interaction paths if native cursor update is unavailable.
  }
}

/** Resets the native pointer cursor back to the default system pointer. */
export function resetCanvasPointerCursor(): void {
  setCanvasPointerCursor(DEFAULT_CURSOR);
}
