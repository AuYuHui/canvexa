import {
  isScenePointVisible, screenToWorld,
  type CameraPose, type Point, type SceneElement, type SceneSnapshot, type SceneStamp, type TextEditSession, type TextInputUpdate,
} from '@canvexa/core';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ComponentRef, type Ref } from 'react';
import { Keyboard, PixelRatio, StyleSheet, TextInput, View, type KeyboardEvent, type TextInputProps } from 'react-native';
import { NativeFallbackTextEditor } from './native-screen-input.js';

export const IN_PLACE_HOST_BUDGET = Object.freeze({ maxMounted: 1 as const, maxPending: 1 as const });
export const IN_PLACE_PREPARE_TIMEOUT_MS = 2000;
export const IN_PLACE_FOCUS_TIMEOUT_MS = 1000;
export const IN_PLACE_DEFAULT_COVER_COLOR = '#253459';

const TRANSFORM_EPSILON = 1e-6;
const DEFAULT_PADDING_X = 8;
const DEFAULT_PADDING_Y = 5;
const DEFAULT_MIN_WIDTH = 55;
const DEFAULT_MIN_HEIGHT = 24;
const DEFAULT_MAX_SCALE = 3;
const DEFAULT_FONT_SIZE = 16;
const DEFAULT_MIN_FONT_SIZE = 12;

export type InPlaceHostState = 'UNMOUNTED' | 'PREPARING' | 'READY_HIDDEN' | 'ACTIVATING' | 'ACTIVE' | 'SUSPENDED' | 'RETIRING';

export type InPlaceFallbackReason =
  | 'ELEMENT_NOT_FOUND' | 'ELEMENT_NOT_EDITABLE' | 'MISSING_BOUNDS' | 'CAMERA_NOT_STATIC'
  | 'UNSUPPORTED_TRANSFORM' | 'NON_OPAQUE_TARGET' | 'UNSUPPORTED_CLIP' | 'UNSUPPORTED_BLEND_OR_MASK'
  | 'CLIPPED_BY_ANCESTOR' | 'OUT_OF_VIEWPORT_OR_SIZE' | 'MULTILINE_SCREEN_FALLBACK'
  | 'PREPARE_TIMEOUT' | 'FOCUS_TIMEOUT' | 'INSET_OVERFLOW' | 'GEOMETRY_CHANGED' | 'EXTERNAL_CONFLICT';

export type InPlaceNavigationKind = 'pan' | 'pinch' | 'zoom' | 'fit' | 'camera-animation' | 'suspend' | 'screen-handoff' | 'document-undo';

export interface InPlaceViewport { readonly width: number; readonly height: number }
export interface InPlaceViewportInsets { readonly top?: number; readonly right?: number; readonly bottom?: number; readonly left?: number; readonly keyboardHeight?: number }
export interface NormalizedViewportInsets { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number; readonly keyboardHeight: number }
export interface InPlaceCameraMotionState { readonly inertiaActive?: boolean; readonly animating?: boolean; readonly gestureActive?: boolean }

export interface EditorPlacementOptions {
  readonly insets?: InPlaceViewportInsets;
  readonly insetVersion?: number;
  readonly paddingX?: number;
  readonly paddingY?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly maxScale?: number;
  readonly baseFontSize?: number;
  readonly minFontSize?: number;
}

export interface EditorPlacement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
  readonly insetVersion: number;
}

export interface InPlaceHostIdentity {
  readonly editSessionId: string;
  readonly routeEpoch: number;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly documentGeneration: number;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
}

export interface InPlaceRecoverableDraft {
  readonly identity: InPlaceHostIdentity;
  readonly draft: string;
  readonly selection: readonly [number, number];
  readonly reason: InPlaceFallbackReason;
  readonly preservedAt: number;
}

export type InPlaceSupportEvaluation =
  | { readonly supported: true; readonly mode: 'in-place'; readonly placement: EditorPlacement }
  | { readonly supported: false; readonly mode: 'screen-fallback'; readonly reason: InPlaceFallbackReason };

export interface InPlaceOpenRequest {
  readonly session: TextEditSession;
  readonly element: SceneElement | undefined;
  readonly scene?: SceneSnapshot;
  readonly camera: CameraPose;
  readonly viewport: InPlaceViewport;
  readonly insets?: InPlaceViewportInsets;
  readonly cameraMotion?: InPlaceCameraMotionState;
  readonly editSessionId?: string;
  readonly surfaceGeneration?: number;
  readonly gpuGeneration?: number;
  readonly multiline?: boolean;
  readonly allowMultilineInPlace?: boolean;
  readonly placementOptions?: Omit<EditorPlacementOptions, 'insets' | 'insetVersion'>;
}

export type InPlaceOpenResult =
  | { readonly ok: true; readonly mode: 'in-place'; readonly state: 'PREPARING' | 'RETIRING'; readonly identity: InPlaceHostIdentity; readonly placement: EditorPlacement; readonly queued: boolean }
  | { readonly ok: true; readonly mode: 'screen-fallback'; readonly inPlaceSupported: false; readonly reason: InPlaceFallbackReason; readonly session: TextEditSession; readonly recoverableDraft: InPlaceRecoverableDraft }
  | { readonly ok: false; readonly code: 'BUDGET_EXCEEDED' | 'CAMERA_NOT_STATIC' | 'INVALID_SESSION'; readonly reason: string };

export type InPlaceNavigationResult =
  | { readonly status: 'DEFERRED_COMPOSITION'; readonly pinned: true; readonly composing: 'active' | 'unknown'; readonly draft: string; readonly selection: readonly [number, number] }
  | { readonly status: 'SUSPENDED' | 'RETIRING' | 'IDLE'; readonly pinned: false; readonly recoverableDraft?: InPlaceRecoverableDraft };

export interface InPlaceSignalResult {
  readonly accepted: boolean;
  readonly state: InPlaceHostState;
  readonly reason?: string;
  readonly shouldCommit?: boolean;
}

