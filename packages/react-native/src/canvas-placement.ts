import type { Point, Rect } from '@canvexa/core';

export interface CanvasCascadeState {
  readonly viewportCenter: Point;
  readonly viewportSize: Point;
  readonly count: number;
}

export interface CanvasCascadeResult {
  readonly position: Point;
  readonly rect: Rect;
  readonly nextState: CanvasCascadeState;
}

export interface MultiDropLayoutOptions {
  readonly gap?: number;
  readonly maxColumns?: number;
}

function rectsOverlap(a: Rect, b: Rect, margin = 4): boolean {
  return a[0] < b[0] + b[2] + margin
    && a[0] + a[2] + margin > b[0]
    && a[1] < b[1] + b[3] + margin
    && a[1] + a[3] + margin > b[1];
}

function hasOverlap(candidate: Rect, existing: readonly Rect[] | undefined, margin = 4): boolean {
  if (!existing || existing.length === 0) return false;
  for (let i = 0; i < existing.length; i += 1) {
    if (rectsOverlap(candidate, existing[i], margin)) return true;
  }
  return false;
}

function hasExactCollision(candidate: Rect, existing: readonly Rect[] | undefined, epsilon = 6): boolean {
  if (!existing || existing.length === 0) return false;
  for (let i = 0; i < existing.length; i += 1) {
    const other = existing[i];
    if (Math.abs(candidate[0] - other[0]) <= epsilon && Math.abs(candidate[1] - other[1]) <= epsilon) {
      return true;
    }
  }
  return false;
}

function normalizePortDirection(portId: string): 'top' | 'right' | 'bottom' | 'left' {
  const lower = portId.toLowerCase();
  if (lower.includes('top') || lower === 'n' || lower === 'north') return 'top';
  if (lower.includes('bottom') || lower === 's' || lower === 'south') return 'bottom';
  if (lower.includes('left') || lower === 'w' || lower === 'west') return 'left';
  return 'right';
}

/**
 * Resolves a clean world-space rect for a new sibling node spawned from a connector port arrow
 * (`top` / `right` / `bottom` / `left`), center-aligned on the orthogonal axis at `gapDp` outward,
 * nudging clear of any existing items when `existingBounds` is provided.
 */
export function resolveNearbySpawnRect(
  sourceBounds: Rect,
  portId: string,
  newSize: Point,
  gapDp = 72,
  existingBounds?: readonly Rect[],
): Rect {
  const [sx, sy, sw, sh] = sourceBounds;
  const [nw, nh] = newSize;
  const gap = Number.isFinite(gapDp) && gapDp > 0 ? gapDp : 72;
  const dir = normalizePortDirection(portId);

  let baseX: number;
  let baseY: number;
  let orthoX = 0;
  let orthoY = 0;
  let outX = 0;
  let outY = 0;

  if (dir === 'right') {
    baseX = sx + sw + gap;
    baseY = sy + (sh - nh) / 2;
    orthoY = 1;
    outX = 1;
  } else if (dir === 'left') {
    baseX = sx - gap - nw;
    baseY = sy + (sh - nh) / 2;
    orthoY = 1;
    outX = -1;
  } else if (dir === 'bottom') {
    baseX = sx + (sw - nw) / 2;
    baseY = sy + sh + gap;
    orthoX = 1;
    outY = 1;
  } else {
    baseX = sx + (sw - nw) / 2;
    baseY = sy - gap - nh;
    orthoX = 1;
    outY = -1;
  }

  const initial: Rect = [baseX, baseY, nw, nh];
  if (!hasOverlap(initial, existingBounds)) return initial;

  const orthoStep = (orthoX !== 0 ? nw : nh) + Math.max(24, Math.round(gap * 0.4));
  const outStep = (outX !== 0 ? nw : nh) + gap;
  for (let ring = 1; ring <= 6; ring += 1) {
    for (const sign of [1, -1]) {
      const candidate: Rect = [
        baseX + orthoX * orthoStep * ring * sign,
        baseY + orthoY * orthoStep * ring * sign,
        nw,
        nh,
      ];
      if (!hasOverlap(candidate, existingBounds)) return candidate;
    }
    const outward: Rect = [
      baseX + outX * outStep * ring,
      baseY + outY * outStep * ring,
      nw,
      nh,
    ];
    if (!hasOverlap(outward, existingBounds)) return outward;
  }
  return [baseX + outX * outStep, baseY + outY * outStep, nw, nh];
}

/**
 * Resolves the world-space placement for consecutive toolbar insertions using Apple Freeform's
 * calibrated `(+50, +50)` (`2 × 25dp` grid cell) cascade. Resets cleanly to viewport center whenever
 * the camera pans/zooms or wraps before exiting the visible viewport margin.
 */
