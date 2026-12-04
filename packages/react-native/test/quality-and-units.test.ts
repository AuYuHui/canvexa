import { describe, expect, it } from 'vitest';
import type { SceneStamp } from '@canvexa/core';
import {
  advanceQualityEnvelope, DEFAULT_QUALITY_ENVELOPE_THRESHOLDS, fromQualityState,
  initialQualityEnvelope, qualityEnvelopePolicy, toQualityState,
} from '../src/sdk-image-quality.js';
import {
  buildScenePresentationUnits, canvasDirtyPasses, CanvasPass, isPresentationUnitCoherent,
  retainFallbackUnit, scheduleCanvasFrame, validatePresentationUnits,
  type CanvasFramePlan, type ReadyPresentationUnit,
} from '../src/render-scheduler.js';
import type { SdkRenderFrame } from '../src/sdk-scene-types.js';

const baseStamp: SceneStamp = {
  documentId: 'doc-1',
  documentGeneration: 1,
  documentRevision: 2,
  sceneRevision: 2,
  registryRevision: 1,
  metricsRevision: 0,
};

describe('4-state QualityState envelope with dwell hysteresis & recovery (§11.8, §16.5)', () => {
  it('enforces dwell hysteresis before entering PRESSURE/SATURATED and steps through RECOVERING to NORMAL', () => {
    const t = DEFAULT_QUALITY_ENVELOPE_THRESHOLDS;
    let q = initialQualityEnvelope;
    expect(q.state).toBe('NORMAL');
    expect(qualityEnvelopePolicy(q.state)).toMatchObject({
      allowPrefetch: true,
      allowOriginalImages: true,
      allowRasterCacheBuild: true,
      constrainMedia: false,
      rejectNewHeavyWork: false,
      busy: false,
    });

    // Brief spike below enterPressureMs MUST NOT flicker out of NORMAL.
    const busySignals = { nativePending: 2, rasterRatio: 0.5, stagingWaiting: 0, visiblePending: 3 };
    q = advanceQualityEnvelope(q, busySignals, 100);
    expect(q.state).toBe('NORMAL');
    q = advanceQualityEnvelope(q, busySignals, 100 + t.enterPressureMs - 1);
    expect(q.state).toBe('NORMAL');

    // Sustained pressure >= enterPressureMs enters PRESSURE.
    q = advanceQualityEnvelope(q, busySignals, 100 + t.enterPressureMs);
    expect(q.state).toBe('PRESSURE');
    expect(q.reason).toBe('native-pending');
    expect(qualityEnvelopePolicy(q.state)).toMatchObject({
      allowPrefetch: false,
      allowOriginalImages: false,
      allowRasterCacheBuild: false,
      constrainMedia: true,
      rejectNewHeavyWork: false,
      busy: true,
    });

    // Sustained pressure >= enterSaturatedMs escalates PRESSURE -> SATURATED.
    q = advanceQualityEnvelope(q, busySignals, 100 + t.enterSaturatedMs);
    expect(q.state).toBe('SATURATED');
    expect(qualityEnvelopePolicy(q.state)).toMatchObject({
      rejectNewHeavyWork: true,
      busy: true,
    });

    // Quiet signals must satisfy BOTH minimumDwellMs and quietBeforeRecoverMs before entering RECOVERING.
    const quietWithPending = { nativePending: 0, rasterRatio: 0.4, stagingWaiting: 0, visiblePending: 1 };
    const satEnteredAt = q.enteredAt;
    q = advanceQualityEnvelope(q, quietWithPending, satEnteredAt + 50);
    expect(q.state).toBe('SATURATED');
    // Quiet duration alone (200ms) is not enough if minimumDwellMs (250ms) hasn't elapsed yet.
    q = advanceQualityEnvelope(q, quietWithPending, satEnteredAt + t.minimumDwellMs - 1);
    expect(q.state).toBe('SATURATED');

    // Once both minimumDwellMs and quietBeforeRecoverMs are satisfied, transition SATURATED -> RECOVERING (never straight to NORMAL).
    q = advanceQualityEnvelope(q, quietWithPending, satEnteredAt + Math.max(t.minimumDwellMs, 50 + t.quietBeforeRecoverMs));
    expect(q.state).toBe('RECOVERING');
    expect(qualityEnvelopePolicy(q.state)).toMatchObject({
      allowPrefetch: false,
      constrainMedia: true,
      rejectNewHeavyWork: false,
      busy: false,
    });

    // While visiblePending > 0, stays in RECOVERING even past recoveryCompleteMs.
    const recoverEnteredAt = q.enteredAt;
    q = advanceQualityEnvelope(q, quietWithPending, recoverEnteredAt + t.recoveryCompleteMs + 100);
    expect(q.state).toBe('RECOVERING');

    // Once quiet AND visiblePending === 0 AND recoveryCompleteMs elapsed, completes recovery to NORMAL.
    const fullyQuiet = { nativePending: 0, rasterRatio: 0.4, stagingWaiting: 0, visiblePending: 0 };
    q = advanceQualityEnvelope(q, fullyQuiet, recoverEnteredAt + t.recoveryCompleteMs + 120);
    expect(q.state).toBe('NORMAL');
    expect(q.transitions).toBe(4);
  });

  it('escalates quickly on hard budget/queue saturation and maps cleanly to CanvasImageQuality', () => {
    let q = initialQualityEnvelope;
    const hardSignals = { nativePending: 0, rasterRatio: 0.95, stagingWaiting: 0, visiblePending: 2, budgetExceeded: true };
    q = advanceQualityEnvelope(q, hardSignals, 1000);
    expect(q.state).toBe('NORMAL');
    q = advanceQualityEnvelope(q, hardSignals, 1080);
    expect(q.state).toBe('SATURATED');
    expect(q.reason).toBe('budget-exceeded');

    expect(toQualityState('normal')).toBe('NORMAL');
    expect(toQualityState('pressure')).toBe('PRESSURE');
    expect(toQualityState('saturated')).toBe('SATURATED');
    expect(toQualityState('recovering')).toBe('RECOVERING');
    expect(fromQualityState('SATURATED')).toBe('saturated');
  });
});

