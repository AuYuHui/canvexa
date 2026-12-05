import { requireOptionalNativeModule } from 'expo';

export interface RenderedPdfPage {
  readonly base64Png: string;
  readonly width: number;
  readonly height: number;
  readonly pageCount: number;
}

export interface NativeKeyShortcutEvent {
  readonly key: string;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly ctrl: boolean;
}

export interface NativeModifiersEvent {
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly space: boolean;
}

export interface NativeExternalDropEvent {
  readonly x: number;
  readonly y: number;
  readonly uris: readonly string[];
  readonly text?: string;
}

export type NativeHapticStyle = 'selection' | 'light' | 'medium';

interface EventSubscriptionLike {
  remove(): void;
}

interface CanvasNativeBridgeNativeModule {
  renderPdfPageAsync?(
    fileUri: string,
    pageIndex: number,
    maxWidth: number,
  ): Promise<unknown>;
  triggerHaptic?(style: string): void;
  addListener?(
    eventName: string,
    listener: (payload: unknown) => void,
  ): EventSubscriptionLike;
}

let resolvedNative = false;
let cachedNative: CanvasNativeBridgeNativeModule | null = null;

function getNativeModule(): CanvasNativeBridgeNativeModule | null {
  if (resolvedNative) return cachedNative;
  resolvedNative = true;
  try {
    const mod = requireOptionalNativeModule<CanvasNativeBridgeNativeModule>('CanvasNativeBridge');
    cachedNative = mod ?? null;
  } catch {
    cachedNative = null;
  }
  return cachedNative;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseRenderedPdfPage(value: unknown): RenderedPdfPage | null {
  if (!isPlainRecord(value)) return null;
  const { base64Png, width, height, pageCount } = value;
  if (
    typeof base64Png !== 'string'
    || base64Png.trim().length === 0
    || typeof width !== 'number'
    || !Number.isFinite(width)
    || width <= 0
    || typeof height !== 'number'
    || !Number.isFinite(height)
    || height <= 0
    || typeof pageCount !== 'number'
    || !Number.isInteger(pageCount)
    || pageCount <= 0
  ) {
    return null;
  }
  return Object.freeze({
    base64Png: base64Png.trim(),
    width: Math.round(width),
    height: Math.round(height),
    pageCount,
  });
}

export function parseNativeKeyShortcutEvent(value: unknown): NativeKeyShortcutEvent | null {
  if (!isPlainRecord(value)) return null;
  if (typeof value.key !== 'string' || value.key.length === 0) return null;
  return Object.freeze({
    key: value.key,
    shift: Boolean(value.shift),
    alt: Boolean(value.alt),
    meta: Boolean(value.meta),
    ctrl: Boolean(value.ctrl),
  });
}

export function parseNativeModifiersEvent(value: unknown): NativeModifiersEvent | null {
  if (!isPlainRecord(value)) return null;
  return Object.freeze({
    shift: Boolean(value.shift),
    alt: Boolean(value.alt),
    meta: Boolean(value.meta),
    space: Boolean(value.space),
  });
}

export function parseNativeExternalDropEvent(value: unknown): NativeExternalDropEvent | null {
  if (!isPlainRecord(value)) return null;
  const { x, y, uris, text } = value;
  if (
    typeof x !== 'number'
    || !Number.isFinite(x)
    || typeof y !== 'number'
    || !Number.isFinite(y)
  ) {
    return null;
  }
  const cleanUris = Array.isArray(uris)
    ? uris.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const cleanText = typeof text === 'string' && text.length > 0 ? text : undefined;
  if (cleanUris.length === 0 && cleanText === undefined) {
    return null;
  }
  return Object.freeze({
    x,
    y,
    uris: Object.freeze(cleanUris),
    ...(cleanText !== undefined ? { text: cleanText } : {}),
  });
}

/**
 * Renders a PDF page to a base64-encoded PNG using native PDFKit (iOS) or PdfRenderer (Android).
 * Returns `null` safely when unavailable (e.g. Vitest/Web or unreadable file).
 */
export async function renderPdfPageAsync(
  fileUri: string,
  pageIndex = 0,
  maxWidth = 560,
): Promise<RenderedPdfPage | null> {
  if (typeof fileUri !== 'string' || fileUri.trim().length === 0) return null;
  if (!Number.isInteger(pageIndex) || pageIndex < 0) return null;
  const clampedMaxWidth = Number.isFinite(maxWidth)
    ? Math.max(32, Math.min(2400, Math.round(maxWidth)))
    : 560;
  const nativeMod = getNativeModule();
  if (!nativeMod || typeof nativeMod.renderPdfPageAsync !== 'function') {
    return null;
  }
  try {
    const raw = await nativeMod.renderPdfPageAsync(fileUri.trim(), pageIndex, clampedMaxWidth);
    return parseRenderedPdfPage(raw);
  } catch {
    return null;
  }
}

function subscribeBridgeEvent<T>(
  eventName: string,
  parse: (payload: unknown) => T | null,
  listener: (event: T) => void,
): () => void {
  const nativeMod = getNativeModule();
  if (!nativeMod || typeof nativeMod.addListener !== 'function') {
    return () => {};
  }
  try {
    const subscription = nativeMod.addListener(eventName, (payload: unknown) => {
      const parsed = parse(payload);
      if (parsed !== null) {
        listener(parsed);
      }
    });
    return () => {
      try {
        subscription.remove();
      } catch {
        // Ignore teardown failures on detached native emitters.
      }
    };
  } catch {
    return () => {};
  }
}

/** Subscribes to native hardware keyboard shortcuts. Returns a no-op unsubscribe on unsupported runtimes. */
export function subscribeNativeKeyShortcuts(
  listener: (event: NativeKeyShortcutEvent) => void,
): () => void {
  return subscribeBridgeEvent('onKeyShortcut', parseNativeKeyShortcutEvent, listener);
}

/** Subscribes to live native keyboard modifier state (Shift/Alt/Meta/Space). */
export function subscribeNativeModifiers(
  listener: (event: NativeModifiersEvent) => void,
): () => void {
  return subscribeBridgeEvent('onModifiersChanged', parseNativeModifiersEvent, listener);
}

/** Subscribes to native OS external drag-and-drop deliveries onto the canvas window. */
export function subscribeExternalDrop(
  listener: (event: NativeExternalDropEvent) => void,
): () => void {
  return subscribeBridgeEvent('onExternalDrop', parseNativeExternalDropEvent, listener);
}

/** Triggers a lightweight native tactile haptic tick; safely no-ops when unsupported. */
export function triggerNativeHaptic(style: NativeHapticStyle = 'selection'): void {
  const normalized: NativeHapticStyle = style === 'light' || style === 'medium' ? style : 'selection';
  const nativeMod = getNativeModule();
  if (!nativeMod || typeof nativeMod.triggerHaptic !== 'function') {
    return;
  }
  try {
    nativeMod.triggerHaptic(normalized);
  } catch {
    // Ignore haptic failures on devices/runtimes without tactile engines.
  }
}
