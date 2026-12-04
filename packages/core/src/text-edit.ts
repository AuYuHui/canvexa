import type { CanvasEngine } from './engine.js';
import { point } from './math.js';
import { normalizeTextSpans, updateTextSpans } from './text-spans.js';
import type { Commit, JsonValue, Point, TextSpan } from './types.js';
import { check, id, integer, isJsonObject, isObject } from './validation.js';

export const DEFERRED_COMPOSITION = 'DEFERRED_COMPOSITION' as const;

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

export type TextEditState = 'editing' | 'committing' | 'conflicted' | 'suspended' | 'committed' | 'cancelled';

export interface TextEditSnapshot extends EditRoute {
  readonly draft: string;
  readonly spans?: readonly TextSpan[];
  readonly draftRevision: number;
  readonly sequence: number;
  readonly selection: TextInputUpdate['selection'];
  readonly composing: TextInputUpdate['composing'];
  readonly state: TextEditState;
}

export interface TextEditDraftCheckpoint {
  readonly version: 1;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly documentGeneration: number;
  readonly property: string;
  readonly baseText: string;
  readonly draft: string;
  readonly selection: TextInputUpdate['selection'];
  readonly spans?: readonly TextSpan[];
  readonly draftRevision: number;
  readonly composing: TextInputUpdate['composing'];
  readonly state: TextEditState;
}

export type CompositionTransitionGuard =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: typeof DEFERRED_COMPOSITION; readonly composing: 'active' | 'unknown' };

export interface ConflictDraftCopyOptions {
  readonly id?: string;
  readonly offset?: Point;
}

export interface ConflictDraftCopyResult {
  readonly elementId: string;
  readonly commit: Commit | null;
}

export function guardCompositionTransition(
  snapshot: Pick<TextEditSnapshot, 'state' | 'composing'>,
): CompositionTransitionGuard {
  if (snapshot.state === 'editing' && (snapshot.composing === 'active' || snapshot.composing === 'unknown')) {
    return Object.freeze({ allowed: false, reason: DEFERRED_COMPOSITION, composing: snapshot.composing });
  }
  return Object.freeze({ allowed: true });
}

export function validateTextEditDraft(value: unknown): TextEditDraftCheckpoint {
  check(isObject(value), 'INVALID_DRAFT_CHECKPOINT', 'Expected a text draft checkpoint object');
  check(value.version === 1, 'INVALID_DRAFT_CHECKPOINT', 'Unsupported draft checkpoint version');
  id(value.elementId, 'draft element ID');
  id(value.property, 'draft property');
  integer(value.elementGeneration, 1, 'draft element generation');
  integer(value.documentGeneration, 1, 'draft document generation');
  integer(value.draftRevision, 0, 'draft revision');
  check(typeof value.baseText === 'string' && value.baseText.length <= 4096, 'INVALID_DRAFT_CHECKPOINT', 'Invalid checkpoint base text');
  check(typeof value.draft === 'string' && value.draft.length <= 4096, 'INVALID_DRAFT_CHECKPOINT', 'Invalid checkpoint draft text');
  check(Array.isArray(value.selection) && value.selection.length === 2, 'INVALID_DRAFT_CHECKPOINT', 'Invalid checkpoint selection');
  const [start, end] = value.selection as [unknown, unknown];
  integer(start, 0, 'checkpoint selection start');
  integer(end, 0, 'checkpoint selection end');
  check(start <= end && end <= value.draft.length, 'INVALID_DRAFT_CHECKPOINT', 'Checkpoint selection exceeds draft length');
  check(value.composing === 'active' || value.composing === 'inactive' || value.composing === 'unknown',
    'INVALID_DRAFT_CHECKPOINT', 'Invalid checkpoint composition state');
  check(value.state === 'editing' || value.state === 'committing' || value.state === 'conflicted'
    || value.state === 'suspended' || value.state === 'committed' || value.state === 'cancelled',
  'INVALID_DRAFT_CHECKPOINT', 'Invalid checkpoint edit state');
  const spans = value.spans === undefined ? undefined : normalizeTextSpans(value.spans as JsonValue, value.draft);
  return Object.freeze({
    version: 1,
    elementId: value.elementId,
    elementGeneration: value.elementGeneration,
    documentGeneration: value.documentGeneration,
    property: value.property,
    baseText: value.baseText,
    draft: value.draft,
    selection: Object.freeze([start, end] as const),
    ...(spans ? { spans } : {}),
    draftRevision: value.draftRevision,
    composing: value.composing,
    state: value.state,
  });
}