export interface InPlaceHostBudgetSnapshot {
  readonly mountedCount: 0 | 1;
  readonly pendingCount: 0 | 1;
  readonly maxMounted: 1;
  readonly maxPending: 1;
}

export interface InPlaceFallbackDescriptor {
  readonly reason: InPlaceFallbackReason;
  readonly recoverableDraft: InPlaceRecoverableDraft;
  readonly session: TextEditSession;
}

export interface InPlaceHostSnapshot {
  readonly state: InPlaceHostState;
  readonly mode: 'idle' | 'in-place' | 'screen-fallback';
  readonly identity: InPlaceHostIdentity | null;
  readonly placement: EditorPlacement | null;
  readonly insetVersion: number;
  readonly insets: NormalizedViewportInsets;
  readonly layoutReady: boolean;
  readonly contentReady: boolean;
  readonly focused: boolean;
  readonly pinned: boolean;
  readonly inputOwner: 'engine' | 'native';
  readonly semanticOwner: 'canvas' | 'native';
  readonly budget: InPlaceHostBudgetSnapshot;
  readonly fallback: InPlaceFallbackDescriptor | null;
  readonly retiringTo: SceneStamp | null;
  readonly lastError: string | null;
}

export interface InPlaceHostControllerOptions {
  readonly prepareTimeoutMs?: number;
  readonly focusTimeoutMs?: number;
  readonly now?: () => number;
  readonly scheduleTimer?: (callback: () => void, ms: number) => unknown;
  readonly cancelTimer?: (handle: unknown) => void;
  readonly onTransition?: (previous: InPlaceHostState, next: InPlaceHostState, snapshot: InPlaceHostSnapshot) => void;
  readonly onFallback?: (fallback: InPlaceFallbackDescriptor) => void;
}

export interface InPlaceHostController {
  getSnapshot(): InPlaceHostSnapshot;
  subscribe(listener: (snapshot: InPlaceHostSnapshot) => void): () => void;
  requestOpen(request: InPlaceOpenRequest): InPlaceOpenResult;
  onMounted(identity: InPlaceHostIdentity): InPlaceSignalResult;
  onLayoutReady(identity: InPlaceHostIdentity, measured?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): InPlaceSignalResult;
  onContentReady(identity: InPlaceHostIdentity): InPlaceSignalResult;
  beginActivation(identity: InPlaceHostIdentity): InPlaceSignalResult;
  onFocusConfirmed(identity: InPlaceHostIdentity): InPlaceSignalResult;
  onInput(identity: InPlaceHostIdentity, eventCount: number, text: string, composing?: TextInputUpdate['composing']): InPlaceSignalResult;
  onSelectionChange(identity: InPlaceHostIdentity, start: number, end: number): InPlaceSignalResult;
  onCompositionChange(identity: InPlaceHostIdentity, composing: TextInputUpdate['composing']): InPlaceSignalResult;
  onBlur(identity: InPlaceHostIdentity): InPlaceSignalResult;
  onEndEditing(identity: InPlaceHostIdentity, text: string, commitRequested?: boolean): InPlaceSignalResult;
  requestSuspend(options?: { readonly rawTouchEnded?: boolean }): InPlaceNavigationResult;
  requestResume(identity: InPlaceHostIdentity, cameraMotion?: InPlaceCameraMotionState): InPlaceSignalResult;
  requestNavigation(kind: InPlaceNavigationKind, options?: { readonly preferScreenFallback?: boolean; readonly rawTouchEnded?: boolean }): InPlaceNavigationResult;
  updateViewportInsets(
    viewport: InPlaceViewport,
    insets: InPlaceViewportInsets,
    context?: { readonly element?: SceneElement; readonly scene?: SceneSnapshot; readonly camera?: CameraPose },
  ): { readonly insetVersion: number; readonly placement: EditorPlacement | null; readonly deferred?: 'DEFERRED_COMPOSITION'; readonly fallbackReason?: InPlaceFallbackReason };
  requestRetire(reason?: string, targetStamp?: SceneStamp): InPlaceSignalResult;
  confirmPresentation(stamp: SceneStamp, routeEpoch?: number): InPlaceSignalResult;
  completeRetire(identity?: InPlaceHostIdentity): InPlaceSignalResult;
  dispose(): void;
}

function normalizeInsets(insets?: InPlaceViewportInsets): NormalizedViewportInsets {
  const top = Math.max(0, Number.isFinite(insets?.top) ? insets!.top! : 0);
  const right = Math.max(0, Number.isFinite(insets?.right) ? insets!.right! : 0);
  const left = Math.max(0, Number.isFinite(insets?.left) ? insets!.left! : 0);
  const keyboardHeight = Math.max(0, Number.isFinite(insets?.keyboardHeight) ? insets!.keyboardHeight! : 0);
  const baseBottom = Math.max(0, Number.isFinite(insets?.bottom) ? insets!.bottom! : 0);
  return Object.freeze({ top, right, bottom: Math.max(baseBottom, keyboardHeight), left, keyboardHeight });
}

export function isCameraStaticForInPlace(cameraMotion?: InPlaceCameraMotionState): boolean {
  return !cameraMotion?.inertiaActive && !cameraMotion?.animating && !cameraMotion?.gestureActive;
}

export function isOpaqueCoverColor(color: string): boolean {
  const trimmed = color.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent') return false;
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 6) return /^[0-9a-f]+$/.test(hex);
    if (hex.length === 4) return /^[0-9a-f]{3}f$/.test(hex);
    if (hex.length === 8) return /^[0-9a-f]{6}ff$/.test(hex);
    return false;
  }
  if (trimmed.startsWith('rgb(')) return true;
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/.exec(trimmed);
  return rgba ? Number(rgba[1]) >= 1 : true;
}

