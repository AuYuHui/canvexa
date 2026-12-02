import { draftCommands, finishDocument, isConnector, makeDraft, migrateDocument, readDocument, type Draft } from './document.js';
import { applyHistory, changeSet, History } from './history.js';
import { equalTransform, identity, invert, point } from './math.js';
import { builtInDefinitions, prepareDefinition, type Definitions } from './registry.js';
import { projectScene } from './scene.js';
import { TextEditSession } from './text-edit.js';
import type {
  CanvasDocument, CommandIdentity, Commit, ElementDefinition, ElementMeasurement, JsonValue, ScenePublication, SceneSnapshot, SceneStamp,
  Transaction, TransformCommand, TransformGuard, TransformReceipt,
} from './types.js';
import { CanvasError, check, id, integer, isJsonObject, isObject } from './validation.js';

interface EngineState {
  document: CanvasDocument;
  scene: SceneSnapshot;
  generations: ReadonlyMap<string, number>;
  measurements: ReadonlyMap<string, ElementMeasurement>;
}

interface BuildOptions {
  reset?: boolean;
  prune?: boolean;
  keepDocument?: boolean;
  measurements?: ReadonlyMap<string, ElementMeasurement>;
}

interface Origin {
  lastSequence: number;
  pending: Map<number, TransformReceipt>;
}

const MAX_ORIGINS = 16;
const MAX_PENDING_RECEIPTS = 64;

function sameGuard(a: TransformGuard, b: TransformGuard) {
  return a.documentId === b.documentId && a.documentGeneration === b.documentGeneration
    && a.registryRevision === b.registryRevision && a.metricsRevision === b.metricsRevision
    && a.chain.length === b.chain.length && a.chain.every((entry, index) => {
      const other = b.chain[index];
      return other && entry.id === other.id && entry.elementGeneration === other.elementGeneration
        && entry.geometryKey === other.geometryKey && equalTransform(entry.transform, other.transform);
    });
}

export class CanvasEngine {
  #state: EngineState;
  #definitions = builtInDefinitions();
  #builtInTypes = new Set(this.#definitions.keys());
  #history = new History();
  #origins = new Map<string, Origin>();
  #pendingReceipts = 0;
  #elementGeneration = 0;
  #routeEpoch = 0;
  #textEdit: TextEditSession | undefined;
  #busy = false;

  constructor(documentId: string) {
    id(documentId, 'document ID');
    const stamp: SceneStamp = Object.freeze({
      documentId, documentGeneration: 1, documentRevision: 0, sceneRevision: 0, registryRevision: 1, metricsRevision: 0,
    });
    this.#state = this.#buildState(makeDraft(), stamp, this.#definitions);
  }

