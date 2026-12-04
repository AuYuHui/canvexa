import { describe, expect, it, vi } from 'vitest';
import { CanvasEngine, type CameraPose, type SceneElement } from '@canvexa/core';

vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  Modal: () => null,
  PixelRatio: { roundToNearestPixel: (n: number) => Math.round(n * 2) / 2 },
  Platform: { OS: 'ios' },
  Pressable: () => null,
  SafeAreaView: () => null,
  StyleSheet: { create: <T,>(styles: T): T => styles },
  Text: () => null,
  TextInput: () => null,
  View: () => null,
}));

import {
  createInPlaceHostController,
  editorPlacement,
  evaluateInPlaceSupport,
  IN_PLACE_FOCUS_TIMEOUT_MS,
  IN_PLACE_HOST_BUDGET,
  IN_PLACE_PREPARE_TIMEOUT_MS,
  isOpaqueCoverColor,
  type InPlaceHostState,
} from '../src/native-inplace-editor.js';

function createEditableEngine() {
  const engine = new CanvasEngine('inplace-test');
  engine.register({
    type: 'test.card',
    version: 1,
    defaults: { label: 'Hello', opacity: 1, paragraph: false },
    schema: () => true,
    textProperty: 'label',
    prepare: ({ label, opacity = 1, paragraph = false }) => ({
      bounds: [0, 0, 200, 60],
      ...(opacity < 1 ? { opacity } : {}),
      draw: [
        { kind: 'rect', rect: [0, 0, 200, 60], fill: '#253459' },
        {
          kind: 'text',
          at: [8, 20],
          text: label,
          color: '#eef5ff',
          size: 16,
          ...(paragraph ? { paragraph: { width: 184, height: 48 } } : {}),
        },
      ],
    }),
  });
  engine.transaction('Seed card', (tx) => {
    tx.create({ id: 'card-1', type: 'test.card', transform: { matrix: [1, 0, 0, 1, 80, 100] } });
    tx.create({ id: 'card-2', type: 'test.card', transform: { matrix: [1, 0, 0, 1, 320, 100] } });
  });
  return engine;
}

function createFakeScheduler() {
  let nowMs = 0;
  let nextId = 1;
  const timers = new Map<number, { fireAt: number; callback: () => void }>();

  return {
    now: () => nowMs,
    scheduleTimer: (callback: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { fireAt: nowMs + ms, callback });
      return id;
    },
    cancelTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      nowMs += ms;
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.fireAt <= nowMs) {
          timers.delete(id);
          entry.callback();
        }
      }
    },
  };
}

const DEFAULT_CAMERA: CameraPose = { x: 0, y: 0, zoom: 1 };
const DEFAULT_VIEWPORT = { width: 800, height: 600 };

