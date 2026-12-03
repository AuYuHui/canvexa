import { type CanvasEngine } from '@canvexa/core';
import { B07_ORIGIN } from './probes/b07';
import {
  measureCanvasScenePayload, prepareCanvasSceneDelta, sameCanvasSceneStamp, SceneHandoff,
  type CanvasSceneDelta, type SceneHandoffEnvelope,
} from '@canvexa/react-native/interaction';
import { type SdkScene } from './sdk-scene';
import { type AcknowledgementRoute, type AuthorMessage, type AuthorWireMessage, type SceneAcknowledgement, type SnapshotRecoveryReason } from './sdk-interaction-state';

function wirePublication(envelope: SceneHandoffEnvelope<AuthorMessage>, delta: CanvasSceneDelta | null,
  attempt: 0 | 1): SceneHandoffEnvelope<AuthorWireMessage> {
  const { serial, value } = envelope;
  if (!delta || value.kind !== 'replace') return envelope;
  return { serial, value: { kind: 'delta', delta, retainEditor: value.retainEditor,
    select: value.select, pressure: value.pressure, enqueuedAt: Date.now(), attempt } };
}

export function createAuthorHandoff(initial: SdkScene | null, engine: CanvasEngine, send: (envelope: SceneHandoffEnvelope<AuthorWireMessage>) => void,
  query: (serial: number) => void, setStalled: (stalled: boolean) => void) {
  let authorBase: SdkScene | null = initial;
  let pending: { envelope: SceneHandoffEnvelope<AuthorMessage>; deltaAttempt: 0 | 1 | null } | null = null;
  const handoff = new SceneHandoff<AuthorMessage>((update) => {
    const { value } = update;
    pending = { envelope: update, deltaAttempt: null };
    const diffStarted = performance.now();
    const delta = value.kind === 'replace' && authorBase ? prepareCanvasSceneDelta(authorBase, value.scene) : null;
    const diffMs = performance.now() - diffStarted;
    pending.deltaAttempt = delta ? 0 : null;
    const started = performance.now();
    send(wirePublication(update, delta, 0));
    if (value.kind === 'replace' && value.pressure) {
      const enqueueMs = performance.now() - started;
      console.info('[Canvexa B07 transport]', JSON.stringify({ event: 'enqueued', serial: update.serial,
        documentRevision: value.scene.stamp.documentRevision, enqueueMs, diffMs,
        mode: delta ? 'delta' : 'snapshot', changedNodes: delta?.nodes.length, changedCells: delta?.cells.length,
        payload: measureCanvasScenePayload(delta ?? value.scene), timing: handoff.timing }));
    }
  }, undefined, {
    acknowledgeMs: 700,
    recoveryMs: 1_500,
    query(serial) {
      console.info('[Canvexa scene]', JSON.stringify({ event: 'ack-query', serial }));
      query(serial);
    },
    retry(envelope) {
      const flight = pending;
      if (!flight || flight.envelope.serial !== envelope.serial) return;
      send(envelope);
      flight.deltaAttempt = null;
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'publication-redelivery', serial: envelope.serial }));
    },
    stalled(serial) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'ack-stalled', serial, timing: handoff.timing }));
      setStalled(true);
    },
    failed(serial, attempt, error) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'transport-failure', serial, attempt, error: String(error) }));
    },
    preparationFailed(error) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'preparation-failure', error: String(error) }));
      setStalled(true);
    },
  });

  const consume = ({ serial, stamp, appliedAt, applied }: SceneAcknowledgement, via: AcknowledgementRoute) => {
    if (pending?.envelope.serial !== serial) return;
    const { value } = pending.envelope;
    if (applied && 'scene' in value && !sameCanvasSceneStamp(value.scene.stamp, stamp)) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'ack-mismatch', serial, via, applied: stamp, expected: value.scene.stamp }));
      return;
    }
    authorBase = applied && 'scene' in value ? value.scene : null;
    if (applied) {
      if (value.kind === 'drag') engine.acknowledgeTransform(value.delivery.receipt);
      if (value.kind === 'reconnect') engine.acknowledgeReconnect(value.receipt);
      if (value.kind === 'replace' && value.inspectorReceipt) engine.acknowledgeExtensionCommand(value.inspectorReceipt);
      if (value.kind === 'replace' && value.pressure) {
        const acknowledged = value.pressure.coverage.filter((receipt) => engine.acknowledgeTransform(receipt));
        console.info('[Canvexa B07 projection]', JSON.stringify({ event: 'ui-applied', documentRevision: stamp.documentRevision,
          sceneRevision: stamp.sceneRevision, sequences: acknowledged.map(({ sequence }) => sequence), final: value.pressure.final,
          prepareToApplyMs: appliedAt - value.pressure.preparedAt,
          stillPending: engine.getPublication().coverage.filter(({ receipt }) => receipt.originId === B07_ORIGIN).length,
          handoff: handoff.stats, timing: handoff.timing, via }));
      }
    }
    if (via !== 'direct') {
      console.info('[Canvexa scene]', JSON.stringify({ event: 'ack-recovered', serial, documentRevision: stamp.documentRevision,
        sceneRevision: stamp.sceneRevision, applied, via }));
    }
    if (handoff.stalled) setStalled(false);
    pending = null;
    handoff.consume(serial);
  };

  const recover = (serial: number, attempt: 0 | 1, reason: SnapshotRecoveryReason, deltaAgeMs: number) => {
    const flight = pending;
    if (flight?.envelope.serial !== serial || flight.deltaAttempt !== attempt) return;
    const previous = flight.envelope.value;
    const eligible = attempt === 0 && reason === 'expired-delta' && authorBase !== null;
    const resend = (value: AuthorMessage) => {
      const envelope = { serial, value };
      const delta = eligible && authorBase && value.kind === 'replace' && !value.pressure?.testSnapshotRecovery
        ? prepareCanvasSceneDelta(authorBase, value.scene) : null;
      send(wirePublication(envelope, delta, 1));
      pending = { envelope, deltaAttempt: delta ? 1 : null };
      console.warn('[Canvexa scene]', JSON.stringify({ event: delta ? 'delta-recovery' : 'snapshot-recovery', serial, reason, deltaAgeMs,
        ...(value.kind === 'replace' && value.pressure ? { documentRevision: value.scene.stamp.documentRevision,
          supersededRevision: previous.kind === 'replace' ? previous.scene.stamp.documentRevision : undefined,
          payload: measureCanvasScenePayload(delta ?? value.scene), timing: handoff.timing } : {}) }));
    };
    try {
      // Coalesce the latest scene and its unapplied receipts before reusing the active baseline.
      if (previous.kind !== 'replace' || !previous.pressure || !handoff.replaceWithLatest(serial, resend)) resend(previous);
    } catch (error) {
      console.warn('[Canvexa scene]', JSON.stringify({ event: 'transport-failure', serial, attempt: 'scene-recovery', error: String(error) }));
    }
  };

  const close = () => {
    handoff.close();
    pending = null;
    authorBase = null;
  };
  return { handoff, consume, recover, close };
}
