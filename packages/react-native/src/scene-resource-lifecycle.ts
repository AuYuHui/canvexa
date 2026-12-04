import { CanvasResourceLedger, type CanvasResourceHolder, type CanvasResourceKind, type CanvasResourceLease } from './resource-ledger.js';
import type { CanvasSceneSnapshotTransfer } from './scene-snapshot-transfer.js';
import type { PreparedPaintNode } from './sdk-scene-paint.js';
import type { SdkScene } from './sdk-scene-types.js';

interface DisposableHandle {
  dispose(): void;
}

function isDisposable(value: unknown): value is DisposableHandle {
  return typeof value === 'object' && value !== null && typeof (value as DisposableHandle).dispose === 'function';
}

export interface SceneResourceLifecycleOptions {
  /** Whether scene-owned SkPicture/SkPath handles are explicitly disposed when their final ledger lease ends. Default: true. */
  readonly disposeOnRelease?: boolean;
  /** Optional predicate identifying handles still retained by an external preparation cache. */
  readonly isProtected?: (handle: object) => boolean;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

type RetainedEntry = {
  readonly lease: CanvasResourceLease;
  readonly disposable?: DisposableHandle;
};

type PendingScene = {
  serial: number;
  generation: number;
  scene: RetainedEntry[];
  wire?: CanvasResourceLease;
};

/** Tracks application references to active and pending projections, transport wrappers, and deterministic handle disposal. */
export class SceneResourceLifecycle {
  readonly ledger: CanvasResourceLedger;
  readonly #disposeOnRelease: boolean;
  readonly #isProtected?: (handle: object) => boolean;
  readonly #activeHandles = new WeakSet<DisposableHandle>();
  readonly #retiredHandles = new Set<DisposableHandle>();
  #surfaceGeneration?: number;
  #gpuGeneration?: number;
  #active: RetainedEntry[] = [];
  #pending: PendingScene | null = null;

  constructor(ledger: CanvasResourceLedger = new CanvasResourceLedger(), options: SceneResourceLifecycleOptions = {}) {
    this.ledger = ledger;
    this.#disposeOnRelease = options.disposeOnRelease ?? true;
    this.#isProtected = options.isProtected;
    this.#surfaceGeneration = options.surfaceGeneration;
    this.#gpuGeneration = options.gpuGeneration;
  }

  setGenerations(generations: { readonly surfaceGeneration?: number; readonly gpuGeneration?: number }): void {
    const gpuChanged = this.#gpuGeneration !== undefined
      && generations.gpuGeneration !== undefined
      && generations.gpuGeneration !== this.#gpuGeneration;
    this.#surfaceGeneration = generations.surfaceGeneration;
    this.#gpuGeneration = generations.gpuGeneration;
    if (gpuChanged) this.flushRetired();
  }

  get retiredHandleCount(): number {
    return this.#retiredHandles.size;
  }

  #scope(documentGeneration: number) {
    return {
      documentGeneration,
      ...(this.#surfaceGeneration !== undefined ? { surfaceGeneration: this.#surfaceGeneration } : {}),
      ...(this.#gpuGeneration !== undefined ? { gpuGeneration: this.#gpuGeneration } : {}),
    };
  }

  #retainScene(scene: SdkScene, holder: CanvasResourceHolder): RetainedEntry[] {
    const scope = this.#scope(scene.stamp.documentGeneration);
    const links: RetainedEntry[] = [
      { lease: this.ledger.retain(scene, { ...scope, kind: 'prepared-scene', bucket: 'preparedScene', owner: 'rn', size: null }, holder) },
    ];
    const seen = new Set<object>();
    const retain = (handle: object | null | undefined, kind: CanvasResourceKind, ownedDisposable: boolean) => {
      if (!handle || seen.has(handle)) return;
      seen.add(handle);
      const disposable = ownedDisposable && this.#disposeOnRelease && isDisposable(handle) ? handle : undefined;
      const lease = this.ledger.retain(
        handle,
        { ...scope, kind, owner: 'rn', size: null },
        holder,
        disposable ? () => {
          // Defer disposal if handle was ever active on UI or is still held in an external preparation cache.
          if (this.#activeHandles.has(disposable) || this.#isProtected?.(disposable)) {
            this.#retiredHandles.add(disposable);
          } else {
            try { disposable.dispose(); } catch { /* ignore */ }
          }
        } : undefined,
      );
      links.push({ lease, disposable });
    };
    for (const node of scene.nodes) {
      const paintNode = node as PreparedPaintNode;
      retain(node.picture, 'picture', true);
      retain(node.clip?.path, 'path', true);
      retain(paintNode.containerLayer?.vectorMask?.path, 'path', true);
      retain(node.connection?.preparedPath, 'path', true);
      retain(node.connection?.labelPicture, 'picture', true);
      for (const variant of node.lod ?? []) retain(variant.picture, 'picture', true);
      for (const part of node.imageParts ?? []) {
        if (part.kind === 'picture') retain(part.picture, 'picture', true);
        else {
          // Bootstrap images are caller-owned and may be shared across scenes; track in ledger without auto-disposing.
          retain(part.bootstrap, 'image', false);
          retain(part.clip, 'path', true);
        }
      }
    }
    for (const program of scene.uiHitPrograms ?? []) retain(program, 'worklet-capture', false);
    for (const batch of scene.staticBatches ?? []) {
      if (batch) retain(batch.picture, 'picture', true);
    }
    return links;
  }

