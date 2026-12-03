import { expect, test } from 'vitest';
import { CanvasEngine, CanvasExporter, TransformSessions, hitTest, isScenePointVisible, isJsonObject, projectCanvasSemantics } from '@canvexa/core';

const translate = (x, y) => ({ matrix: [1, 0, 0, 1, x, y] });
const outerWorld = (x, y) => [120 + x - 0.5 * y, 30 + 0.25 * x + y];

function makeNestedScene() {
  const engine = new CanvasEngine('containers');
  engine.transaction('Create nested containers', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0.25, -0.5, 1, 120, 30] },
      props: { width: 100, height: 90 } });
    tx.create({ id: 'box', type: 'box', parentId: 'frame', transform: translate(55, 40),
      props: { width: 70, height: 50, clipsChildren: true } });
    tx.create({ id: 'child', type: 'rect', parentId: 'box', transform: translate(15, -20),
      props: { width: 80, height: 100, fill: '#123456' } });
    tx.create({ id: 'open', type: 'box', transform: translate(300, 100), props: { width: 40, height: 40 } });
    tx.create({ id: 'overflow', type: 'rect', parentId: 'open', transform: translate(15, 0),
      props: { width: 60, height: 40, fill: '#654321' } });
  });
  return engine;
}

test('Frame and Box resolve nested affine clips without clipping unrelated siblings', () => {
  const engine = makeNestedScene();
  expect(engine.scene.elements.child.clipChain).toStrictEqual(['frame', 'box']);
  expect(hitTest(engine.scene, outerWorld(80, 50))).toBe('child');
  expect(hitTest(engine.scene, outerWorld(110, 50))).toBeNull();
  expect(hitTest(engine.scene, outerWorld(80, 35))).toBe('frame');
  expect(hitTest(engine.scene, [364, 120])).toBe('overflow');
  engine.transaction('Clip box overflow', (tx) => tx.setProps('open', { width: 40, height: 40, clipsChildren: true }));
  expect(hitTest(engine.scene, [364, 120])).toBeNull();
  engine.replaceDocument(engine.save());
  expect(hitTest(engine.scene, outerWorld(80, 50))).toBe('child');
  expect(hitTest(engine.scene, [364, 120])).toBeNull();
});

test('clip owners move with their subtree while a child-only preview respects its fixed clips', () => {
  const engine = makeNestedScene();
  const original = outerWorld(80, 50);
  const moved = [original[0] + 140, original[1] + 90];
  const sessions = new TransformSessions('frame-drag', engine.scene);
  const gesture = sessions.start(engine.captureTransform('frame'));
  sessions.update(gesture, [140, 90]);
  expect(hitTest(sessions.preview.effectiveScene, original)).toBeNull();
  expect(hitTest(sessions.preview.effectiveScene, moved)).toBe('child');
  expect(sessions.preview.effectiveScene.elements.frame.worldClipBounds[0]).toBe(engine.scene.elements.frame.worldClipBounds[0] + 140);
  sessions.end(gesture);
  expect(engine.commitTransform(sessions.nextCommand()).status).toBe('accepted');
  expect(hitTest(engine.scene, moved)).toBe('child');
  engine.undo();
  expect(hitTest(engine.scene, original)).toBe('child');

  const childDrag = new TransformSessions('child-drag', engine.scene);
  const childGesture = childDrag.start(engine.captureTransform('child'));
  const delta = [30, 7.5];
  childDrag.update(childGesture, delta);
  expect(hitTest(childDrag.preview.effectiveScene, [original[0] + delta[0], original[1] + delta[1]])).toBeNull();
  expect(childDrag.preview.effectiveScene.elements.frame.worldClipBounds).toBe(engine.scene.elements.frame.worldClipBounds);
});

test('clipping hides a port from presentation while preserving its authored connection', () => {
  const engine = new CanvasEngine('clipped-port');
  engine.register({ type: 'test-port', version: 1, defaults: {}, schema: isJsonObject,
    prepare: () => ({ bounds: [0, 0, 26, 18], draw: [], ports: [{ id: 'out', position: [26, 9], direction: 'output' }] }) });
  engine.transaction('Attach clipped port', (tx) => {
    tx.create({ id: 'frame', type: 'frame', props: { width: 72, height: 96 } });
    tx.create({ id: 'port', type: 'test-port', parentId: 'frame', transform: translate(60, 44) });
    tx.connect('wire', { elementId: 'port', portId: 'out' }, { point: [160, 53] });
  });
  const anchor = engine.scene.elements.wire.connection.anchors[0].position;
  expect(anchor).toStrictEqual([86, 53]);
  expect(isScenePointVisible(engine.scene, 'port', anchor)).toBe(false);
  expect(hitTest(engine.scene, [120, 53])).toBe('wire');
  expect(engine.getConnections('port')).toStrictEqual(['wire']);
  const guard = engine.captureTransform('port');
  engine.transaction('Allow overflow', (tx) => tx.setProps('frame', { width: 72, height: 96, clipsChildren: false }));
  expect(isScenePointVisible(engine.scene, 'port', anchor)).toBe(true);
  expect(engine.scene.elements.wire.connection.anchors[0].position).toStrictEqual(anchor);
  expect(engine.commitTransform({ originId: 'clip-change', sequence: 1, guard, delta: [4, 0] }).status).toBe('rejected');
});

