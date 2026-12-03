import { CanvasError, check } from './validation.js';

export interface CanvasIoSignal {
  readonly aborted: boolean;
  throwIfAborted(): void;
  onAbort(listener: () => void): () => void;
}

export interface CanvasIoJob<Result> {
  readonly result: Promise<Result>;
  cancel(): void;
}

/** A slot remains owned until the producer finishes, including during cancellation. */
export class CanvasIoSlot {
  #running = false;

  start<Result>(
    kind: 'IMPORT' | 'EXPORT', busyMessage: string,
    work: (signal: CanvasIoSignal, stopCancellation: () => void) => Result | Promise<Result>,
  ): CanvasIoJob<Result> {
    check(!this.#running, kind + '_BUSY', busyMessage);
    this.#running = true;
    let aborted = false;
    let cancellable = true;
    const listeners = new Set<() => void>();
    const name = kind === 'IMPORT' ? 'Import' : 'Export';
    const signal: CanvasIoSignal = Object.freeze({
      get aborted() { return aborted; },
      throwIfAborted() { check(!aborted, kind + '_CANCELLED', name + ' cancelled'); },
      onAbort(listener: () => void) {
        if (aborted) listener();
        else if (cancellable) listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    });
    const stopCancellation = () => {
      cancellable = false;
      listeners.clear();
    };
    const result = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return work(signal, stopCancellation);
    }).catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof CanvasError) throw error;
      throw new CanvasError(kind === 'EXPORT' ? 'EXPORT_RENDER_FAILED' : 'IMPORT_DECODE_FAILED', String(error));
    }).finally(() => {
      stopCancellation();
      this.#running = false;
    });
    return Object.freeze({ result, cancel: () => {
      if (aborted || !cancellable) return;
      aborted = true;
      for (const listener of [...listeners]) {
        try { listener(); } catch { /* Cancellation still reaches the remaining resource owners. */ }
      }
      listeners.clear();
    } });
  }
}
