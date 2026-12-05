import {
  SNAP_TOLERANCE_DP, solveResizeSizeSnap,
  type CameraConstraints, type CameraPose, type ConnectorControlCommand, type ConnectorControlPreview,
  type ImageCropCommand, type ImageCropPreview, type Matrix2D, type PenDraft, type Point, type Rect,
  type ShapeContour, type SnapGuideSegment, type SnapOptions,
} from '@canvexa/core';
import type { SharedValue } from 'react-native-reanimated';
import type { CanvasCursorKind, CanvasHoverFeedback } from './canvas-hover-cursor.js';
import type { CanvasEraserMode, CanvasRulerState } from './canvas-straightedge.js';
import {
  tryBeginConnect, type CanvasDragMode, type ConnectionPreviewUpdate, type LastTapState,
} from './canvas-view-edit-tools.js';
import {
  resolveGroupSelectionTarget, type CanvasConnectBlankSource, type CanvasCornerRadiusInfo,
  type CanvasMarqueeMode, type CanvasParametricHandleDescriptor, type CanvasTransformPreview,
} from './canvas-view-special-handles.js';
import type { CanvasCameraMotion, CanvasPenStyle } from './canvas-view-tools.js';
import type { CanvasGraphiteFrame } from './graphite-canvas.js';
import type { DragQueue } from './sdk-drag.js';
import type { CanvasGroupPath, CanvasGroupScope } from './sdk-group-editing.js';
import type { PathVertexAddress } from './sdk-path-edit.js';
import type { ConnectPreview, ReconnectPreview } from './sdk-reconnect.js';
import {
  hitSdkScene, type CanvasElementHandleMode, type CanvasSelectionStyle, type SdkRenderFrame, type SdkScene,
} from './sdk-scene.js';
import type { SelectionAffine, SelectionGesture, SnapGuides } from './sdk-selection-transform.js';

export type CanvasSnapFeedbackKind = 'alignment' | 'spacing' | 'size' | 'angle' | 'grid';

/** Compute active snap feedback bitmask (1=alignment, 2=spacing, 4=size, 8=angle, 16=grid). */
export function computeSnapFeedbackMask(
  guides: SnapGuides | undefined,
  segments: readonly SnapGuideSegment[] | undefined,
  angleSnapped?: boolean,
): number {
  'worklet';
  let mask = angleSnapped ? 8 : 0;
  if (segments) {
    for (let i = 0; i < segments.length; i += 1) {
      const kind = segments[i].kind;
      if (kind === 'alignment') mask |= 1;
      else if (kind === 'spacing') mask |= 2;
      else if (kind === 'size') mask |= 4;
    }
  }
  if (guides && (guides[0] !== null || guides[1] !== null)) mask |= 16;
  return mask;
}

/** Return the highest-priority newly engaged snap feedback kind on rising edge only (`nextMask & ~prevMask`). */
export function firstRisingSnapFeedback(prevMask: number, nextMask: number): CanvasSnapFeedbackKind | null {
  'worklet';
  const rising = nextMask & ~prevMask;
  if (rising === 0) return null;
  if (rising & 4) return 'size';
  if (rising & 2) return 'spacing';
  if (rising & 1) return 'alignment';
  if (rising & 8) return 'angle';
  if (rising & 16) return 'grid';
  return null;
}