  get document(): CanvasDocument { return this.#state.document; }
  get scene(): SceneSnapshot { return this.#state.scene; }
  get canUndo(): boolean { return this.#history.undo !== undefined; }
  get canRedo(): boolean { return this.#history.redo !== undefined; }

  transaction(label: string, run: (transaction: Transaction) => void): Commit | null {
    return this.#exclusive(() => this.#write(label, run));
  }

  undo(): Commit | null {
    return this.#exclusive(() => this.#undoOrRedo('undo'));
  }

  redo(): Commit | null {
    return this.#exclusive(() => this.#undoOrRedo('redo'));
  }

  save(): string { return JSON.stringify(this.document); }

  replaceDocument(serialized: string): SceneSnapshot {
    return this.#exclusive(() => {
      const { id: documentId, revision, draft } = readDocument(serialized);
      migrateDocument(draft, this.#definitions);
      const current = this.scene.stamp;
      const stamp = Object.freeze({
        ...current, documentId, documentGeneration: current.documentGeneration + 1,
        documentRevision: revision, sceneRevision: 1,
      });
      this.#state = this.#buildState(draft, stamp, this.#definitions, { reset: true });
      this.#history = new History();
      this.#origins.clear();
      this.#pendingReceipts = 0;
      return this.scene;
    });
  }

  register<P extends JsonValue>(definition: ElementDefinition<P>): void {
    this.#exclusive(() => {
      id(definition.type, 'element type');
      check(!this.#definitions.has(definition.type), 'DUPLICATE_TYPE', 'Element type already registered');
      const next = new Map(this.#definitions);
      next.set(definition.type, prepareDefinition(definition));
      this.#updateDefinitions(next);
    });
  }

  unregister(type: string): void {
    this.#exclusive(() => {
      check(!this.#builtInTypes.has(type), 'BUILTIN_TYPE', 'Built-in types are always installed');
      check(this.#definitions.has(type), 'UNKNOWN_TYPE', 'Unregistered element type ' + type);
      const next = new Map(this.#definitions);
      next.delete(type);
      this.#updateDefinitions(next);
    });
  }

  applyMeasurements(base: SceneStamp, updates: Readonly<Record<string, ElementMeasurement>>): boolean {
    return this.#exclusive(() => {
      const stamp = this.scene.stamp;
      if (base.documentId !== stamp.documentId || base.documentGeneration !== stamp.documentGeneration
        || base.sceneRevision !== stamp.sceneRevision) return false;
      const next = new Map(this.#state.measurements);
      let changed = false;
      for (const [id, size] of Object.entries(updates)) {
        check(this.scene.elements[id]?.status === 'ready' && !isConnector(this.document.elements[id]),
          'UNAVAILABLE_TARGET', 'Measurement target is unavailable');
        const [width, height] = point(size, 'measured size');
        check(width >= 0 && height >= 0, 'INVALID_GEOMETRY', 'Measured size must be nonnegative');
        const previous = next.get(id);
        if (previous?.[0] === width && previous[1] === height) continue;
        next.set(id, Object.freeze([width, height]));
        changed = true;
      }
      if (changed) {
        this.#state = this.#buildState(makeDraft(this.document), Object.freeze({
          ...stamp, sceneRevision: stamp.sceneRevision + 1, metricsRevision: stamp.metricsRevision + 1,
        }), this.#definitions, { measurements: next, keepDocument: true });
      }
      return true;
    });
  }

  beginTextEdit(elementId: string): TextEditSession {
    return this.#exclusive(() => {
      check(this.#textEdit?.snapshot.state !== 'editing', 'ENGINE_BUSY', 'A text edit is already active');
      const element = this.document.elements[elementId];
      const prepared = this.scene.elements[elementId];
      const property = element && this.#definitions.get(element.type)?.textProperty;
      check(prepared?.status === 'ready' && property && isJsonObject(element.props)
        && typeof element.props[property] === 'string', 'UNAVAILABLE_TARGET', 'Element has no editable text property');
      const session = new TextEditSession(this, {
        elementId, elementGeneration: prepared.elementGeneration, documentGeneration: this.scene.stamp.documentGeneration,
        registryRevision: this.scene.stamp.registryRevision, routeEpoch: ++this.#routeEpoch,
      }, property, element.props[property]);
      this.#textEdit = session;
      return session;
    });
  }

  captureTransform(id: string): TransformGuard {
    const first = this.document.elements[id];
    check(first && !isConnector(first) && this.scene.elements[id].status === 'ready',
      'UNAVAILABLE_TARGET', 'Element cannot start a transform');
    const { documentId, documentGeneration, documentRevision, registryRevision, metricsRevision } = this.scene.stamp;
    const chain: TransformGuard['chain'][number][] = [];
    let record: CanvasDocument['elements'][string] | undefined = first;
    while (record) {
      const element = this.scene.elements[record.id];
      chain.push(Object.freeze({
        id: record.id, elementGeneration: element.elementGeneration, transform: record.transform,
        geometryKey: JSON.stringify([element.bounds, element.ports]),
      }));
      record = record.parentId === null ? undefined : this.document.elements[record.parentId];
    }
    return Object.freeze({
      documentId, documentGeneration, documentRevision, registryRevision, metricsRevision, chain: Object.freeze(chain),
    });
  }

