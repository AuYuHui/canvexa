import { sameRuntimeHit, type Point, type Rect, type RuntimeHitDescriptor } from '@canvexa/core';
import type { SharedValue } from 'react-native-reanimated';
import type { WorkletFunction } from 'react-native-worklets';
import type { SdkScene } from './sdk-scene.js';

export type UiHitWorklet = (point: Point, bounds: Rect) => boolean;
export interface UiHitProgram {
  readonly descriptor: RuntimeHitDescriptor;
  readonly evaluate: WorkletFunction<[Point, Rect], boolean>;
}

export interface UiHitFailure {
  readonly descriptor: RuntimeHitDescriptor;
  readonly reason: 'threw' | 'invalid-result' | 'time-budget';
}

export interface UiHitRuntime {
  readonly faults: Pick<SharedValue<readonly UiHitFailure[]>, 'get' | 'set'>;
  readonly report?: (failure: UiHitFailure) => void;
}

type Evaluation = { readonly ok: true; readonly hit: boolean } | { readonly ok: false; readonly reason: UiHitFailure['reason'] };

export function evaluateUiHit(program: UiHitProgram, point: Point, bounds: Rect): Evaluation {
  'worklet';
  const started = performance.now();
  try {
    const hit = program.evaluate([point[0], point[1]], [bounds[0], bounds[1], bounds[2], bounds[3]]);
    if (typeof hit !== 'boolean') return { ok: false, reason: 'invalid-result' };
    if (performance.now() - started > program.descriptor.maxDurationMs) return { ok: false, reason: 'time-budget' };
    return { ok: true, hit };
  } catch {
    return { ok: false, reason: 'threw' };
  }
}

/** Keep bindings only while the active Registry declares the same program and ABI. */
export function carryUiHitPrograms(previous: SdkScene, next: SdkScene, installed?: UiHitProgram): SdkScene {
  'worklet';
  const bindings = previous.uiHitPrograms?.filter(({ descriptor }) => next.runtimeHits?.some((candidate) =>
    sameRuntimeHit(candidate, descriptor)) && (!installed || !sameRuntimeHit(installed.descriptor, descriptor))) ?? [];
  if (installed && next.runtimeHits?.some((descriptor) => sameRuntimeHit(descriptor, installed.descriptor))) {
    bindings.push(installed);
  }
  if (bindings.length) return { ...next, uiHitPrograms: bindings };
  return next.uiHitPrograms ? { ...next, uiHitPrograms: undefined } : next;
}

export function runUiHit(runtime: UiHitRuntime, program: UiHitProgram, point: Point, bounds: Rect): boolean {
  'worklet';
  const faults = runtime.faults.get();
  if (faults.some(({ descriptor }) => sameRuntimeHit(descriptor, program.descriptor))) return true;
  const result = evaluateUiHit(program, point, bounds);
  if (result.ok) return result.hit;
  const failure = { descriptor: program.descriptor, reason: result.reason };
  runtime.faults.set([...faults, failure]);
  runtime.report?.(failure);
  return true;
}
