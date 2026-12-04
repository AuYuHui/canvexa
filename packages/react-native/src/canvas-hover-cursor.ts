import type { Point, Rect } from '@canvexa/core';
import {
  tryBeginConnect, tryBeginConnectorControl, tryBeginImageCrop, tryBeginReconnect,
  type CanvasDragMode,
} from './canvas-view-edit-tools.js';
import {
  cornerRadiusKnobPosition, textBoxScaleKnobPosition, tryBeginCornerRadiusDrag,
  tryBeginTextBoxScale, type CanvasCornerRadiusInfo,
} from './canvas-view-special-handles.js';
import {
  hitCanvasConnectorControl, hitSdkScene, selectedPortBadgeCenter,
  type CanvasElementHandleMode, type CanvasSelectionStyle, type SdkRenderFrame,
} from './sdk-scene.js';
import {
  containsRect, selectionControls, selectionEdgeHandles,
} from './sdk-selection-transform.js';

export type CanvasCursorKind =
  | 'default'
  | 'pointer'
  | 'grab'
  | 'grabbing'
  | 'move'
  | 'nwse-resize'
  | 'nesw-resize'
  | 'ew-resize'
  | 'ns-resize'
  | 'rotate'
  | 'crosshair'
  | 'text'
  | 'eraser';

export type CanvasHoverTargetKind =
  | 'none'
  | 'element'
  | 'corner'
  | 'edge'
  | 'rotate-halo'
  | 'corner-radius'
  | 'textbox-scale'
  | 'connector-port'
  | 'connector-handle'
  | 'connector-bend'
  | 'crop';

export interface CanvasHoverFeedback {
  readonly cursor: CanvasCursorKind;
  readonly worldPoint: Point;
  readonly targetKind: CanvasHoverTargetKind;
  readonly targetPoint?: Point;
  readonly cornerIndex?: number;
  readonly edgeAxis?: 'x' | 'y';
  readonly penWidth?: number;
}

export interface ResolveHoverInput {
  readonly content: SdkRenderFrame;
  readonly world: Point;
  readonly zoom: number;
  readonly activeTool: string;
  readonly dragMode: CanvasDragMode | null;
  readonly selectedIds: readonly string[];
  readonly cropElementId: string | null;
  readonly enableConnectorControls: boolean;
  readonly selectionStyle: CanvasSelectionStyle;
  readonly showRotationHandle: boolean;
  readonly elementHandleModes: Readonly<Record<string, CanvasElementHandleMode>>;
  readonly cornerRadiusInfo: CanvasCornerRadiusInfo | null;
  readonly cornerRadiusPreview: number | null;
  readonly penWidth?: number;
  readonly twisting?: boolean;
}