/** Apply equal-width/equal-height resize size snapping against peer scene nodes. */
export function applyResizeSizeSnap(
  gesture: SelectionGesture,
  bounds: Rect,
  solvedMatrix: Matrix2D,
  pivot: Point,
  scene: SdkScene | null,
  excluded: Readonly<Record<string, true>>,
  zoom: number,
  snapOptions: SnapOptions | undefined,
): { readonly matrix: Matrix2D; readonly guides: readonly SnapGuideSegment[] } {
  'worklet';
  if (gesture.kind !== 'resize' || snapOptions?.sizes === false || !scene || zoom <= 0) {
    return { matrix: solvedMatrix, guides: [] };
  }
  const peerBounds: Rect[] = [];
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (excluded[node.id] || node.group || node.connection || !node.worldBounds) continue;
    peerBounds.push(node.worldBounds);
  }
  if (peerBounds.length === 0) return { matrix: solvedMatrix, guides: [] };
  const [bx, by, bw, bh] = bounds;
  const sx = solvedMatrix[0];
  const sy = solvedMatrix[3];
  const curW = Math.abs(bw * sx);
  const curH = Math.abs(bh * sy);
  const curLeft = pivot[0] + (bx - pivot[0]) * sx;
  const curTop = pivot[1] + (by - pivot[1]) * sy;
  const matched = solveResizeSizeSnap(
    [Math.min(curLeft, curLeft + bw * sx), Math.min(curTop, curTop + bh * sy), curW, curH],
    peerBounds,
    { tolerance: SNAP_TOLERANCE_DP / zoom, enabled: true },
  );
  if (matched.width === undefined && matched.height === undefined) {
    return { matrix: solvedMatrix, guides: [] };
  }
  const nextSx = matched.width !== undefined && bw > 0
    ? (sx < 0 ? -1 : 1) * (matched.width / bw)
    : sx;
  const nextSy = matched.height !== undefined && bh > 0
    ? (sy < 0 ? -1 : 1) * (matched.height / bh)
    : sy;
  return {
    matrix: [nextSx, solvedMatrix[1], solvedMatrix[2], nextSy, solvedMatrix[4], solvedMatrix[5]],
    guides: matched.guides,
  };
}

export interface CanvasGestureModifiers {
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly meta?: boolean;
  readonly space?: boolean;
}

export type CanvasContextMenuTarget = 'element' | 'selection' | 'connector' | 'blank';
export type CanvasContextMenuTrigger = 'right-click' | 'long-press';

export interface CanvasContextMenuEvent {
  readonly screenPoint: Point;
  readonly worldPoint: Point;
  readonly target: CanvasContextMenuTarget;
  readonly elementId?: string;
  readonly trigger: CanvasContextMenuTrigger;
}

export interface CanvasExternalDropEvent {
  readonly screenPoint: Point;
  readonly worldPoint: Point;
  readonly uris: readonly string[];
  readonly text?: string;
}

export const EMPTY_GESTURE_MODIFIERS: CanvasGestureModifiers = Object.freeze({});

/** Constrains a 2D drag delta to the nearest 0° / 45° / 90° ray (Shift-drag axis lock). */
export function constrainAxisDelta(dx: number, dy: number): Point {
  'worklet';
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist <= 1e-6) return [0, 0];
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  const cos = Math.cos(snapped);
  const sin = Math.sin(snapped);
  const proj = dx * cos + dy * sin;
  return [proj * cos, proj * sin];
}

/** Hit-tests selected element connector arrow badges on single tap so `onPortTap` can fire before clearing selection. */
export function hitSelectedPortForTap(
  content: SdkRenderFrame,
  world: Point,
  zoom: number,
): CanvasConnectBlankSource | null {
  'worklet';
  if (content.selectionLocked) return null;
  const hit = tryBeginConnect(content, world, zoom);
  if (!hit) return null;
  const src = hit.preview.source;
  return {
    elementId: src.endpoint.elementId,
    portId: src.endpoint.portId,
  };
}

/** Returns true if any currently selected element is locked (or has a locked descendant). */
export function isSelectionLocked(scene: SdkScene, selectedIds: readonly string[]): boolean {
  'worklet';
  if (selectedIds.length === 0) return false;
  for (let i = 0; i < selectedIds.length; i += 1) {
    const targetId = selectedIds[i];
    for (let j = 0; j < scene.nodes.length; j += 1) {
      const node = scene.nodes[j];
      if (node.id === targetId) {
        if (node.locked || node.hasLockedDescendant) return true;
        break;
      }
    }
  }
  return false;
}

/** Returns the union world bounds of the active parent group's members while drilled inside a group scope. */
export function resolveParentGroupBounds(
  scene: SdkScene,
  scope: CanvasGroupScope | null,
): Rect | undefined {
  'worklet';
  if (!scope || scope.groups.length === 0) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (!scope.members[node.id] || !node.worldBounds) continue;
    const [x, y, w, h] = node.worldBounds;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  }
  return Number.isFinite(minX) ? [minX, minY, maxX - minX, maxY - minY] : undefined;
}

