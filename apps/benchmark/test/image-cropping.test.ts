import {
  commitCanvasImageCrop, getEditableCanvasImageCrop, imageCropGripWorld, imageCropRect, solveImageCrop,
  type CanvasImageCrop, type ImageCropCommand, type Matrix2D,
} from '@canvexa/core';
import { expect, test } from 'vitest';

import { createImageCropEngine } from '../src/fixtures/image-crop';

const identity: Matrix2D = [1, 0, 0, 1, 0, 0];
const target: CanvasImageCrop = { kind: 'image', rect: [0, 0, 200, 100], crop: [0.125, 0.25, 0.5, 0.5] };

test('crop gestures preserve the opposite edge and clamp resizing and movement in normalized source space', () => {
  const affine: Matrix2D = [1, 0.5, 0, 1, 20, 40];
  const window = imageCropRect(target.rect, target.crop);
  const start = imageCropGripWorld(window, affine, [-1, -1]);
  expect(solveImageCrop(target, affine, { grip: [-1, -1], start }, [start[0] + 25, start[1] + 25])?.crop)
    .toStrictEqual([0.25, 0.375, 0.375, 0.375]);
  expect(solveImageCrop(target, identity, { grip: [1, 0], start: [125, 50] }, [-1000, 25])?.crop)
    .toStrictEqual([0.125, 0.25, 0.02, 0.5]);
  expect(solveImageCrop(target, identity, { grip: [0, 0], start: [75, 50] }, [500, -500])?.crop)
    .toStrictEqual([0.5, 0, 0.5, 0.5]);
  expect(solveImageCrop(target, affine, { grip: [-1, -1], start }, start)?.offset).toBe(0);
  expect(solveImageCrop(target, identity, { grip: [0, 0], start: [0, 0] }, [Infinity, 0])).toBeNull();
});

test('cropping either draw type changes only the existing crop property and survives history and reload', () => {
  const engine = createImageCropEngine();
  const initial = engine.document;
  for (const id of ['source', 'filled']) {
    const { worldMatrix, elementGeneration } = engine.scene.elements[id];
    const descriptor = getEditableCanvasImageCrop(engine, id);
    if (!descriptor) throw Error(id + ' has no crop');
    const window = imageCropRect(descriptor.rect, descriptor.crop);
    const grip = id === 'source' ? [-1, -1] as const : [1, 1] as const;
    const start = imageCropGripWorld(window, worldMatrix, grip);
    const command: ImageCropCommand = {
      id, elementGeneration, base: engine.scene.stamp, gesture: { grip, start },
      world: id === 'source' ? [start[0] + 20, start[1] + 16] : [start[0] - 30, start[1] - 18],
    };
    expect(commitCanvasImageCrop(engine, { ...command, world: start })).toBeNull();
    const preview = solveImageCrop(descriptor, worldMatrix, command.gesture, command.world);
    expect(commitCanvasImageCrop(engine, command)).toBeTruthy();
    expect(engine.scene.elements[id].worldMatrix).toStrictEqual(worldMatrix);
    expect(getEditableCanvasImageCrop(engine, id)?.crop).toStrictEqual(preview?.crop);
    expect(() => commitCanvasImageCrop(engine, command)).toThrow(/changed during cropping/);
  }
  const end = engine.document;
  expect(end.elements.source.props).toMatchObject({ assetId: 'photo', fit: 'contain', width: 220, height: 148 });
  expect(end.elements.filled.props).toMatchObject({ imageFill: { assetId: 'photo', fit: 'cover', placeholder: '#557184' } });
  engine.undo();
  engine.undo();
  expect(engine.document.elements).toStrictEqual(initial.elements);
  engine.redo();
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(engine.document.elements).toStrictEqual(end.elements);
});

test('an ancestor clip protects a hidden crop handle', () => {
  const engine = createImageCropEngine();
  const { source } = engine.scene.elements;
  engine.transaction('Expose full source crop', (tx) => tx.setProps('source', {
    assetId: 'photo', width: 220, height: 148, crop: [0, 0, 1, 1],
  }));
  const base = engine.scene.stamp;
  const start = imageCropGripWorld([0, 0, 220, 148], source.worldMatrix, [1, 1]);
  expect(() => commitCanvasImageCrop(engine, { id: 'source', elementGeneration: source.elementGeneration,
    base, gesture: { grip: [1, 1], start }, world: [start[0] - 20, start[1] - 20] })).toThrow(/clipped/);
  expect(engine.scene.stamp).toBe(base);
});