function cornerIndexForPoint([x, y, w, h]: Rect, point: Point): number {
  'worklet';
  const corners: readonly Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < corners.length; i += 1) {
    const dist = Math.hypot(point[0] - corners[i][0], point[1] - corners[i][1]);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

export function cursorForDragMode(
  mode: CanvasDragMode | null,
  world: Point,
  twisting = false,
): CanvasHoverFeedback | null {
  'worklet';
  if (twisting) return { cursor: 'rotate', worldPoint: world, targetKind: 'rotate-halo' };
  if (!mode) return null;
  switch (mode.kind) {
    case 'pan':
      return { cursor: 'grabbing', worldPoint: world, targetKind: 'none' };
    case 'drag':
      return { cursor: 'move', worldPoint: world, targetKind: 'element' };
    case 'corner-radius':
      return { cursor: 'ew-resize', worldPoint: world, targetKind: 'corner-radius' };
    case 'textbox-scale':
      return { cursor: 'nwse-resize', worldPoint: world, targetKind: 'textbox-scale' };
    case 'crop':
      return { cursor: 'nwse-resize', worldPoint: world, targetKind: 'crop' };
    case 'connector-control':
      return { cursor: 'move', worldPoint: world, targetKind: 'connector-bend' };
    case 'eraser':
      return { cursor: 'eraser', worldPoint: world, targetKind: 'none' };
    case 'pen':
    case 'marquee':
    case 'lasso':
    case 'connect':
    case 'reconnect':
      return { cursor: 'crosshair', worldPoint: world, targetKind: 'none' };
    case 'transform': {
      const { gesture, bounds } = mode;
      if (gesture.kind === 'rotate') {
        return { cursor: 'rotate', worldPoint: world, targetKind: 'rotate-halo' };
      }
      if (gesture.kind === 'move') {
        return { cursor: 'move', worldPoint: world, targetKind: 'element' };
      }
      if (gesture.kind === 'skew') {
        return {
          cursor: gesture.skew?.axis === 0 ? 'ew-resize' : 'ns-resize',
          worldPoint: world,
          targetKind: 'edge',
          edgeAxis: gesture.skew?.axis === 0 ? 'x' : 'y',
        };
      }
      if (gesture.axis === 'x') {
        return { cursor: 'ew-resize', worldPoint: world, targetKind: 'edge', edgeAxis: 'x' };
      }
      if (gesture.axis === 'y') {
        return { cursor: 'ns-resize', worldPoint: world, targetKind: 'edge', edgeAxis: 'y' };
      }
      const idx = gesture.corner ? cornerIndexForPoint(bounds, gesture.corner) : 2;
      return {
        cursor: idx === 0 || idx === 2 ? 'nwse-resize' : 'nesw-resize',
        worldPoint: world,
        targetKind: 'corner',
        cornerIndex: idx,
      };
    }
  }
}

export function resolveCanvasHoverFeedback(input: ResolveHoverInput): CanvasHoverFeedback {
  'worklet';
  const active = cursorForDragMode(input.dragMode, input.world, input.twisting);
  if (active) return active;

  const {
    content, world, zoom, activeTool, selectedIds, cropElementId, enableConnectorControls,
    selectionStyle, showRotationHandle, elementHandleModes, cornerRadiusInfo, cornerRadiusPreview,
    penWidth,
  } = input;

  if (activeTool === 'pan') {
    return { cursor: 'grab', worldPoint: world, targetKind: 'none' };
  }
  if (activeTool === 'pen') {
    return { cursor: 'crosshair', worldPoint: world, targetKind: 'none', penWidth: penWidth ?? 3 };
  }
  if (activeTool === 'eraser') {
    return { cursor: 'eraser', worldPoint: world, targetKind: 'none' };
  }
  if (activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'connect') {
    return { cursor: 'crosshair', worldPoint: world, targetKind: 'none' };
  }

  // 0a. Active image crop handles.
  if (tryBeginImageCrop(content.scene, cropElementId, world, zoom)) {
    return { cursor: 'nwse-resize', worldPoint: world, targetKind: 'crop' };
  }

  // 0b. Selected connector green midpoint bend handle.
  if (enableConnectorControls && content.selectedConnection) {
    const routeDrag = tryBeginConnectorControl(
      content.scene, content.selectedConnection, enableConnectorControls, world, zoom,
    );
    if (routeDrag) {
      const connNode = content.scene.nodes[routeDrag.index];
      const handle = connNode ? hitCanvasConnectorControl(connNode, world, zoom) : null;
      return {
        cursor: 'move',
        worldPoint: world,
        targetKind: 'connector-bend',
        targetPoint: handle?.world ?? world,
      };
    }
  }

  // 0c/0d. Single-selection Freeform green knobs (rounded-rect corner radius & textbox scale).
  const singleId = selectedIds.length === 1 ? selectedIds[0] : null;
  const singleMode = singleId ? elementHandleModes[singleId] : undefined;
  const isFreeform = selectionStyle === 'freeform';
  if (content.transformBox && singleId && isFreeform) {
    const effectiveRadiusInfo = cornerRadiusInfo && cornerRadiusPreview !== null
      ? { ...cornerRadiusInfo, radius: cornerRadiusPreview }
      : cornerRadiusInfo;
    if (tryBeginCornerRadiusDrag(content.transformBox, effectiveRadiusInfo, singleId, singleMode, world, zoom)) {
      const knob = cornerRadiusKnobPosition(content.transformBox, effectiveRadiusInfo!.radius, zoom);
      return {
        cursor: 'ew-resize',
        worldPoint: world,
        targetKind: 'corner-radius',
        targetPoint: knob,
      };
    }
    if (tryBeginTextBoxScale(content.transformBox, singleId, singleMode, world, zoom)) {
      return {
        cursor: 'nwse-resize',
        worldPoint: world,
        targetKind: 'textbox-scale',
        targetPoint: textBoxScaleKnobPosition(content.transformBox),
      };
    }
  }

  // 1. Selected connector blue endpoint handles.
  const reconnectStart = tryBeginReconnect(content, world, zoom);
  if (reconnectStart) {
    const connNode = content.scene.nodes[reconnectStart.connectorIndex];
    const sideIndex = reconnectStart.preview.side === 'source' ? 0 : 1;
    const anchorPos = connNode?.connection?.anchors[sideIndex]?.position ?? world;
    return {
      cursor: 'pointer',
      worldPoint: world,
      targetKind: 'connector-handle',
      targetPoint: anchorPos,
    };
  }

  // 2. Offset 4-way connector arrow badges / ports.
  const connectStart = tryBeginConnect(content, world, zoom);
  if (connectStart) {
    const src = connectStart.preview.source;
    const badge = content.showPorts === 'selected'
      ? selectedPortBadgeCenter(src.anchor.position, src.anchor.normal, zoom)
      : src.anchor.position;
    return {
      cursor: 'crosshair',
      worldPoint: world,
      targetKind: 'connector-port',
      targetPoint: badge,
    };
  }

  // 3. Selection box resize / rotate handles (matching beginSelectionTransform radii & closest-handle logic).
  if (content.transformBox && selectedIds.length > 0) {
    const bounds = content.transformBox;
    const radius = (isFreeform ? 20 : 12) / zoom;
    const { corners, rotate } = selectionControls(bounds, zoom);
    if (showRotationHandle && Math.hypot(world[0] - rotate[0], world[1] - rotate[1]) <= radius) {
      return { cursor: 'rotate', worldPoint: world, targetKind: 'rotate-halo', targetPoint: rotate };
    }
    if (bounds[2] > 0 && bounds[3] > 0) {
      let bestFeedback: CanvasHoverFeedback | null = null;
      let bestDist = radius;
      if (isFreeform && singleMode === 'textbox') {
        for (const grip of selectionEdgeHandles(bounds)) {
          if (grip.axis !== 'x') continue;
          const dist = Math.hypot(world[0] - grip.handle[0], world[1] - grip.handle[1]);
          if (dist <= bestDist) {
            bestDist = dist;
            bestFeedback = {
              cursor: 'ew-resize', worldPoint: world, targetKind: 'edge',
              targetPoint: grip.handle, edgeAxis: 'x',
            };
          }
        }
      } else {
        for (let i = 0; i < corners.length; i += 1) {
          const corner = corners[i];
          const dist = Math.hypot(world[0] - corner[0], world[1] - corner[1]);
          if (dist <= bestDist) {
            bestDist = dist;
            bestFeedback = {
              cursor: i === 0 || i === 2 ? 'nwse-resize' : 'nesw-resize',
              worldPoint: world,
              targetKind: 'corner',
              targetPoint: corner,
              cornerIndex: i,
            };
          }
        }
        if (isFreeform && selectedIds.length === 1) {
          for (const grip of selectionEdgeHandles(bounds)) {
            const dist = Math.hypot(world[0] - grip.handle[0], world[1] - grip.handle[1]);
            if (dist < bestDist) {
              bestDist = dist;
              bestFeedback = {
                cursor: grip.axis === 'x' ? 'ew-resize' : 'ns-resize',
                worldPoint: world,
                targetKind: 'edge',
                targetPoint: grip.handle,
                edgeAxis: grip.axis,
              };
            }
          }
        }
      }
      if (bestFeedback) return bestFeedback;
      if (isFreeform && !containsRect(bounds, [world[0], world[1], 0, 0])) {
        const innerHalo = 22 / zoom;
        const outerHalo = 40 / zoom;
        for (let i = 0; i < corners.length; i += 1) {
          const corner = corners[i];
          const dist = Math.hypot(world[0] - corner[0], world[1] - corner[1]);
          if (dist >= innerHalo && dist <= outerHalo) {
            return {
              cursor: 'rotate',
              worldPoint: world,
              targetKind: 'rotate-halo',
              targetPoint: corner,
              cornerIndex: i,
            };
          }
        }
      }
    }
  }

  // 4. Unlocked element hit.
  const hit = hitSdkScene(content, world);
  if (hit && !hit.locked) {
    return { cursor: 'move', worldPoint: world, targetKind: 'element' };
  }

  // 5. Empty canvas.
  return { cursor: 'default', worldPoint: world, targetKind: 'none' };
}
