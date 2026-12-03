import type { CameraPose } from '@canvexa/core';

interface GridLOD {
  readonly worldSpacing: number;
  readonly pendingSince: number | null;
  readonly pendingDirection?: 'denser' | 'sparser';
}

export const GRID_DWELL_MS = 160;

function spacingAt(zoom: number): number {
  'worklet';
  return 2 ** Math.ceil(Math.log2(28 / zoom));
}

export function gridLevel(previous: GridLOD | null, zoom: number, now: number): GridLOD {
  'worklet';
  if (!previous) return { worldSpacing: spacingAt(zoom), pendingSince: null };
  const screenSpacing = previous.worldSpacing * zoom;
  const direction = screenSpacing < 24 ? 'sparser' : screenSpacing > 72 ? 'denser' : undefined;
  if (!direction) return previous.pendingSince === null ? previous : { worldSpacing: previous.worldSpacing, pendingSince: null };
  if (previous.pendingSince === null || previous.pendingDirection !== direction) {
    return { worldSpacing: previous.worldSpacing, pendingSince: now, pendingDirection: direction };
  }
  if (now - previous.pendingSince < GRID_DWELL_MS) return previous;
  return { worldSpacing: spacingAt(zoom), pendingSince: null };
}

export function projectGrid(pose: CameraPose, worldSpacing: number, width: number, height: number) {
  'worklet';
  const projected = worldSpacing * pose.zoom;
  // A sudden zoom out can temporarily retain a fine level while the dwell timer runs.
  const minimum = Math.max(12, width / 96, height / 96);
  const step = projected * 2 ** Math.max(0, Math.ceil(Math.log2(minimum / projected)));
  return { step, left: ((pose.x % step) + step) % step, top: ((pose.y % step) + step) % step };
}
