import { Skia, useGpu } from 'react-native-skia';

const devices = new WeakMap<Promise<unknown>, number>();
let nextGeneration = 0;

export function useCanvasGpuGeneration() {
  const gpu = useGpu();
  if (!gpu.isAvailable) return null;
  let generation = devices.get(gpu.lost);
  if (generation === undefined) {
    generation = ++nextGeneration;
    devices.set(gpu.lost, generation);
  }
  return generation;
}

export function activeGraphiteDevice(): string | null {
  'worklet';
  const { foreground, isAvailable } = Skia.gpu;
  return foreground && isAvailable ? String(Skia.getNativeDevice()) : null;
}
