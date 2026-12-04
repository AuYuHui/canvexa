import {
  guardHasTargetOrAncestorConflict, normalizeTransformOperation, rebaseGuardFromSettled, transformOperationMatrix,
} from './transform-commit.js';
import type {
  Point, ScenePublication, SceneSnapshot, TransformCommand, TransformGuard, TransformOperation, TransformReceipt,
} from './types.js';
import { CanvasError, check, id } from './validation.js';
import { affinePreview, translatePreview } from './view.js';

interface Session {
  readonly id: number;
  guards: readonly TransformGuard[];
  readonly targets: readonly string[];
  operation: TransformOperation;
  ended: boolean;
  command?: TransformCommand;
}

interface DependencyChain {
  readonly chainId: number;
  sessions: Session[];
}

export interface TransformPreview {
  readonly scene: SceneSnapshot;
  readonly effectiveScene: SceneSnapshot;
  readonly elementId: string | null;
  readonly targetIds: readonly string[];
  readonly worldOffset: Point;
  readonly pending: number;
  readonly chainCount: number;
}

const zero: Point = Object.freeze([0, 0]);
const zeroOp: TransformOperation = Object.freeze({ kind: 'translate', delta: zero });
const MAX_SESSIONS = 8;

/**
 * Ordered preview consumption for single- and multi-target affine transform chains (§5.4).
 * Automatically merges intersecting target sets and ancestor-descendant conflicts into
 * one bounded dependency chain while capping total pending sessions at 8.
 */
export class TransformSessions {
  #scene: SceneSnapshot;
  #effectiveScene: SceneSnapshot;
  #chains: DependencyChain[] = [];
  #sequence = 0;
  #sessionId = 0;
  #chainId = 0;
  readonly #originId: string;

  constructor(originId: string, scene: SceneSnapshot) {
    id(originId, 'origin ID');
    this.#originId = originId;
    this.#scene = scene;
    this.#effectiveScene = scene;
  }

  get preview(): TransformPreview {
    const allSessions = this.#allSessions();
    const targetSet = new Set<string>();
    for (const session of allSessions) {
      for (const targetId of session.targets) targetSet.add(targetId);
    }
    const targetIds = Object.freeze([...targetSet]);
    return Object.freeze({
      scene: this.#scene,
      effectiveScene: this.#effectiveScene,
      elementId: targetIds[0] ?? null,
      targetIds,
      worldOffset: this.#combinedTranslation(),
      pending: allSessions.length,
      chainCount: this.#chains.length,
    });
  }

  start(guardOrGuards: TransformGuard | readonly TransformGuard[]): number {
    const guards = Array.isArray(guardOrGuards) ? [...guardOrGuards] : [guardOrGuards];
    check(guards.length >= 1, 'INVALID_GUARD', 'Transform requires at least one target guard');
    const { documentId, documentGeneration, documentRevision, registryRevision, metricsRevision } = this.#scene.stamp;
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const guard of guards) {
      const target = guard?.chain?.[0];
      check(target && guard.documentId === documentId && guard.documentGeneration === documentGeneration
        && guard.documentRevision === documentRevision && guard.registryRevision === registryRevision
        && guard.metricsRevision === metricsRevision
        && this.#scene.elements[target.id]?.elementGeneration === target.elementGeneration,
      'INVALID_GUARD', 'Transform requires the visible committed baseline');
      check(!seen.has(target.id), 'INVALID_GUARD', 'Duplicate target in transform session');
      seen.add(target.id);
      targets.push(target.id);
    }
    const totalPending = this.#totalPending();
    check(totalPending < MAX_SESSIONS && !this.#findActive(), 'ENGINE_BUSY', 'Transform session capacity is reserved');

    const session: Session = {
      id: ++this.#sessionId,
      guards: Object.freeze(guards),
      targets: Object.freeze(targets),
      operation: zeroOp,
      ended: false,
    };

    const conflicting: DependencyChain[] = [];
    const independent: DependencyChain[] = [];
    for (const chain of this.#chains) {
      const chainGuards = chain.sessions.flatMap((entry) => entry.guards);
      if (guardHasTargetOrAncestorConflict(chainGuards, guards)) conflicting.push(chain);
      else independent.push(chain);
    }

    if (conflicting.length === 0) {
      this.#chains.push({ chainId: ++this.#chainId, sessions: [session] });
    } else if (conflicting.length === 1) {
      conflicting[0].sessions.push(session);
    } else {
      // Merge all conflicting chains into one ordered dependency chain (§5.4).
      const mergedSessions = conflicting.flatMap((chain) => chain.sessions).sort((a, b) => a.id - b.id);
      mergedSessions.push(session);
      this.#chains = [...independent, { chainId: conflicting[0].chainId, sessions: mergedSessions }];
    }
    return session.id;
  }