  /** Re-retain handles from `active` that remain live on UI across a delta update (e.g. untouched staticBatches). */
  publishDelta(serial: number, scene: SdkScene, activeBase: SdkScene | null): void {
    const documentGeneration = scene.stamp.documentGeneration;
    const scope = this.#scope(documentGeneration);
    const holder: CanvasResourceHolder = { runtime: 'rn', purpose: 'scene handoff', stage: 'pending', ...scope };
    const retained = this.#retainScene(scene, holder);
    if (activeBase?.staticBatches?.length) {
      const seen = new Set<object>();
      for (const batch of scene.staticBatches ?? []) if (batch) seen.add(batch.picture);
      for (const batch of activeBase.staticBatches) {
        if (!batch || seen.has(batch.picture)) continue;
        seen.add(batch.picture);
        const disposable = this.#disposeOnRelease && isDisposable(batch.picture) ? batch.picture : undefined;
        const lease = this.ledger.retain(
          batch.picture,
          { ...scope, kind: 'picture', owner: 'rn', size: null },
          holder,
          disposable ? () => { this.#retiredHandles.add(disposable); } : undefined,
        );
        retained.push({ lease, disposable });
      }
    }
    this.#releasePending('superseded delivery');
    this.#pending = { serial, generation: documentGeneration, scene: retained };
  }

  publish(serial: number, scene: SdkScene, packed?: CanvasSceneSnapshotTransfer): void {
    const documentGeneration = scene.stamp.documentGeneration;
    const scope = this.#scope(documentGeneration);
    const pending: PendingScene = {
      serial,
      generation: documentGeneration,
      scene: this.#retainScene(scene, { runtime: 'rn', purpose: 'scene handoff', stage: 'pending', ...scope }),
    };
    if (packed) {
      pending.wire = this.ledger.retain(
        packed,
        { ...scope, kind: 'serialized-payload', bucket: 'serializedScene', owner: 'rn',
          size: { source: 'estimated', bytes: packed.estimatedBytes } },
        { runtime: 'rn', purpose: 'scene transfer', stage: 'in-flight', ...scope },
      );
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
      const scope = this.#scope(pending.generation);
      for (const entry of pending.scene) {
        if (entry.disposable) this.#activeHandles.add(entry.disposable);
        entry.lease.move({ runtime: 'ui', purpose: 'acknowledged active projection', stage: 'active', ...scope });
      }
      this.#releaseEntries(this.#active, 'projection replaced');
      this.#active = pending.scene;
    } else {
      this.#releaseEntries(pending.scene, 'installation rejected');
    }
  }

  /** Explicitly disposes all retired scene-owned SkPicture/SkPath handles once in-flight recordings have drained. */
  flushRetired(protectedHandles?: ReadonlySet<object>): number {
    let disposed = 0;
    for (const handle of this.#retiredHandles) {
      if (protectedHandles?.has(handle) || this.#isProtected?.(handle)) continue;
      this.#retiredHandles.delete(handle);
      try {
        handle.dispose();
      } catch {
        // Ignore double-dispose or driver teardown errors.
      }
      disposed += 1;
    }
    return disposed;
  }

  close(): void {
    this.#releasePending('canvas closed');
    this.#releaseEntries(this.#active, 'canvas closed');
    this.#active = [];
    this.flushRetired();
  }

  #releaseEntries(entries: readonly RetainedEntry[], reason: string): void {
    for (const { lease } of entries) lease.release(reason);
  }

  #releasePending(reason: string): void {
    if (!this.#pending) return;
    this.#releaseEntries(this.#pending.scene, reason);
    this.#pending.wire?.release(reason);
    this.#pending = null;
  }
}
