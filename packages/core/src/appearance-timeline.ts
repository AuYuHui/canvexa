import type { ElementEffect } from './effect-plugin.js';
import { pathBounds } from './connector.js';
import { easeTimelineProgress, type TimelineEasing } from './transform-timeline.js';
import type { DrawInstruction, ElementRecord, JsonObject, JsonValue, Matrix2D, Point, PreparedElement, Rect, SceneElement, SceneStamp } from './types.js';
import { check, copyJson, isJsonObject } from './validation.js';

export interface CanvasAppearanceKeyframe {
  readonly atMs: number;
  readonly props?: JsonObject;
  readonly effectOptions?: JsonValue;
  readonly easing?: TimelineEasing;
}

export interface CanvasAppearanceTimeline {
  readonly frames: readonly CanvasAppearanceKeyframe[];
}

export interface CanvasAppearanceTime {
  readonly atMs: number;
  readonly easing?: TimelineEasing;
}

export interface CanvasAppearanceSample {
  readonly from: number;
  readonly to: number;
  readonly mix: number;
}

export interface PreparedCanvasAppearance {
  readonly id: string;
  readonly elementGeneration: number;
  readonly stamp: SceneStamp;
  readonly bounds: Rect;
  readonly opacity: number;
  readonly frames: readonly (CanvasAppearanceTime & { readonly draw: readonly DrawInstruction[] })[];
  readonly durationMs: number;
}

export interface CanvasAppearanceCommit {
  readonly id: string;
  readonly elementGeneration: number;
  readonly base: SceneStamp;
  readonly affine?: { readonly matrix: Matrix2D; readonly pivot?: Point };
}

export const CANVAS_APPEARANCE_LIMITS = Object.freeze({ keyframes: 8, durationMs: 60_000, bounds: 512, drawCommands: 64, pathSegments: 512 });

export function readAppearanceTimeline(input: unknown): CanvasAppearanceTimeline | undefined {
  if (input === undefined) return undefined;
  const value = copyJson(input);
  check(isJsonObject(value) && Array.isArray(value.frames) && value.frames.length > 0 && value.frames.length <= CANVAS_APPEARANCE_LIMITS.keyframes,
    'INVALID_APPEARANCE_TIMELINE', 'Expected 1–8 appearance keyframes');
  let previous = 0;
  const frames = value.frames.map((frame: JsonValue): CanvasAppearanceKeyframe => {
    check(isJsonObject(frame), 'INVALID_APPEARANCE_TIMELINE', 'Expected an appearance keyframe');
    const { atMs, props, effectOptions, easing } = frame;
    check(typeof atMs === 'number' && Number.isFinite(atMs) && atMs > previous && atMs <= CANVAS_APPEARANCE_LIMITS.durationMs,
      'INVALID_APPEARANCE_TIMELINE', 'Appearance keyframes must increase within 60000 ms');
    check((props === undefined || (isJsonObject(props) && Object.keys(props).length > 0)) && (props !== undefined || effectOptions !== undefined)
      && (easing === undefined || easing === 'linear' || easing === 'ease-in-out'),
    'INVALID_APPEARANCE_TIMELINE', 'Expected a property or effect change and supported easing');
    previous = atMs;
    return Object.freeze({ atMs, ...(props ? { props } : {}), ...(effectOptions === undefined ? {} : { effectOptions }), ...(easing ? { easing } : {}) });
  });
  return Object.freeze({ frames: Object.freeze(frames) });
}

export function sampleCanvasAppearance(frames: readonly CanvasAppearanceTime[], time: number): CanvasAppearanceSample | null {
  'worklet';
  if (!frames.length || !Number.isFinite(time)) return null;
  if (time <= frames[0].atMs) return { from: 0, to: 0, mix: 0 };
  for (let index = 1; index < frames.length; index += 1) {
    const next = frames[index];
    if (time === next.atMs) return { from: index, to: index, mix: 0 };
    if (time < next.atMs) {
      const start = frames[index - 1].atMs;
      return { from: index - 1, to: index, mix: easeTimelineProgress((time - start) / (next.atMs - start), next.easing ?? 'linear') };
    }
  }
  const last = frames.length - 1;
  return { from: last, to: last, mix: 0 };
}

type PaintGeometry = PreparedElement & Pick<SceneElement, 'visualKeys' | 'visualHits'>;

