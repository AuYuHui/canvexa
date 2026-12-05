import { isJsonObject, type JsonObject, type JsonValue, type Point } from '@canvexa/core';

import {
  estimateWrappedLineCount,
  isHexColor,
  isPositiveDimension,
  isValidFontSize,
  isValidOpacity,
  stripUndefined,
} from './shared';

export type TableTextAlign = 'left' | 'center' | 'right';

export type TableElementProps = JsonObject & {
  readonly width: number;
  readonly height: number;
  readonly rows: number;
  readonly cols: number;
  readonly colWidths: readonly number[];
  readonly rowHeights: readonly number[];
  readonly cells: readonly (readonly string[])[];
  readonly headerRow?: boolean;
  readonly headerCol?: boolean;
  readonly alternatingRows?: boolean;
  readonly roundedCorners?: boolean;
  readonly headerColor?: string;
  readonly borderColor?: string;
  readonly fill?: string;
  readonly textColor?: string;
  readonly fontSize?: number;
  readonly textAlign?: TableTextAlign;
  readonly opacity?: number;
  readonly description?: string;
};

export interface TableCellHit {
  readonly row: number;
  readonly col: number;
}

export interface TableGridLayout {
  readonly colOffsets: readonly number[];
  readonly colSizes: readonly number[];
  readonly rowOffsets: readonly number[];
  readonly rowSizes: readonly number[];
}

export const MIN_TABLE_ROWS = 1;
export const MAX_TABLE_ROWS = 24;
export const MIN_TABLE_COLS = 1;
export const MAX_TABLE_COLS = 12;
const MAX_CELL_TEXT_LENGTH = 512;

export const TABLE_HEADER_COLOR_SWATCHES: readonly { readonly id: string; readonly name: string; readonly color: string }[] = Object.freeze([
  { id: 'blue', name: 'Sky Blue', color: '#E0ECFF' },
  { id: 'slate', name: 'Slate', color: '#E2E8F0' },
  { id: 'green', name: 'Mint', color: '#DCFCE7' },
  { id: 'amber', name: 'Warm Sand', color: '#FEF3C7' },
  { id: 'purple', name: 'Lavender', color: '#EDE9FE' },
  { id: 'rose', name: 'Blush', color: '#FFE4E6' },
]);

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function isTableTextAlign(value: unknown): value is TableTextAlign {
  return value === 'left' || value === 'center' || value === 'right';
}

/** Normalizes an array of positive weights to sum exactly to 1. */
export function normalizeTableRatios(count: number, raw?: readonly number[]): number[] {
  const safeCount = Math.max(1, Math.round(count));
  if (!raw || raw.length !== safeCount) {
    return Array.from({ length: safeCount }, () => 1 / safeCount);
  }
  const positives = raw.map((v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 1 / safeCount));
  const sum = positives.reduce((acc, v) => acc + v, 0);
  if (sum <= 1e-9) {
    return Array.from({ length: safeCount }, () => 1 / safeCount);
  }
  return positives.map((v) => v / sum);
}

function normalizeCellsMatrix(
  rows: number,
  cols: number,
  raw?: readonly (readonly string[])[],
): string[][] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const val = raw?.[r]?.[c];
      return typeof val === 'string' ? val.slice(0, MAX_CELL_TEXT_LENGTH) : '';
    }),
  );
}

export const TABLE_DEFAULTS: TableElementProps = {
  width: 420,
  height: 180,
  rows: 3,
  cols: 3,
  colWidths: [1 / 3, 1 / 3, 1 / 3],
  rowHeights: [1 / 3, 1 / 3, 1 / 3],
  cells: [
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
  ],
  headerRow: true,
  headerCol: false,
  alternatingRows: false,
  roundedCorners: true,
  headerColor: '#E0ECFF',
  borderColor: '#CBD5E1',
  fill: '#FFFFFF',
  textColor: '#0F172A',
  fontSize: 14,
  textAlign: 'left',
};

/** Creates a normalized `boards.table` props object with optional overrides. */
export function createDefaultTableProps(overrides?: Partial<TableElementProps>): TableElementProps {
  if (!overrides) {
    return {
      ...TABLE_DEFAULTS,
      colWidths: [...TABLE_DEFAULTS.colWidths],
      rowHeights: [...TABLE_DEFAULTS.rowHeights],
      cells: TABLE_DEFAULTS.cells.map((row) => [...row]),
    };
  }
  const merged = { ...TABLE_DEFAULTS, ...stripUndefined(overrides) };
  const rows = clampInt(typeof merged.rows === 'number' && Number.isFinite(merged.rows) ? merged.rows : 3, MIN_TABLE_ROWS, MAX_TABLE_ROWS);
  const cols = clampInt(typeof merged.cols === 'number' && Number.isFinite(merged.cols) ? merged.cols : 3, MIN_TABLE_COLS, MAX_TABLE_COLS);
  const colWidths = normalizeTableRatios(cols, Array.isArray(merged.colWidths) ? (merged.colWidths as readonly number[]) : undefined);
  const rowHeights = normalizeTableRatios(rows, Array.isArray(merged.rowHeights) ? (merged.rowHeights as readonly number[]) : undefined);
  const cells = normalizeCellsMatrix(rows, cols, Array.isArray(merged.cells) ? (merged.cells as readonly (readonly string[])[]) : undefined);
  return {
    ...merged,
    rows,
    cols,
    colWidths,
    rowHeights,
    cells,
  } as TableElementProps;
}

