import { CanvasAutosave, CanvasError, type CanvasAutosaveStatus, type CanvasEngine } from '@canvexa/core';

import type { BoardRepository } from './repository';
import type { BoardMeta } from './types';

export interface BoardAutosaveController {
  start(): void;
  flush(): Promise<void>;
  dispose(): void;
}

const DEFAULT_AUTOSAVE_DELAY_MS = 400;
const MAX_OPEN_RETRIES = 3;

async function openWithConflictRetry(
  engine: CanvasEngine,
  repo: BoardRepository,
  boardId: string,
  onStatus: (status: CanvasAutosaveStatus) => void,
  isDisposed: () => boolean,
): Promise<CanvasAutosave | null> {
  const journal = repo.createBoardJournal(boardId);
  for (let attempt = 0; attempt < MAX_OPEN_RETRIES; attempt += 1) {
    if (isDisposed()) return null;
    try {
      const session = await CanvasAutosave.open(engine, journal, {
        delayMs: DEFAULT_AUTOSAVE_DELAY_MS,
        onStatus,
      });
      if (isDisposed()) {
        await session.close().catch(() => undefined);
        return null;
      }
      return session;
    } catch (error: unknown) {
      const isConflict = error instanceof CanvasError && error.code === 'AUTOSAVE_OPEN_CONFLICT';
      if (!isConflict || attempt === MAX_OPEN_RETRIES - 1) {
        throw error;
      }
    }
  }
  return null;
}

export function createBoardAutosave(
  engine: CanvasEngine,
  boardId: string,
  repo: BoardRepository,
  onSaved?: (meta: BoardMeta) => void,
): BoardAutosaveController {
  let started = false;
  let disposed = false;
  let openPromise: Promise<CanvasAutosave | null> | null = null;
  let syncQueue: Promise<void> = Promise.resolve();
  let lastSyncedKey: string | null = null;

  const enqueueSync = (status: CanvasAutosaveStatus): Promise<void> => {
    const syncKey = `${status.sequence}:${status.persistedRevision ?? -1}:${engine.document.documentRevision}`;
    if (syncKey === lastSyncedKey) {
      return syncQueue;
    }
    const serialized = engine.save();
    const elementCount = Object.keys(engine.document.elements).length;
    lastSyncedKey = syncKey;

    syncQueue = syncQueue
      .catch(() => undefined)
      .then(async () => {
        if (disposed) return;
        const meta = await repo.saveBoardDocument(boardId, serialized, { elementCount });
        if (!disposed) {
          onSaved?.(meta);
        }
      });
    return syncQueue;
  };

  const handleStatus = (status: CanvasAutosaveStatus) => {
    if (disposed || status.phase !== 'saved') return;
    void enqueueSync(status).catch(() => undefined);
  };

  const ensureStarted = (): Promise<CanvasAutosave | null> => {
    if (!started && !disposed) {
      started = true;
      openPromise = openWithConflictRetry(engine, repo, boardId, handleStatus, () => disposed);
      void openPromise.catch(() => undefined);
    }
    return openPromise ?? Promise.resolve(null);
  };

  return {
    start(): void {
      if (disposed || started) return;
      void ensureStarted();
    },

    async flush(): Promise<void> {
      if (disposed) {
        await syncQueue.catch(() => undefined);
        return;
      }
      const session = await ensureStarted();
      if (!session || disposed) return;
      const status = await session.flush();
      if (disposed) return;
      await enqueueSync(status);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      const pendingOpen = openPromise;
      if (pendingOpen) {
        void pendingOpen
          .then((session) => (session ? session.close() : undefined))
          .catch(() => undefined);
      }
    },
  };
}