test('custom clips receive the same world limit and failed projection is atomic', () => {
  const engine = new CanvasEngine('custom-clip');
  engine.register({ type: 'test-clip', version: 1, defaults: {}, schema: isJsonObject,
    prepare: () => ({ bounds: null, draw: [], clip: [40, 0, 32, 12] }) });
  const original = engine.scene;
  expect(() => engine.transaction('Out-of-domain clip', (tx) => tx.create({
    id: 'clip', type: 'test-clip', transform: translate(999_966, 0),
  }))).toThrow(/transformed point coordinate/);
  expect(engine.scene).toBe(original);
  expect(engine.canUndo).toBe(false);
});

const polygon = (from, ...vertices) => ({ from, closed: true, segments: vertices.map((to) => ({ kind: 'line', to })) });

test('nested vector clips preserve holes under affine transforms and invalidate stale geometry guards', () => {
  const engine = new CanvasEngine('vector-clip');
  const boundary = polygon([0, 0], [100, 0], [100, 100], [0, 100]);
  const hole = polygon([30, 25], [60, 25], [60, 55], [30, 55]);
  const container = { width: 100, height: 100, clipPath: { contours: [boundary, hole], fillRule: 'evenodd' } };
  engine.transaction('Create nested clip paths', (tx) => {
    tx.create({ id: 'frame', type: 'frame', transform: { matrix: [1, 0.25, -0.5, 1, 120, 30] }, props: container });
    tx.create({ id: 'box', type: 'box', parentId: 'frame', transform: translate(10, 10), props: {
      width: 100, height: 100, clipPath: { contours: [polygon([0, 0], [100, 0], [0, 100])] },
    } });
    tx.create({ id: 'child', type: 'rect', parentId: 'box', props: { width: 100, height: 100, fill: '#123456' } });
  });
  const visible = outerWorld(20, 40), inHole = outerWorld(42, 34), outsideTriangle = outerWorld(75, 70);
  expect(hitTest(engine.scene, visible)).toBe('child');
  expect(hitTest(engine.scene, inHole)).toBeNull();
  expect(isScenePointVisible(engine.scene, 'child', outsideTriangle)).toBe(false);
  const sessions = new TransformSessions('path-clip-drag', engine.scene);
  const drag = sessions.start(engine.captureTransform('frame'));
  sessions.update(drag, [40, 80]);
  const preview = sessions.preview.effectiveScene;
  expect(hitTest(preview, [visible[0] + 40, visible[1] + 80])).toBe('child');
  expect(hitTest(preview, [inHole[0] + 40, inHole[1] + 80])).toBeNull();

  const guard = engine.captureTransform('child');
  const clipBounds = engine.scene.elements.frame.worldClipBounds;
  engine.transaction('Change rule with same bounds', (tx) => tx.setProps('frame', {
    ...container, clipPath: { ...container.clipPath, fillRule: 'nonzero' },
  }));
  expect(engine.scene.elements.frame.worldClipBounds).toEqual(clipBounds);
  expect(hitTest(engine.scene, inHole)).toBe('child');
  expect(engine.commitTransform({ originId: 'rule-change', sequence: 1, guard, delta: [4, 0] })).toMatchObject({
    status: 'rejected', reason: 'TRANSFORM_CONFLICT',
  });
  const snapshot = engine.scene;
  expect(() => engine.transaction('Reject open clip contour', (tx) => tx.setProps('frame', {
    ...container, clipPath: { contours: [{ ...boundary, closed: false }] },
  }))).toThrow(/contours must be closed/);
  expect(engine.scene).toBe(snapshot);
});