function signature(surface: PaintGeometry): string {
  let segments = 0;
  const bounds = surface.bounds;
  check(bounds && surface.draw.length > 0 && surface.draw.length <= CANVAS_APPEARANCE_LIMITS.drawCommands && !surface.media,
    'UNSUPPORTED_APPEARANCE_TARGET', 'Appearance timelines need bounded vector recordings');
  const geometry = surface.draw.map((item) => {
    switch (item.kind) {
      case 'rect': return [item.kind, item.rect];
      case 'line': case 'path': {
        const path = item.kind === 'path' ? item : { from: item.from, segments: [{ kind: 'line' as const, to: item.to }] };
        const [x, y, w, h] = pathBounds(path);
        const [left, top, width, height] = bounds;
        const margin = item.width * 2;
        check(x - margin >= left && y - margin >= top && x + w + margin <= left + width && y + h + margin <= top + height,
          'UNSUPPORTED_APPEARANCE_TARGET', 'Appearance strokes must fit the declared local bounds');
        segments += path.segments.length;
        return [item.kind, path.from, path.segments, item.width];
      }
      case 'shape': {
        check(!item.imageFill && !item.effects?.blend, 'UNSUPPORTED_APPEARANCE_TARGET', 'Appearance frames require source-over vector paint');
        for (const contour of [...item.contours, ...(item.strokeContours ?? []), ...(item.mask?.contours ?? [])]) segments += contour.segments.length;
        const { color: _color, ...stroke } = item.stroke ?? {};
        const shadow = item.effects?.shadow;
        return [item.kind, !!(item.fill || item.gradientFill || item.shaderFill), item.contours, item.fillRule, item.mask, stroke,
          item.effects?.blur, shadow && [shadow.offset, shadow.sigma]];
      }
      default: check(false, 'UNSUPPORTED_APPEARANCE_TARGET', 'Appearance frames require asset-free vector paint');
    }
  });
  check(segments <= CANVAS_APPEARANCE_LIMITS.pathSegments, 'UNSUPPORTED_APPEARANCE_TARGET', 'Appearance frame exceeds the path segment budget');
  return JSON.stringify([surface.bounds, surface.clip, surface.clipShape, surface.opacity ?? 1, surface.ports ?? [], surface.semantics,
    surface.visualKeys, surface.visualHits, geometry]);
}

export function compileAppearanceTimeline(record: ElementRecord, timeline: CanvasAppearanceTimeline, element: SceneElement,
  stamp: SceneStamp, prepare: (record: ElementRecord) => PaintGeometry & { readonly effectPluginUnavailable?: true }): {
    readonly program: PreparedCanvasAppearance; readonly props: JsonObject; readonly effect?: ElementEffect;
  } {
  const { bounds, elementGeneration } = element;
  check(bounds && bounds[2] > 0 && bounds[3] > 0 && bounds[2] <= CANVAS_APPEARANCE_LIMITS.bounds && bounds[3] <= CANVAS_APPEARANCE_LIMITS.bounds
    && element.status === 'ready' && !element.hiddenByCollapse && !element.locked && !element.hasLockedDescendant
    && !element.nativeInput && !element.runtimeHit && !element.pathControls && !element.textEditable && !element.connection
    && (element.effectiveOpacity ?? 1) > 0 && isJsonObject(record.props),
    'UNAVAILABLE_APPEARANCE_TARGET', 'Element cannot start an appearance timeline');
  const baseline = prepare(record);
  check(JSON.stringify([baseline.bounds, baseline.draw]) === JSON.stringify([element.bounds, element.draw]),
    'APPEARANCE_PROJECTION_CONFLICT', 'Appearance source differs from the acknowledged element');
  const geometry = signature(baseline);
  let props = record.props;
  let effect = record.effect;
  const frames: PreparedCanvasAppearance['frames'][number][] = [Object.freeze({ atMs: 0, draw: element.draw })];
  for (const frame of timeline.frames) {
    if (frame.props) props = Object.freeze({ ...props, ...frame.props });
    if (frame.effectOptions !== undefined) {
      check(effect && !element.effectPluginUnavailable, 'UNAVAILABLE_APPEARANCE_TARGET', 'Appearance effect requires an installed program');
      effect = Object.freeze({ ...effect, options: frame.effectOptions });
    }
    const prepared = prepare({ ...record, props, effect });
    check(!prepared.effectPluginUnavailable && signature(prepared) === geometry, 'APPEARANCE_GEOMETRY_CONFLICT',
      'Appearance keyframes must preserve geometry, ports, semantics and input regions');
    frames.push(Object.freeze({ atMs: frame.atMs, ...(frame.easing ? { easing: frame.easing } : {}), draw: prepared.draw }));
  }
  return { program: Object.freeze({ id: record.id, elementGeneration, stamp, bounds, opacity: element.effectiveOpacity ?? 1,
    frames: Object.freeze(frames), durationMs: frames[frames.length - 1].atMs }), props, effect };
}