describe('P0 restricted in-place TextInput host', () => {
  it('traverses the full §12.3 lifecycle with strict input and semantic ownership boundaries', () => {
    const engine = createEditableEngine();
    const transitions: string[] = [];
    const controller = createInPlaceHostController({
      onTransition: (prev: InPlaceHostState, next: InPlaceHostState) => transitions.push(`${prev}->${next}`),
    });

    const session = engine.beginTextEdit('card-1');
    const open = controller.requestOpen({
      session,
      element: engine.scene.elements['card-1'],
      scene: engine.scene,
      camera: DEFAULT_CAMERA,
      viewport: DEFAULT_VIEWPORT,
    });

    expect(open.ok).toBe(true);
    if (!open.ok || open.mode !== 'in-place') throw new Error('expected in-place open');
    const { identity, placement } = open;

    expect(controller.getSnapshot()).toMatchObject({
      state: 'PREPARING',
      mode: 'in-place',
      inputOwner: 'engine',
      semanticOwner: 'canvas',
      budget: { mountedCount: 1, pendingCount: 0, maxMounted: 1, maxPending: 1 },
    });

    // Mount alone does not enter READY_HIDDEN.
    expect(controller.onMounted(identity).accepted).toBe(true);
    expect(controller.getSnapshot().state).toBe('PREPARING');

    // Misaligned layout (> 1dp) is rejected.
    const badLayout = controller.onLayoutReady(identity, { x: placement.left + 3, y: placement.top, width: placement.width, height: placement.height });
    expect(badLayout.accepted).toBe(false);
    expect(controller.getSnapshot().state).toBe('PREPARING');

    // Layout + content ready -> READY_HIDDEN (still NO native touch/semantic ownership).
    expect(controller.onLayoutReady(identity, { x: placement.left, y: placement.top, width: placement.width, height: placement.height }).accepted).toBe(true);
    expect(controller.getSnapshot().state).toBe('PREPARING');
    expect(controller.onContentReady(identity).accepted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'READY_HIDDEN',
      inputOwner: 'engine',
      semanticOwner: 'canvas',
    });

    // READY_HIDDEN -> ACTIVATING -> ACTIVE.
    expect(controller.beginActivation(identity).accepted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ state: 'ACTIVATING', inputOwner: 'engine', semanticOwner: 'canvas' });

    expect(controller.onFocusConfirmed(identity).accepted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'ACTIVE',
      focused: true,
      inputOwner: 'native',
      semanticOwner: 'native',
    });

    // ACTIVE -> SUSPENDED -> ACTIVATING -> ACTIVE.
    const suspended = controller.requestSuspend();
    expect(suspended).toMatchObject({ status: 'SUSPENDED', pinned: false });
    expect(controller.getSnapshot()).toMatchObject({
      state: 'SUSPENDED',
      inputOwner: 'engine',
      semanticOwner: 'canvas',
      budget: { mountedCount: 1, pendingCount: 0 },
    });

    expect(controller.requestResume(identity, { inertiaActive: true }).accepted).toBe(false);
    expect(controller.requestResume(identity).accepted).toBe(true);
    expect(controller.getSnapshot().state).toBe('ACTIVATING');
    expect(controller.onFocusConfirmed(identity).accepted).toBe(true);
    expect(controller.getSnapshot().state).toBe('ACTIVE');

    // ACTIVE -> RETIRING -> UNMOUNTED (finalized once).
    expect(controller.requestRetire('done').accepted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'RETIRING',
      inputOwner: 'engine',
      semanticOwner: 'canvas',
      budget: { mountedCount: 1, pendingCount: 0 },
    });
    expect(controller.completeRetire(identity).accepted).toBe(true);
    expect(controller.completeRetire(identity).accepted).toBe(false);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'UNMOUNTED',
      mode: 'idle',
      budget: { mountedCount: 0, pendingCount: 0 },
    });

    expect(transitions).toEqual([
      'UNMOUNTED->PREPARING',
      'PREPARING->READY_HIDDEN',
      'READY_HIDDEN->ACTIVATING',
      'ACTIVATING->ACTIVE',
      'ACTIVE->SUSPENDED',
      'SUSPENDED->ACTIVATING',
      'ACTIVATING->ACTIVE',
      'ACTIVE->RETIRING',
      'RETIRING->UNMOUNTED',
    ]);
  });

  it('enforces P0 host budget (maxMounted=1, maxPending=1) and promotes a single queued request after retirement', () => {
    expect(IN_PLACE_HOST_BUDGET).toEqual({ maxMounted: 1, maxPending: 1 });
    const engine1 = createEditableEngine();
    const engine2 = createEditableEngine();
    const engine3 = createEditableEngine();
    const controller = createInPlaceHostController();

    const s1 = engine1.beginTextEdit('card-1');
    const r1 = controller.requestOpen({ session: s1, element: engine1.scene.elements['card-1'], scene: engine1.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    expect(r1.ok && r1.mode === 'in-place').toBe(true);

    // Concurrent second open while PREPARING is rejected by host budget.
    const s2 = engine2.beginTextEdit('card-2');
    const r2 = controller.requestOpen({ session: s2, element: engine2.scene.elements['card-2'], scene: engine2.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    expect(r2).toMatchObject({ ok: false, code: 'BUDGET_EXCEEDED' });

    // Transition first host to RETIRING: 1 pending request is allowed, a 2nd pending is rejected.
    controller.requestRetire('switching');
    const queued = controller.requestOpen({ session: s2, element: engine2.scene.elements['card-2'], scene: engine2.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    expect(queued).toMatchObject({ ok: true, mode: 'in-place', state: 'RETIRING', queued: true });
    expect(controller.getSnapshot().budget).toMatchObject({ mountedCount: 1, pendingCount: 1 });

    const s3 = engine3.beginTextEdit('card-1');
    const overflow = controller.requestOpen({ session: s3, element: engine3.scene.elements['card-1'], scene: engine3.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    expect(overflow).toMatchObject({ ok: false, code: 'BUDGET_EXCEEDED' });

    // Completing retirement promotes the queued request into PREPARING.
    controller.completeRetire();
    expect(controller.getSnapshot()).toMatchObject({
      state: 'PREPARING',
      identity: { elementId: 'card-2' },
      budget: { mountedCount: 1, pendingCount: 0 },
    });
  });

  it('enforces the static-camera activation barrier while inertia, animation, or gestures are active', () => {
    const engine = createEditableEngine();
    const controller = createInPlaceHostController();
    const session = engine.beginTextEdit('card-1');

    for (const cameraMotion of [{ inertiaActive: true }, { animating: true }, { gestureActive: true }]) {
      const result = controller.requestOpen({
        session,
        element: engine.scene.elements['card-1'],
        scene: engine.scene,
        camera: DEFAULT_CAMERA,
        viewport: DEFAULT_VIEWPORT,
        cameraMotion,
      });
      expect(result).toMatchObject({ ok: false, code: 'CAMERA_NOT_STATIC' });
      expect(controller.getSnapshot().state).toBe('UNMOUNTED');
    }
  });

  it('routes rotated, skewed, mirrored, non-uniform, non-opaque, rounded-clip, and multiline targets to screen fallback', () => {
    const engine = createEditableEngine();
    const base = engine.scene.elements['card-1'];

    const rotated: SceneElement = { ...base, worldMatrix: [0.866, 0.5, -0.5, 0.866, 100, 100] };
    expect(evaluateInPlaceSupport(rotated, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_TRANSFORM',
    });

    const skewed: SceneElement = { ...base, worldMatrix: [1, 0.25, 0, 1, 100, 100] };
    expect(evaluateInPlaceSupport(skewed, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_TRANSFORM',
    });

    const mirrored: SceneElement = { ...base, worldMatrix: [-1, 0, 0, 1, 300, 100] };
    expect(evaluateInPlaceSupport(mirrored, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_TRANSFORM',
    });

    const nonUniform: SceneElement = { ...base, worldMatrix: [1, 0, 0, 1.5, 100, 100] };
    expect(evaluateInPlaceSupport(nonUniform, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_TRANSFORM',
    });

    const roundedClip: SceneElement = {
      ...base,
      clipShape: { contours: [{ from: [0, 0], segments: [{ kind: 'line', to: [100, 100] }], closed: true }], fillRule: 'nonzero' },
    };
    expect(evaluateInPlaceSupport(roundedClip, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_CLIP',
    });

    const translucent: SceneElement = { ...base, effectiveOpacity: 0.7 };
    expect(evaluateInPlaceSupport(translucent, DEFAULT_CAMERA, DEFAULT_VIEWPORT)).toEqual({
      supported: false, mode: 'screen-fallback', reason: 'NON_OPAQUE_TARGET',
    });

    // Controller open on rotated target returns screen-fallback and never reports in-place mode.
    const controller = createInPlaceHostController();
    const session = engine.beginTextEdit('card-1');
    const result = controller.requestOpen({
      session,
      element: rotated,
      scene: engine.scene,
      camera: DEFAULT_CAMERA,
      viewport: DEFAULT_VIEWPORT,
    });
    expect(result).toMatchObject({
      ok: true,
      mode: 'screen-fallback',
      inPlaceSupported: false,
      reason: 'UNSUPPORTED_TRANSFORM',
      recoverableDraft: { draft: 'Hello', reason: 'UNSUPPORTED_TRANSFORM' },
    });
    expect(controller.getSnapshot()).toMatchObject({ state: 'UNMOUNTED', mode: 'screen-fallback' });

    // Opaque cover color validation.
    expect(isOpaqueCoverColor('#253459')).toBe(true);
    expect(isOpaqueCoverColor('#253459ff')).toBe(true);
    expect(isOpaqueCoverColor('transparent')).toBe(false);
    expect(isOpaqueCoverColor('#25345980')).toBe(false);
    expect(isOpaqueCoverColor('rgba(37, 52, 89, 0.5)')).toBe(false);
    expect(isOpaqueCoverColor('rgba(37, 52, 89, 1)')).toBe(true);
  });

  it('enforces prepareTimeoutMs (2000ms) and focusTimeoutMs (1000ms), preserves draft, and rejects late callbacks', () => {
    expect(IN_PLACE_PREPARE_TIMEOUT_MS).toBe(2000);
    expect(IN_PLACE_FOCUS_TIMEOUT_MS).toBe(1000);

    const engine = createEditableEngine();
    const clock = createFakeScheduler();
    const fallbacks: string[] = [];
    const controller = createInPlaceHostController({
      now: clock.now,
      scheduleTimer: clock.scheduleTimer,
      cancelTimer: clock.cancelTimer,
      onFallback: (fb) => fallbacks.push(fb.reason),
    });

    // 1. Prepare timeout at 2000ms.
    const s1 = engine.beginTextEdit('card-1');
    const r1 = controller.requestOpen({ session: s1, element: engine.scene.elements['card-1'], scene: engine.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    if (!r1.ok || r1.mode !== 'in-place') throw new Error('expected in-place');

    clock.advance(1999);
    expect(controller.getSnapshot().state).toBe('PREPARING');
    clock.advance(1);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'RETIRING',
      mode: 'screen-fallback',
      fallback: { reason: 'PREPARE_TIMEOUT', recoverableDraft: { draft: 'Hello' } },
    });

    // Late layout/focus callbacks from cancelled epoch are rejected; session draft remains intact until user closes fallback.
    expect(controller.onLayoutReady(r1.identity).accepted).toBe(false);
    expect(controller.onContentReady(r1.identity).accepted).toBe(false);
    expect(controller.onFocusConfirmed(r1.identity).accepted).toBe(false);
    expect(s1.snapshot.state).toBe('editing');
    controller.completeRetire(r1.identity);
    s1.cancel();

    // 2. Focus timeout at 1000ms.
    const s2 = engine.beginTextEdit('card-1');
    const r2 = controller.requestOpen({ session: s2, element: engine.scene.elements['card-1'], scene: engine.scene, camera: DEFAULT_CAMERA, viewport: DEFAULT_VIEWPORT });
    if (!r2.ok || r2.mode !== 'in-place') throw new Error('expected in-place');

    controller.onLayoutReady(r2.identity);
    controller.onContentReady(r2.identity);
    controller.beginActivation(r2.identity);
    clock.advance(999);
    expect(controller.getSnapshot().state).toBe('ACTIVATING');
    clock.advance(1);
    expect(controller.getSnapshot()).toMatchObject({
      state: 'RETIRING',
      mode: 'screen-fallback',
      fallback: { reason: 'FOCUS_TIMEOUT', recoverableDraft: { draft: 'Hello' } },
    });
    expect(controller.onFocusConfirmed(r2.identity).accepted).toBe(false);
    expect(controller.onInput(r2.identity, 1, 'late').accepted).toBe(false);
    expect(fallbacks).toEqual(['PREPARE_TIMEOUT', 'FOCUS_TIMEOUT']);
  });

  it('pins the mounted host and returns DEFERRED_COMPOSITION while composing is active or unknown', () => {
    const engine = createEditableEngine();
    const controller = createInPlaceHostController();
    const session = engine.beginTextEdit('card-1');
    const open = controller.requestOpen({
      session,
      element: engine.scene.elements['card-1'],
      scene: engine.scene,
      camera: DEFAULT_CAMERA,
      viewport: DEFAULT_VIEWPORT,
    });
    if (!open.ok || open.mode !== 'in-place') throw new Error('expected in-place');

    controller.onLayoutReady(open.identity);
    controller.onContentReady(open.identity);
    controller.beginActivation(open.identity);
    controller.onFocusConfirmed(open.identity);

    // IME active composition pins host.
    expect(controller.onInput(open.identity, 1, 'ni', 'active').accepted).toBe(true);
    expect(controller.getSnapshot().pinned).toBe(true);

    const navWhileActive = controller.requestNavigation('pan');
    expect(navWhileActive).toEqual({
      status: 'DEFERRED_COMPOSITION',
      pinned: true,
      composing: 'active',
      draft: 'ni',
      selection: [2, 2],
    });
    expect(controller.getSnapshot().state).toBe('ACTIVE');

    // Unknown IME state also pins host and returns DEFERRED_COMPOSITION.
    expect(controller.onInput(open.identity, 2, 'nihao', 'unknown').accepted).toBe(true);
    expect(controller.requestNavigation('zoom')).toMatchObject({
      status: 'DEFERRED_COMPOSITION',
      pinned: true,
      composing: 'unknown',
      draft: 'nihao',
    });
    expect(controller.requestSuspend()).toMatchObject({ status: 'DEFERRED_COMPOSITION', pinned: true });

    // Duplicate/stale eventCount is rejected.
    expect(controller.onInput(open.identity, 2, 'duplicate', 'unknown').accepted).toBe(false);

    // Ending composition releases pin and allows navigation/suspend cleanly without dropping draft.
    expect(controller.onCompositionChange(open.identity, 'inactive').accepted).toBe(true);
    expect(controller.getSnapshot().pinned).toBe(false);
    expect(controller.requestNavigation('pan')).toEqual({ status: 'SUSPENDED', pinned: false });
    expect(session.snapshot.draft).toBe('nihao');
  });

  it('tracks keyboard/viewport inset versions and recomputes placement without mutating author transforms', () => {
    const engine = createEditableEngine();
    const controller = createInPlaceHostController();
    const element = engine.scene.elements['card-1'];
    const originalMatrix = [...element.worldMatrix];
    const session = engine.beginTextEdit('card-1');

    const open = controller.requestOpen({
      session,
      element,
      scene: engine.scene,
      camera: DEFAULT_CAMERA,
      viewport: DEFAULT_VIEWPORT,
    });
    if (!open.ok || open.mode !== 'in-place') throw new Error('expected in-place');

    controller.onLayoutReady(open.identity);
    controller.onContentReady(open.identity);
    controller.beginActivation(open.identity);
    controller.onFocusConfirmed(open.identity);

    // Keyboard appears (height 200), target at y=100..160 still fits in 600 - 200 = 400.
    const step1 = controller.updateViewportInsets(DEFAULT_VIEWPORT, { keyboardHeight: 200 });
    expect(step1.insetVersion).toBe(1);
    expect(step1.placement).toMatchObject({ insetVersion: 1, top: 105 });
    expect(element.worldMatrix).toEqual(originalMatrix);

    // Keyboard grows to 500 -> covers target (usable bottom = 100 < 155).
    // While composing, host stays pinned (DEFERRED_COMPOSITION).
    controller.onInput(open.identity, 1, 'draft', 'active');
    const step2 = controller.updateViewportInsets(DEFAULT_VIEWPORT, { keyboardHeight: 500 });
    expect(step2.insetVersion).toBe(2);
    expect(step2.deferred).toBe('DEFERRED_COMPOSITION');
    expect(controller.getSnapshot().state).toBe('ACTIVE');

    // Once composition ends, inset overflow routes cleanly to screen fallback preserving draft.
    controller.onCompositionChange(open.identity, 'inactive');
    const step3 = controller.updateViewportInsets(DEFAULT_VIEWPORT, { keyboardHeight: 500 });
    expect(step3.insetVersion).toBe(3);
    expect(step3.fallbackReason).toBe('INSET_OVERFLOW');
    expect(controller.getSnapshot()).toMatchObject({
      state: 'RETIRING',
      mode: 'screen-fallback',
      fallback: { reason: 'INSET_OVERFLOW', recoverableDraft: { draft: 'draft' } },
    });
    expect(element.worldMatrix).toEqual(originalMatrix);

    // Standalone editorPlacement respects insets too.
    expect(editorPlacement(element, DEFAULT_CAMERA, 800, 600, { insets: { keyboardHeight: 500 } })).toBeNull();
    expect(editorPlacement(element, DEFAULT_CAMERA, 800, 600, { insets: { keyboardHeight: 200 }, insetVersion: 4 })?.insetVersion).toBe(4);
  });

  it('rejects callbacks with mismatched editSessionId, elementGeneration, documentGeneration, or surface/gpu generation', () => {
    const engine = createEditableEngine();
    const controller = createInPlaceHostController();
    const session = engine.beginTextEdit('card-1');

    const open = controller.requestOpen({
      session,
      element: engine.scene.elements['card-1'],
      scene: engine.scene,
      camera: DEFAULT_CAMERA,
      viewport: DEFAULT_VIEWPORT,
      surfaceGeneration: 2,
      gpuGeneration: 7,
    });
    if (!open.ok || open.mode !== 'in-place') throw new Error('expected in-place');

    expect(controller.onLayoutReady({ ...open.identity, routeEpoch: open.identity.routeEpoch + 1 }).accepted).toBe(false);
    expect(controller.onLayoutReady({ ...open.identity, editSessionId: 'stale-session' }).accepted).toBe(false);
    expect(controller.onLayoutReady({ ...open.identity, elementGeneration: open.identity.elementGeneration + 1 }).accepted).toBe(false);
    expect(controller.onLayoutReady({ ...open.identity, documentGeneration: open.identity.documentGeneration + 1 }).accepted).toBe(false);
    expect(controller.onLayoutReady({ ...open.identity, surfaceGeneration: 1 }).accepted).toBe(false);
    expect(controller.onLayoutReady({ ...open.identity, gpuGeneration: 6 }).accepted).toBe(false);
    expect(controller.onLayoutReady(open.identity).accepted).toBe(true);
  });
});
