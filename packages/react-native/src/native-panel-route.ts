import { CanvasError, matchesNativeInput, type CanvasEngine, type ExtensionCommandReceipt,
  type JsonObject, type JsonValue, type NativeInputAdapterManifest } from '@canvexa/core';

export interface NativePanelCommand {
  readonly key: string;
  readonly args: JsonObject;
}

export class NativePanelRoute {
  readonly initialProps: JsonValue;
  readonly documentGeneration: number;
  readonly elementGeneration: number;
  readonly #registryRevision: number;
  #state: 'active' | 'submitting' | 'committed' | 'cancelled' | 'invalidated' = 'active';

  constructor(private readonly engine: CanvasEngine, manifest: NativeInputAdapterManifest,
    readonly elementId: string, readonly routeEpoch: number) {
    const { stamp, elements } = engine.scene;
    const target = elements[elementId];
    const record = engine.document.elements[elementId];
    if (manifest.inputKind !== 'panel' || !record || target?.status !== 'ready' || target.locked || target.hasLockedDescendant
      || !target.nativeInput || !matchesNativeInput(target.nativeInput, manifest)
      || engine.getNativeInputAdapter(manifest.adapterKey) !== manifest) {
      throw new CanvasError('UNAVAILABLE_NATIVE_INPUT', 'Native panel target is unavailable');
    }
    this.initialProps = record.props;
    this.documentGeneration = stamp.documentGeneration;
    this.elementGeneration = target.elementGeneration;
    this.#registryRevision = stamp.registryRevision;
  }

  get state() {
    if (this.#state === 'active') {
      const { stamp, elements } = this.engine.scene;
      if (stamp.documentGeneration !== this.documentGeneration || stamp.registryRevision !== this.#registryRevision
        || elements[this.elementId]?.elementGeneration !== this.elementGeneration
        || this.engine.document.elements[this.elementId]?.props !== this.initialProps) this.#state = 'invalidated';
    }
    return this.#state;
  }

  /** Native callbacks request an existing command, scoped to the element authorized by this route. */
  submit({ key, args }: NativePanelCommand, originId: string, sequence: number): ExtensionCommandReceipt | null {
    if (this.state !== 'active') return null;
    this.#state = 'submitting';
    try {
      const receipt = this.engine.dispatchCommand({
        key, originId, sequence, base: this.engine.scene.stamp, extensionRevision: this.engine.extensionRevision,
        args: { ...args, elementId: this.elementId, elementGeneration: this.elementGeneration },
      });
      if (receipt.status === 'accepted') this.#state = 'committed';
      return receipt;
    } finally {
      if (this.#state === 'submitting') this.#state = 'active';
    }
  }

  cancel(): boolean {
    if (this.state !== 'active') return false;
    this.#state = 'cancelled';
    return true;
  }
}
