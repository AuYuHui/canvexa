import type { Point, Rect } from '@canvexa/core';
import { tryBeginConnect } from './canvas-view-edit-tools.js';
import { resolveGroupSelectionTarget, type CanvasConnectBlankSource } from './canvas-view-special-handles.js';
import type { CanvasGroupScope } from './sdk-group-editing.js';
import { hitSdkScene, type SdkRenderFrame, type SdkScene } from './sdk-scene.js';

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
