import type { CameraPose, Rect, SceneStamp } from '@canvexa/core';
import { GRAPHITE_PENDING_LIMIT } from './graphite-recording.js';
import { sameCanvasSceneStamp } from './scene-delta.js';
import type { SdkRenderFrame } from './sdk-scene-types.js';

export const CanvasPass = { Background: 1, Content: 2, Interaction: 4 } as const;

type FrameKey = string | number | boolean | null | undefined;

export interface CanvasFramePlan {
  readonly camera: CameraPose;
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  readonly background: readonly FrameKey[];
  readonly content: readonly FrameKey[];
  readonly interaction: readonly FrameKey[];
  readonly source?: NonNullable<ReturnType<typeof describeCanvasContent>>;
}

export function describeCanvasContent(frame: SdkRenderFrame | undefined, visibleImagesOnly: boolean) {
  'worklet';
  if (!frame) return undefined;
  const atlas = frame.imageAtlas;
  return {
    stamp: frame.scene.stamp,
    revision: frame.revision,
    imageRevision: (visibleImagesOnly ? atlas?.visibleRevision : undefined) ?? atlas?.revision,
    viewport: frame.viewport,
    density: frame.imageDensityScale,
    showPorts: frame.showPorts,
    contentOnly: frame.contentOnly,
    moving: frame.movedIndices.length > 0 || frame.reconnect !== null || !!frame.affine
      || !!frame.pathControls?.preview || !!frame.cropControls?.preview || !!frame.connectorControls?.preview || !!frame.appearance,
    // These interactions explicitly change how content is painted or select the detail Picture.
    selectionAffectsContent: !!frame.scene.lodNodes?.length || !!frame.selectedConnection || !!frame.connectorControls
      || (!!frame.selectedElements && frame.scene.reconnectPorts.length > 0),
  };
}

function sameKeys(a: readonly FrameKey[], b: readonly FrameKey[]) {
  'worklet';
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameViewport(a: Rect | undefined, b: Rect | undefined) {
  'worklet';
  return a === b || !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function sceneChanged(a: SceneStamp, b: SceneStamp) {
  'worklet';
  return !sameCanvasSceneStamp(a, b) || a.registryRevision !== b.registryRevision || a.metricsRevision !== b.metricsRevision;
}

export function canvasDirtyPasses(previous: CanvasFramePlan | null, next: CanvasFramePlan): number {
  'worklet';
  const { Background, Content, Interaction } = CanvasPass;
  if (!previous || previous.width !== next.width || previous.height !== next.height || previous.pixelRatio !== next.pixelRatio
    || previous.camera.x !== next.camera.x || previous.camera.y !== next.camera.y || previous.camera.zoom !== next.camera.zoom) {
    return Background | Content | Interaction;
  }
  let dirty = sameKeys(previous.background, next.background) ? 0 : Background;
  if (!sameKeys(previous.content, next.content)) dirty |= Content;
  if (!sameKeys(previous.interaction, next.interaction)) dirty |= Interaction;

  const a = previous.source, b = next.source;
  if (!a || !b) return a || b ? dirty | Content | Interaction : dirty;
  if (sceneChanged(a.stamp, b.stamp) || a.contentOnly !== b.contentOnly || !sameViewport(a.viewport, b.viewport)) {
    dirty |= Content | Interaction;
  }
  if (a.imageRevision !== b.imageRevision || a.density !== b.density) dirty |= Content;
  if (a.showPorts !== b.showPorts) dirty |= Interaction;
  if (a.revision !== b.revision) {
    dirty |= Interaction;
    if (a.moving || b.moving || a.selectionAffectsContent || b.selectionAffectsContent) dirty |= Content;
  }
  return dirty;
}

/** A plan samples one pose and the newest content. A deferred plan never supersedes the last submitted one. */
export function scheduleCanvasFrame(previous: CanvasFramePlan | null, next: CanvasFramePlan, pending: number, held = false,
  force = false, pendingLimit?: 1 | 2) {
  'worklet';
  const dirty = canvasDirtyPasses(previous, next);
  if (!dirty && !force) return 'idle';
  if (held) return 'held';
  return pending >= (pendingLimit ?? GRAPHITE_PENDING_LIMIT) ? 'backpressure' : 'record';
}

/** Commands share the same Surface. A new recording always paints all passes in composition order. */
export function drawCanvasPasses<T, C>(canvas: C, background: (canvas: C) => void, content: (canvas: C) => T,
  interaction: (canvas: C) => void): T {
  'worklet';
  background(canvas);
  const result = content(canvas);
  interaction(canvas);
  return result;
}
