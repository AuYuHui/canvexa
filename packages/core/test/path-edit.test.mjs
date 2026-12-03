import { expect, test } from 'vitest';
import { CanvasEngine, commitCanvasPathControl, getEditableCanvasPath, pathControlHandles, solvePathControl } from '../dist/index.js';

function fixture() {
  const engine = new CanvasEngine('path-edit');
  engine.transaction('Seed path', (tx) => {
    tx.create({ id: 'parent', type: 'frame', transform: { matrix: [1, 0, 0, 1, 20, 15] }, props: { width: 130, height: 130 } });
    tx.create({ id: 'path', type: 'path', parentId: 'parent', transform: { matrix: [1, .3, -.2, 1, 28, 44] },
      props: { contours: [{ from: [0, 0], segments: [{ kind: 'quad', control: [35, -24], to: [55, 12] },
        { kind: 'cubic', control1: [60, 45], control2: [145, 25], to: [70, 53] }] }],
      stroke: { color: '#bd5f4a', width: 3, dash: [10, 12, 8] }, opacity: .8 } });
  });
  return engine;
}

function command(engine, address, world) {
  return { id: 'path', elementGeneration: engine.scene.elements.path.elementGeneration, base: engine.scene.stamp, address, world };
}

test('transformed vertices and Bézier controls share the exact dashed preview and one author transaction', () => {
  const engine = fixture();
  const shape = getEditableCanvasPath(engine, 'path');
  const { worldMatrix } = engine.scene.elements.path;
  const addresses = pathControlHandles(shape, worldMatrix).map(({ address }) => address.part);
  expect(addresses).toEqual(['from', 'control', 'to', 'control1', 'control2', 'to']);
  const address = { contour: 0, segment: 0, part: 'control' };
  const before = pathControlHandles(shape, worldMatrix)[1].world;
  expect(commitCanvasPathControl(engine, command(engine, address, before))).toBeNull();
  const world = [before[0] + 14, before[1] - 12];
  const preview = solvePathControl(shape, worldMatrix, address, world);
  const revision = engine.document.documentRevision;
  const originalProps = engine.document.elements.path.props;
  expect(commitCanvasPathControl(engine, command(engine, address, world))).toBeTruthy();
  expect(engine.document.documentRevision).toBe(revision + 1);
  expect(engine.scene.elements.path.worldMatrix).toEqual(worldMatrix);
  expect(engine.scene.elements.path.draw[0]).toEqual(preview.shape);
  expect(engine.document.elements.path.props).toMatchObject({ stroke: originalProps.stroke, opacity: .8 });
  engine.undo();
  expect(engine.scene.elements.path.draw[0]).toEqual(shape);
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(engine.scene.elements.path.draw[0]).toEqual(preview.shape);
});

test('rejects clipped, stale, locked and out-of-domain controls without a new revision', () => {
  const engine = fixture();
  const visible = { contour: 0, segment: 0, part: 'control' };
  const clipped = { contour: 0, segment: 1, part: 'control2' };
  expect(() => commitCanvasPathControl(engine, command(engine, clipped, [85, 60])))
    .toThrow(expect.objectContaining({ code: 'PATH_EDIT_UNAVAILABLE' }));
  expect(() => commitCanvasPathControl(engine, command(engine, visible, [1_000_001, 55])))
    .toThrow(expect.objectContaining({ code: 'INVALID_PATH_EDIT' }));
  const stale = command(engine, visible, [85, 60]);
  engine.transaction('Lock path', (tx) => tx.setLocked(['path'], true));
  expect(() => commitCanvasPathControl(engine, stale)).toThrow(expect.objectContaining({ code: 'PATH_EDIT_CONFLICT' }));
  expect(getEditableCanvasPath(engine, 'path')).toBeNull();
  expect(engine.document.documentRevision).toBe(2);
});
