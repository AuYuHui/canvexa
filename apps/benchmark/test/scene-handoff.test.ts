import { CanvasEngine } from '@canvexa/core';
import { SceneHandoff, type SceneHandoffEnvelope } from '@canvexa/react-native/interaction';
import { expect, test, vi } from 'vitest';
import { B07_ORIGIN, B07_WRITES, performB07Write } from '../src/probes/b07';

test('discards a failed preparation and allows a later candidate to install', () => {
  const send = vi.fn();
  const preparationFailed = vi.fn();
  const handoff = new SceneHandoff<number>(send, undefined, {
    acknowledgeMs: 70, recoveryMs: 150, query: vi.fn(), retry: vi.fn(), stalled: vi.fn(), preparationFailed,
  });
  const rejected = new Error('invalid prepared scene');
  handoff.publishOrdered(1);
  handoff.publishLatest(() => { throw rejected; });
  handoff.consume(1);
  expect(preparationFailed).toHaveBeenCalledExactlyOnceWith(rejected);
  expect(handoff.stats).toMatchObject({ awaitingUI: 0, deferredRefresh: 0 });
  handoff.publishLatest(() => 3);
  expect(send).toHaveBeenLastCalledWith({ serial: 2, value: 3 });
  handoff.close();
});

test('prepares only the newest deferred snapshot while an older copy awaits consumption', () => {
  const sent: SceneHandoffEnvelope<number>[] = [];
  const handoff = new SceneHandoff<number>((envelope) => { sent.push(envelope); });
  const prepare = vi.fn((revision: number) => revision);
  for (let i = 1; i <= 100; i += 1) handoff.publishLatest(() => prepare(i));
  expect(prepare.mock.calls).toEqual([[1]]);
  expect(handoff.stats).toEqual({ sent: 1, coalesced: 98, awaitingUI: 1, ordered: 0, deferredRefresh: 1 });
  expect(handoff.consume(2)).toBe(false);
  expect(handoff.consume(1)).toBe(true);
  expect(handoff.consume(1)).toBe(false);
  expect(sent).toEqual([{ serial: 1, value: 1 }, { serial: 2, value: 100 }]);
  expect(prepare.mock.calls).toEqual([[1], [100]]);
  expect(handoff.consume(2)).toBe(true);
  expect(handoff.stats.awaitingUI).toBe(0);
});

test('a full ordered update supersedes an older refresh and keeps its receipt ahead of newer refreshes', () => {
  const delivered: string[] = [];
  const handoff = new SceneHandoff<string>(({ value }) => { delivered.push(value); });
  handoff.publishOrdered('start');
  const skipped = vi.fn(() => 'skipped');
  handoff.publishLatest(skipped);
  expect(handoff.publishOrdered('apply receipt')).toBe(true);
  expect(handoff.publishOrdered('excess')).toBe(false);
  handoff.publishLatest(() => 'newest snapshot');
  handoff.consume(1);
  handoff.consume(2);
  handoff.consume(3);
  expect(skipped).not.toHaveBeenCalled();
  expect(delivered).toEqual(['start', 'apply receipt', 'newest snapshot']);
});

test('tracks queue and consumption age across coalescing and acknowledgement', () => {
  let now = 0;
  const handoff = new SceneHandoff<number>(() => {}, () => now);
  handoff.publishOrdered(1);
  now = 15;
  handoff.publishLatest(() => 2);
  now = 95;
  handoff.publishLatest(() => 3);
  now = 100;
  expect(handoff.timing).toEqual({ inFlightMs: 100, orderedWaitMs: 0, refreshWaitMs: 5,
    maxQueueWaitMs: 80, maxConsumptionMs: 100 });
  handoff.consume(1);
  now = 220;
  expect(handoff.consume(2)).toBe(true);
  expect(handoff.timing).toEqual({ inFlightMs: 0, orderedWaitMs: 0, refreshWaitMs: 0,
    maxQueueWaitMs: 80, maxConsumptionMs: 120 });
});

test('recovery takes the latest projection without sending it twice and preserves ordered barriers', () => {
  const sent: number[] = [];
  const handoff = new SceneHandoff<number>(({ value }) => { sent.push(value); });
  handoff.publishLatest(() => 1);
  handoff.publishLatest(() => 2);
  handoff.publishLatest(() => 3);
  const replace = vi.fn();
  expect(handoff.replaceWithLatest(2, replace)).toBe(false);
  expect(() => handoff.replaceWithLatest(1, () => { throw new Error('recovery failed'); })).toThrow('recovery failed');
  expect(handoff.stats.deferredRefresh).toBe(1);
  expect(handoff.replaceWithLatest(1, replace)).toBe(true);
  expect(replace).toHaveBeenCalledExactlyOnceWith(3);
  expect(handoff.consume(1)).toBe(true);
  expect(sent).toEqual([1]);
  handoff.publishOrdered(4);
  handoff.publishOrdered(5);
  handoff.publishLatest(() => 6);
  expect(handoff.replaceWithLatest(2, replace)).toBe(false);
  handoff.consume(2);
  handoff.consume(3);
  handoff.consume(4);
  expect(sent).toEqual([1, 4, 5, 6]);
});