  update(sessionId: number, deltaOrOperation: Point | TransformOperation): void {
    const active = this.#active(sessionId);
    const nextOp = normalizeTransformOperation(deltaOrOperation);
    // Validate operation matrix before mutating active session so failed updates leave effectiveScene intact.
    transformOperationMatrix(nextOp);
    const previousOp = active.operation;
    active.operation = nextOp;
    try {
      this.#effectiveScene = this.#computeEffectiveScene();
    } catch (error) {
      active.operation = previousOp;
      throw error;
    }
  }

  end(sessionId: number): void {
    this.#active(sessionId).ended = true;
  }

  cancel(sessionId: number): void {
    const active = this.#active(sessionId);
    for (let i = 0; i < this.#chains.length; i += 1) {
      const chain = this.#chains[i];
      const idx = chain.sessions.indexOf(active);
      if (idx !== -1) {
        chain.sessions.splice(idx, 1);
        if (!chain.sessions.length) this.#chains.splice(i, 1);
        break;
      }
    }
    this.#refreshPreview();
  }

  nextCommand(): TransformCommand | null {
    for (const chain of this.#chains) {
      const head = chain.sessions[0];
      if (!head?.ended || head.command) continue;
      const isSingleTranslate = head.guards.length === 1 && head.operation.kind === 'translate';
      const command: TransformCommand = isSingleTranslate
        ? Object.freeze({
          originId: this.#originId,
          sequence: ++this.#sequence,
          guard: head.guards[0],
          delta: (head.operation as Extract<TransformOperation, { kind: 'translate' }>).delta,
        })
        : Object.freeze({
          originId: this.#originId,
          sequence: ++this.#sequence,
          guard: head.guards[0],
          guards: head.guards,
          operation: head.operation,
          ...(head.operation.kind === 'translate' ? { delta: head.operation.delta } : {}),
        });
      head.command = command;
      return command;
    }
    return null;
  }

