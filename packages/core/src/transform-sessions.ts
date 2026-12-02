import { point } from './math.js';
import type { Point, ScenePublication, SceneSnapshot, TransformCommand, TransformGuard, TransformReceipt } from './types.js';
import { check, id } from './validation.js';

interface Session {
  id: number;
  delta: Point;
  ended: boolean;
  command?: TransformCommand;
}

export interface TransformPreview {
  readonly scene: SceneSnapshot;
  readonly elementId: string | null;
  readonly worldOffset: Point;
  readonly pending: number;
}

const zero: Point = Object.freeze([0, 0]);
const MAX_SESSIONS = 8;

/** Ordered preview consumption for a single element's translation chain. */
export class TransformSessions {
  #scene: SceneSnapshot;
  #guard: TransformGuard | undefined;
  #sequence = 0;
  #sessionId = 0;
  #sessions: Session[] = [];
  readonly #originId: string;

  constructor(originId: string, scene: SceneSnapshot) {
    id(originId, 'origin ID');
    this.#originId = originId;
    this.#scene = scene;
  }

  get preview(): TransformPreview {
    let x = 0;
    let y = 0;
    for (const { delta } of this.#sessions) {
      x += delta[0];
      y += delta[1];
    }
    const worldOffset: Point = Object.freeze([x, y]);
    return Object.freeze({
      scene: this.#scene, elementId: this.#guard?.chain[0].id ?? null, worldOffset, pending: this.#sessions.length,
    });
  }

  start(guard: TransformGuard): number {
    const { documentId, documentGeneration, documentRevision, registryRevision, metricsRevision } = this.#scene.stamp;
    const target = guard.chain[0];
    check(target && guard.documentId === documentId && guard.documentGeneration === documentGeneration
      && guard.documentRevision === documentRevision && guard.registryRevision === registryRevision
      && guard.metricsRevision === metricsRevision
      && this.#scene.elements[target.id]?.elementGeneration === target.elementGeneration,
    'INVALID_GUARD', 'Transform requires the visible committed baseline');
    check(this.#sessions.length < MAX_SESSIONS && this.#sessions.at(-1)?.ended !== false,
      'ENGINE_BUSY', 'Transform session capacity is reserved');
    const current = this.#guard?.chain[0];
    check(!current || current.id === target.id && current.elementGeneration === target.elementGeneration,
      'ENGINE_BUSY', 'Another target has an active transform chain');
    this.#guard ??= guard;
    const id = ++this.#sessionId;
    this.#sessions.push({ id, delta: zero, ended: false });
    return id;
  }

  update(id: number, delta: Point): void {
    this.#active(id).delta = point(delta, 'world displacement');
  }

  end(id: number): void {
    this.#active(id).ended = true;
  }

  cancel(id: number): void {
    this.#active(id);
    this.#sessions.pop();
    if (!this.#sessions.length) this.#guard = undefined;
  }

  nextCommand(): TransformCommand | null {
    const head = this.#sessions[0];
    if (!head?.ended || head.command || !this.#guard) return null;
    head.command = Object.freeze({
      originId: this.#originId, sequence: ++this.#sequence, guard: this.#guard, delta: head.delta,
    });
    return head.command;
  }

  receiveReceipt(receipt: TransformReceipt): TransformReceipt | null {
    if (!this.#matches(receipt) || receipt.status !== 'rejected') return null;
    this.#clear();
    return receipt;
  }

  receivePublication(publication: ScenePublication): TransformReceipt | null {
    const oldStamp = this.#scene.stamp;
    const { scene, coverage } = publication;
    const { stamp } = scene;
    if (stamp.documentGeneration < oldStamp.documentGeneration) return null;
    if (stamp.documentGeneration > oldStamp.documentGeneration) {
      this.#scene = scene;
      this.#clear();
      this.#sequence = 0;
      return null;
    }
    if (stamp.documentId !== oldStamp.documentId || stamp.sceneRevision < oldStamp.sceneRevision) return null;

    if (this.#sessions[0]?.command) {
      const joined = coverage.find(({ receipt }) => this.#matches(receipt)
        && receipt.stamp.sceneRevision <= stamp.sceneRevision);
      if (!joined) return null;
      this.#scene = scene;
      if (joined.disposition === 'superseded') this.#clear();
      else {
        this.#sessions.shift();
        this.#guard = this.#sessions.length ? joined.receipt.target : undefined;
      }
      return joined.receipt;
    }
    if (this.#guard && stamp.sceneRevision !== oldStamp.sceneRevision) {
      const target = this.#guard.chain[0];
      const next = scene.elements[target.id];
      const previous = this.#scene.elements[target.id];
      const stable = next?.elementGeneration === target.elementGeneration
        && stamp.registryRevision === oldStamp.registryRevision && stamp.metricsRevision === oldStamp.metricsRevision
        && next.worldMatrix.every((value, index) => value === previous.worldMatrix[index])
        && JSON.stringify([next.bounds, next.ports]) === JSON.stringify([previous.bounds, previous.ports]);
      if (!stable) this.#clear();
    }
    this.#scene = scene;
    return null;
  }

  #active(id: number) {
    const active = this.#sessions.at(-1);
    check(active?.id === id && !active.ended, 'INACTIVE_SESSION', 'Transform session is no longer active');
    return active;
  }

  #matches(receipt: TransformReceipt) {
    const command = this.#sessions[0]?.command;
    return command && receipt.originId === command.originId && receipt.sequence === command.sequence
      && receipt.documentGeneration === command.guard.documentGeneration
      && receipt.commandId === command.originId + ':' + command.sequence;
  }

  #clear() {
    this.#sessions = [];
    this.#guard = undefined;
  }
}
