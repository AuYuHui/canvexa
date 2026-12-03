import type { CanvasEngine, TransformCommand } from '@canvexa/core';

export const B07_WRITES = 16;
export const B07_ORIGIN = 'benchmark-b07';
export const B07_PRODUCER_HOLD_MS = 160;

export function performB07Write(engine: CanvasEngine, step: number, sequence: number): number {
  if (step % 2 === 0) {
    const target = 'image-' + String(step / 2).padStart(2, '0');
    const command: TransformCommand = { originId: B07_ORIGIN, sequence: sequence + 1,
      guard: engine.captureTransform(target), delta: [3, 0] };
    const receipt = engine.commitTransform(command);
    if (receipt.status !== 'accepted' || engine.commitTransform(command) !== receipt) {
      throw new Error('B07 reliable command did not produce one accepted receipt');
    }
    return command.sequence;
  }
  const target = 'rect-0';
  const { transform } = engine.document.elements[target];
  const [a, b, c, d, x, y] = transform.matrix;
  engine.transaction('B07 offscreen move', (tx) => {
    tx.setTransform(target, { ...transform, matrix: [a, b, c, d, x, y + 1] });
  });
  return sequence;
}