export class TextEditSession {
  #input: TextEditSnapshot;
  readonly #engine: CanvasEngine;
  readonly #property: string;
  readonly #base: string;
  readonly #spanSource?: {
    readonly key: string;
    readonly authored: JsonValue | undefined;
    readonly baseline: string;
    readonly initial: readonly TextSpan[];
  };

  constructor(engine: CanvasEngine, route: EditRoute, property: string, text: string,
    formatting?: { readonly key: string; readonly authored: JsonValue | undefined }) {
    this.#engine = engine;
    this.#property = property;
    this.#base = text;
    if (formatting) {
      this.#spanSource = {
        ...formatting,
        baseline: JSON.stringify(formatting.authored ?? []),
        initial: normalizeTextSpans(formatting.authored, text),
      };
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

  get isComposing(): boolean {
    const { composing } = this.snapshot;
    return composing === 'active' || composing === 'unknown';
  }

  guardTransition(): CompositionTransitionGuard {
    return guardCompositionTransition(this.snapshot);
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

  exportDraft(): TextEditDraftCheckpoint {
    const snapshot = this.snapshot;
    return Object.freeze({
      version: 1,
      elementId: snapshot.elementId,
      elementGeneration: snapshot.elementGeneration,
      documentGeneration: snapshot.documentGeneration,
      property: this.#property,
      baseText: this.#base,
      draft: snapshot.draft,
      selection: snapshot.selection,
      ...(snapshot.spans ? { spans: snapshot.spans } : {}),
      draftRevision: snapshot.draftRevision,
      composing: snapshot.composing,
      state: snapshot.state,
    });
  }

  restoreDraft(checkpoint: TextEditDraftCheckpoint): boolean {
    const verified = validateTextEditDraft(checkpoint);
    const snapshot = this.snapshot;
    if (snapshot.state === 'committed' || snapshot.state === 'cancelled' || snapshot.state === 'committing') return false;
    check(verified.elementId === snapshot.elementId && verified.property === this.#property,
      'INVALID_DRAFT_CHECKPOINT', 'Draft checkpoint does not match this edit target');
    const spans = verified.spans ?? (this.#spanSource
      ? (verified.draft === this.#base ? this.#spanSource.initial : Object.freeze([]))
      : undefined);
    const { spans: _droppedSpans, ...rest } = snapshot;
    this.#input = Object.freeze<TextEditSnapshot>({
      ...rest,
      draft: verified.draft,
      selection: verified.selection,
      draftRevision: snapshot.draftRevision + 1,
      composing: 'inactive',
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
    this.#setState('committing');
    try {
      const result = this.#engine.transaction('Edit text', (tx) => tx.setProps(snapshot.elementId, {
        ...props, [this.#property]: snapshot.draft, ...spans,
      }));
      this.#setState('committed');
      return result;
    } catch (error) {
      this.#setState('editing');
      this.#refresh();
      throw error;
    }
  }

  /**
   * Resolves a conflicted or suspended edit by saving the draft as a new element copy,
   * preserving external updates on the original element (§12.4).
   */
  resolveConflictKeepDraftCopy(options?: ConflictDraftCopyOptions): ConflictDraftCopyResult {
    const snapshot = this.snapshot;
    check(snapshot.state === 'conflicted' || snapshot.state === 'suspended',
      'EDIT_NOT_CONFLICTED', 'Only a conflicted or suspended edit session can keep a draft copy');
    const offset = options?.offset === undefined ? ([24, 24] as const) : point(options.offset, 'draft copy offset');
    const original = this.#engine.document.elements[snapshot.elementId];
    const copyId = options?.id ?? this.#nextDraftCopyId(snapshot.elementId);
    id(copyId, 'draft copy ID');
    const prevState = snapshot.state;
    this.#setState('committing');
    try {
      const commit = this.#engine.transaction('Keep text draft copy', (tx) => {
        if (original && isJsonObject(original.props)) {
          const parentLocked = original.parentId !== null && Boolean(this.#engine.scene.elements[original.parentId]?.locked);
          const baseMatrix = parentLocked
            ? (this.#engine.scene.elements[snapshot.elementId]?.worldMatrix ?? original.transform.matrix)
            : original.transform.matrix;
          const [a, b, c, d, x, y] = baseMatrix;
          const spans = this.#spanSource && snapshot.spans ? { [this.#spanSource.key]: snapshot.spans } : {};
          tx.create({
            id: copyId,
            type: original.type,
            parentId: parentLocked ? null : original.parentId,
            transform: { ...(parentLocked ? {} : original.transform), matrix: [a, b, c, d, x + offset[0], y + offset[1]] },
            props: { ...original.props, [this.#property]: snapshot.draft, ...spans },
          });
        } else {
          const textProps: Record<string, JsonValue> = {
            width: 160, height: 32, label: snapshot.draft, color: '#111111', size: 16,
            ...(this.#spanSource && snapshot.spans && this.#spanSource.key === 'spans'
              ? { spans: snapshot.spans as unknown as JsonValue } : {}),
          };
          tx.create({
            id: copyId,
            type: 'text',
            transform: { matrix: [1, 0, 0, 1, offset[0], offset[1]] },
            props: textProps,
          });
        }
      });
      this.#setState('committed');
      return Object.freeze({ elementId: copyId, commit });
    } catch (error) {
      this.#setState(prevState);
      throw error;
    }
  }

  /**
   * Resolves a conflicted edit by explicitly reapplying the draft over the externally updated target (§12.4).
   */
  resolveConflictReapplyDraft(): Commit | null {
    const snapshot = this.snapshot;
    check(snapshot.state === 'conflicted', 'EDIT_NOT_CONFLICTED', 'Only a conflicted edit session can reapply its draft');
    const record = this.#engine.document.elements[snapshot.elementId];
    const sceneEl = this.#engine.scene.elements[snapshot.elementId];
    check(record && sceneEl?.status === 'ready' && !sceneEl.locked && !sceneEl.hasLockedDescendant
      && this.#engine.scene.stamp.documentGeneration === snapshot.documentGeneration
      && sceneEl.elementGeneration === snapshot.elementGeneration,
    'UNAVAILABLE_TARGET', 'Conflicted edit target is no longer writable');
    check(isJsonObject(record.props), 'INVALID_PROPS', 'Editable props are unavailable');
    const currentProps = record.props;
    const spans = this.#spanSource && snapshot.spans ? { [this.#spanSource.key]: snapshot.spans as unknown as JsonValue } : {};
    this.#setState('committing');
    try {
      const commit = this.#engine.transaction('Reapply text draft', (tx) => tx.setProps(snapshot.elementId, {
        ...currentProps, [this.#property]: snapshot.draft, ...spans,
      }));
      this.#setState('committed');
      return commit;
    } catch (error) {
      this.#setState('conflicted');
      throw error;
    }
  }

  cancel(): void {
    if (this.#input.state !== 'committed' && this.#input.state !== 'committing') this.#setState('cancelled');
  }

  suspend(): void {
    if (this.#input.state === 'editing') this.#setState('suspended');
  }

  /** Composition-safe suspend request (§11.7, §12.2). Returns DEFERRED_COMPOSITION while composing is active/unknown. */
  requestSuspend(): 'suspended' | typeof DEFERRED_COMPOSITION | 'noop' {
    const snapshot = this.snapshot;
    if (snapshot.state !== 'editing') return 'noop';
    const guard = guardCompositionTransition(snapshot);
    if (!guard.allowed) return DEFERRED_COMPOSITION;
    this.#setState('suspended');
    return 'suspended';
  }

  #nextDraftCopyId(baseId: string): string {
    const elements = this.#engine.document.elements;
    const prefix = baseId.slice(0, 72) + '-draft-';
    let index = 1;
    while (Object.hasOwn(elements, prefix + index)) index += 1;
    return prefix + index;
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

  #setState(state: TextEditState) {
    if (this.#input.state !== state) this.#input = Object.freeze({ ...this.#input, state });
  }
}
