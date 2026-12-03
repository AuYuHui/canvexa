import type { Point, Rect } from '@canvexa/core';

const cellSize = 128;
const maxCells = 128;

export interface ViewIndex {
  readonly cells: Readonly<Record<string, readonly number[]>>;
  readonly always: readonly number[];
  readonly all: readonly number[];
}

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
  const [left, top, right, bottom] = cellRange(view);
  if ((right - left + 1) * (bottom - top + 1) > maxCells) return index.all;
  const candidates = new Set(index.always);
  for (const item of moved) candidates.add(item);
  for (let x = left; x <= right; x += 1) {
    for (let y = top; y <= bottom; y += 1) {
      const cell = index.cells[x + ',' + y];
      if (cell) for (const item of cell) candidates.add(item);
    }
  }
  return [...candidates].sort((a, b) => a - b);
}

export function overlapsView([x, y, width, height]: Rect, [left, top, w, h]: Rect, [dx, dy]: Point): boolean {
  'worklet';
  return x + dx + width >= left && x + dx <= left + w && y + dy + height >= top && y + dy <= top + h;
}