function isValidRatioArray(value: unknown, expectedLength: number): value is readonly number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) return false;
  let sum = 0;
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item) || item <= 0) return false;
    sum += item;
  }
  return sum > 0.01;
}

function isValidCellsMatrix(value: unknown, rows: number, cols: number): value is readonly (readonly string[])[] {
  if (!Array.isArray(value) || value.length !== rows) return false;
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== cols) return false;
    for (const cell of row) {
      if (typeof cell !== 'string' || cell.length > MAX_CELL_TEXT_LENGTH) return false;
    }
  }
  return true;
}

export function isTableElementProps(value: JsonValue): value is TableElementProps {
  if (!isJsonObject(value)) return false;
  const rows = value.rows;
  const cols = value.cols;
  if (typeof rows !== 'number' || !Number.isInteger(rows) || rows < MIN_TABLE_ROWS || rows > MAX_TABLE_ROWS) {
    return false;
  }
  if (typeof cols !== 'number' || !Number.isInteger(cols) || cols < MIN_TABLE_COLS || cols > MAX_TABLE_COLS) {
    return false;
  }
  return isPositiveDimension(value.width)
    && isPositiveDimension(value.height)
    && isValidRatioArray(value.colWidths, cols)
    && isValidRatioArray(value.rowHeights, rows)
    && isValidCellsMatrix(value.cells, rows, cols)
    && (value.headerRow === undefined || typeof value.headerRow === 'boolean')
    && (value.headerCol === undefined || typeof value.headerCol === 'boolean')
    && (value.alternatingRows === undefined || typeof value.alternatingRows === 'boolean')
    && (value.roundedCorners === undefined || typeof value.roundedCorners === 'boolean')
    && (value.headerColor === undefined || isHexColor(value.headerColor))
    && (value.borderColor === undefined || isHexColor(value.borderColor))
    && (value.fill === undefined || isHexColor(value.fill))
    && (value.textColor === undefined || isHexColor(value.textColor))
    && (value.fontSize === undefined || isValidFontSize(value.fontSize))
    && (value.textAlign === undefined || isTableTextAlign(value.textAlign))
    && (value.opacity === undefined || isValidOpacity(value.opacity))
    && (value.description === undefined || (typeof value.description === 'string' && value.description.length <= 512));
}

/** Computes pixel offsets and sizes for every column and row in local table coordinates. */
export function computeTableGridLayout(props: Pick<TableElementProps, 'width' | 'height' | 'rows' | 'cols' | 'colWidths' | 'rowHeights'>): TableGridLayout {
  const colRatios = normalizeTableRatios(props.cols, props.colWidths);
  const rowRatios = normalizeTableRatios(props.rows, props.rowHeights);

  const colOffsets: number[] = [];
  const colSizes: number[] = [];
  let cx = 0;
  for (let c = 0; c < props.cols; c += 1) {
    colOffsets.push(cx);
    const size = c === props.cols - 1 ? Math.max(1, props.width - cx) : Math.max(1, props.width * colRatios[c]);
    colSizes.push(size);
    cx += size;
  }

  const rowOffsets: number[] = [];
  const rowSizes: number[] = [];
  let ry = 0;
  for (let r = 0; r < props.rows; r += 1) {
    rowOffsets.push(ry);
    const size = r === props.rows - 1 ? Math.max(1, props.height - ry) : Math.max(1, props.height * rowRatios[r]);
    rowSizes.push(size);
    ry += size;
  }

  return { colOffsets, colSizes, rowOffsets, rowSizes };
}