describe('ReadyPresentationUnit coherence & FramePlan scheduling (§4.4, §10.6, §10.7)', () => {
  it('groups coupled nodes (group hierarchy + connector endpoints) into cohesive atomicGroupId units', () => {
    const frame = {
      scene: {
        stamp: baseStamp,
        reconnectPorts: [],
        hasVisualRegions: false,
        nodes: [
          { id: 'group-a', elementGeneration: 1, parentIndex: -1, connection: null },
          { id: 'card-1', elementGeneration: 2, parentIndex: 0, connection: null },
          { id: 'card-2', elementGeneration: 1, parentIndex: -1, connection: null },
          {
            id: 'edge-1',
            elementGeneration: 3,
            parentIndex: -1,
            connection: { sourceIndex: 1, targetIndex: 2 },
          },
          { id: 'independent-card', elementGeneration: 1, parentIndex: -1, connection: null },
        ],
      },
      moved: [],
      movedIndices: [],
      delta: [0, 0],
      dragActive: false,
      selectedConnection: null,
      reconnect: null,
      zoom: 1,
      revision: 1,
    } as unknown as SdkRenderFrame;

    const units = buildScenePresentationUnits(frame, {
      gpuGeneration: 2,
      surfaceGeneration: 5,
      commitCoverage: [
        { sessionId: 's1', sequence: 1, documentRevision: 2 },
        { sessionId: 's2', sequence: 2, documentRevision: 3 }, // Future revision filtered out!
      ],
    });

    // group-a + card-1 + card-2 + edge-1 form one atomic closure; independent-card forms a second unit.
    expect(units).toHaveLength(2);
    expect(units[0].elementGenerations.map((e) => e.id)).toEqual(['group-a', 'card-1', 'card-2', 'edge-1']);
    expect(units[1].elementGenerations.map((e) => e.id)).toEqual(['independent-card']);

    // Commit coverage only includes revisions <= producedFrom.documentRevision.
    expect(units[0].commitCoverage).toEqual([{ sessionId: 's1', sequence: 1, documentRevision: 2 }]);

    // All unit versions bind cohesively.
    for (const unit of units) {
      expect(isPresentationUnitCoherent(unit)).toBe(true);
      expect(unit.geometryVersion).toBe(baseStamp.sceneRevision);
      expect(unit.visualVersion).toBe(baseStamp.sceneRevision);
      expect(unit.hitVersion).toBe(baseStamp.sceneRevision);
      expect(unit.portsVersion).toBe(baseStamp.sceneRevision);
      expect(unit.routeVersion).toBe(baseStamp.sceneRevision);
    }

    const validation = validatePresentationUnits(units, baseStamp);
    expect(validation.ok).toBe(true);
  });

  it('rejects split atomic groups, mismatched subsystem versions, falsified coverage, and revoked generations', () => {
    const unitRev2: ReadyPresentationUnit = {
      unitId: 'unit:a',
      unitGeneration: 2,
      producedFrom: baseStamp,
      elementGenerations: [{ id: 'a', elementGeneration: 1 }],
      atomicGroupId: 'group:shared',
      geometryVersion: 2,
      visualVersion: 2,
      hitVersion: 2,
      portsVersion: 2,
      routeVersion: 2,
      route: 'skia',
      commitCoverage: [{ sessionId: 's1', sequence: 1, documentRevision: 2 }],
    };

    const stampRev1: SceneStamp = { ...baseStamp, documentRevision: 1, sceneRevision: 1 };
    const splitPeer: ReadyPresentationUnit = {
      ...unitRev2,
      unitId: 'unit:b',
      producedFrom: stampRev1,
      geometryVersion: 1,
      visualVersion: 1,
      hitVersion: 1,
      portsVersion: 1,
      routeVersion: 1,
      commitCoverage: [{ sessionId: 's0', sequence: 1, documentRevision: 1 }],
    };

    // Split atomicGroup (rev 2 node paired with rev 1 coupled peer) MUST fail validation.
    expect(validatePresentationUnits([unitRev2, splitPeer], baseStamp).ok).toBe(false);

    // Mismatched visualVersion vs geometryVersion MUST fail coherence check.
    expect(isPresentationUnitCoherent({ ...unitRev2, visualVersion: 1 })).toBe(false);

    // Falsified commitCoverage claiming revision > producedFrom.documentRevision MUST fail.
    expect(isPresentationUnitCoherent({
      ...unitRev2,
      commitCoverage: [{ sessionId: 's-future', sequence: 9, documentRevision: 5 }],
    })).toBe(false);

    // retainFallbackUnit marks retainedFrom honestly without advancing producedFrom or commitCoverage.
    const targetRev3: SceneStamp = { ...baseStamp, documentRevision: 3, sceneRevision: 3 };
    const retained = retainFallbackUnit(unitRev2, targetRev3);
    expect(retained).not.toBeNull();
    expect(retained!.producedFrom).toEqual(baseStamp);
    expect(retained!.retainedFrom).toEqual(baseStamp);
    expect(validatePresentationUnits([retained!], targetRev3).ok).toBe(true);

    // Revoked documentGeneration cannot be retained.
    const nextGenStamp: SceneStamp = { ...baseStamp, documentGeneration: 2, documentRevision: 1, sceneRevision: 1 };
    expect(retainFallbackUnit(unitRev2, nextGenStamp)).toBeNull();
    expect(validatePresentationUnits([unitRev2], nextGenStamp).ok).toBe(false);
  });

  it('invalidates CanvasFramePlan cleanly on QualityState, gpuGeneration, surfaceGeneration, and ReadyPresentationUnit changes', () => {
    const unit: ReadyPresentationUnit = {
      unitId: 'unit:1',
      unitGeneration: 1,
      producedFrom: baseStamp,
      elementGenerations: [{ id: '1', elementGeneration: 1 }],
      atomicGroupId: 'group:1',
      geometryVersion: 2,
      visualVersion: 2,
      hitVersion: 2,
      portsVersion: 2,
      routeVersion: 2,
      route: 'skia',
      commitCoverage: [],
    };
    const plan: CanvasFramePlan = {
      width: 400,
      height: 300,
      pixelRatio: 2,
      camera: { x: 0, y: 0, zoom: 1 },
      background: ['#101722'],
      content: [1],
      interaction: [false],
      quality: 'NORMAL',
      gpuGeneration: 1,
      surfaceGeneration: 1,
      units: [unit],
    };

    expect(canvasDirtyPasses(plan, plan)).toBe(0);
    expect(canvasDirtyPasses(plan, { ...plan, quality: 'PRESSURE' })).toBe(CanvasPass.Content);
    expect(canvasDirtyPasses(plan, { ...plan, gpuGeneration: 2 })).toBe(CanvasPass.Background | CanvasPass.Content | CanvasPass.Interaction);
    expect(canvasDirtyPasses(plan, { ...plan, surfaceGeneration: 2 })).toBe(CanvasPass.Background | CanvasPass.Content | CanvasPass.Interaction);
    expect(canvasDirtyPasses(plan, { ...plan, units: [{ ...unit, unitGeneration: 2 }] })).toBe(CanvasPass.Content | CanvasPass.Interaction);
    expect(scheduleCanvasFrame(plan, { ...plan, quality: 'SATURATED' }, 0)).toBe('record');
    expect(scheduleCanvasFrame(plan, { ...plan, quality: 'SATURATED' }, 2)).toBe('backpressure');
  });
});