/** Resolves a unified context-menu event target for right-click and touch long-press triggers. */
export function resolveContextMenuEvent(
  content: SdkRenderFrame,
  selectedIds: readonly string[],
  screenPoint: Point,
  worldPoint: Point,
  trigger: CanvasContextMenuTrigger,
  scope?: CanvasGroupScope | null,
): CanvasContextMenuEvent {
  'worklet';
  const rawHit = hitSdkScene(content, worldPoint, undefined, scope ?? null);
  const hit = resolveGroupSelectionTarget(content.scene, rawHit, scope ?? null);
  if (!hit) {
    return { screenPoint, worldPoint, target: 'blank', trigger };
  }
  if (hit.connection) {
    return { screenPoint, worldPoint, target: 'connector', elementId: hit.id, trigger };
  }
  if (selectedIds.length > 1 && content.selectedElements?.[hit.id]) {
    return { screenPoint, worldPoint, target: 'selection', elementId: hit.id, trigger };
  }
  return { screenPoint, worldPoint, target: 'element', elementId: hit.id, trigger };
}

export interface CanvasViewGesturesInput {
  readonly enableSnap: boolean;
  readonly scene: SharedValue<SdkScene | null>;
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly viewport: SharedValue<Point>;
  readonly camera: SharedValue<CameraPose>;
  readonly cameraConstraintsRef: SharedValue<Partial<CameraConstraints> | undefined>;
  readonly snapOptionsRef: SharedValue<SnapOptions | undefined>;
  readonly gestureModifiersRef: SharedValue<CanvasGestureModifiers>;
  readonly selectedIds: SharedValue<readonly string[]>;
  readonly activeTool: SharedValue<string>;
  readonly editingActive: SharedValue<boolean>;
  readonly gridSpacingRef: SharedValue<number | undefined>;
  readonly multiSelectRef: SharedValue<boolean>;
  readonly inertiaRef: SharedValue<boolean>;
  readonly reducedMotionRef: SharedValue<boolean>;
  readonly penStyleRef: SharedValue<CanvasPenStyle>;
  readonly penIdsRef: SharedValue<Readonly<Record<string, true>>>;
  readonly stylusOnlyDrawRef: SharedValue<boolean>;
  readonly eraserModeRef: SharedValue<CanvasEraserMode>;
  readonly eraserRadiusRef: SharedValue<number>;
  readonly rulerStateRef: SharedValue<CanvasRulerState | null>;
  readonly rulerLiveState: SharedValue<CanvasRulerState | null>;
  readonly pixelEraserPath: SharedValue<readonly Point[]>;
  readonly pixelEraserCursor: SharedValue<{ readonly center: Point; readonly radius: number } | undefined>;
  readonly cropElementIdRef: SharedValue<string | null>;
  readonly enableConnectorControlsRef: SharedValue<boolean>;
  readonly selectionStyleRef: SharedValue<CanvasSelectionStyle>;
  readonly showRotationHandleRef: SharedValue<boolean>;
  readonly constrainProportionsRef: SharedValue<boolean>;
  readonly marqueeModeRef: SharedValue<CanvasMarqueeMode>;
  readonly elementHandleModesRef: SharedValue<Readonly<Record<string, CanvasElementHandleMode>>>;
  readonly cornerRadiusInfoRef: SharedValue<CanvasCornerRadiusInfo | null>;
  readonly cornerRadiusPreview: SharedValue<number | null>;
  readonly parametricHandlesRef: SharedValue<readonly CanvasParametricHandleDescriptor[]>;
  readonly selectedPathVertex: SharedValue<PathVertexAddress | null>;
  readonly pathEditPreview: SharedValue<readonly ShapeContour[] | null>;
  readonly lassoPoints: SharedValue<readonly Point[] | undefined>;
  readonly hoverFeedback: SharedValue<CanvasHoverFeedback | undefined>;
  readonly renderCustomHoverCursorRef: SharedValue<boolean>;
  readonly groupPath: SharedValue<CanvasGroupPath | null>;
  readonly activePointerScreen: SharedValue<Point | null>;
  readonly dragAutoPanOffset: SharedValue<Point>;
  readonly lastDragTranslation: SharedValue<Point>;
  readonly dragQueue: SharedValue<DragQueue>;
  readonly dragMode: SharedValue<CanvasDragMode | null>;
  readonly marquee: SharedValue<Rect | undefined>;
  readonly penDraft: SharedValue<PenDraft | null>;
  readonly erasedIds: SharedValue<readonly string[]>;
  readonly cropPreview: SharedValue<ImageCropPreview | undefined>;
  readonly connectorControlPreview: SharedValue<ConnectorControlPreview | undefined>;
  readonly cameraMotion: SharedValue<CanvasCameraMotion | null>;
  readonly affine: SharedValue<SelectionAffine | undefined>;
  readonly snapGuides: SharedValue<SnapGuides | undefined>;
  readonly snapGuideSegments: SharedValue<readonly SnapGuideSegment[] | undefined>;
  readonly connecting: SharedValue<ConnectPreview | undefined>;
  readonly reconnect: SharedValue<ReconnectPreview | null>;
  readonly pinch: SharedValue<{ readonly focus: Point; readonly scale: number } | null>;
  readonly lastTap: SharedValue<LastTapState | null>;
  readonly revision: SharedValue<number>;
  readonly stopCameraMotion: () => void;
  readonly syncCameraToRuntime: (pose: CameraPose) => void;
  readonly notifyInteractionFromUi: (active: boolean) => void;
  readonly requestCameraNavWhileEditing: (kind: 'pan' | 'pinch') => void;
  readonly applySelectionFromUi: (ids: readonly string[]) => void;
  readonly toggleSelectionFromUi: (id: string) => void;
  readonly commitPenFromUi: (draft: PenDraft, style: CanvasPenStyle, held: boolean) => void;
  readonly commitEraseFromUi: (ids: readonly string[]) => void;
  readonly commitPixelEraseFromUi: (worldPath: readonly Point[], radiusWorld: number) => void;
  readonly notifyRulerChangeFromUi: (next: CanvasRulerState) => void;
  readonly notifySnapFeedbackFromUi: (kind: CanvasSnapFeedbackKind) => void;
  readonly beginEditFromUi: (elementId: string) => void;
  readonly commitEditFromUi: () => void;
  readonly commitTransformFromUi: (ids: readonly string[], matrix: Matrix2D, pivot: Point) => void;
  readonly commitConnectFromUi: (
    source: ConnectPreview['source']['endpoint'],
    target: ConnectPreview['source']['endpoint'],
  ) => void;
  readonly commitCropFromUi: (command: ImageCropCommand) => void;
  readonly commitConnectorControlFromUi: (command: ConnectorControlCommand) => void;
  readonly commitReconnectFromUi: (
    connectorId: string,
    side: ReconnectPreview['side'],
    endpoint: ReconnectPreview['candidate'],
  ) => void;
  readonly syncConnectionPreview: (next: ConnectionPreviewUpdate) => void;
  readonly notifyConnectorDoubleTapFromUi: (connectorId: string) => void;
  readonly notifyElementDoubleTapFromUi: (elementId: string) => void;
  readonly notifyPortTapFromUi: (source: CanvasConnectBlankSource) => void;
  readonly notifyContextMenuFromUi: (event: CanvasContextMenuEvent) => void;
  readonly notifyOptionDragDuplicateFromUi: (ids: readonly string[], deltaWorld: Point) => void;
  readonly notifyTransformPreviewFromUi: (preview: CanvasTransformPreview | null) => void;
  readonly notifyCornerRadiusChangeFromUi: (elementId: string, nextRadius: number) => void;
  readonly notifyParametricHandlePreviewFromUi: (id: string, worldPoint: Point, localPoint: Point) => void;
  readonly notifyParametricHandleCommitFromUi: (id: string, worldPoint: Point, localPoint: Point) => void;
  readonly notifyPathEditExitFromUi: () => void;
  readonly notifyPathVertexChangeFromUi: (elementId: string, contours: readonly ShapeContour[], commit: boolean) => void;
  readonly notifyTextBoxScaleCommitFromUi: (elementId: string, scale: number) => void;
  readonly notifyConnectToBlankFromUi: (
    source: CanvasConnectBlankSource,
    worldPoint: Point,
    screenPoint: Point,
  ) => void;
  readonly notifyCursorChangeFromUi: (cursor: CanvasCursorKind) => void;
}