test('queries a missing acknowledgement after deliberate suspension and avoids retransmitting a confirmed scene', () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn();
    const query = vi.fn();
    const retry = vi.fn();
    const stalled = vi.fn();
    const handoff = new SceneHandoff<number>(send, undefined, { acknowledgeMs: 70, recoveryMs: 150, query, retry, stalled });
    handoff.setRecoveryPaused(true);
    handoff.publishOrdered(1);
    handoff.publishLatest(() => 2);
    vi.advanceTimersByTime(1500);
    expect(query).not.toHaveBeenCalled();
    handoff.setRecoveryPaused(false);
    vi.advanceTimersByTime(70);
    expect(query).toHaveBeenCalledExactlyOnceWith(1);
    expect(handoff.consume(0)).toBe(false);
    expect(handoff.consume(1)).toBe(true);
    expect(send.mock.calls.map(([packet]) => packet)).toEqual([{ serial: 1, value: 1 }, { serial: 2, value: 2 }]);
    expect(handoff.consume(2)).toBe(true);
    vi.advanceTimersByTime(220);
    expect(retry).not.toHaveBeenCalled();
    expect(stalled).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test('retains a failed delivery for one same-serial retry and preserves the ordered candidate while stalled', () => {
  vi.useFakeTimers();
  try {
    const error = new Error('Unavailable transport');
    const send = vi.fn().mockImplementationOnce(() => { throw error; });
    const query = vi.fn();
    const retry = vi.fn();
    const stalled = vi.fn();
    const failed = vi.fn();
    const handoff = new SceneHandoff<number>(send, undefined, { acknowledgeMs: 20, recoveryMs: 30, query, retry, stalled, failed });
    expect(handoff.publishOrdered(1)).toBe(true);
    expect(failed).toHaveBeenCalledExactlyOnceWith(1, 'send', error);
    expect(handoff.publishOrdered(2)).toBe(true);
    expect(handoff.publishOrdered(3)).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(query).toHaveBeenCalledExactlyOnceWith(1);
    expect(retry).toHaveBeenCalledExactlyOnceWith({ serial: 1, value: 1 });
    expect(stalled).toHaveBeenCalledExactlyOnceWith(1);
    expect(handoff.stalled).toBe(true);
    expect(handoff.stats).toMatchObject({ sent: 1, awaitingUI: 1, ordered: 1 });
    expect(handoff.consume(1)).toBe(true);
    expect(handoff.stalled).toBe(false);
    expect(send).toHaveBeenLastCalledWith({ serial: 2, value: 2 });
    handoff.stopRecovery();
    vi.advanceTimersByTime(250);
    expect(query).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test('recovers the replacement snapshot if its own acknowledgement goes missing', () => {
  vi.useFakeTimers();
  try {
    const retry = vi.fn();
    const handoff = new SceneHandoff<number>(vi.fn(), undefined, {
      acknowledgeMs: 20, recoveryMs: 30, query: vi.fn(), retry, stalled: vi.fn(),
    });
    handoff.publishLatest(() => 18);
    handoff.publishLatest(() => 33);
    expect(handoff.replaceWithLatest(1, vi.fn())).toBe(true);
    vi.advanceTimersByTime(50);
    expect(retry).toHaveBeenCalledExactlyOnceWith({ serial: 1, value: 33 });
    expect(handoff.consume(1)).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test('a paused B07 consumer receives full coverage without merging committed history', () => {
  const engine = new CanvasEngine('b07-recovery');
  engine.transaction('Fixture', (tx) => {
    for (let i = 0; i < B07_WRITES / 2; i += 1) tx.create({ id: 'image-0' + i, type: 'rect' });
    tx.create({ id: 'rect-0', type: 'rect' });
  });
  engine.replaceDocument(engine.save());
  type Publication = ReturnType<CanvasEngine['getPublication']>;
  const sent: SceneHandoffEnvelope<Publication>[] = [];
  const handoff = new SceneHandoff<Publication>((envelope) => { sent.push(envelope); });
  let sequence = 0;
  for (let step = 0; step < B07_WRITES; step += 1) {
    sequence = performB07Write(engine, step, sequence);
    handoff.publishLatest(() => engine.getPublication());
  }
  expect(sent).toHaveLength(1);
  expect(handoff.stats.coalesced).toBe(B07_WRITES - 2);
  expect(sent[0].value.coverage.map(({ receipt }) => receipt.sequence)).toEqual([1]);
  expect(engine.acknowledgeTransform(sent[0].value.coverage[0].receipt)).toBe(true);
  handoff.consume(1);
  expect(sent[1].value.scene.stamp.documentRevision).toBe(1 + B07_WRITES);
  expect(sent[1].value.coverage.map(({ receipt, disposition }) => [receipt.sequence, disposition])).toEqual(
    [2, 3, 4, 5, 6, 7, 8].map((sequence) => [sequence, 'incorporated']));
  for (const { receipt } of sent[1].value.coverage) expect(engine.acknowledgeTransform(receipt)).toBe(true);
  handoff.consume(2);
  expect(engine.getPublication().coverage.some(({ receipt }) => receipt.originId === B07_ORIGIN)).toBe(false);
  expect(engine.document.elements['rect-0'].transform.matrix[5]).toBe(8);
  expect(engine.document.elements['image-07'].transform.matrix[4]).toBe(3);
  engine.undo();
  expect(engine.document.elements['rect-0'].transform.matrix[5]).toBe(7);
  engine.undo();
  expect(engine.document.elements['image-07'].transform.matrix[4]).toBe(0);
});

test('closing a transport retires the active and deferred publications with their timers', () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn();
    const deferred = vi.fn(() => 2);
    const query = vi.fn();
    const handoff = new SceneHandoff(send, undefined, {
      acknowledgeMs: 10, recoveryMs: 10, query, retry: vi.fn(), stalled: vi.fn(),
    });
    handoff.publishLatest(() => 1);
    handoff.publishLatest(deferred);
    handoff.close();
    vi.runAllTimers();
    expect(handoff.stats).toMatchObject({ awaitingUI: 0, ordered: 0, deferredRefresh: 0 });
    expect(handoff.consume(1)).toBe(false);
    expect(handoff.publishOrdered(3)).toBe(false);
    handoff.publishLatest(deferred);
    expect(send).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
    expect(deferred).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
