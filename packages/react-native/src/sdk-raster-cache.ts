import { useCallback, useEffect, useRef } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { Skia } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime } from 'react-native-worklets';
import type { CanvasRasterEntry, CanvasRasterJob, CanvasRasterReport, RasterReply } from './sdk-raster-plan.js';

export interface CanvasRasterCacheOptions {
  readonly bytes?: number;
  readonly onReport?: (report: CanvasRasterReport) => void;
}

let runtime: ReturnType<typeof createWorkletRuntime> | undefined;
let occupied = false;

function buildRasters(api: typeof Skia, id: number, jobs: readonly CanvasRasterJob[], done: (reply: RasterReply) => void) {
  'worklet';
  const start = performance.now();
  const entries: CanvasRasterEntry[] = [];
  for (const { pictures, opacity, ...placement } of jobs) {
    const { width, height, rect, scale } = placement;
    let surface: ReturnType<typeof api.Surface.MakeRaster> | null = null;
    let layer: ReturnType<typeof api.Paint> | null = null;
    try {
      surface = api.Surface.MakeRaster(width, height);
      if (!surface) continue;
      const canvas = surface.getCanvas();
      canvas.clear(api.Color('#00000000'));
      canvas.scale(...scale);
      canvas.translate(-rect[0], -rect[1]);
      if (opacity < 1) {
        layer = api.Paint();
        layer.setAlphaf(opacity);
        canvas.saveLayer(layer, api.XYWHRect(...rect));
      }
      for (const picture of pictures) canvas.drawPicture(picture);
      if (layer) canvas.restore();
      entries.push({ ...placement, image: surface.makeImageSnapshot() });
    } catch {
      // The prepared Picture remains the display source when any raster cannot be built.
    } finally {
      layer?.dispose();
      surface?.dispose();
    }
  }
  scheduleOnRN(done, { id, entries, elapsedMs: performance.now() - start });
}

export function useCanvasRasterWorker() {
  const mail = useSharedValue<RasterReply | null>(null);
  const mount = useRef({ active: false, generation: 0 });
  useEffect(() => {
    const lifecycle = mount.current;
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
      lifecycle.generation += 1;
    };
  }, []);

  const build = useCallback((id: number, jobs: readonly CanvasRasterJob[]) => {
    const generation = mount.current.generation;
    if (!mount.current.active) return;
    if (occupied) {
      mail.set({ id, entries: [], elapsedMs: 0, busy: true });
      return;
    }
    const finish = (result: RasterReply) => {
      occupied = false;
      if (mount.current.active && mount.current.generation === generation) mail.set(result);
      else for (const { image } of result.entries) image.dispose();
    };
    try {
      occupied = true;
      runtime ??= createWorkletRuntime({ name: 'Canvexa vector raster cache' });
      scheduleOnRuntime(runtime, buildRasters, Skia, id, jobs, finish);
    } catch { finish({ id, entries: [], elapsedMs: 0 }); }
  }, [mail]);
  return { mail, build };
}
