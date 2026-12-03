import { CanvasEngine, type SceneStamp } from '@canvexa/core';
import type { SceneHandoffEnvelope } from '@canvexa/react-native/interaction';
import { expect, it, vi } from 'vitest';
import { createAuthorHandoff } from '../src/sdk-author-handoff';
import type { AuthorMessage, AuthorWireMessage } from '../src/sdk-interaction-state';
import type { SdkScene } from '../src/sdk-scene';

const stamp: SceneStamp = {
  documentId: 'recovery', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0,
};

function scene(revision: number): SdkScene {
  return { stamp: { ...stamp, documentRevision: revision, sceneRevision: revision },
    nodes: [], hasVisualRegions: false, reconnectPorts: [], viewIndex: { always: [], all: [], cells: {} } };
}

function publish(revision: number, testSnapshotRecovery = false): AuthorMessage {
  return { kind: 'replace', scene: scene(revision), retainEditor: false,
    pressure: { preparedAt: Date.now(), final: true, coverage: [], testSnapshotRecovery } };
}

it('bootstraps with a full candidate and only builds a delta after its matching acknowledgement', () => {
  const sent: SceneHandoffEnvelope<AuthorWireMessage>[] = [];
  const transport = createAuthorHandoff(null, new CanvasEngine('recovery'), (value) => sent.push(value), vi.fn(), vi.fn());
  try {
    transport.handoff.publishOrdered({ kind: 'replace', scene: scene(1), retainEditor: false });
    transport.handoff.publishLatest(() => publish(2));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ serial: 1, value: { kind: 'replace', snapshot: { stamp: scene(1).stamp } } });
    transport.consume({ serial: 1, stamp, appliedAt: Date.now(), applied: true }, 'direct');
    expect(sent[1]).toMatchObject({ serial: 2, value: { kind: 'delta', delta: { base: stamp, stamp: scene(2).stamp } } });
  } finally {
    transport.close();
  }
});

it('refreshes an expired matching delta once, then falls back to the coalesced snapshot', () => {
  const sent: SceneHandoffEnvelope<AuthorWireMessage>[] = [];
  const transport = createAuthorHandoff(scene(1), new CanvasEngine('recovery'), (value) => sent.push(value), vi.fn(), vi.fn());
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    transport.handoff.publishLatest(() => publish(2));
    transport.handoff.publishLatest(() => publish(3));
    expect(sent[0]).toMatchObject({ serial: 1, value: { kind: 'delta', attempt: 0, delta: { stamp: scene(2).stamp } } });
    transport.recover(1, 0, 'expired-delta', 10_001);
    expect(sent[1]).toMatchObject({ serial: 1, value: { kind: 'delta', attempt: 1, delta: { base: stamp, stamp: scene(3).stamp } } });
    transport.recover(1, 0, 'expired-delta', 10_002);
    expect(sent).toHaveLength(2);
    transport.recover(1, 1, 'expired-delta', 10_003);
    expect(sent[2]).toMatchObject({ serial: 1, value: { kind: 'replace', snapshot: { stamp: scene(3).stamp } } });
    transport.consume({ serial: 1, stamp: scene(3).stamp, appliedAt: Date.now(), applied: true }, 'direct');
    expect(transport.handoff.stats.awaitingUI).toBe(0);
  } finally {
    transport.handoff.stopRecovery();
    info.mockRestore();
    warn.mockRestore();
  }
});

it.each([
  { reason: 'missed-baseline', exerciseSnapshot: false },
  { reason: 'expired-delta', exerciseSnapshot: true },
] as const)('uses a full snapshot for $reason when the baseline or probe requires it', ({ reason, exerciseSnapshot }) => {
  const sent: SceneHandoffEnvelope<AuthorWireMessage>[] = [];
  const transport = createAuthorHandoff(scene(1), new CanvasEngine('recovery'), (value) => sent.push(value), vi.fn(), vi.fn());
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    transport.handoff.publishLatest(() => publish(2, exerciseSnapshot));
    transport.recover(1, 0, reason, 10_001);
    expect(sent[1]).toMatchObject({ serial: 1, value: { kind: 'replace', snapshot: { stamp: scene(2).stamp } } });
  } finally {
    transport.handoff.stopRecovery();
    info.mockRestore();
    warn.mockRestore();
  }
});
