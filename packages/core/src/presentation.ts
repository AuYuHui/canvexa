import type { CompositeHitRegion, PortDefinition, Rect, SceneStamp } from './types.js';

export type QualityState = 'NORMAL' | 'PRESSURE' | 'SATURATED' | 'RECOVERING';

export const QUALITY_STATES: readonly QualityState[] = Object.freeze([
  'NORMAL', 'PRESSURE', 'SATURATED', 'RECOVERING',
]);

export function isQualityState(value: unknown): value is QualityState {
  return value === 'NORMAL' || value === 'PRESSURE' || value === 'SATURATED' || value === 'RECOVERING';
}

export interface ElementGenerationRef {
  readonly id: string;
  readonly elementGeneration: number;
}

export type VersionedResourceRef =
  | { readonly resourceId: string; readonly resourceVersion: number; readonly scope: 'cpu' }
  | { readonly resourceId: string; readonly resourceVersion: number; readonly scope: 'gpu'; readonly gpuGeneration: number }
  | {
    readonly resourceId: string;
    readonly resourceVersion: number;
    readonly scope: 'surface';
    readonly gpuGeneration: number;
    readonly surfaceGeneration: number;
  };

export type PresentationDependency =
  | { readonly kind: 'unit'; readonly unitId: string; readonly unitGeneration: number }
  | {
    readonly kind: 'definition';
    readonly type: string;
    readonly registryRevision: number;
    readonly definitionHash: string;
    readonly abiVersion: number;
    readonly runtimeId: string;
  }
  | { readonly kind: 'native-route'; readonly element: ElementGenerationRef; readonly routeEpoch: number };

export interface PresentationCommitCoverage {
  readonly commandId: string;
  readonly documentRevision: number;
  readonly sceneRevision: number;
  readonly disposition: 'incorporated' | 'superseded';
}

export type ReadyRenderRoute = 'skia' | 'native-in-place' | 'native-screen' | 'hybrid-fallback';

/**
 * Minimum atomic publication unit binding geometry, bounds, hit regions, ports,
 * render route, resources, and materialized commit coverage (§10.6).
 */
export interface ReadyPresentationUnit {
  readonly unitId: string;
  readonly unitGeneration: number;
  readonly producedFrom: SceneStamp;
  readonly retainedFrom?: SceneStamp;
  readonly elementGenerations: readonly ElementGenerationRef[];
  readonly atomicGroupId: string;
  readonly orderKey: string;
  readonly bounds: Rect | null;
  readonly ports: readonly PortDefinition[];
  readonly hitRegions: readonly CompositeHitRegion[];
  readonly route: ReadyRenderRoute;
  readonly resources: readonly VersionedResourceRef[];
  readonly dependencies: readonly PresentationDependency[];
  readonly commitCoverage: readonly PresentationCommitCoverage[];
}
