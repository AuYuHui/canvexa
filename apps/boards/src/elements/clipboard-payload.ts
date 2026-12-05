export type ClipboardPayloadKind = 'canvexa-fragment' | 'image' | 'url' | 'plain-text' | 'empty';

export interface ClipboardPayloadInput {
  readonly text?: string | null;
  readonly hasImage?: boolean;
}

export interface ClassifiedClipboardPayload {
  readonly kind: ClipboardPayloadKind;
  readonly url?: string;
  readonly text?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanvexaFragmentJson(trimmed: string): boolean {
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (!isPlainRecord(parsed)) return false;

  // 1. Core `encodeCanvasPackage` clipboard/package format
  if (parsed.format === 'canvexa-package' && parsed.version === 1 && isPlainRecord(parsed.document)) {
    return true;
  }

  // 2. `.tboard` offline package envelope
  if (parsed.format === 'canvexa-tboard' && (typeof parsed.packagePayload === 'string' || isPlainRecord(parsed.document))) {
    return true;
  }

  // 3. Raw `CanvasFragment` object
  if (
    (parsed.kind === 'selection' || parsed.kind === 'document')
    && Array.isArray(parsed.roots)
    && isPlainRecord(parsed.document)
    && isPlainRecord(parsed.document.elements)
  ) {
    return true;
  }

  return false;
}

function parseStrictHttpUrl(trimmed: string): string | null {
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host) return null;
  if (host !== 'localhost' && !host.includes('.')) return null;
  return parsed.href;
}

/**
 * Classifies clipboard contents in Freeform smart-paste priority order:
 * `canvexa-fragment` -> `image` -> strict `http(s)://` `url` -> `plain-text` -> `empty`.
 */
export function classifyClipboardPayload(input: ClipboardPayloadInput): ClassifiedClipboardPayload {
  const rawText = typeof input.text === 'string' ? input.text : '';
  const trimmed = rawText.trim();

  if (trimmed.length > 0 && isCanvexaFragmentJson(trimmed)) {
    return { kind: 'canvexa-fragment', text: trimmed };
  }

  if (input.hasImage === true) {
    return { kind: 'image' };
  }

  if (trimmed.length > 0) {
    const validUrl = parseStrictHttpUrl(trimmed);
    if (validUrl) {
      return { kind: 'url', url: validUrl, text: trimmed };
    }
    return { kind: 'plain-text', text: rawText };
  }

  return { kind: 'empty' };
}
