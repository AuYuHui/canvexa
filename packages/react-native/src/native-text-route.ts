import type { TextEditSession, TextInputUpdate } from '@canvexa/core';

/** State for one mounted native view and one Core edit route. */
export class NativeTextRoute {
  #focused = false;
  #awaitingEnd = false;
  #finishRequested = false;
  #closed = false;
  #eventCount = -1;

  constructor(readonly session: TextEditSession) {}

  get canFinish(): boolean {
    return this.#editable && !this.#finishRequested && (this.#focused
      || (!this.#awaitingEnd && this.#eventCount >= 0 && this.session.snapshot.composing === 'inactive'));
  }

  focus(): boolean {
    if (!this.#editable || this.#finishRequested) return false;
    this.#focused = true;
    this.#awaitingEnd = true;
    return true;
  }

  blur(): void {
    this.#focused = false;
  }

  change(eventCount: number, text: string): boolean {
    if (!this.#editable || !this.#awaitingEnd || !Number.isSafeInteger(eventCount) || eventCount <= this.#eventCount) return false;
    const accepted = this.#receive(text, this.session.snapshot.selection, 'unknown');
    if (accepted) this.#eventCount = eventCount;
    return accepted;
  }

  select(start: number, end: number): boolean {
    if (!this.#editable || !this.#focused || this.#finishRequested) return false;
    const { draft, selection, composing } = this.session.snapshot;
    const next = selectionWithin([start, end], draft.length);
    if (!next || (next[0] === selection[0] && next[1] === selection[1])) return false;
    return this.#receive(draft, next, composing);
  }

  requestFinish(): 'blur' | 'commit' | false {
    if (!this.canFinish) return false;
    if (this.#focused) {
      this.#finishRequested = true;
      return 'blur';
    }
    this.#closed = true;
    return 'commit';
  }

  endEditing(text: string): 'blurred' | 'commit' | false {
    if (!this.#editable || !this.#awaitingEnd) return false;
    if (!this.#receive(text, this.session.snapshot.selection, 'inactive')) return false;
    this.#focused = false;
    this.#awaitingEnd = false;
    // A native end event also finalizes a session in which the user typed nothing.
    this.#eventCount = Math.max(this.#eventCount, 0);
    if (!this.#finishRequested) return 'blurred';
    this.#closed = true;
    return 'commit';
  }

  cancel(): boolean {
    if (this.#closed) return false;
    this.#closed = true;
    this.session.cancel();
    return true;
  }

  get #editable(): boolean {
    return !this.#closed && this.session.snapshot.state === 'editing';
  }

  #receive(text: string, selection: readonly [number, number], composing: TextInputUpdate['composing']): boolean {
    if (typeof text !== 'string' || text.length > 4096) return false;
    const next = selectionWithin(selection, text.length);
    if (!next) return false;
    const { routeEpoch, sequence } = this.session.snapshot;
    return this.session.receive({ routeEpoch, sequence: sequence + 1, text, selection: next, composing });
  }
}

function selectionWithin([start, end]: readonly [number, number], length: number): readonly [number, number] | null {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) return null;
  return [Math.min(length, start), Math.min(length, end)];
}
