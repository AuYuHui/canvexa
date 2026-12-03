export const ORIGINAL_ENTER_RATIO = 1.1;
export const ORIGINAL_EXIT_RATIO = 0.82;
export const IMAGE_LOD_DWELL_MS = 240;
export const MAX_ORIGINAL_IMAGES = 28;

interface LodEntry {
  readonly original: boolean;
  readonly transitionSince?: number;
}

export type ImageLodState = Readonly<Record<string, LodEntry>>;

export function advanceImageLod(previous: ImageLodState, densities: Readonly<Record<string, number>>, now: number): ImageLodState {
  'worklet';
  const next: Record<string, LodEntry> = {};
  for (const key of new Set([...Object.keys(previous), ...Object.keys(densities)])) {
    const current = previous[key];
    const original = current?.original ?? false;
    const density = densities[key] ?? 0;
    const wantsOriginal = density >= (original ? ORIGINAL_EXIT_RATIO : ORIGINAL_ENTER_RATIO);
    if (wantsOriginal === original) {
      if (original) next[key] = { original };
      continue;
    }
    const transitionSince = current?.transitionSince ?? now;
    if (now - transitionSince < IMAGE_LOD_DWELL_MS) next[key] = { original, transitionSince };
    else if (wantsOriginal) next[key] = { original: true };
  }
  return next;
}

export function chooseOriginals(state: ImageLodState, previous: readonly string[]): readonly string[] {
  'worklet';
  const wanted = new Set(Object.keys(state).filter((key) => state[key].original).sort());
  const selected = previous.filter((key) => wanted.delete(key));
  return [...selected, ...wanted].slice(0, MAX_ORIGINAL_IMAGES);
}
