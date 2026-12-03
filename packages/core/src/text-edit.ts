import type { CanvasEngine } from './engine.js';
import { normalizeTextSpans, updateTextSpans } from './text-spans.js';
import type { Commit, JsonValue, TextSpan } from './types.js';
import { check, integer, isJsonObject } from './validation.js';

interface EditRoute {
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly documentGeneration: number;
  readonly registryRevision: number;
  readonly routeEpoch: number;
}

export interface TextInputUpdate {
  readonly routeEpoch: number;
  readonly sequence: number;
  readonly text: string;
  readonly selection: readonly [start: number, end: number];
  readonly composing: 'active' | 'inactive' | 'unknown';
}

export interface TextEditSnapshot extends EditRoute {
  readonly draft: string;
  readonly spans?: readonly TextSpan[];
  readonly draftRevision: number;
  readonly sequence: number;
  readonly selection: TextInputUpdate['selection'];
  readonly composing: TextInputUpdate['composing'];
  readonly state: 'editing' | 'conflicted' | 'suspended' | 'committed' | 'cancelled';
}

export class TextEditSession {
  #input: TextEditSnapshot;
  readonly #engine: CanvasEngine;
  readonly #property: string;
  readonly #base: string;
  readonly #spanSource?: { readonly key: string; readonly authored: JsonValue | undefined;
    readonly baseline: string; readonly initial: readonly TextSpan[] };

  constructor(engine: CanvasEngine, route: EditRoute, property: string, text: string,
    formatting?: { readonly key: string; readonly authored: JsonValue | undefined }) {
    this.#engine = engine;
    this.#property = property;
    this.#base = text;
    if (formatting) {
      this.#spanSource = { ...formatting, baseline: JSON.stringify(formatting.authored ?? []),
        initial: normalizeTextSpans(formatting.authored, text) };
    }
    this.#input = Object.freeze<TextEditSnapshot>({
      ...route, draft: text, draftRevision: 0, sequence: 0, selection: Object.freeze([text.length, text.length]),
      composing: 'inactive', state: 'editing',
      ...(formatting?.authored === undefined ? {} : { spans: this.#spanSource?.initial }),
    });
  }

  get snapshot(): TextEditSnapshot {
    this.#refresh();
    return this.#input;
  }

  receive(update: TextInputUpdate): boolean {
    const snapshot = this.snapshot;
    if (snapshot.state !== 'editing' || update.routeEpoch !== snapshot.routeEpoch || update.sequence <= snapshot.sequence) return false;
    integer(update.sequence, 1, 'input sequence');
    check(typeof update.text === 'string' && update.text.length <= 4096, 'INVALID_TEXT', 'Invalid draft text');
    const [start, end] = update.selection;
    integer(start, 0, 'selection start');
    integer(end, 0, 'selection end');
    check(start <= end && end <= update.text.length, 'INVALID_TEXT', 'Invalid selection range');
    check(update.composing === 'active' || update.composing === 'inactive' || update.composing === 'unknown',
      'INVALID_TEXT', 'Invalid composition state');
    const spans = snapshot.spans && (update.text === this.#base ? this.#spanSource?.initial
      : updateTextSpans(snapshot.draft, update.text, snapshot.spans, snapshot.selection));
    this.#input = Object.freeze<TextEditSnapshot>({
      ...snapshot, sequence: update.sequence, draftRevision: snapshot.draftRevision + 1, draft: update.text,
      selection: Object.freeze([start, end]), composing: update.composing,
      ...(spans ? { spans } : {}),
    });
    return true;
  }

  commit(): Commit | null {
    const snapshot = this.snapshot;
    check(snapshot.state === 'editing', 'EDIT_NOT_ACTIVE', 'Text edit cannot commit');
    check(snapshot.composing === 'inactive', 'EDIT_COMPOSING', 'A final input update is required before commit');
    const props = this.#engine.document.elements[snapshot.elementId].props;
    check(isJsonObject(props), 'INVALID_PROPS', 'Editable props are unavailable');
    const spans = this.#spanSource && snapshot.spans && snapshot.draft !== this.#base
      ? { [this.#spanSource.key]: snapshot.spans } : {};
    const result = this.#engine.transaction('Edit text', (tx) => tx.setProps(snapshot.elementId, {
      ...props, [this.#property]: snapshot.draft, ...spans,
    }));
    this.#setState('committed');
    return result;
  }

  cancel(): void {
    if (this.#input.state !== 'committed') this.#setState('cancelled');
  }

  suspend(): void {
    if (this.#input.state === 'editing') this.#setState('suspended');
  }

  #refresh() {
    const input = this.#input;
    if (input.state !== 'editing') return;
    const { stamp, elements } = this.#engine.scene;
    if (stamp.documentGeneration !== input.documentGeneration || stamp.registryRevision !== input.registryRevision
      || elements[input.elementId]?.elementGeneration !== input.elementGeneration) {
      this.#setState('suspended');
      return;
    }
    const props = this.#engine.document.elements[input.elementId].props;
    if (!isJsonObject(props) || props[this.#property] !== this.#base) {
      this.#setState('conflicted');
      return;
    }
    const source = this.#spanSource;
    if (source && props[source.key] !== source.authored && JSON.stringify(props[source.key] ?? []) !== source.baseline) {
      this.#setState('conflicted');
    }
  }

  #setState(state: TextEditSnapshot['state']) {
    if (this.#input.state !== state) this.#input = Object.freeze({ ...this.#input, state });
  }
}