test('collapse revokes descendant sessions and hides content from rendering, semantics, ports and export', () => {
  const engine = new CanvasEngine('collapse');
  engine.register({ type: 'test-port', version: 1, defaults: { label: '' }, schema: isJsonObject, textProperty: 'label',
    prepare: () => ({ bounds: [0, 0, 26, 18], draw: [{ kind: 'rect', rect: [0, 0, 26, 18], fill: '#ffffff' }],
      ports: [{ id: 'out', position: [26, 9], direction: 'output' }] }) });
  engine.transaction('Create collapsible hierarchy', (tx) => {
    tx.putAsset({ id: 'tile', contentId: 'tile', version: 1, uri: 'asset:tile' });
    tx.create({ id: 'frame', type: 'frame', props: { width: 90, height: 90, fill: '#112233' } });
    tx.create({ id: 'group', type: 'group', parentId: 'frame' });
    tx.create({ id: 'card', type: 'test-port', parentId: 'group', transform: translate(20, 20), props: { label: 'Editable' } });
    tx.create({ id: 'tile', type: 'image', parentId: 'frame', transform: translate(0, 45), props: { width: 18, height: 18, assetId: 'tile' } });
    tx.connect('wire', { elementId: 'card', portId: 'out' }, { point: [140, 29] });
    tx.connect('other-wire', { point: [100, 65] }, { point: [140, 65] });
  });
  const guard = engine.captureTransform('card');
  const edit = engine.beginTextEdit('card');
  const wireGeneration = engine.scene.elements.wire.elementGeneration;
  const exporter = new CanvasExporter({ id: 'capture', fonts: [], render: async () => ({ bytes: new Uint8Array() }) });
  const capture = () => exporter.capture(engine, { target: { region: [0, 0, 200, 100] }, format: 'png' });
  expect(capture().elementIds).toEqual(expect.arrayContaining(['card', 'wire', 'tile']));
  const wire = engine.document.elements.wire;
  const collapse = engine.transaction('Collapse frame', (tx) => tx.setCollapsed('frame', true));
  expect(collapse.revoked.map(({ id }) => id).sort()).toEqual(['card', 'group', 'tile', 'wire']);
  expect(engine.scene.elements.frame.collapsed).toBe(true);
  expect(engine.scene.elements.card).toMatchObject({ hiddenByCollapse: true, effectiveOpacity: 0, textEditable: false });
  expect(isScenePointVisible(engine.scene, 'card', [46, 29])).toBe(false);
  expect(hitTest(engine.scene, [22, 21])).toBe('frame');
  expect(hitTest(engine.scene, [120, 29])).toBeNull();
  expect(hitTest(engine.scene, [120, 65])).toBe('other-wire');
  expect(engine.getConnections('card', 'out')).toEqual(['wire']);
  expect(engine.document.elements.wire).toBe(wire);
  expect(edit.snapshot.state).toBe('suspended');
  expect(() => engine.beginTextEdit('card')).toThrow(/no editable text property/);
  expect(projectCanvasSemantics(engine.scene, engine.document.elements).map(({ elementId }) => elementId)).toEqual(['frame', 'other-wire']);
  expect(capture()).toMatchObject({ elementIds: ['frame', 'other-wire'], assets: [] });
  expect(engine.scene.imageAssetIds).toBeUndefined();
  const reconnect = { originId: 'collapse-reconnect', sequence: 1, base: engine.scene.stamp, side: 'source' };
  expect(engine.commitReconnect({ ...reconnect, connectorId: 'other-wire', elementGeneration: engine.scene.elements['other-wire'].elementGeneration,
    next: { elementId: 'card', portId: 'out' } })).toMatchObject({ status: 'rejected', reason: 'UNAVAILABLE_TARGET' });
  expect(engine.commitReconnect({ ...reconnect, sequence: 2, connectorId: 'wire', elementGeneration: engine.scene.elements.wire.elementGeneration,
    next: { point: [50, 30] } })).toMatchObject({ status: 'rejected', reason: 'UNAVAILABLE_TARGET' });

  engine.undo();
  expect(hitTest(engine.scene, [120, 29])).toBe('wire');
  expect(engine.scene.elements.wire.elementGeneration).toBeGreaterThan(wireGeneration);
  expect(engine.commitTransform({ originId: 'collapse-drag', sequence: 1, guard, delta: [16, 0] })).toMatchObject({
    status: 'rejected', reason: 'TRANSFORM_CONFLICT',
  });
  engine.redo();
  engine.replaceDocument(engine.save());
  expect(engine.document.elements.frame.collapsed).toBe(true);
  expect(engine.scene.elements.wire.hiddenByCollapse).toBe(true);
  engine.transaction('Expand frame', (tx) => tx.setCollapsed('frame', false));
  expect(engine.document.elements.frame.collapsed).toBeUndefined();
  expect(hitTest(engine.scene, [22, 21])).toBe('card');
  expect(hitTest(engine.scene, [120, 29])).toBe('wire');
});
