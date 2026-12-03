import {
  type ActiveCanvasTool, type CameraPose, type ConnectorControlCommand, type ConnectorControlHandle,
  type ConnectorControlPreview, type Endpoint, type Point, type SceneStamp,
} from '@canvexa/core';
import {
  type CanvasTextCaret, type CanvasTextRange, type CanvasTextSelectionLayout, type MovedNodes,
  type SdkRenderFrame, type SdkScene,
} from '@canvexa/react-native';
import { dragOffset, type ConnectPreview, type DragQueue, type ReconnectPreview, type SceneConnectionPort } from '@canvexa/react-native/interaction';

export interface FrameState {
  readonly scene: SdkScene;
  readonly bootstrapping?: true;
  readonly drag: DragQueue;
  readonly moved: MovedNodes;
  readonly selected?: string;
  readonly selectedConnection: string | null;
  readonly editingRoute: string | null;
  readonly textLayout?: CanvasTextSelectionLayout;
  readonly textRange?: CanvasTextRange;
  readonly routeDrag?: { readonly command: ConnectorControlCommand; readonly preview: ConnectorControlPreview | null };
  readonly reconnect: ActiveReconnect | null;
  readonly reconnectSequence: number;
  readonly connecting?: ActiveConnection;
  readonly connectSequence: number;
  readonly locked: boolean;
  readonly revision: number;
  readonly tool: ActiveCanvasTool | null;
  readonly toolSequence: number;
  readonly holdSequence: number;
  readonly extensionRevision: number;
}

export interface ActiveReconnect {
  readonly base: SceneStamp;
  readonly elementGeneration: number;
  readonly previous: Endpoint;
  readonly preview: ReconnectPreview;
}

interface ActiveConnection {
  readonly base: SceneStamp;
  readonly preview: ConnectPreview;
  readonly pointer: Point;
}

interface CapturedCanvasTarget {
  readonly id: string;
  readonly generation: number;
  readonly connection: boolean;
}

export interface CapturedCanvasTouch {
  readonly base: SceneStamp;
  readonly pose: CameraPose;
  readonly target: CapturedCanvasTarget | null;
  readonly tool: ActiveCanvasTool | null;
  readonly extensionRevision: number;
  readonly reconnect: ActiveReconnect | null;
  readonly connectionSource: SceneConnectionPort | null;
  readonly routeHandle: ConnectorControlHandle | null;
  readonly textPick?: { readonly anchor: CanvasTextCaret; readonly prior?: CanvasTextRange; readonly handle: boolean };
}

export function content(state: FrameState, zoom: number): SdkRenderFrame {
  'worklet';
  return { scene: state.scene, moved: state.moved.mask, movedIndices: state.moved.indices, delta: dragOffset(state.drag),
    dragActive: state.drag.items.at(-1)?.ended === false, selectedConnection: state.selectedConnection,
    selectedElements: state.selected && !state.selectedConnection ? { [state.selected]: true } : undefined,
    connectorControls: state.editingRoute ? { id: state.editingRoute, preview: state.routeDrag?.preview ?? undefined } : undefined,
    textSelection: state.textLayout ? { layout: state.textLayout, range: state.textRange } : undefined,
    reconnect: state.reconnect?.preview ?? null, connecting: state.connecting?.preview, zoom, revision: state.revision };
}

export function worldPoint(pose: CameraPose, x: number, y: number): Point {
  'worklet';
  return [(x - pose.x) / pose.zoom, (y - pose.y) / pose.zoom];
}
