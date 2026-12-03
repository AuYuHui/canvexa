export const BASIC_WORLD_COLOR = '#233247';

export const BASIC_FIXTURE = {
  columns: 10,
  rows: 10,
  x: 31,
  y: 48,
  columnGap: 64,
  rowGap: 51,
  connections: [[0, 11], [23, 34], [65, 76], [87, 98]],
} as const;

export const basicCells = Array.from({ length: BASIC_FIXTURE.columns * BASIC_FIXTURE.rows }, (_, index) => {
  const column = index % BASIC_FIXTURE.columns;
  const kind = column < 4 ? 'rect' : column < 7 ? 'text' : 'image';
  return {
    kind,
    x: BASIC_FIXTURE.x + column * BASIC_FIXTURE.columnGap,
    y: BASIC_FIXTURE.y + Math.floor(index / BASIC_FIXTURE.columns) * BASIC_FIXTURE.rowGap,
  };
});