export function editorPlacement(
  element: SceneElement, camera: CameraPose, width: number, height: number, options?: EditorPlacementOptions,
): EditorPlacement | null {
  const [a, b, c, d, x, y] = element.worldMatrix;
  const bounds = element.bounds;
  if (!bounds || !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)
    || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(camera.zoom) || camera.zoom <= 0) return null;
  if (a <= 0 || d <= 0 || Math.abs(a - d) > TRANSFORM_EPSILON || Math.abs(b) > TRANSFORM_EPSILON || Math.abs(c) > TRANSFORM_EPSILON) return null;
  const insets = normalizeInsets(options?.insets);
  const paddingX = options?.paddingX ?? DEFAULT_PADDING_X;
  const paddingY = options?.paddingY ?? DEFAULT_PADDING_Y;
  const minWidth = options?.minWidth ?? DEFAULT_MIN_WIDTH;
  const minHeight = options?.minHeight ?? DEFAULT_MIN_HEIGHT;
  const maxScale = options?.maxScale ?? DEFAULT_MAX_SCALE;
  const [localX, localY, localWidth, localHeight] = bounds;
  const scale = a * camera.zoom;
  const left = camera.x + x * camera.zoom + (localX + paddingX) * scale;
  const top = camera.y + y * camera.zoom + (localY + paddingY) * scale;
  const editWidth = (localWidth - paddingX * 2) * scale;
  const editHeight = (localHeight - paddingY * 2) * scale;
  if (left < insets.left || top < insets.top || editWidth < minWidth || editHeight < minHeight
    || left + editWidth > width - insets.right || top + editHeight > height - insets.bottom || scale > maxScale) return null;
  return Object.freeze({
    left, top, width: editWidth, height: editHeight,
    fontSize: Math.max(options?.minFontSize ?? DEFAULT_MIN_FONT_SIZE, (options?.baseFontSize ?? DEFAULT_FONT_SIZE) * scale),
    insetVersion: options?.insetVersion ?? 0,
  });
}