  receiveReceipt(receipt: TransformReceipt): TransformReceipt | null {
    if (receipt.status !== 'rejected') return null;
    for (let i = 0; i < this.#chains.length; i += 1) {
      const chain = this.#chains[i];
      const matchIdx = chain.sessions.findIndex((session) => this.#matches(session.command, receipt));
      if (matchIdx === -1) continue;
      // Rejecting a command cancels it and all dependent follow-up sessions in that chain (§5.4).
      chain.sessions.splice(matchIdx);
      if (!chain.sessions.length) this.#chains.splice(i, 1);
      this.#refreshPreview();
      return receipt;
    }
    return null;
  }

  receivePublication(publication: ScenePublication): TransformReceipt | null {
    const oldStamp = this.#scene.stamp;
    const { scene, coverage } = publication;
    const { stamp } = scene;
    if (stamp.documentGeneration < oldStamp.documentGeneration) return null;
    if (stamp.documentGeneration > oldStamp.documentGeneration) {
      this.#scene = scene;
      this.#clearAll();
      this.#sequence = 0;
      return null;
    }
    if (stamp.documentId !== oldStamp.documentId || stamp.sceneRevision < oldStamp.sceneRevision) return null;

    const inFlightSessions = this.#chains.flatMap((chain) => chain.sessions.filter((session) => session.command));
    if (inFlightSessions.length > 0) {
      let firstSettled: TransformReceipt | null = null;
      let anyMatched = false;
      const settledChains = new Set<DependencyChain>();
      for (let i = this.#chains.length - 1; i >= 0; i -= 1) {
        const chain = this.#chains[i];
        let chainMatched = false;
        let idx = 0;
        while (idx < chain.sessions.length) {
          const session = chain.sessions[idx];
          if (!session.command) {
            idx += 1;
            continue;
          }
          const joined = coverage.find(({ receipt }) => this.#matches(session.command, receipt)
            && receipt.stamp.sceneRevision <= stamp.sceneRevision);
          if (!joined) {
            idx += 1;
            continue;
          }
          anyMatched = true;
          chainMatched = true;
          settledChains.add(chain);
          firstSettled ??= joined.receipt;
          if (joined.disposition === 'superseded') {
            chain.sessions.splice(idx);
            break;
          }
          chain.sessions.splice(idx, 1);
          const settledTargets = joined.receipt.targets ?? [joined.receipt.target];
          for (let j = idx; j < chain.sessions.length; j += 1) {
            const remaining = chain.sessions[j];
            remaining.guards = Object.freeze(remaining.guards.map((guard) =>
              rebaseGuardFromSettled(guard, settledTargets, joined.receipt.stamp.documentRevision)));
          }
        }
        if (chainMatched && chain.sessions.length === 0) {
          this.#chains.splice(i, 1);
        }
      }
      if (!anyMatched) return null;
      // Also validate any untouched non-in-flight chains against the updated scene.
      if (stamp.sceneRevision !== oldStamp.sceneRevision) {
        this.#pruneUnstableIdleChains(scene, settledChains);
      }
      this.#scene = scene;
      this.#refreshPreview();
      return firstSettled;
    }

    if (this.#chains.length > 0 && stamp.sceneRevision !== oldStamp.sceneRevision) {
      this.#pruneUnstableIdleChains(scene);
    }
    this.#scene = scene;
    this.#refreshPreview();
    return null;
  }

  #pruneUnstableIdleChains(nextScene: SceneSnapshot, skip?: ReadonlySet<DependencyChain>): void {
    const oldStamp = this.#scene.stamp;
    const { stamp } = nextScene;
    for (let i = this.#chains.length - 1; i >= 0; i -= 1) {
      const chain = this.#chains[i];
      if (skip?.has(chain) || chain.sessions.some((session) => session.command)) continue;
      const stable = stamp.registryRevision === oldStamp.registryRevision
        && stamp.metricsRevision === oldStamp.metricsRevision
        && chain.sessions.every((session) => session.guards.every((guard) => {
          const target = guard.chain[0];
          const next = nextScene.elements[target.id];
          const previous = this.#scene.elements[target.id];
          return next?.elementGeneration === target.elementGeneration
            && previous !== undefined
            && next.worldMatrix.every((value, index) => value === previous.worldMatrix[index])
            && JSON.stringify([next.bounds, next.ports]) === JSON.stringify([previous.bounds, previous.ports]);
        }));
      if (!stable) this.#chains.splice(i, 1);
    }
  }

  #findActive(): Session | undefined {
    for (const chain of this.#chains) {
      const last = chain.sessions.at(-1);
      if (last && !last.ended) return last;
    }
    return undefined;
  }

  #active(sessionId: number): Session {
    const active = this.#findActive();
    check(active?.id === sessionId && !active.ended, 'INACTIVE_SESSION', 'Transform session is no longer active');
    return active;
  }

  #totalPending(): number {
    let count = 0;
    for (const chain of this.#chains) count += chain.sessions.length;
    return count;
  }

  #allSessions(): Session[] {
    return this.#chains.flatMap((chain) => chain.sessions).sort((a, b) => a.id - b.id);
  }

  #matches(command: TransformCommand | undefined, receipt: TransformReceipt): boolean {
    return !!command && receipt.originId === command.originId && receipt.sequence === command.sequence
      && receipt.documentGeneration === command.guard.documentGeneration
      && receipt.commandId === command.originId + ':' + command.sequence;
  }

  #clearAll(): void {
    this.#chains = [];
    this.#effectiveScene = this.#scene;
  }

  #combinedTranslation(): Point {
    const sessions = this.#allSessions();
    if (!sessions.length) return zero;
    let x = 0;
    let y = 0;
    for (const session of sessions) {
      if (session.operation.kind !== 'translate') return zero;
      x += session.operation.delta[0];
      y += session.operation.delta[1];
    }
    return Object.freeze([x, y]);
  }

  #computeEffectiveScene(): SceneSnapshot {
    let current = this.#scene;
    for (const session of this.#allSessions()) {
      if (session.targets.length === 1 && session.operation.kind === 'translate') {
        current = translatePreview(current, session.targets[0], session.operation.delta);
      } else {
        current = affinePreview(current, session.targets, transformOperationMatrix(session.operation));
      }
    }
    return current;
  }

  #refreshPreview(): void {
    try {
      this.#effectiveScene = this.#computeEffectiveScene();
    } catch (error) {
      if (!(error instanceof CanvasError) || (error.code !== 'INVALID_GEOMETRY' && error.code !== 'INVALID_TRANSFORM')) throw error;
      this.#clearAll();
    }
  }
}
