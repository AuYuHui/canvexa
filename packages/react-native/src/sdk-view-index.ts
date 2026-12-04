import type { Point, Rect } from '@canvexa/core';

export const VIEW_INDEX_CELL_SIZE = 128;
const cellSize = VIEW_INDEX_CELL_SIZE;
const maxCells = 128;

export interface ViewIndex {
  readonly cells: Readonly<Record<string, readonly number[]>>;
  readonly always: readonly number[];
  readonly all: readonly number[];
}

interface CachedViewQuery {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly result: readonly number[];
}

type MutableViewIndex = ViewIndex & { _q?: CachedViewQuery };

type Entry = { readonly index: number; readonly bounds: Rect | null };

function cellRange([x, y, width, height]: Rect): readonly [number, number, number, number] {
  'worklet';
  return [Math.floor(x / cellSize), Math.floor(y / cellSize), Math.floor((x + width) / cellSize), Math.floor((y + height) / cellSize)];
}

export function buildViewIndex(entries: readonly Entry[]): ViewIndex {
  const cells: Record<string, number[]> = {};
  const always: number[] = [];
  for (const { index, bounds } of entries) {
    if (!bounds) { always.push(index); continue; }
    const [left, top, right, bottom] = cellRange(bounds);
    if ((right - left + 1) * (bottom - top + 1) > maxCells) { always.push(index); continue; }
    for (let x = left; x <= right; x += 1) {
      for (let y = top; y <= bottom; y += 1) {
        const key = x + ',' + y;
        (cells[key] ??= []).push(index);
      }
    }
  }
  return { cells, always, all: entries.map(({ index }) => index) };
}

export function queryViewIndex(index: ViewIndex, view: Rect, moved: readonly number[]): readonly number[] {
  'worklet';
  const left = Math.floor(view[0] / cellSize);
  const top = Math.floor(view[1] / cellSize);
  const right = Math.floor((view[0] + view[2]) / cellSize);
  const bottom = Math.floor((view[1] + view[3]) / cellSize);
  if ((right - left + 1) * (bottom - top + 1) > maxCells) return index.all;
  const mutable = index as MutableViewIndex;
  if (moved.length === 0) {
    const cached = mutable._q;
    if (cached && cached.left === left && cached.top === top && cached.right === right && cached.bottom === bottom) {
      return cached.result;
    }
  }
  const candidates = new Set(index.always);
  for (let i = 0; i < moved.length; i += 1) candidates.add(moved[i]);
  for (let x = left; x <= right; x += 1) {
    for (let y = top; y <= bottom; y += 1) {
      const cell = index.cells[x + ',' + y];
      if (cell) {
        for (let i = 0; i < cell.length; i += 1) candidates.add(cell[i]);
      }
    }
  }
  const result = [...candidates].sort((a, b) => a - b);
  if (moved.length === 0 && Object.isExtensible(index)) {
    mutable._q = { left, top, right, bottom, result };
  }
  return result;
}

export function overlapsView([x, y, width, height]: Rect, [left, top, w, h]: Rect, [dx, dy]: Point): boolean {
  'worklet';
  return x + dx + width >= left && x + dx <= left + w && y + dy + height >= top && y + dy <= top + h;
}