export function evaluateInPlaceSupport(
  element: SceneElement | undefined,
  camera: CameraPose,
  viewport: InPlaceViewport,
  options?: {
    readonly scene?: SceneSnapshot;
    readonly insets?: InPlaceViewportInsets;
    readonly insetVersion?: number;
    readonly multiline?: boolean;
    readonly allowMultilineInPlace?: boolean;
    readonly placementOptions?: Omit<EditorPlacementOptions, 'insets' | 'insetVersion'>;
  },
): InPlaceSupportEvaluation {
  if (!element) return { supported: false, mode: 'screen-fallback', reason: 'ELEMENT_NOT_FOUND' };
  if (!element.textEditable) return { supported: false, mode: 'screen-fallback', reason: 'ELEMENT_NOT_EDITABLE' };
  if (!element.bounds) return { supported: false, mode: 'screen-fallback', reason: 'MISSING_BOUNDS' };
  const isMultiline = options?.multiline ?? element.draw.some((draw) => draw.kind === 'text' && !!draw.paragraph);
  if (isMultiline && !options?.allowMultilineInPlace) return { supported: false, mode: 'screen-fallback', reason: 'MULTILINE_SCREEN_FALLBACK' };
  const [a, b, c, d] = element.worldMatrix;
  if (a <= 0 || d <= 0 || Math.abs(a - d) > TRANSFORM_EPSILON || Math.abs(b) > TRANSFORM_EPSILON || Math.abs(c) > TRANSFORM_EPSILON) {
    return { supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_TRANSFORM' };
  }
  if ((element.effectiveOpacity !== undefined && element.effectiveOpacity < 1)
    || (element.opacity !== undefined && element.opacity < 1)) {
    return { supported: false, mode: 'screen-fallback', reason: 'NON_OPAQUE_TARGET' };
  }
  if (element.clipShape || element.clipChain?.some((id) => options?.scene?.elements[id]?.clipShape)) {
    return { supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_CLIP' };
  }
  if (element.draw.some((draw) => draw.kind === 'shape' && (draw.mask !== undefined || draw.effects?.blend !== undefined))) {
    return { supported: false, mode: 'screen-fallback', reason: 'UNSUPPORTED_BLEND_OR_MASK' };
  }
  const placement = editorPlacement(element, camera, viewport.width, viewport.height, {
    ...options?.placementOptions, insets: options?.insets, insetVersion: options?.insetVersion ?? 0,
  });
  if (!placement) return { supported: false, mode: 'screen-fallback', reason: 'OUT_OF_VIEWPORT_OR_SIZE' };
  if (element.clipChain?.length && options?.scene) {
    const corners: readonly Point[] = [
      [placement.left, placement.top], [placement.left + placement.width, placement.top],
      [placement.left, placement.top + placement.height], [placement.left + placement.width, placement.top + placement.height],
    ];
    if (!corners.every((corner) => isScenePointVisible(options.scene!, element.id, screenToWorld(camera, corner)))) {
      return { supported: false, mode: 'screen-fallback', reason: 'CLIPPED_BY_ANCESTOR' };
    }
  }
  return { supported: true, mode: 'in-place', placement };
}

function createIdentity(
  session: TextEditSession, request: Pick<InPlaceOpenRequest, 'editSessionId' | 'surfaceGeneration' | 'gpuGeneration'>,
): InPlaceHostIdentity {
  const { elementId, elementGeneration, documentGeneration, routeEpoch } = session.snapshot;
  const editSessionId = request.editSessionId ?? `${documentGeneration}:${elementId}:${elementGeneration}:${routeEpoch}`;
  return Object.freeze({
    editSessionId, routeEpoch, elementId, elementGeneration, documentGeneration,
    ...(request.surfaceGeneration !== undefined ? { surfaceGeneration: request.surfaceGeneration } : {}),
    ...(request.gpuGeneration !== undefined ? { gpuGeneration: request.gpuGeneration } : {}),
  });
}

function matchesIdentity(active: InPlaceHostIdentity | null, candidate: InPlaceHostIdentity): boolean {
  if (!active || active.editSessionId !== candidate.editSessionId || active.routeEpoch !== candidate.routeEpoch
    || active.elementId !== candidate.elementId || active.elementGeneration !== candidate.elementGeneration
    || active.documentGeneration !== candidate.documentGeneration) return false;
  if (active.surfaceGeneration !== undefined && candidate.surfaceGeneration !== active.surfaceGeneration) return false;
  if (active.gpuGeneration !== undefined && candidate.gpuGeneration !== active.gpuGeneration) return false;
  return true;
}

function isComposingPinned(session: TextEditSession | null): 'active' | 'unknown' | null {
  if (!session) return null;
  const { state, composing } = session.snapshot;
  if (state !== 'editing') return null;
  return composing === 'active' || composing === 'unknown' ? composing : null;
}

export function createInPlaceHostController(options: InPlaceHostControllerOptions = {}): InPlaceHostController {
  const prepareTimeoutMs = options.prepareTimeoutMs ?? IN_PLACE_PREPARE_TIMEOUT_MS;
  const focusTimeoutMs = options.focusTimeoutMs ?? IN_PLACE_FOCUS_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const scheduleTimer = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelTimer = options.cancelTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const listeners = new Set<(snapshot: InPlaceHostSnapshot) => void>();
  const cancelledEpochs = new Set<number>();

  let state: InPlaceHostState = 'UNMOUNTED';
  let mode: InPlaceHostSnapshot['mode'] = 'idle';
  let activeSession: TextEditSession | null = null;
  let activeIdentity: InPlaceHostIdentity | null = null;
  let activePlacement: EditorPlacement | null = null;
  let activeElement: SceneElement | undefined;
  let activeScene: SceneSnapshot | undefined;
  let activeCamera: CameraPose | undefined;
  let activePlacementOptions: Omit<EditorPlacementOptions, 'insets' | 'insetVersion'> | undefined;
  let activeMultiline: boolean | undefined;
  let activeAllowMultilineInPlace: boolean | undefined;
  let pendingRequest: { readonly request: InPlaceOpenRequest; readonly identity: InPlaceHostIdentity; readonly placement: EditorPlacement } | null = null;
  let insets: NormalizedViewportInsets = normalizeInsets();
  let insetVersion = 0;
  let layoutReady = false;
  let contentReady = false;
  let focused = false;
  let eventCount = -1;
  let fallback: InPlaceFallbackDescriptor | null = null;
  let retiringTo: SceneStamp | null = null;
  let lastError: string | null = null;
  let prepareTimer: unknown = null;
  let focusTimer: unknown = null;
  let retiredFinalized = false;

  const clearTimers = () => {
    if (prepareTimer !== null) { cancelTimer(prepareTimer); prepareTimer = null; }
    if (focusTimer !== null) { cancelTimer(focusTimer); focusTimer = null; }
  };

  const buildSnapshot = (): InPlaceHostSnapshot => {
    const mounted = state !== 'UNMOUNTED';
    return Object.freeze({
      state, mode, identity: activeIdentity, placement: activePlacement, insetVersion, insets,
      layoutReady, contentReady, focused, pinned: mounted && isComposingPinned(activeSession) !== null,
      inputOwner: state === 'ACTIVE' ? 'native' : 'engine',
      semanticOwner: state === 'ACTIVE' ? 'native' : 'canvas',
      budget: Object.freeze({ mountedCount: mounted ? 1 : 0, pendingCount: pendingRequest ? 1 : 0, maxMounted: 1 as const, maxPending: 1 as const }),
      fallback, retiringTo, lastError,
    });
  };

  const emit = (previous?: InPlaceHostState) => {
    const snapshot = buildSnapshot();
    if (previous !== undefined && previous !== state) options.onTransition?.(previous, state, snapshot);
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  };

  const transitionTo = (next: InPlaceHostState) => {
    const previous = state;
    state = next;
    emit(previous);
  };

  const preserveDraft = (session: TextEditSession, identity: InPlaceHostIdentity, reason: InPlaceFallbackReason): InPlaceRecoverableDraft => {
    const snap = session.snapshot;
    return Object.freeze({
      identity, draft: snap.draft, selection: Object.freeze([snap.selection[0], snap.selection[1]] as const),
      reason, preservedAt: now(),
    });
  };

  const routeToFallback = (session: TextEditSession, identity: InPlaceHostIdentity, reason: InPlaceFallbackReason, cancelEpoch: boolean) => {
    clearTimers();
    if (cancelEpoch) cancelledEpochs.add(identity.routeEpoch);
    const recoverableDraft = preserveDraft(session, identity, reason);
    fallback = Object.freeze({ reason, recoverableDraft, session });
    mode = 'screen-fallback';
    lastError = reason;
    options.onFallback?.(fallback);
    return fallback;
  };

  const startPreparing = (request: InPlaceOpenRequest, identity: InPlaceHostIdentity, placement: EditorPlacement) => {
    clearTimers();
    activeSession = request.session;
    activeIdentity = identity;
    activePlacement = placement;
    activeElement = request.element;
    activeScene = request.scene;
    activeCamera = request.camera;
    activePlacementOptions = request.placementOptions;
    activeMultiline = request.multiline;
    activeAllowMultilineInPlace = request.allowMultilineInPlace;
    layoutReady = false;
    contentReady = false;
    focused = false;
    eventCount = -1;
    fallback = null;
    retiringTo = null;
    lastError = null;
    retiredFinalized = false;
    mode = 'in-place';
    const epoch = identity.routeEpoch;
    prepareTimer = scheduleTimer(() => {
      prepareTimer = null;
      if (state !== 'PREPARING' || !activeIdentity || activeIdentity.routeEpoch !== epoch || !activeSession) return;
      routeToFallback(activeSession, activeIdentity, 'PREPARE_TIMEOUT', true);
      transitionTo('RETIRING');
    }, prepareTimeoutMs);
    transitionTo('PREPARING');
  };

  const verifyIdentity = (identity: InPlaceHostIdentity): InPlaceSignalResult | null => {
    if (cancelledEpochs.has(identity.routeEpoch) || !matchesIdentity(activeIdentity, identity)) {
      return { accepted: false, state, reason: 'STALE_CALLBACK' };
    }
    if (!activeSession) return { accepted: false, state, reason: 'NO_ACTIVE_SESSION' };
    const snap = activeSession.snapshot;
    if (snap.routeEpoch !== identity.routeEpoch || snap.documentGeneration !== identity.documentGeneration
      || snap.elementGeneration !== identity.elementGeneration) {
      return { accepted: false, state, reason: 'SESSION_IDENTITY_MISMATCH' };
    }
    return null;
  };

  const checkReadyHidden = () => {
    if (state === 'PREPARING' && layoutReady && contentReady) {
      if (prepareTimer !== null) { cancelTimer(prepareTimer); prepareTimer = null; }
      transitionTo('READY_HIDDEN');
    }
  };

  const controller: InPlaceHostController = {
    getSnapshot: buildSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    requestOpen(request) {
      const snap = request.session.snapshot;
      if (snap.state !== 'editing') return { ok: false, code: 'INVALID_SESSION', reason: `Session is in state '${snap.state}'` };
      if (request.insets) { insets = normalizeInsets(request.insets); insetVersion += 1; }
      const identity = createIdentity(request.session, request);
      const evaluation = evaluateInPlaceSupport(request.element, request.camera, request.viewport, {
        scene: request.scene, insets, insetVersion, multiline: request.multiline,
        allowMultilineInPlace: request.allowMultilineInPlace, placementOptions: request.placementOptions,
      });
      if (!evaluation.supported) {
        const descriptor = routeToFallback(request.session, identity, evaluation.reason, false);
        emit();
        return { ok: true, mode: 'screen-fallback', inPlaceSupported: false, reason: evaluation.reason,
          session: request.session, recoverableDraft: descriptor.recoverableDraft };
      }
      if (!isCameraStaticForInPlace(request.cameraMotion)) {
        lastError = 'CAMERA_NOT_STATIC';
        emit();
        return { ok: false, code: 'CAMERA_NOT_STATIC', reason: 'Static-camera activation barrier refused in-place entry' };
      }
      if (state === 'RETIRING') {
        if (pendingRequest !== null) return { ok: false, code: 'BUDGET_EXCEEDED', reason: 'P0 budget allows at most 1 pending request' };
        pendingRequest = { request, identity, placement: evaluation.placement };
        emit();
        return { ok: true, mode: 'in-place', state: 'RETIRING', identity, placement: evaluation.placement, queued: true };
      }
      if (state !== 'UNMOUNTED') return { ok: false, code: 'BUDGET_EXCEEDED', reason: 'P0 budget allows at most 1 mounted host' };
      startPreparing(request, identity, evaluation.placement);
      return { ok: true, mode: 'in-place', state: 'PREPARING', identity, placement: evaluation.placement, queued: false };
    },

    onMounted(identity) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      return state === 'PREPARING' ? { accepted: true, state } : { accepted: false, state, reason: 'UNEXPECTED_STATE' };
    },

    onLayoutReady(identity, measured) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'PREPARING') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      if (measured && activePlacement) {
        const dpError = Math.max(
          Math.abs(measured.x - activePlacement.left), Math.abs(measured.y - activePlacement.top),
          Math.abs(measured.width - activePlacement.width), Math.abs(measured.height - activePlacement.height),
        );
        if (dpError > 1) return { accepted: false, state, reason: 'LAYOUT_MISMATCH' };
      }
      layoutReady = true;
      checkReadyHidden();
      return { accepted: true, state };
    },

    onContentReady(identity) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'PREPARING') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      contentReady = true;
      checkReadyHidden();
      return { accepted: true, state };
    },

    beginActivation(identity) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'READY_HIDDEN' && state !== 'SUSPENDED') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      if (focusTimer !== null) { cancelTimer(focusTimer); focusTimer = null; }
      const epoch = identity.routeEpoch;
      focusTimer = scheduleTimer(() => {
        focusTimer = null;
        if (state !== 'ACTIVATING' || !activeIdentity || activeIdentity.routeEpoch !== epoch || !activeSession) return;
        routeToFallback(activeSession, activeIdentity, 'FOCUS_TIMEOUT', true);
        transitionTo('RETIRING');
      }, focusTimeoutMs);
      transitionTo('ACTIVATING');
      return { accepted: true, state };
    },

    onFocusConfirmed(identity) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVATING') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      if (focusTimer !== null) { cancelTimer(focusTimer); focusTimer = null; }
      focused = true;
      transitionTo('ACTIVE');
      return { accepted: true, state };
    },

    onInput(identity, nextEventCount, text, composing = 'unknown') {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVE') return { accepted: false, state, reason: 'HOST_NOT_ACTIVE' };
      if (!Number.isSafeInteger(nextEventCount) || nextEventCount <= eventCount) {
        return { accepted: false, state, reason: 'DUPLICATE_OR_STALE_EVENT_COUNT' };
      }
      const snap = activeSession!.snapshot;
      const accepted = activeSession!.receive({
        routeEpoch: snap.routeEpoch, sequence: snap.sequence + 1, text, composing,
        selection: [Math.min(text.length, snap.selection[0]), Math.min(text.length, snap.selection[1])],
      });
      if (!accepted) return { accepted: false, state, reason: 'SESSION_REJECTED_INPUT' };
      eventCount = nextEventCount;
      emit();
      return { accepted: true, state };
    },

    onSelectionChange(identity, start, end) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVE') return { accepted: false, state, reason: 'HOST_NOT_ACTIVE' };
      const snap = activeSession!.snapshot;
      const clampedStart = Math.max(0, Math.min(snap.draft.length, Math.trunc(start)));
      const clampedEnd = Math.max(clampedStart, Math.min(snap.draft.length, Math.trunc(end)));
      if (clampedStart === snap.selection[0] && clampedEnd === snap.selection[1]) return { accepted: true, state };
      const accepted = activeSession!.receive({
        routeEpoch: snap.routeEpoch, sequence: snap.sequence + 1, text: snap.draft,
        selection: [clampedStart, clampedEnd], composing: snap.composing,
      });
      if (!accepted) return { accepted: false, state, reason: 'SESSION_REJECTED_SELECTION' };
      emit();
      return { accepted: true, state };
    },

    onCompositionChange(identity, composing) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVE' && state !== 'SUSPENDED') return { accepted: false, state, reason: 'HOST_NOT_ACTIVE' };
      const snap = activeSession!.snapshot;
      if (snap.composing === composing) return { accepted: true, state };
      const accepted = activeSession!.receive({
        routeEpoch: snap.routeEpoch, sequence: snap.sequence + 1, text: snap.draft, selection: snap.selection, composing,
      });
      if (!accepted) return { accepted: false, state, reason: 'SESSION_REJECTED_COMPOSITION' };
      emit();
      return { accepted: true, state };
    },

    onBlur(identity) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVE' && state !== 'ACTIVATING') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      focused = false;
      emit();
      return { accepted: true, state };
    },

    onEndEditing(identity, text, commitRequested = false) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'ACTIVE' && state !== 'SUSPENDED' && state !== 'RETIRING') {
        return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      }
      const snap = activeSession!.snapshot;
      const accepted = activeSession!.receive({
        routeEpoch: snap.routeEpoch, sequence: snap.sequence + 1, text, composing: 'inactive',
        selection: [Math.min(text.length, snap.selection[0]), Math.min(text.length, snap.selection[1])],
      });
      focused = false;
      emit();
      return { accepted, state, shouldCommit: accepted && commitRequested };
    },

    requestSuspend(suspendOptions) {
      if (state !== 'ACTIVE') return { status: state === 'SUSPENDED' ? 'SUSPENDED' : 'IDLE', pinned: false };
      if (suspendOptions?.rawTouchEnded === false) {
        const snap = activeSession!.snapshot;
        return { status: 'DEFERRED_COMPOSITION', pinned: true, composing: snap.composing === 'active' ? 'active' : 'unknown',
          draft: snap.draft, selection: snap.selection };
      }
      const composing = isComposingPinned(activeSession);
      if (composing !== null && activeSession) {
        const snap = activeSession.snapshot;
        return { status: 'DEFERRED_COMPOSITION', pinned: true, composing, draft: snap.draft, selection: snap.selection };
      }
      focused = false;
      transitionTo('SUSPENDED');
      return { status: 'SUSPENDED', pinned: false };
    },

    requestResume(identity, cameraMotion) {
      const invalid = verifyIdentity(identity);
      if (invalid) return invalid;
      if (state !== 'SUSPENDED') return { accepted: false, state, reason: 'UNEXPECTED_STATE' };
      if (!isCameraStaticForInPlace(cameraMotion)) return { accepted: false, state, reason: 'CAMERA_NOT_STATIC' };
      return controller.beginActivation(identity);
    },

    requestNavigation(kind, navOptions) {
      if (state === 'UNMOUNTED') return { status: 'IDLE', pinned: false };
      const composing = isComposingPinned(activeSession);
      if (composing !== null && activeSession) {
        const snap = activeSession.snapshot;
        return { status: 'DEFERRED_COMPOSITION', pinned: true, composing, draft: snap.draft, selection: snap.selection };
      }
      if (kind === 'suspend' || (!navOptions?.preferScreenFallback && state === 'ACTIVE' && kind !== 'screen-handoff')) {
        return controller.requestSuspend({ rawTouchEnded: navOptions?.rawTouchEnded });
      }
      if (activeSession && activeIdentity) {
        const descriptor = routeToFallback(activeSession, activeIdentity, 'GEOMETRY_CHANGED', true);
        if (state !== 'RETIRING') transitionTo('RETIRING');
        return { status: 'RETIRING', pinned: false, recoverableDraft: descriptor.recoverableDraft };
      }
      if (state !== 'RETIRING') transitionTo('RETIRING');
      return { status: 'RETIRING', pinned: false };
    },

    updateViewportInsets(viewport, nextInsets, context) {
      insets = normalizeInsets(nextInsets);
      insetVersion += 1;
      if (context?.element) activeElement = context.element;
      if (context?.scene) activeScene = context.scene;
      if (context?.camera) activeCamera = context.camera;
      if (state === 'UNMOUNTED' || state === 'RETIRING' || !activeElement || !activeCamera) {
        emit();
        return { insetVersion, placement: activePlacement };
      }
      const evaluation = evaluateInPlaceSupport(activeElement, activeCamera, viewport, {
        scene: activeScene, insets, insetVersion, multiline: activeMultiline,
        allowMultilineInPlace: activeAllowMultilineInPlace, placementOptions: activePlacementOptions,
      });
      if (evaluation.supported) {
        activePlacement = evaluation.placement;
        emit();
        return { insetVersion, placement: activePlacement };
      }
      if (isComposingPinned(activeSession) !== null) {
        emit();
        return { insetVersion, placement: activePlacement, deferred: 'DEFERRED_COMPOSITION' };
      }
      if (activeSession && activeIdentity) {
        routeToFallback(activeSession, activeIdentity, 'INSET_OVERFLOW', true);
        transitionTo('RETIRING');
      }
      return { insetVersion, placement: null, fallbackReason: 'INSET_OVERFLOW' };
    },

    requestRetire(reason, targetStamp) {
      if (state === 'UNMOUNTED') return { accepted: false, state, reason: 'ALREADY_UNMOUNTED' };
      if (targetStamp) retiringTo = targetStamp;
      if (state === 'RETIRING') {
        if (targetStamp) emit();
        return { accepted: true, state };
      }
      clearTimers();
      if (activeIdentity) cancelledEpochs.add(activeIdentity.routeEpoch);
      focused = false;
      if (reason) lastError = reason;
      transitionTo('RETIRING');
      return { accepted: true, state };
    },

    confirmPresentation(stamp, routeEpoch) {
      if (state !== 'RETIRING') return { accepted: false, state, reason: 'NOT_RETIRING' };
      if (routeEpoch !== undefined && activeIdentity && activeIdentity.routeEpoch !== routeEpoch) {
        return { accepted: false, state, reason: 'STALE_CALLBACK' };
      }
      if (retiringTo && (stamp.documentGeneration < retiringTo.documentGeneration
        || (stamp.documentGeneration === retiringTo.documentGeneration
          && (stamp.documentRevision < retiringTo.documentRevision || stamp.sceneRevision < retiringTo.sceneRevision)))) {
        return { accepted: false, state, reason: 'STALE_PRESENTATION' };
      }
      return controller.completeRetire();
    },

    completeRetire(identity) {
      if (state !== 'RETIRING') return { accepted: false, state, reason: 'NOT_RETIRING' };
      if (identity && !matchesIdentity(activeIdentity, identity)) return { accepted: false, state, reason: 'STALE_CALLBACK' };
      if (retiredFinalized) return { accepted: false, state, reason: 'ALREADY_FINALIZED' };
      retiredFinalized = true;
      retiringTo = null;
      clearTimers();
      if (activeIdentity) cancelledEpochs.add(activeIdentity.routeEpoch);
      const queued = pendingRequest;
      pendingRequest = null;
      activeSession = null;
      activeIdentity = null;
      activePlacement = null;
      activeElement = undefined;
      activeScene = undefined;
      activeCamera = undefined;
      activePlacementOptions = undefined;
      activeMultiline = undefined;
      activeAllowMultilineInPlace = undefined;
      layoutReady = false;
      contentReady = false;
      focused = false;
      eventCount = -1;
      if (!fallback) mode = 'idle';
      transitionTo('UNMOUNTED');
      if (queued) startPreparing(queued.request, queued.identity, queued.placement);
      return { accepted: true, state };
    },

    dispose() {
      clearTimers();
      pendingRequest = null;
      if (state !== 'UNMOUNTED') {
        if (activeIdentity) cancelledEpochs.add(activeIdentity.routeEpoch);
        state = 'RETIRING';
        retiredFinalized = false;
        controller.completeRetire();
      }
      listeners.clear();
    },
  };

  return controller;
}

