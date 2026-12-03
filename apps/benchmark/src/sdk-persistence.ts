import { CanvasAutosave, CanvasFileJournal, type CanvasAutosaveStatus, type CanvasEngine } from '@canvexa/core';
import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

function createStore() {
  const folder = new Directory(Paths.document, 'canvexa-p1-journal');
  folder.create({ idempotent: true, intermediates: true });
  const file = (name: string) => new File(folder, name);
  return new CanvasFileJournal({
    async list() { return folder.list().filter((entry) => entry instanceof File).map((entry) => entry.name); },
    async read(name, maximumBytes) {
      const entry = file(name);
      if (!entry.exists || entry.size > maximumBytes) throw new Error('Journal file is missing or exceeds its byte budget');
      return entry.text();
    },
    async writeTemporary(name, data) {
      const entry = file(name);
      if (!entry.exists) entry.create();
      await entry.write(data);
    },
    async publish(temporary, destination) {
      if (file(destination).exists) throw new Error('Journal destination already exists');
      file(temporary).rename(destination);
    },
    async remove(name) { file(name).delete(); },
  });
}

let shutdown = Promise.resolve();

export function useSdkPersistence(enabled: boolean, createEngine: () => CanvasEngine) {
  const [session, setSession] = useState<{ engine: CanvasEngine; autosave: CanvasAutosave }>();
  const [status, setStatus] = useState<CanvasAutosaveStatus>();
  const [openError, setOpenError] = useState('');

  useEffect(() => {
    if (!enabled) return;
    let mounted = true;
    let active: CanvasAutosave | undefined;
    const open = shutdown.then(async () => {
      const engine = createEngine();
      const autosave = await CanvasAutosave.open(engine, createStore(), { onStatus: (next) => {
        if (mounted) setStatus(next);
        if (next.phase === 'saved') console.info('[Canvexa journal]', JSON.stringify({ event: 'saved', ...next }));
      } });
      active = autosave;
      if (mounted) {
        setSession({ engine, autosave });
        setStatus(autosave.status);
        if (autosave.status.phase === 'saved') {
          console.info('[Canvexa journal]', JSON.stringify({ event: 'restored', ...autosave.status }));
        }
      }
      return autosave;
    });
    void open.catch((error: unknown) => { if (mounted) setOpenError(String(error)); });
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void active?.flush().catch(() => {});
    });
    return () => {
      mounted = false;
      app.remove();
      shutdown = open.then((autosave) => autosave.close()).then(() => undefined, () => undefined);
    };
  }, [createEngine, enabled]);

  return { session, status, openError };
}
