import { CanvasResourceLedger, type CanvasResourceHolder, type CanvasResourceKind, type CanvasResourceLease } from './resource-ledger.js';
import type { CanvasSceneSnapshotTransfer } from './scene-snapshot-transfer.js';
import type { SdkScene } from './sdk-scene-types.js';

function retainScene(ledger: CanvasResourceLedger, scene: SdkScene, holder: CanvasResourceHolder) {
  const scope = { documentGeneration: scene.stamp.documentGeneration };
  const links: CanvasResourceLease[] = [ledger.retain(scene, { ...scope, kind: 'prepared-scene', owner: 'rn', size: null }, holder)];
  const seen = new Set<object>();
  function retain(handle: object | null | undefined, kind: CanvasResourceKind) {
    if (!handle || seen.has(handle)) return;
    seen.add(handle);
    links.push(ledger.retain(handle, { ...scope, kind, owner: 'rn', size: null }, holder));
  }
  for (const node of scene.nodes) {
    retain(node.picture, 'picture');
    retain(node.clip?.path, 'path');
    retain(node.connection?.preparedPath, 'path');
    retain(node.connection?.labelPicture, 'picture');
    for (const variant of node.lod ?? []) retain(variant.picture, 'picture');
    for (const part of node.imageParts ?? []) {
      if (part.kind === 'picture') retain(part.picture, 'picture');
      else {
        retain(part.bootstrap, 'image');
        retain(part.clip, 'path');
      }
    }
  }
  for (const program of scene.uiHitPrograms ?? []) retain(program, 'worklet-capture');
  return links;
}

function release(leases: readonly CanvasResourceLease[], reason: string) {
  for (const lease of leases) lease.release(reason);
}

type PendingScene = { serial: number; generation: number; scene: CanvasResourceLease[]; wire?: CanvasResourceLease };

/** Tracks application references to active and pending projections and the transport wrapper. */
export class SceneResourceLifecycle {
  readonly ledger = new CanvasResourceLedger();
  #active: CanvasResourceLease[] = [];
  #pending: PendingScene | null = null;

  publish(serial: number, scene: SdkScene, packed?: CanvasSceneSnapshotTransfer): void {
    const documentGeneration = scene.stamp.documentGeneration;
    const pending: PendingScene = { serial, generation: documentGeneration,
      scene: retainScene(this.ledger, scene, { runtime: 'rn', purpose: 'scene handoff', stage: 'pending', documentGeneration }) };
    if (packed) {
      pending.wire = this.ledger.retain(packed, { documentGeneration, kind: 'serialized-payload', owner: 'rn',
        size: { source: 'estimated', bytes: packed.estimatedBytes } },
      { runtime: 'rn', purpose: 'scene transfer', stage: 'in-flight', documentGeneration });
    }
    this.#releasePending('superseded delivery');
    this.#pending = pending;
  }

  complete(serial: number, activated: boolean): void {
    const pending = this.#pending;
    if (!pending || pending.serial !== serial) return;
    this.#pending = null;
    pending.wire?.release('installation reply');
    if (activated) {
      for (const lease of pending.scene) lease.move({ runtime: 'ui', purpose: 'acknowledged active projection',
        stage: 'active', documentGeneration: pending.generation });
      release(this.#active, 'projection replaced');
      this.#active = pending.scene;
    } else {
      release(pending.scene, 'installation rejected');
    }
  }

  close(): void {
    this.#releasePending('canvas closed');
    release(this.#active, 'canvas closed');
    this.#active = [];
  }

  #releasePending(reason: string): void {
    if (!this.#pending) return;
    release(this.#pending.scene, reason);
    this.#pending.wire?.release(reason);
    this.#pending = null;
  }
}