export interface InPlaceEditorActions {
  finish(): void;
  suspend(): InPlaceNavigationResult;
}

export interface NativeInPlaceTextEditorProps {
  readonly controller: InPlaceHostController;
  readonly session: TextEditSession;
  readonly actionsRef?: Ref<InPlaceEditorActions>;
  readonly multiline?: boolean;
  readonly maxLength?: number;
  readonly coverColor?: string;
  readonly textColor?: string;
  readonly borderColor?: string;
  readonly borderless?: boolean;
  readonly textAlign?: 'left' | 'center' | 'right';
  readonly commitOnBlur?: boolean;
  readonly suppressBuiltInFallback?: boolean;
  readonly viewport?: InPlaceViewport;
  readonly element?: SceneElement;
  readonly scene?: SceneSnapshot;
  readonly camera?: CameraPose;
  readonly onCommit: (session: TextEditSession) => void;
  readonly onCancel: (session: TextEditSession) => void;
  readonly onFallback?: (fallback: InPlaceFallbackDescriptor) => void;
  readonly onSemanticOwnerChange?: (owner: 'canvas' | 'native', elementId: string | null) => void;
  readonly onSelectionChange?: (selection: { readonly elementId: string; readonly start: number; readonly end: number } | null) => void;
  readonly testID?: string;
}

