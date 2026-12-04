import { expect, test } from 'vitest';
import { CanvasEngine, TransformSessions } from '../dist/index.js';

function seedMultiTargetEngine() {
  const engine = new CanvasEngine('multi-transform');
  engine.add('rect', { id: 'a', x: 10, y: 20, width: 40, height: 20, fill: '#ef4444' });
  engine.add('rect', { id: 'b', x: 110, y: 20, width: 40, height: 20, fill: '#3b82f6' });
  engine.add('group', { id: 'g', x: 100, y: 100 });
  engine.add('rect', { id: 'c', parentId: 'g', x: 20, y: 30, width: 30, height: 30, fill: '#10b981' });
  return engine;
}

test('single-element delta transform remains 100% backwards-compatible', () => {
  const engine = seedMultiTargetEngine();
  const sessions = new TransformSessions('ui-1', engine.scene);

  const s1 = sessions.start(engine.captureTransform('a'));
  sessions.update(s1, [25, -10]);
  expect(sessions.preview.elementId).toBe('a');
  expect(sessions.preview.worldOffset).toStrictEqual([25, -10]);
  expect(sessions.preview.effectiveScene.elements.a.worldMatrix).toStrictEqual([1, 0, 0, 1, 35, 10]);
  sessions.end(s1);

  const cmd = sessions.nextCommand();
  expect(cmd.delta).toStrictEqual([25, -10]);
  expect(cmd.guards).toBeUndefined();

  const receipt = engine.commitTransform(cmd);
  expect(receipt.status).toBe('accepted');
  expect(receipt.targets).toBeUndefined();
  expect(engine.scene.elements.a.worldMatrix).toStrictEqual([1, 0, 0, 1, 35, 10]);

  const settled = sessions.receivePublication(engine.getPublication());
  expect(settled?.commandId).toBe(receipt.commandId);
  expect(sessions.preview.pending).toBe(0);
});

test('multi-target affine operations (translate, scale, rotate, matrix) match between preview and commit', () => {
  const engine = seedMultiTargetEngine();
  const sessions = new TransformSessions('ui-multi', engine.scene);

  const runOp = (targets, operation) => {
    const guards = engine.captureTransforms(targets);
    const sid = sessions.start(guards);
    sessions.update(sid, operation);
    const previewA = sessions.preview.effectiveScene.elements.a.worldMatrix;
    const previewB = sessions.preview.effectiveScene.elements.b.worldMatrix;
    sessions.end(sid);

    const cmd = sessions.nextCommand();
    const receipt = engine.commitTransform(cmd);
    expect(receipt.status).toBe('accepted');
    expect(receipt.targets).toHaveLength(targets.length);

    for (let i = 0; i < 6; i += 1) {
      expect(engine.scene.elements.a.worldMatrix[i]).toBeCloseTo(previewA[i], 6);
      expect(engine.scene.elements.b.worldMatrix[i]).toBeCloseTo(previewB[i], 6);
    }
    const settled = sessions.receivePublication(engine.getPublication());
    expect(settled?.commandId).toBe(receipt.commandId);
    engine.acknowledgeTransform(receipt);
  };

  runOp(['a', 'b'], { kind: 'translate', delta: [15, 25] });
  runOp(['a', 'b'], { kind: 'scale', sx: 2, sy: 0.5, pivot: [80, 50] });
  runOp(['a', 'b'], { kind: 'rotate', radians: Math.PI / 2, pivot: [80, 50] });
  runOp(['a', 'b'], { kind: 'matrix', matrix: [1, 0.2, 0, 1, 5, -5], pivot: [80, 50] });
  expect(sessions.preview.pending).toBe(0);
});

