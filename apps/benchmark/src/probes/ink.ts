import { Skia } from 'react-native-skia';

const pathBuilderFactory = Skia.PathBuilder;
const TAIL_POINTS = 192;

export interface InkPoint {
  x: number;
  y: number;
}

export const EMPTY_INK = pathBuilderFactory.Make().detach();

export function makeInkPath(points: readonly InkPoint[], elapsed: number) {
  'worklet';
  const scriptPoints = Math.floor(elapsed / 8);
  const builder = pathBuilderFactory.Make();
  for (let index = Math.max(0, scriptPoints - TAIL_POINTS); index < scriptPoints; index += 1) {
    const x = 320 + 235 * Math.sin(index / 42);
    const y = 280 + 181 * Math.sin(index / 23);
    if (index === Math.max(0, scriptPoints - TAIL_POINTS)) builder.moveTo(x, y);
    else builder.lineTo(x, y);
  }
  for (let index = 0; index < points.length; index += 1) {
    const { x, y } = points[index];
    if (index === 0) builder.moveTo(x, y);
    else builder.lineTo(x, y);
  }
  const path = builder.detach();
  builder.dispose();
  return path;
}