  commitTransform(command: TransformCommand): TransformReceipt {
    return this.#exclusive(() => {
      check(isObject(command) && isObject(command.guard), 'INVALID_GUARD', 'Expected a transform command and guard');
      const { originId, sequence, guard } = command;
      id(originId, 'origin ID');
      integer(sequence, 1, 'command sequence');
      const { documentId, documentGeneration } = this.scene.stamp;
      check(guard.documentId === documentId && guard.documentGeneration === documentGeneration,
        'STALE_DOCUMENT', 'Command targets another document generation');
      const commandId = originId + ':' + sequence;
      const origin = this.#origins.get(originId) ?? { lastSequence: 0, pending: new Map<number, TransformReceipt>() };
      const cached = origin.pending.get(sequence);
      if (cached) return cached;
      check(sequence > origin.lastSequence, 'STALE_SEQUENCE', 'Sequence was already acknowledged');
      check(sequence === origin.lastSequence + 1, 'SEQUENCE_GAP', 'Earlier sequence is missing');
      check(this.#pendingReceipts < MAX_PENDING_RECEIPTS
        && (this.#origins.has(originId) || this.#origins.size < MAX_ORIGINS), 'ENGINE_BUSY', 'Command ledger is at capacity');

      const identityFields = { originId, sequence, documentGeneration, commandId };
      let receipt: TransformReceipt;
      try {
        check(Array.isArray(guard.chain) && guard.chain.length <= 32 && guard.chain.every((entry) =>
          isObject(entry) && isObject(entry.transform) && Array.isArray(entry.transform.matrix)),
        'INVALID_GUARD', 'Invalid transform ancestry');
        integer(guard.documentRevision, 0, 'guard document revision');
        const targetId = guard.chain[0]?.id;
        check(typeof targetId === 'string', 'INVALID_GUARD', 'Transform guard is empty');
        const current = this.captureTransform(targetId);
        check(sameGuard(current, guard) && guard.documentRevision <= current.documentRevision,
          'TRANSFORM_CONFLICT', 'Target transform, ancestry or definition has changed');
        const [dx, dy] = point(command.delta, 'world displacement');
        const target = this.document.elements[targetId];
        const parent = target.parentId === null ? identity : this.scene.elements[target.parentId].worldMatrix;
        const [a, b, c, d] = invert(parent);
        const [e, f, g, h, x, y] = target.transform.matrix;
        const rebased = guard.documentRevision !== current.documentRevision;
        this.#write('Translate ' + targetId, (tx) => tx.setTransform(targetId, {
          ...target.transform, matrix: [e, f, g, h, x + a * dx + c * dy, y + b * dx + d * dy],
        }));
        receipt = Object.freeze({
          ...identityFields, status: rebased ? 'rebased' : 'accepted',
          stamp: this.scene.stamp, target: this.captureTransform(targetId),
        });
      } catch (error) {
        if (!(error instanceof CanvasError)) throw error;
        receipt = Object.freeze({ ...identityFields, status: 'rejected', reason: error.code });
      }
      origin.pending.set(sequence, receipt);
      origin.lastSequence = sequence;
      this.#origins.set(originId, origin);
      this.#pendingReceipts += 1;
      return receipt;
    });
  }

  acknowledgeTransform({ originId, sequence, documentGeneration }: CommandIdentity): boolean {
    return this.#exclusive(() => {
      const origin = this.#origins.get(originId);
      if (documentGeneration !== this.scene.stamp.documentGeneration || !origin?.pending.delete(sequence)) return false;
      this.#pendingReceipts -= 1;
      return true;
    });
  }

  getPublication(): ScenePublication {
    const coverage: ScenePublication['coverage'][number][] = [];
    for (const origin of this.#origins.values()) {
      for (const receipt of origin.pending.values()) {
        if (receipt.status === 'rejected') continue;
        const { id: key, elementGeneration } = receipt.target.chain[0];
        const current = this.scene.elements[key];
        const incorporated = current?.status === 'ready' && current.elementGeneration === elementGeneration
          && sameGuard(this.captureTransform(key), receipt.target);
        coverage.push(Object.freeze({ receipt, disposition: incorporated ? 'incorporated' : 'superseded' }));
      }
    }
    return Object.freeze({ scene: this.scene, coverage: Object.freeze(coverage) });
  }

  #exclusive<T>(run: () => T): T {
    check(!this.#busy, 'ENGINE_BUSY', 'Engine writes cannot be nested');
    this.#busy = true;
    try {
      return run();
    } finally {
      this.#busy = false;
    }
  }

  #write(label: string, run: (transaction: Transaction) => void): Commit | null {
    check(typeof label === 'string' && label.length > 0 && label.length <= 256, 'INVALID_LABEL', 'Invalid transaction label');
    const draft = makeDraft(this.document);
    draftCommands(draft, this.#definitions, run);
    const result = this.#commit(label, draft, true);
    if (!result) return null;
    this.#history.record(result.entry);
    void this.#textEdit?.snapshot;
    return result.commit;
  }

  #traverseHistory(direction: 'undo' | 'redo'): Commit | null {
    const entry = this.#history[direction];
    if (!entry) return null;
    const draft = makeDraft(this.document);
    applyHistory(draft, entry, direction === 'undo' ? 'before' : 'after');
    const result = this.#commit((direction === 'undo' ? 'Undo ' : 'Redo ') + entry.label, draft, false);
    this.#history.move(direction);
    return result?.commit ?? null;
  }

  #undoOrRedo(direction: 'undo' | 'redo'): Commit | null {
    const result = this.#traverseHistory(direction);
    if (result) this.#textEdit?.suspend();
    return result;
  }

  #commit(label: string, draft: Draft, prune: boolean) {
    const initial = changeSet(label, this.document, draft);
    if (!initial.elements.length && !initial.assets.length) return null;
    const previous = this.#state;
    const oldStamp = previous.scene.stamp;
    const stamp = Object.freeze({
      ...oldStamp, documentRevision: oldStamp.documentRevision + 1, sceneRevision: oldStamp.sceneRevision + 1,
    });
    const next = this.#buildState(draft, stamp, this.#definitions, {
      prune, measurements: initial.assets.length ? new Map() : undefined,
    });
    const entry = changeSet(label, previous.document, draft);
    if (!entry.elements.length && !entry.assets.length) return null;
    const revoked = entry.elements.flatMap(({ id }) => {
      const elementGeneration = previous.generations.get(id);
      return elementGeneration !== undefined && elementGeneration !== next.generations.get(id)
        ? [Object.freeze({ id, elementGeneration })] : [];
    });
    const commit: Commit = Object.freeze({
      label, stamp: next.scene.stamp, changed: Object.freeze(entry.elements.map(({ id }) => id)),
      assetsChanged: Object.freeze(entry.assets.map(({ id }) => id)), revoked: Object.freeze(revoked),
    });
    this.#state = next;
    return { commit, entry };
  }

  #updateDefinitions(definitions: Map<string, ReturnType<typeof prepareDefinition>>) {
    const old = this.scene.stamp;
    const stamp = Object.freeze({ ...old, registryRevision: old.registryRevision + 1, sceneRevision: old.sceneRevision + 1 });
    this.#state = this.#buildState(makeDraft(this.document), stamp, definitions, { measurements: new Map(), keepDocument: true });
    this.#definitions = definitions;
  }

  #buildState(draft: Draft, stamp: SceneStamp, definitions: Definitions, options: BuildOptions = {}): EngineState {
    const { reset, prune, keepDocument } = options;
    const previous = this.#state;
    const generations = new Map<string, number>();
    let lastGeneration = this.#elementGeneration;
    for (const id of Object.keys(draft.elements)) {
      const old = reset || draft.removed.has(id) ? undefined : previous?.generations.get(id);
      generations.set(id, old ?? ++lastGeneration);
    }
    const measurements = new Map<string, ElementMeasurement>();
    for (const [id, size] of options.measurements ?? previous?.measurements ?? []) {
      const record = draft.elements[id];
      const old = previous?.document.elements[id];
      if (!reset && record && !draft.removed.has(id) && old?.props === record.props && old.version === record.version) {
        measurements.set(id, size);
      }
    }
    const removedMeasurement = previous && measurements.size < previous.measurements.size;
    const sceneStamp = removedMeasurement && previous.scene.stamp.metricsRevision === stamp.metricsRevision
      ? Object.freeze({ ...stamp, metricsRevision: stamp.metricsRevision + 1 }) : stamp;
    const { scene, pruned } = projectScene({
      elements: draft.elements, assets: draft.assets, definitions, generations, measurements, stamp: sceneStamp,
      canPrune: prune && previous ? (record) =>
        previous.document.elements[record.id] === record && previous.scene.elements[record.id]?.status === 'ready' : undefined,
    });
    for (const id of pruned) {
      delete draft.elements[id];
      generations.delete(id);
      measurements.delete(id);
    }
    const document = keepDocument ? previous.document : finishDocument(stamp.documentId, stamp.documentRevision, draft);
    this.#elementGeneration = lastGeneration;
    return { document, scene, generations, measurements };
  }
}