/** Maps a local point inside the table bounds to its `{ row, col }` cell index, or `null` if outside. */
export function hitTestTableCell(
  props: Pick<TableElementProps, 'width' | 'height' | 'rows' | 'cols' | 'colWidths' | 'rowHeights'>,
  localPoint: Point,
): TableCellHit | null {
  const [x, y] = localPoint;
  if (x < 0 || y < 0 || x > props.width || y > props.height) return null;
  const { colOffsets, colSizes, rowOffsets, rowSizes } = computeTableGridLayout(props);

  let col = props.cols - 1;
  for (let c = 0; c < props.cols; c += 1) {
    if (x <= colOffsets[c] + colSizes[c]) {
      col = c;
      break;
    }
  }
  let row = props.rows - 1;
  for (let r = 0; r < props.rows; r += 1) {
    if (y <= rowOffsets[r] + rowSizes[r]) {
      row = r;
      break;
    }
  }
  return { row, col };
}

/** Inserts an empty row at `index` (default: end) and grows table height proportionally. */
export function addTableRow(props: TableElementProps, index?: number): TableElementProps {
  if (props.rows >= MAX_TABLE_ROWS) return props;
  const insertAt = index === undefined ? props.rows : clampInt(index, 0, props.rows);
  const currentHeights = normalizeTableRatios(props.rows, props.rowHeights);
  const avgRatio = 1 / props.rows;
  const addedPx = Math.max(36, Math.round(props.height / props.rows));

  const nextHeights = [
    ...currentHeights.slice(0, insertAt),
    avgRatio,
    ...currentHeights.slice(insertAt),
  ];
  const emptyRow = Array.from({ length: props.cols }, () => '');
  const nextCells = [
    ...props.cells.slice(0, insertAt).map((r) => [...r]),
    emptyRow,
    ...props.cells.slice(insertAt).map((r) => [...r]),
  ];

  return {
    ...props,
    rows: props.rows + 1,
    height: Math.round(props.height + addedPx),
    rowHeights: normalizeTableRatios(props.rows + 1, nextHeights),
    cells: nextCells,
  };
}

/** Removes the row at `index` (default: last row) while keeping at least 1 row. */
export function removeTableRow(props: TableElementProps, index?: number): TableElementProps {
  if (props.rows <= MIN_TABLE_ROWS) return props;
  const removeAt = index === undefined ? props.rows - 1 : clampInt(index, 0, props.rows - 1);
  const currentHeights = normalizeTableRatios(props.rows, props.rowHeights);
  const removedPx = props.height * currentHeights[removeAt];

  const nextHeights = currentHeights.filter((_, idx) => idx !== removeAt);
  const nextCells = props.cells.filter((_, idx) => idx !== removeAt).map((r) => [...r]);

  return {
    ...props,
    rows: props.rows - 1,
    height: Math.max(44, Math.round(props.height - removedPx)),
    rowHeights: normalizeTableRatios(props.rows - 1, nextHeights),
    cells: nextCells,
  };
}

/** Inserts an empty column at `index` (default: end) and grows table width proportionally. */
export function addTableCol(props: TableElementProps, index?: number): TableElementProps {
  if (props.cols >= MAX_TABLE_COLS) return props;
  const insertAt = index === undefined ? props.cols : clampInt(index, 0, props.cols);
  const currentWidths = normalizeTableRatios(props.cols, props.colWidths);
  const avgRatio = 1 / props.cols;
  const addedPx = Math.max(72, Math.round(props.width / props.cols));

  const nextWidths = [
    ...currentWidths.slice(0, insertAt),
    avgRatio,
    ...currentWidths.slice(insertAt),
  ];
  const nextCells = props.cells.map((row) => [
    ...row.slice(0, insertAt),
    '',
    ...row.slice(insertAt),
  ]);

  return {
    ...props,
    cols: props.cols + 1,
    width: Math.round(props.width + addedPx),
    colWidths: normalizeTableRatios(props.cols + 1, nextWidths),
    cells: nextCells,
  };
}

/** Removes the column at `index` (default: last column) while keeping at least 1 column. */
export function removeTableCol(props: TableElementProps, index?: number): TableElementProps {
  if (props.cols <= MIN_TABLE_COLS) return props;
  const removeAt = index === undefined ? props.cols - 1 : clampInt(index, 0, props.cols - 1);
  const currentWidths = normalizeTableRatios(props.cols, props.colWidths);
  const removedPx = props.width * currentWidths[removeAt];

  const nextWidths = currentWidths.filter((_, idx) => idx !== removeAt);
  const nextCells = props.cells.map((row) => row.filter((_, idx) => idx !== removeAt));

  return {
    ...props,
    cols: props.cols - 1,
    width: Math.max(72, Math.round(props.width - removedPx)),
    colWidths: normalizeTableRatios(props.cols - 1, nextWidths),
    cells: nextCells,
  };
}