test('intersecting target sets and ancestor-descendant chains merge cleanly and rebase guards on settle', () => {
  const engine = seedMultiTargetEngine();
  const sessions = new TransformSessions('ui-merge', engine.scene);

  // Start independent session on a, then independent session on b -> 2 chains.
  const sA = sessions.start(engine.captureTransform('a'));
  sessions.update(sA, [10, 0]);
  sessions.end(sA);

  const sB = sessions.start(engine.captureTransform('b'));
  sessions.update(sB, [0, 20]);
  sessions.end(sB);
  expect(sessions.preview.chainCount).toBe(2);

  // Dispatch both independent heads before they settle.
  const cmdA = sessions.nextCommand();
  const cmdB = sessions.nextCommand();
  expect(cmdA?.guard.chain[0].id).toBe('a');
  expect(cmdB?.guard.chain[0].id).toBe('b');

  // Start intersecting multi-target session [a, b] -> merges both chains into 1.
  const sAB = sessions.start(engine.captureTransforms(['a', 'b']));
  sessions.update(sAB, { kind: 'translate', delta: [5, 5] });
  sessions.end(sAB);
  expect(sessions.preview.chainCount).toBe(1);
  expect(sessions.preview.pending).toBe(3);

  // sAB waits until both earlier in-flight commands settle.
  expect(sessions.nextCommand()).toBeNull();

  // Settle cmdA and cmdB on engine.
  const recA = engine.commitTransform(cmdA);
  expect(recA.status).toBe('accepted');
  sessions.receivePublication(engine.getPublication());
  expect(sessions.nextCommand()).toBeNull(); // still waiting on cmdB

  const recB = engine.commitTransform(cmdB);
  expect(recB.status).toBe('rebased');
  sessions.receivePublication(engine.getPublication());

  // Now sAB is head of the merged chain with both guards rebased!
  const cmdAB = sessions.nextCommand();
  expect(cmdAB).not.toBeNull();
  expect(cmdAB.guards).toHaveLength(2);

  const recAB = engine.commitTransform(cmdAB);
  expect(recAB.status).toBe('accepted');
  sessions.receivePublication(engine.getPublication());
  expect(sessions.preview.pending).toBe(0);
  expect(engine.scene.elements.a.worldMatrix).toStrictEqual([1, 0, 0, 1, 25, 25]);
  expect(engine.scene.elements.b.worldMatrix).toStrictEqual([1, 0, 0, 1, 115, 45]);

  // Ancestor-descendant merging: move group g, then move child c before g settles.
  const sG = sessions.start(engine.captureTransform('g'));
  sessions.update(sG, [40, 0]);
  sessions.end(sG);

  const sC = sessions.start(engine.captureTransform('c'));
  sessions.update(sC, [0, 15]);
  sessions.end(sC);
  expect(sessions.preview.chainCount).toBe(1);
  expect(sessions.preview.pending).toBe(2);

  const cmdG = sessions.nextCommand();
  expect(sessions.nextCommand()).toBeNull();
  const recG = engine.commitTransform(cmdG);
  expect(recG.status).toBe('accepted');
  sessions.receivePublication(engine.getPublication());

  // Child c's guard was rebased with g's updated ancestry and commits cleanly!
  const cmdC = sessions.nextCommand();
  const recC = engine.commitTransform(cmdC);
  expect(recC.status).toBe('accepted');
  sessions.receivePublication(engine.getPublication());
  expect(engine.scene.elements.g.worldMatrix).toStrictEqual([1, 0, 0, 1, 140, 100]);
  expect(engine.scene.elements.c.worldMatrix).toStrictEqual([1, 0, 0, 1, 160, 145]);
});

test('TransformSessions enforces the 8-session cap and isolates chain rejections from independent chains', () => {
  const engine = seedMultiTargetEngine();
  const sessions = new TransformSessions('ui-cap', engine.scene);

  // Fill 8 pending sessions (7 on a, 1 on b).
  for (let i = 0; i < 7; i += 1) {
    const sid = sessions.start(engine.captureTransform('a'));
    sessions.update(sid, [1, 0]);
    sessions.end(sid);
  }
  const sB = sessions.start(engine.captureTransform('b'));
  sessions.update(sB, [0, 5]);
  sessions.end(sB);
  expect(sessions.preview.pending).toBe(8);

  // 9th session is rejected with ENGINE_BUSY.
  expect(() => sessions.start(engine.captureTransform('a'))).toThrow(/capacity is reserved/);

  // Reject head of chain a -> drops all 7 sessions in chain a while keeping independent chain b intact.
  const cmdA = sessions.nextCommand();
  const cmdB = sessions.nextCommand();
  expect(cmdA.guard.chain[0].id).toBe('a');
  expect(cmdB.guard.chain[0].id).toBe('b');

  // External conflicting edit on a causes cmdA rejection.
  engine.set('a', { x: 999 });
  const rejectedA = engine.commitTransform(cmdA);
  expect(rejectedA.status).toBe('rejected');
  expect(rejectedA.reason).toBe('TRANSFORM_CONFLICT');
  sessions.receiveReceipt(rejectedA);

  // Chain a cleared; independent chain b still pending and commits cleanly!
  expect(sessions.preview.pending).toBe(1);
  expect(sessions.preview.targetIds).toStrictEqual(['b']);
  const recB = engine.commitTransform(cmdB);
  expect(recB.status).toBe('rebased');
  sessions.receivePublication(engine.getPublication());
  expect(sessions.preview.pending).toBe(0);
  expect(engine.scene.elements.b.worldMatrix).toStrictEqual([1, 0, 0, 1, 110, 25]);
});