/**
 * P0 Restricted In-Place TextInput Host Component.
 * Covers the edited region with an opaque pixel-snapped rectangle, enforces the §12.3 lifecycle,
 * tracks keyboard insets without mutating author transforms, and falls back to NativeFallbackTextEditor.
 */
export function NativeInPlaceTextEditor({
  controller, session, actionsRef, multiline = false, maxLength,
  coverColor = IN_PLACE_DEFAULT_COVER_COLOR, textColor = '#eef5ff', borderColor = '#7695ba',
  borderless = false, textAlign, commitOnBlur = false, suppressBuiltInFallback = false,
  viewport, element, scene, camera, onCommit, onCancel, onFallback, onSemanticOwnerChange, onSelectionChange,
  testID = 'canvexa-inplace-editor',
}: NativeInPlaceTextEditorProps) {
  const [snapshot, setSnapshot] = useState<InPlaceHostSnapshot>(() => controller.getSnapshot());
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const submitPending = useRef(false);
  const initialSelectionApplied = useRef(false);
  const lastOwnerRef = useRef<'canvas' | 'native'>('canvas');
  const resolvedCover = isOpaqueCoverColor(coverColor) ? coverColor : IN_PLACE_DEFAULT_COVER_COLOR;
  const identity = snapshot.identity;

  useEffect(() => controller.subscribe(setSnapshot), [controller]);

  useEffect(() => {
    const owner = snapshot.semanticOwner;
    if (owner !== lastOwnerRef.current) {
      lastOwnerRef.current = owner;
      onSemanticOwnerChange?.(owner, owner === 'native' ? snapshot.identity?.elementId ?? null : null);
    }
  }, [onSemanticOwnerChange, snapshot.identity?.elementId, snapshot.semanticOwner]);

  useEffect(() => {
    if (snapshot.fallback) onFallback?.(snapshot.fallback);
  }, [onFallback, snapshot.fallback]);

  useEffect(() => {
    if (!identity || snapshot.state !== 'PREPARING') return;
    controller.onMounted(identity);
    controller.onContentReady(identity);
  }, [controller, identity, snapshot.state]);

  useEffect(() => {
    if (!identity || snapshot.state !== 'READY_HIDDEN') return;
    controller.beginActivation(identity);
  }, [controller, identity, snapshot.state]);

  useEffect(() => {
    if (!identity || snapshot.state !== 'ACTIVATING') return;
    const tryFocus = () => {
      if (!input.current?.isFocused()) input.current?.focus();
    };
    tryFocus();
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tryFocus) : null;
    const retryA = setTimeout(tryFocus, 50);
    const retryB = setTimeout(tryFocus, 160);
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      clearTimeout(retryA);
      clearTimeout(retryB);
    };
  }, [identity, snapshot.state]);

  useEffect(() => {
    if (!viewport) return;
    const onShow = (event: KeyboardEvent) => {
      controller.updateViewportInsets(
        viewport, { ...controller.getSnapshot().insets, keyboardHeight: event.endCoordinates?.height ?? 0 },
        { element, scene, camera },
      );
    };
    const onHide = () => {
      controller.updateViewportInsets(viewport, { ...controller.getSnapshot().insets, keyboardHeight: 0 }, { element, scene, camera });
    };
    const showSub = Keyboard.addListener('keyboardDidShow', onShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', onHide);
    return () => { showSub.remove(); hideSub.remove(); };
  }, [camera, controller, element, scene, viewport]);

  useImperativeHandle(actionsRef, () => ({
    finish() {
      if (snapshot.state !== 'ACTIVE' || !input.current?.isFocused()) return;
      submitPending.current = true;
      input.current.blur();
    },
    suspend() { return controller.requestSuspend(); },
  }), [controller, snapshot.state]);

  const handleLayout = useCallback<NonNullable<TextInputProps['onLayout']>>(({ nativeEvent: { layout } }) => {
    if (identity) controller.onLayoutReady(identity, layout);
  }, [controller, identity]);

  const handleFocus = useCallback(() => {
    if (!identity) return;
    const result = controller.onFocusConfirmed(identity);
    if (result.accepted && !initialSelectionApplied.current) {
      initialSelectionApplied.current = true;
      const [start, end] = session.snapshot.selection;
      input.current?.setSelection(start, end);
    }
  }, [controller, identity, session]);

  const handleBlur = useCallback(() => { if (identity) controller.onBlur(identity); }, [controller, identity]);

  const handleChange = useCallback<NonNullable<TextInputProps['onChange']>>(({ nativeEvent: { text, eventCount } }) => {
    if (identity) controller.onInput(identity, eventCount, text, 'unknown');
  }, [controller, identity]);

  useEffect(() => () => { onSelectionChange?.(null); }, [onSelectionChange]);
  const handleSelectionChange = useCallback<NonNullable<TextInputProps['onSelectionChange']>>(({ nativeEvent: { selection } }) => {
    if (!identity) return;
    controller.onSelectionChange(identity, selection.start, selection.end);
    onSelectionChange?.({ elementId: identity.elementId, start: selection.start, end: selection.end });
  }, [controller, identity, onSelectionChange]);

  const handleEndEditing = useCallback<NonNullable<TextInputProps['onEndEditing']>>(({ nativeEvent: { text } }) => {
    if (!identity) return;
    const shouldCommit = submitPending.current || commitOnBlur;
    submitPending.current = false;
    const result = controller.onEndEditing(identity, text, shouldCommit);
    if (result.shouldCommit) {
      controller.requestRetire('committed');
      onCommit(session);
    }
  }, [commitOnBlur, controller, identity, onCommit, session]);

  if (snapshot.mode === 'screen-fallback' && snapshot.fallback) {
    if (suppressBuiltInFallback) return null;
    return (
      <NativeFallbackTextEditor
        session={snapshot.fallback.session}
        multiline={multiline}
        maxLength={maxLength}
        fallbackReason={snapshot.fallback.reason}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  if (snapshot.state === 'UNMOUNTED' || !snapshot.placement || !identity) return null;

  const isActive = snapshot.state === 'ACTIVE';
  const isVisible = isActive || snapshot.state === 'ACTIVATING' || snapshot.state === 'RETIRING';
  const placement = snapshot.placement;
  const snappedRegion = {
    left: PixelRatio.roundToNearestPixel(placement.left),
    top: PixelRatio.roundToNearestPixel(placement.top),
    width: PixelRatio.roundToNearestPixel(placement.width),
    height: PixelRatio.roundToNearestPixel(placement.height),
  };

  return (
    <View
      onLayout={handleLayout}
      pointerEvents={isActive || snapshot.state === 'ACTIVATING' ? 'auto' : 'none'}
      accessibilityElementsHidden={!isActive}
      importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.cover,
        snappedRegion,
        {
          backgroundColor: resolvedCover,
          borderColor: borderless ? 'transparent' : borderColor,
          borderWidth: borderless ? 0 : 1,
          opacity: isVisible ? 1 : 0,
        },
      ]}
    >
      <TextInput
        ref={input}
        testID={testID}
        accessibilityLabel={multiline ? 'Paragraph editor' : 'Text editor'}
        accessibilityElementsHidden={!isActive}
        importantForAccessibility={isActive ? 'auto' : 'no'}
        defaultValue={session.snapshot.draft}
        editable={snapshot.state !== 'RETIRING'}
        showSoftInputOnFocus
        maxLength={maxLength ?? (multiline ? 4096 : 120)}
        multiline={multiline}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={handleChange}
        onSelectionChange={handleSelectionChange}
        onEndEditing={handleEndEditing}
        onSubmitEditing={multiline ? undefined : () => { submitPending.current = true; input.current?.blur(); }}
        returnKeyType={multiline ? 'default' : 'done'}
        submitBehavior={multiline ? 'newline' : 'submit'}
        underlineColorAndroid="transparent"
        style={[
          styles.input,
          multiline && styles.multiline,
          { color: textColor, fontSize: placement.fontSize, ...(textAlign ? { textAlign } : {}) },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', borderWidth: 1, overflow: 'hidden' },
  input: { flex: 1, paddingHorizontal: 5, paddingVertical: 0 },
  multiline: { textAlignVertical: 'top' },
});