/** Returns an updated copy of `props` with cell `(row, col)` set to `text`. */
export function updateTableCell(
  props: TableElementProps,
  row: number,
  col: number,
  text: string,
): TableElementProps {
  if (row < 0 || row >= props.rows || col < 0 || col >= props.cols) return props;
  const clipped = text.slice(0, MAX_CELL_TEXT_LENGTH);
  const nextCells = props.cells.map((rowCells, r) =>
    r === row ? rowCells.map((cell, c) => (c === col ? clipped : cell)) : [...rowCells],
  );
  return { ...props, cells: nextCells };
}

/** Equalizes all row heights across the table. */
export function distributeTableRowsEvenly(props: TableElementProps): TableElementProps {
  return {
    ...props,
    rowHeights: Array.from({ length: props.rows }, () => 1 / props.rows),
  };
}

/** Equalizes all column widths across the table. */
export function distributeTableColsEvenly(props: TableElementProps): TableElementProps {
  return {
    ...props,
    colWidths: Array.from({ length: props.cols }, () => 1 / props.cols),
  };
}

function estimateSingleLineWidth(text: string, fontSize: number): number {
  let maxW = 0;
  for (const line of text.split('\n')) {
    let w = 0;
    for (let i = 0; i < line.length; i += 1) {
      w += line.charCodeAt(i) >= 0x2E80 ? fontSize * 1.04 : fontSize * 0.58;
    }
    if (w > maxW) maxW = w;
  }
  return maxW;
}

/** Automatically fits table width, height, column widths, and row heights to cell content. */
export function resizeTableToFitContent(props: TableElementProps): TableElementProps {
  const fontSize = props.fontSize ?? 14;
  const lineHeight = Math.max(16, Math.round(fontSize * 1.35));
  const padX = 20;
  const padY = 16;

  const colPx: number[] = Array.from({ length: props.cols }, (_, c) => {
    let maxTextW = 0;
    for (let r = 0; r < props.rows; r += 1) {
      const cellText = props.cells[r]?.[c] ?? '';
      if (cellText.length > 0) {
        maxTextW = Math.max(maxTextW, estimateSingleLineWidth(cellText, fontSize));
      }
    }
    return Math.round(Math.max(88, Math.min(280, maxTextW + padX + 8)));
  });

  const rowPx: number[] = Array.from({ length: props.rows }, (_, r) => {
    let maxLines = 1;
    for (let c = 0; c < props.cols; c += 1) {
      const cellText = props.cells[r]?.[c] ?? '';
      if (cellText.length > 0) {
        const usableW = Math.max(24, colPx[c] - padX);
        maxLines = Math.max(maxLines, estimateWrappedLineCount(cellText, usableW, fontSize));
      }
    }
    return Math.round(Math.max(40, Math.min(240, maxLines * lineHeight + padY)));
  });

  const totalW = colPx.reduce((acc, v) => acc + v, 0);
  const totalH = rowPx.reduce((acc, v) => acc + v, 0);

  return {
    ...props,
    width: totalW,
    height: totalH,
    colWidths: normalizeTableRatios(props.cols, colPx),
    rowHeights: normalizeTableRatios(props.rows, rowPx),
  };
}

function moveDivider(
  ratios: readonly number[],
  dividerIndex: number,
  normalizedPosition: number,
): number[] {
  const count = ratios.length;
  if (dividerIndex < 0 || dividerIndex >= count - 1) return [...ratios];
  const minBand = Math.min(0.08, 0.45 / count);
  let before = 0;
  for (let i = 0; i < dividerIndex; i += 1) before += ratios[i];
  const pairSpan = ratios[dividerIndex] + ratios[dividerIndex + 1];
  const clampedPos = Math.max(
    before + minBand,
    Math.min(before + pairSpan - minBand, normalizedPosition),
  );
  const left = Math.max(minBand, clampedPos - before);
  const right = Math.max(minBand, pairSpan - left);
  const next = [...ratios];
  next[dividerIndex] = left;
  next[dividerIndex + 1] = right;
  return normalizeTableRatios(count, next);
}

/** Moves the vertical divider between column `dividerIndex` and `dividerIndex + 1` to `normalizedPosition` (0..1). */
export function setTableColDivider(
  props: TableElementProps,
  dividerIndex: number,
  normalizedPosition: number,
): TableElementProps {
  const current = normalizeTableRatios(props.cols, props.colWidths);
  return {
    ...props,
    colWidths: moveDivider(current, dividerIndex, normalizedPosition),
  };
}

/** Moves the horizontal divider between row `dividerIndex` and `dividerIndex + 1` to `normalizedPosition` (0..1). */
export function setTableRowDivider(
  props: TableElementProps,
  dividerIndex: number,
  normalizedPosition: number,
): TableElementProps {
  const current = normalizeTableRatios(props.rows, props.rowHeights);
  return {
    ...props,
    rowHeights: moveDivider(current, dividerIndex, normalizedPosition),
  };
}