export function resolveCascadedInsertPosition(
  viewportWorldBounds: Rect,
  elementSize: Point,
  state: CanvasCascadeState | null,
  step: Point = [50, 50],
  existingBounds?: readonly Rect[],
): CanvasCascadeResult {
  const [vx, vy, vw, vh] = viewportWorldBounds;
  const [ew, eh] = elementSize;
  const centerX = vx + vw / 2;
  const centerY = vy + vh / 2;
  const sameViewport = state !== null
    && Math.abs(state.viewportCenter[0] - centerX) <= 1
    && Math.abs(state.viewportCenter[1] - centerY) <= 1
    && Math.abs(state.viewportSize[0] - vw) <= 1
    && Math.abs(state.viewportSize[1] - vh) <= 1;

  const baseX = centerX - ew / 2;
  const baseY = centerY - eh / 2;
  const [stepX, stepY] = step;
  const maxOffsetX = Math.max(0, vw * 0.35 - ew * 0.25);
  const maxOffsetY = Math.max(0, vh * 0.35 - eh * 0.25);
  const maxStepsX = stepX > 0 ? Math.max(1, Math.floor(maxOffsetX / stepX) + 1) : 8;
  const maxStepsY = stepY > 0 ? Math.max(1, Math.floor(maxOffsetY / stepY) + 1) : 8;
  const wrapMod = Math.max(1, Math.min(8, maxStepsX, maxStepsY));

  let index = sameViewport ? state.count : 0;
  let candidate: Rect = [baseX + (index % wrapMod) * stepX, baseY + (index % wrapMod) * stepY, ew, eh];

  for (let attempt = 0; attempt < 12 && hasExactCollision(candidate, existingBounds); attempt += 1) {
    index += 1;
    const slot = index % wrapMod;
    const lane = Math.floor(index / wrapMod);
    candidate = [
      baseX + slot * stepX + lane * (stepX * 0.5),
      baseY + slot * stepY - lane * (stepY * 0.35),
      ew,
      eh,
    ];
  }

  return {
    position: [candidate[0], candidate[1]],
    rect: candidate,
    nextState: {
      viewportCenter: [centerX, centerY],
      viewportSize: [vw, vh],
      count: index + 1,
    },
  };
}

/**
 * Arranges 1..N dropped or multi-picked items into a clean non-overlapping grid centered around
 * `anchorWorldPoint` (default `gap = 24`, `maxColumns = 3`).
 */
export function layoutMultiDropRects(
  anchorWorldPoint: Point,
  itemSizes: readonly Point[],
  options?: MultiDropLayoutOptions,
): readonly Rect[] {
  if (itemSizes.length === 0) return [];
  const gap = options?.gap !== undefined && Number.isFinite(options.gap) && options.gap >= 0 ? options.gap : 24;
  const maxColumns = options?.maxColumns !== undefined && Number.isInteger(options.maxColumns) && options.maxColumns >= 1
    ? options.maxColumns
    : 3;

  if (itemSizes.length === 1) {
    const [w, h] = itemSizes[0];
    return [[anchorWorldPoint[0] - w / 2, anchorWorldPoint[1] - h / 2, w, h]];
  }

  const columns = Math.min(maxColumns, itemSizes.length);
  const rows = Math.ceil(itemSizes.length / columns);
  const rowWidths: number[] = [];
  const rowHeights: number[] = [];

  for (let r = 0; r < rows; r += 1) {
    const start = r * columns;
    const end = Math.min(itemSizes.length, start + columns);
    let width = 0;
    let height = 0;
    for (let i = start; i < end; i += 1) {
      width += itemSizes[i][0];
      if (i > start) width += gap;
      if (itemSizes[i][1] > height) height = itemSizes[i][1];
    }
    rowWidths.push(width);
    rowHeights.push(height);
  }

  let totalHeight = 0;
  for (let r = 0; r < rows; r += 1) {
    totalHeight += rowHeights[r];
    if (r > 0) totalHeight += gap;
  }

  const rects: Rect[] = [];
  let cursorY = anchorWorldPoint[1] - totalHeight / 2;
  for (let r = 0; r < rows; r += 1) {
    const start = r * columns;
    const end = Math.min(itemSizes.length, start + columns);
    let cursorX = anchorWorldPoint[0] - rowWidths[r] / 2;
    const rowH = rowHeights[r];
    for (let i = start; i < end; i += 1) {
      const [w, h] = itemSizes[i];
      rects.push([cursorX, cursorY + (rowH - h) / 2, w, h]);
      cursorX += w + gap;
    }
    cursorY += rowH + gap;
  }
  return rects;
}
