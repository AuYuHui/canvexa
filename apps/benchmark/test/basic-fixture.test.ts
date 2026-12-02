import { expect, test } from 'vitest';
import { BASIC_FIXTURE, basicCells } from '../src/fixtures/basic';

test('B01 fixes 100 elements and four distinct visible connections', () => {
  expect(basicCells.filter(({ kind }) => kind === 'rect')).toHaveLength(40);
  expect(basicCells.filter(({ kind }) => kind === 'text')).toHaveLength(30);
  expect(basicCells.filter(({ kind }) => kind === 'image')).toHaveLength(30);

  const endpoints = BASIC_FIXTURE.connections.flat();
  expect(new Set(endpoints).size).toBe(8);
  for (const endpoint of endpoints) {
    expect(basicCells[endpoint]).toBeDefined();
  }
  for (const { x, y } of basicCells) {
    expect(x).toBeGreaterThan(22);
    expect(x).toBeLessThan(640 - 22);
    expect(y).toBeGreaterThan(10);
    expect(y).toBeLessThan(560 - 10);
  }
});
