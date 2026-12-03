import { normalizeRuntimeHit, type Point, type Rect, type RuntimeHitDescriptor } from '@canvexa/core';
import { isWorkletFunction } from 'react-native-worklets';
import type { UiHitProgram, UiHitWorklet } from './ui-hit-runtime.js';

/** Admission for trusted programs bundled by the app's locked Worklets compiler. */
export function prepareUiHitProgram(descriptor: RuntimeHitDescriptor, evaluate: UiHitWorklet): UiHitProgram {
  const checked = normalizeRuntimeHit(descriptor);
  if (!isWorkletFunction<[Point, Rect], boolean>(evaluate)) throw new Error('UI hit program must be compiled by the Worklets Babel plugin');
  const captures = evaluate.__closure;
  if (captures !== undefined && (!Array.isArray(captures) || captures.length !== 0)) {
    throw new Error('UI hit program must have an empty compiler capture list');
  }
  return Object.freeze({ descriptor: checked, evaluate });
}
