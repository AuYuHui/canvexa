import { dashContours } from './dash.js';
import { pathBounds } from './connector.js';
import { isCustomConnectorRouteKey, normalizeConnectorControls } from './connector-route.js';
import {
  enforceCostEnvelope, normalizeCapabilities, normalizeCostEnvelope, normalizeExportPolicy,
  normalizeNativeMount, normalizeRenderMode,
} from './define-element.js';
import { normalizeRuntimeHit, type RuntimeHitDescriptor } from './definition-install.js';
import { normalizeShapeEffects, type RegisteredEffectPlugin } from './effect-plugin.js';
import { normalizeCanvasInspector, type CanvasInspectorDefinition } from './inspector.js';
import { flattenCanvasVisuals } from './jsx-runtime.js';
import { point, rectangle, transform } from './math.js';
import { normalizeNativeInput, type NativeInputDescriptor } from './native-input.js';
import { normalizePathControls, validatePathControlBindings, type PathControlDefinition } from './path-edit.js';
import { isPenBrushKind, MAX_PEN_DRAFT_POINTS, penPressureShape, penStrokeContours } from './pen.js';
import { buildPenBrushDraws } from './pen-brushes.js';
import { contourBounds, ellipseContour, isBlendMode, roundedRectContour, shapeBounds, shapeLayerBounds } from './shape.js';
import { normalizeFontFamilies, normalizeFontWeight, normalizeTextSpans } from './text-spans.js';
import type {
  BlendMode, CanvasRenderPolicy, CompositeElementDefinition, CompositeHitRegion, ConnectorRoute, ConnectorStyle,
  ContainerIsolation, DrawInstruction, ElementCapabilities, ElementDefinition, ElementExportPolicy, ElementMeasurement,
  ElementRecord, ElementRenderMode, ElementSemantics, Endpoint, ImagePaint, JsonObject, JsonValue, NativeMountPolicy,
  PathSegment, PreparedCanvasRenderPolicy, PreparedCostEnvelope, Point, PortDefinition, PreparationContext, PreparedElement,
  Rect, ShapeContour, ShapeDraw, ShapeEffects, ShapeGradient, ShapeMask, ShapeStroke, StrokePath, TextParagraph, TextSpan,
} from './types.js';
import { CanvasError, check, color, copyJson, id, integer, isJsonObject, isObject } from './validation.js';

interface Prepared extends PreparedElement {
  readonly renderPolicy?: PreparedCanvasRenderPolicy;
  readonly effectPluginUnavailable?: true;
  readonly pathControls?: readonly PathControlDefinition[];
  readonly visualKeys?: readonly string[];
  readonly visualHits?: readonly CompositeHitRegion[];
}

interface Definition {
  version: number;
  defaults: JsonValue;
  prepare: (props: JsonValue, context: PreparationContext) => Prepared;
  migrate?: (props: JsonValue, fromVersion: number) => JsonValue;
  textProperty?: string;
  textSpansProperty?: string;
  inspector?: CanvasInspectorDefinition;
  runtimeHit?: RuntimeHitDescriptor;
  nativeInput?: NativeInputDescriptor;
  capabilities?: ElementCapabilities;
  renderMode?: ElementRenderMode;
  nativeMount?: NativeMountPolicy;
  exportPolicy?: ElementExportPolicy;
  cost?: PreparedCostEnvelope;
}

export type Definitions = ReadonlyMap<string, Definition>;

const unknownBounds: Rect = Object.freeze([0, 0, 64, 32]);
const unknownElement: PreparedElement = Object.freeze({
  bounds: unknownBounds,
  draw: Object.freeze([Object.freeze({ kind: 'rect' as const, rect: unknownBounds, fill: '#848a96' })]),
});

export function prepareRecord(record: ElementRecord, definition: Definition | undefined, measurement: ElementMeasurement | undefined,
  effects: ReadonlyMap<string, RegisteredEffectPlugin>): Prepared {
  if (definition?.version !== record.version) return unknownElement;
  const prepared = definition.prepare(record.props, Object.freeze({ measurement }));
  const reference = record.effect;
  if (!reference) return prepared;

  const [item] = prepared.draw;
  check(prepared.draw.length === 1 && prepared.bounds && (item?.kind === 'rect' || (item?.kind === 'shape' && !item.imageFill)),
    'INVALID_EFFECT_TARGET', 'Effect plugins require one bounded vector drawable');
  const registered = effects.get(reference.key);
  const plugin = registered?.version === reference.version ? registered : undefined;
  const base = item.kind === 'shape' ? item.effects : undefined;
  const result = plugin?.prepareEffect(reference);
  const shaderFill = result && 'shader' in result ? result.shader : undefined;
  const selected = result ? ('effects' in result ? result.effects : base) : reference.fallback ?? base;
  const fallback = plugin ? {} : { effectPluginUnavailable: true as const };
  const hasEffects = selected && Object.keys(selected).length > 0;
  if (!shaderFill && (selected === base || (base === undefined && !hasEffects))) return Object.freeze({ ...prepared, ...fallback });

  const shape = item.kind === 'shape' ? item : rectEffectShape(item);
  check(!shaderFill || shape.fill || shape.gradientFill, 'INVALID_SHADER_TARGET', 'Shader effects need a vector fill');
  const { effects: _previous, ...paint } = shape;
  const filtered = Object.freeze({ ...paint, ...(hasEffects ? { effects: selected } : {}), ...(shaderFill ? { shaderFill } : {}) });
  checkShapeEffectBudget(filtered);
  const bounds = shapeBounds(filtered);
  const intrinsic = item.kind === 'shape' ? shapeBounds(item) : item.rect;
  const finalBounds = prepared.bounds.every((value, index) => value === intrinsic[index]) ? bounds : combineBounds(prepared.bounds, bounds);
  check(!prepared.renderPolicy?.lod || containsBounds(finalBounds, prepared.bounds), 'INVALID_RENDER_POLICY',
    'An effect on an LOD element must preserve its original bounds');
  return Object.freeze({ ...prepared, ...fallback, bounds: rectangle(finalBounds), draw: Object.freeze([filtered]) });
}

function rectEffectShape({ rect: [x, y, width, height], fill }: Extract<DrawInstruction, { kind: 'rect' }>): ShapeDraw {
  return normalizeShape({ fill, contours: [{ from: [x, y], closed: true, segments: [
    { kind: 'line', to: [x + width, y] }, { kind: 'line', to: [x + width, y + height] }, { kind: 'line', to: [x, y + height] },
  ] }] });
}

function combineBounds([x, y, w, h]: Rect, [ax, ay, aw, ah]: Rect): Rect {
  const left = Math.min(x, ax), top = Math.min(y, ay);
  return [left, top, Math.max(x + w, ax + aw) - left, Math.max(y + h, ay + ah) - top];
}

function positive(value: unknown, label: string): number {
  check(typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000,
    'INVALID_DEFINITION', 'Invalid ' + label);
  return value;
}

function smallText(value: unknown): string {
  check(typeof value === 'string' && value.length <= 4096, 'INVALID_DEFINITION', 'Invalid text or label');
  return value;
}

function opacityField(value: unknown): Pick<PreparedElement, 'opacity'> {
  if (value === undefined || value === 1) return {};
  check(typeof value === 'number' && value >= 0 && value <= 1, 'INVALID_DEFINITION', 'Opacity must be between 0 and 1');
  return { opacity: value };
}

export function normalizeStrokePath(from: unknown, segments: unknown): StrokePath {
  check(Array.isArray(segments) && segments.length > 0 && segments.length <= 128,
    'INVALID_DEFINITION', 'Invalid stroke path segments');
  return {
    from: point(from),
    segments: Object.freeze(segments.map((segment: unknown): PathSegment => {
      check(isObject(segment), 'INVALID_DEFINITION', 'Expected a path segment');
      const to = point(segment.to);
      switch (segment.kind) {
        case 'line':
          return Object.freeze({ kind: 'line', to });
        case 'quad':
          return Object.freeze({ kind: 'quad', control: point(segment.control), to });
        case 'cubic':
          return Object.freeze({ kind: 'cubic', control1: point(segment.control1), control2: point(segment.control2), to });
        default:
          throw new CanvasError('INVALID_DEFINITION', 'Unsupported path segment');
      }
    })),
  };
}

function shapeStroke(value: Record<string, unknown>): ShapeStroke {
  const { dash, dashOffset, alignment, cap, join, miterLimit } = value;
  check(alignment === undefined || alignment === 'center' || alignment === 'inside' || alignment === 'outside',
    'INVALID_DEFINITION', 'Invalid stroke alignment');
  check(cap === undefined || cap === 'butt' || cap === 'round' || cap === 'square', 'INVALID_DEFINITION', 'Invalid stroke cap');
  check(join === undefined || join === 'miter' || join === 'round' || join === 'bevel', 'INVALID_DEFINITION', 'Invalid stroke join');
  check(miterLimit === undefined || (typeof miterLimit === 'number' && miterLimit >= 1 && miterLimit <= 32),
    'INVALID_DEFINITION', 'Invalid stroke miter limit');
  const stroke: ShapeStroke = { color: color(value.color), width: positive(value.width, 'shape stroke width'),
    ...(alignment === undefined ? {} : { alignment }), ...(cap === undefined ? {} : { cap }),
    ...(join === undefined ? {} : { join }), ...(miterLimit === undefined ? {} : { miterLimit }) };
  if (dash === undefined) {
    check(dashOffset === undefined, 'INVALID_DEFINITION', 'A dash offset needs dash intervals');
    return Object.freeze(stroke);
  }
  check(Array.isArray(dash) && dash.length > 0 && dash.length <= 32, 'INVALID_DEFINITION', 'A dash needs 1–32 intervals');
  check(dashOffset === undefined || (typeof dashOffset === 'number' && Math.abs(dashOffset) <= 1_000_000),
    'INVALID_DEFINITION', 'Invalid dash offset');
  const intervals = dash.map((interval: unknown) => {
    const length = positive(interval, 'dash interval');
    check(length >= 0.01, 'INVALID_DEFINITION', 'Dash intervals must be at least 0.01');
    return length;
  });
  return Object.freeze({ ...stroke, dash: Object.freeze(intervals), ...(dashOffset === undefined ? {} : { dashOffset }) });
}

function imagePaint(value: unknown): ImagePaint {
  check(isObject(value), 'INVALID_DEFINITION', 'Invalid image paint');
  const { assetId, fit, crop, placeholder } = value;
  id(assetId, 'draw asset ID');
  check(fit === undefined || fit === 'stretch' || fit === 'contain' || fit === 'cover', 'INVALID_DEFINITION', 'Invalid image fit');
  const region = crop === undefined ? undefined : rectangle(crop);
  check(!region || (region[0] >= 0 && region[1] >= 0 && region[2] > 0 && region[3] > 0
    && region[0] + region[2] <= 1 && region[1] + region[3] <= 1), 'INVALID_DEFINITION', 'Image crop must fit the normalized source');
  return Object.freeze({ assetId, ...(fit === undefined ? {} : { fit }), ...(region ? { crop: region } : {}),
    ...(placeholder === undefined ? {} : { placeholder: color(placeholder) }) });
}

function shapeContours(contours: unknown): readonly ShapeContour[] {
  check(Array.isArray(contours) && contours.length > 0 && contours.length <= 16,
    'INVALID_DEFINITION', 'A shape must have 1–16 contours');
  let remaining = 512;
  return Object.freeze(contours.map((contour: unknown) => {
    check(isObject(contour) && (contour.closed === undefined || typeof contour.closed === 'boolean'),
      'INVALID_DEFINITION', 'Invalid shape contour');
    const path = normalizeStrokePath(contour.from, contour.segments);
    remaining -= path.segments.length;
    check(remaining >= 0, 'INVALID_DEFINITION', 'A shape supports at most 512 segments');
    return Object.freeze({ ...path, ...(contour.closed === undefined ? {} : { closed: contour.closed }) });
  }));
}

function shapeGradient(value: unknown): ShapeGradient {
  check(isObject(value) && Array.isArray(value.stops) && value.stops.length >= 2 && value.stops.length <= 16,
    'INVALID_DEFINITION', 'A gradient needs 2–16 stops');
  let previous = -1;
  const stops = Object.freeze(value.stops.map((stop: unknown) => {
    check(isObject(stop) && typeof stop.offset === 'number' && stop.offset >= 0 && stop.offset <= 1 && stop.offset > previous,
      'INVALID_DEFINITION', 'Gradient offsets must increase from 0 to 1');
    previous = stop.offset;
    return Object.freeze({ offset: stop.offset, color: color(stop.color) });
  }));
  const paint = { stops, ...(value.matrix === undefined ? {} : { matrix: transform({ matrix: value.matrix }).matrix }) };
  if (value.kind === 'radial') return Object.freeze({ kind: 'radial', center: point(value.center), radius: positive(value.radius, 'gradient radius'), ...paint });
  check(value.kind === 'linear', 'INVALID_DEFINITION', 'Invalid gradient type');
  const from = point(value.from), to = point(value.to);
  check(from[0] !== to[0] || from[1] !== to[1], 'INVALID_DEFINITION', 'Gradient endpoints must be distinct');
  return Object.freeze({ kind: 'linear', from, to, ...paint });
}

const EMPTY_MASK_CONTOURS: readonly ShapeContour[] = Object.freeze([]);

function normalizeBlend(value: unknown): BlendMode | undefined {
  if (value === undefined) return undefined;
  check(isBlendMode(value), 'INVALID_DEFINITION', 'Invalid blend mode');
  return value;
}

function normalizeIsolation(value: unknown): ContainerIsolation | undefined {
  if (value === undefined) return undefined;
  check(value === 'auto' || value === 'isolate', 'INVALID_DEFINITION', 'Invalid container isolation');
  return value;
}

function normalizePaintEffects(value: unknown): ShapeEffects {
  check(isObject(value), 'INVALID_DEFINITION', 'Invalid shape effects');
  const blend = normalizeBlend(value.blend);
  const { blend: _ignored, ...rest } = value;
  const base = normalizeShapeEffects(rest);
  return blend === undefined ? base : Object.freeze({ ...base, blend });
}

function shapeMask(value: unknown, allowBitmap = true): ShapeMask {
  check(isObject(value), 'INVALID_DEFINITION', 'Invalid mask');
  if (value.kind === 'bitmap') {
    check(allowBitmap, 'INVALID_DEFINITION', 'Bitmap mask is not supported for clip geometry');
    id(value.assetId, 'bitmap mask asset ID');
    const { mode, bounds: rawBounds } = value;
    check(mode === undefined || mode === 'alpha' || mode === 'luminance', 'INVALID_DEFINITION', 'Invalid bitmap mask mode');
    const maskBounds = rawBounds === undefined ? undefined : rectangle(rawBounds);
    check(!maskBounds || (maskBounds[2] > 0 && maskBounds[3] > 0), 'INVALID_DEFINITION', 'Bitmap mask bounds must have positive dimensions');
    return Object.freeze({
      kind: 'bitmap',
      assetId: value.assetId,
      ...(mode === undefined ? {} : { mode }),
      ...(maskBounds ? { bounds: maskBounds } : {}),
      contours: EMPTY_MASK_CONTOURS,
      fillRule: 'nonzero',
    });
  }
  check(value.kind === undefined || value.kind === 'vector', 'INVALID_DEFINITION', 'Unsupported mask kind');
  const { fillRule = 'nonzero' } = value;
  check(fillRule === 'nonzero' || fillRule === 'evenodd', 'INVALID_DEFINITION', 'Invalid mask fill rule');
  const contours = shapeContours(value.contours);
  check(contours.every((contour) => contour.closed), 'INVALID_DEFINITION', 'Vector mask contours must be closed');
  return Object.freeze({ ...(value.kind === 'vector' ? { kind: 'vector' as const } : {}), contours, fillRule });
}

function containerPaintFields(props: JsonObject): Pick<PreparedElement, 'isolation' | 'blend' | 'mask'> {
  const isolation = normalizeIsolation(props.isolation);
  const blend = normalizeBlend(props.blend);
  const mask = props.mask === undefined ? undefined : shapeMask(props.mask, true);
  return {
    ...(isolation === undefined ? {} : { isolation }),
    ...(blend === undefined ? {} : { blend }),
    ...(mask === undefined ? {} : { mask }),
  };
}

function checkShapeEffectBudget(shape: ShapeDraw) {
  if (!shape.effects && !shape.shaderFill) return;
  const [, , width, height] = shapeLayerBounds(shape);
  check(width <= 4096 && height <= 4096 && width * height <= 4_194_304, 'INVALID_DEFINITION', 'Shape exceeds the local effect layer budget');
}

function normalizeShape({ contours, fill, gradientFill, imageFill, stroke, mask, effects, fillRule = 'nonzero' }: Record<string, unknown>): ShapeDraw {
  check(fillRule === 'nonzero' || fillRule === 'evenodd', 'INVALID_DEFINITION', 'Invalid fill rule');
  check(fill !== undefined || gradientFill !== undefined || imageFill !== undefined || stroke !== undefined,
    'INVALID_DEFINITION', 'A shape needs a fill or stroke');
  check(gradientFill === undefined || (fill === undefined && imageFill === undefined), 'INVALID_DEFINITION', 'A gradient requires its own fill slot');
  check(stroke === undefined || isObject(stroke), 'INVALID_DEFINITION', 'Invalid shape stroke');
  const paths = shapeContours(contours);
  const normalizedStroke = stroke && shapeStroke(stroke);
  check(!normalizedStroke?.alignment || normalizedStroke.alignment === 'center' || paths.every((contour) => contour.closed),
    'INVALID_DEFINITION', 'Inside and outside strokes need closed contours');
  const shape: ShapeDraw = { kind: 'shape', contours: paths, fillRule,
    ...(fill === undefined ? {} : { fill: color(fill) }),
    ...(gradientFill === undefined ? {} : { gradientFill: shapeGradient(gradientFill) }),
    ...(imageFill === undefined ? {} : { imageFill: imagePaint(imageFill) }),
    ...(normalizedStroke ? { stroke: normalizedStroke } : {}),
    ...(mask === undefined ? {} : { mask: shapeMask(mask, true) }),
    ...(effects === undefined ? {} : { effects: normalizePaintEffects(effects) }),
  };
  checkShapeEffectBudget(shape);
  return Object.freeze(shape);
}

function normalizeParagraph(value: unknown): TextParagraph {
  check(isObject(value), 'INVALID_DEFINITION', 'Expected a text paragraph');
  const { lineHeight, align, direction, maxLines } = value;
  const fontFamilies = normalizeFontFamilies(value.fontFamilies, 'Invalid paragraph font families');
  const fontWeight = normalizeFontWeight(value.fontWeight, 'Invalid paragraph font weight');
  check(align === undefined || align === 'left' || align === 'center' || align === 'right' || align === 'justify' || align === 'start' || align === 'end',
    'INVALID_DEFINITION', 'Invalid paragraph alignment');
  check(direction === undefined || direction === 'ltr' || direction === 'rtl', 'INVALID_DEFINITION', 'Invalid paragraph direction');
  check(maxLines === undefined || (typeof maxLines === 'number' && Number.isInteger(maxLines) && maxLines >= 1 && maxLines <= 128),
    'INVALID_DEFINITION', 'Invalid paragraph line limit');
  const width = positive(value.width, 'paragraph width');
  const height = positive(value.height, 'paragraph height');
  check(width >= 1 && height >= 1, 'INVALID_DEFINITION', 'Paragraph dimensions must be at least one canvas unit');
  check(lineHeight === undefined || (typeof lineHeight === 'number' && lineHeight >= 1 && lineHeight <= 4096),
    'INVALID_DEFINITION', 'Invalid paragraph line height');
  return Object.freeze({ width, height,
    ...(fontFamilies === undefined ? {} : { fontFamilies }),
    ...(fontWeight === undefined ? {} : { fontWeight }),
    ...(lineHeight === undefined ? {} : { lineHeight }),
    ...(align === undefined ? {} : { align }),
    ...(direction === undefined ? {} : { direction }),
    ...(maxLines === undefined ? {} : { maxLines }),
  });
}

function normalizeDraw(value: JsonValue): DrawInstruction {
  check(isJsonObject(value), 'INVALID_DEFINITION', 'Expected a draw instruction');
  switch (value.kind) {
    case 'rect':
      return Object.freeze({ kind: 'rect', rect: rectangle(value.rect), fill: color(value.fill) });
    case 'text': {
      check(value.maxWidth === undefined || value.paragraph === undefined, 'INVALID_DEFINITION', 'Paragraphs have their own text width');
      const size = positive(value.size, 'font size');
      const paragraph = value.paragraph === undefined ? undefined : normalizeParagraph(value.paragraph);
      check(paragraph === undefined || (size >= 1 && size <= 1024), 'INVALID_DEFINITION', 'Invalid paragraph font size');
      const text = smallText(value.text);
      const spans = normalizeTextSpans(value.spans, text);
      check(!spans.length || paragraph, 'INVALID_DEFINITION', 'Styled text requires a paragraph');
      return Object.freeze({
        kind: 'text', at: point(value.at), text, color: color(value.color), size,
        ...(value.maxWidth === undefined ? {} : { maxWidth: positive(value.maxWidth, 'text width') }),
        ...(paragraph === undefined ? {} : { paragraph }),
        ...(spans.length ? { spans } : {}),
      });
    }
    case 'image':
      return Object.freeze({ kind: 'image', rect: rectangle(value.rect), ...imagePaint(value) });
    case 'line':
      return Object.freeze({
        kind: 'line', from: point(value.from), to: point(value.to), color: color(value.color), width: positive(value.width, 'line width'),
      });
    case 'path':
      return Object.freeze({
        kind: 'path', ...normalizeStrokePath(value.from, value.segments),
        color: color(value.color), width: positive(value.width, 'stroke width'),
      });
    case 'shape': {
      const shape = normalizeShape(value);
      const pattern = shape.stroke?.dash;
      if (!pattern) return shape;
      const intervals = pattern.length % 2 === 0 ? pattern : [...pattern, ...pattern];
      const strokeContours = dashContours(shape.contours, intervals, shape.stroke?.dashOffset ?? 0);
      return Object.freeze({ ...shape, strokeContours });
    }
    default:
      throw new CanvasError('INVALID_DEFINITION', 'Unsupported draw instruction');
  }
}

function normalizeSemantics(value: JsonValue): ElementSemantics {
  check(isJsonObject(value), 'INVALID_DEFINITION', 'Invalid semantics descriptor');
  const { role, state, actions, readingOrder, relatedIds } = value;
  check(role === undefined || role === 'button' || role === 'image' || role === 'text' || role === 'header',
    'INVALID_DEFINITION', 'Invalid semantic role');
  check(state === undefined || isJsonObject(state), 'INVALID_DEFINITION', 'Invalid semantic state');
  const { disabled, checked, expanded } = state ?? {};
  check((disabled === undefined || typeof disabled === 'boolean') && (expanded === undefined || typeof expanded === 'boolean')
    && (checked === undefined || typeof checked === 'boolean' || checked === 'mixed'), 'INVALID_DEFINITION', 'Invalid semantic state');
  check(actions === undefined || (Array.isArray(actions) && actions.length <= 2 && actions.every((action) => action === 'select' || action === 'edit')
    && new Set(actions).size === actions.length), 'INVALID_DEFINITION', 'Invalid semantic actions');
  check(readingOrder === undefined || (typeof readingOrder === 'number' && Number.isSafeInteger(readingOrder)),
    'INVALID_DEFINITION', 'Invalid semantic reading order');
  check(relatedIds === undefined || (Array.isArray(relatedIds) && relatedIds.length <= 16 && new Set(relatedIds).size === relatedIds.length),
    'INVALID_DEFINITION', 'Invalid semantic relationships');
  const related = Array.isArray(relatedIds) ? relatedIds.map((relatedId) => {
    id(relatedId, 'related element ID');
    return relatedId;
  }) : undefined;
  return Object.freeze({ label: smallText(value.label), ...(role === undefined ? {} : { role }),
    ...(state === undefined ? {} : { state: Object.freeze({ disabled, checked, expanded }) }),
    ...(actions === undefined ? {} : { actions: Object.freeze([...actions]) }),
    ...(readingOrder === undefined ? {} : { readingOrder }),
    ...(related === undefined ? {} : { relatedIds: Object.freeze(related) }),
  });
}

function normalizePrepared(result: PreparedElement): PreparedElement {
  const value = copyJson(result);
  check(isJsonObject(value) && Array.isArray(value.draw) && value.draw.length <= 128,
    'INVALID_DEFINITION', 'Invalid prepared drawable');
  const ports: PortDefinition[] = [];
  if (value.ports !== undefined) {
    check(Array.isArray(value.ports) && value.ports.length <= 32, 'INVALID_DEFINITION', 'Invalid port list');
    const ids = new Set<string>();
    for (const port of value.ports as readonly JsonValue[]) {
      check(isJsonObject(port), 'INVALID_DEFINITION', 'Expected a port descriptor');
      const { id: key, direction, position, normal, maxConnections } = port;
      id(key, 'port ID');
      check(!ids.has(key), 'INVALID_DEFINITION', 'Duplicate port ' + key);
      check(direction === 'input' || direction === 'output' || direction === 'both',
        'INVALID_DEFINITION', 'Invalid port direction');
      if (maxConnections !== undefined) integer(maxConnections, 1, 'port connection limit');
      ids.add(key);
      const vector = normal === undefined ? undefined : point(normal, 'port normal');
      const norm = vector && Math.hypot(...vector);
      check(norm !== 0, 'INVALID_DEFINITION', 'Port normal must be nonzero');
      ports.push(Object.freeze({ id: key, direction, position: point(position), maxConnections,
        ...(vector && norm !== undefined ? { normal: point([vector[0] / norm, vector[1] / norm]) } : {}) }));
    }
  }
  const semantics = value.semantics === undefined ? undefined : normalizeSemantics(value.semantics);
  let media: PreparedElement['media'];
  if (value.media !== undefined) {
    check(isJsonObject(value.media) && (value.media.kind === 'video' || value.media.kind === 'audio'
      || value.media.kind === 'animated-image'), 'INVALID_DEFINITION', 'Expected a supported media source');
    id(value.media.assetId, 'media asset ID');
    media = value.media.kind === 'audio'
      ? Object.freeze({ kind: 'audio', assetId: value.media.assetId, waveformColor: color(value.media.waveformColor) })
      : Object.freeze({ kind: value.media.kind, assetId: value.media.assetId });
  }
  const clipShape = value.clipShape === undefined ? undefined : shapeMask(value.clipShape, false);
  check(!clipShape || value.clip === undefined, 'INVALID_DEFINITION', 'Provide one clip geometry');
  const clip = clipShape ? rectangle(contourBounds(clipShape.contours))
    : value.clip === undefined ? undefined : rectangle(value.clip);
  check(!clip || (clip[2] > 0 && clip[3] > 0), 'INVALID_DEFINITION', 'A clip needs positive dimensions');
  const isolation = normalizeIsolation(value.isolation);
  const blend = normalizeBlend(value.blend);
  const mask = value.mask === undefined ? undefined : shapeMask(value.mask, true);
  const draw = (value.draw as readonly JsonValue[]).map(normalizeDraw);
  check(draw.length === 1 || !draw.some((item) => item.kind === 'shape' && item.effects?.blend),
    'INVALID_DEFINITION', 'Blend needs a single shape on the element');
  return Object.freeze({
    bounds: value.bounds === null ? null : rectangle(value.bounds),
    draw: Object.freeze(draw),
    ports: Object.freeze(ports),
    semantics,
    ...(media ? { media } : {}),
    ...(clip ? { clip } : {}),
    ...(clipShape ? { clipShape } : {}),
    ...(isolation ? { isolation } : {}),
    ...(blend ? { blend } : {}),
    ...(mask ? { mask } : {}),
    ...opacityField(value.opacity),
  });
}

function containsBounds([x, y, w, h]: Rect, [left, top, width, height]: Rect): boolean {
  const epsilon = 1e-6;
  return left >= x - epsilon && top >= y - epsilon && left + width <= x + w + epsilon && top + height <= y + h + epsilon;
}

function normalizeLodDraw(source: readonly DrawInstruction[], bounds: Rect): readonly DrawInstruction[] {
  check(Array.isArray(source) && source.length > 0 && source.length <= 16, 'INVALID_RENDER_POLICY', 'A level needs 1–16 draw instructions');
  let segments = 0;
  return Object.freeze(Array.from(source, (input) => {
    const draw = normalizeDraw(copyJson(input));
    check(draw.kind !== 'image' && draw.kind !== 'text'
      && (draw.kind !== 'shape' || (!draw.imageFill && !draw.effects && draw.mask?.kind !== 'bitmap')),
      'INVALID_RENDER_POLICY', 'An LOD level needs vector instructions without images, text or effects');
    let extent: Rect;
    if (draw.kind === 'rect') extent = draw.rect;
    else if (draw.kind === 'shape') {
      for (const contour of [...draw.contours, ...draw.mask?.contours ?? [], ...draw.strokeContours ?? []]) segments += contour.segments.length;
      extent = shapeBounds(draw);
    }
    else {
      segments += draw.kind === 'path' ? draw.segments.length : 1;
      const [x, y, w, h] = pathBounds(draw.kind === 'path' ? draw : { from: draw.from, segments: [{ kind: 'line', to: draw.to }] });
      const margin = draw.width / 2;
      extent = [x - margin, y - margin, w + draw.width, h + draw.width];
    }
    check(segments <= 128, 'INVALID_RENDER_POLICY', 'An LOD level may use up to 128 path segments');
    check(containsBounds(bounds, extent), 'INVALID_RENDER_POLICY', 'LOD drawing exceeds the element bounds');
    return draw;
  }));
}

function prepareRenderPolicy<P extends JsonValue>(policy: CanvasRenderPolicy<P> | undefined, wholeElementHit: boolean) {
  if (policy === undefined) return undefined;
  check(isObject(policy), 'INVALID_RENDER_POLICY', 'Expected a render policy');
  const { cache = 'auto', lod } = policy;
  check(cache === 'auto' || cache === 'none' || cache === 'picture' || cache === 'raster',
    'INVALID_RENDER_POLICY', 'Expected auto, none, picture or raster caching');
  check(lod === undefined || (wholeElementHit && Array.isArray(lod) && lod.length > 0 && lod.length <= 3),
    'INVALID_RENDER_POLICY', 'LOD requires 1–3 levels and whole-element interactions');
  let limit = 513;
  const rules = lod && Array.from(lod, (rule: NonNullable<CanvasRenderPolicy<P>['lod']>[number]) => {
    check(isObject(rule), 'INVALID_RENDER_POLICY', 'Expected an LOD rule');
    const { enterBelowDp, exitAboveDp, prepare } = rule;
    check(Number.isFinite(enterBelowDp) && Number.isFinite(exitAboveDp) && enterBelowDp >= 1 && enterBelowDp < exitAboveDp
      && exitAboveDp <= 512 && exitAboveDp < limit && typeof prepare === 'function',
      'INVALID_RENDER_POLICY', 'LOD thresholds must be within 1–512 dp with descending, nonoverlapping bands');
    limit = enterBelowDp;
    return { enterBelowDp, exitAboveDp, prepare };
  });
  const cacheOnly: PreparedCanvasRenderPolicy = Object.freeze({ cache });
  return (prepared: Prepared, props: P, context: PreparationContext): Prepared => {
    if (!rules) return Object.freeze({ ...prepared, renderPolicy: cacheOnly });
    const { bounds } = prepared;
    check(bounds && bounds[2] > 0 && bounds[3] > 0 && prepared.draw.length > 0 && !prepared.media && !prepared.visualHits?.length
      && !prepared.draw.some((draw) => draw.kind === 'image' || (draw.kind === 'shape' && !!draw.imageFill)),
      'INVALID_RENDER_POLICY', 'LOD requires bounded vector detail without media or per-visual hit regions');
    const lod = rules.map(({ enterBelowDp, exitAboveDp, prepare }) =>
      Object.freeze({ enterBelowDp, exitAboveDp, draw: normalizeLodDraw(prepare(props, context), bounds) }));
    return Object.freeze({ ...prepared, renderPolicy: Object.freeze({ cache, lod: Object.freeze(lod) }) });
  };
}

export function prepareDefinition<P extends JsonValue>(definition: ElementDefinition<P> | CompositeElementDefinition<P>,
  installRuntime = false): Definition {
  const { type, version, schema, migrate, textProperty, textSpansProperty } = definition;
  id(type, 'element type');
  integer(version, 1, 'element schema version');
  if (textSpansProperty !== undefined) {
    id(textSpansProperty, 'text spans property');
    check(textProperty && textSpansProperty !== textProperty, 'INVALID_DEFINITION', 'Text spans require an editable text property');
  }
  const runtimeHit = definition.runtimeHit === undefined ? undefined : normalizeRuntimeHit(definition.runtimeHit);
  const nativeInput = definition.nativeInput === undefined ? undefined : normalizeNativeInput(definition.nativeInput);
  check(!nativeInput || nativeInput.inputKind === 'panel' || textProperty !== undefined,
    'INVALID_NATIVE_INPUT',
    nativeInput?.mode === 'in-place'
      ? 'In-place text input requires an editable text property'
      : 'Screen input requires an editable text property');
  const capabilities = definition.capabilities === undefined ? undefined : normalizeCapabilities(definition.capabilities);
  const renderMode = definition.renderMode === undefined ? undefined : normalizeRenderMode(definition.renderMode);
  const nativeMount = definition.nativeMount === undefined ? undefined : normalizeNativeMount(definition.nativeMount);
  const exportPolicy = definition.exportPolicy === undefined ? undefined : normalizeExportPolicy(definition.exportPolicy);
  const cost = definition.cost === undefined ? undefined : normalizeCostEnvelope(definition.cost);
  const composite = 'compose' in definition;
  const pathControls = definition.pathControls === undefined ? undefined : normalizePathControls(definition.pathControls);
  check(!pathControls || !composite, 'INVALID_PATH_CONTROLS', 'Path controls require a Draw definition');
  const renderPolicy = prepareRenderPolicy(definition.renderPolicy, !nativeInput && !textProperty && !runtimeHit && !pathControls);
  check(typeof schema === 'function'
    && (composite ? typeof definition.compose === 'function' && typeof definition.geometry === 'function' && !('prepare' in definition)
      : typeof definition.prepare === 'function')
    && (migrate === undefined || typeof migrate === 'function'),
    'INVALID_DEFINITION', 'Invalid callbacks for ' + type);
  const validate = (props: JsonValue): P => {
    try {
      if (schema(props) === true) {
        if (textSpansProperty !== undefined && textProperty !== undefined && isJsonObject(props) && props[textSpansProperty] !== undefined) {
          normalizeTextSpans(props[textSpansProperty], smallText(props[textProperty]));
        }
        return props;
      }
    } catch (error) {
      throw new CanvasError('INVALID_PROPS', type + ': ' + String(error));
    }
    throw new CanvasError('INVALID_PROPS', 'Invalid props for ' + type);
  };
  const runPrepare = (props: JsonValue, context: PreparationContext): Prepared => {
    const values = validate(props);
    try {
      if (!composite) {
        const detail = normalizePrepared(definition.prepare(values, context));
        if (cost) enforceCostEnvelope(detail, cost);
        const prepared = renderPolicy ? renderPolicy(detail, values, context) : detail;
        if (!pathControls) return prepared;
        validatePathControlBindings(prepared, values, pathControls);
        return Object.freeze({ ...prepared, pathControls });
      }
      const geometry = definition.geometry(values, context);
      check(isObject(geometry), 'INVALID_COMPOSITE', 'Expected composite geometry');
      const { draw, visualKeys, hits } = flattenCanvasVisuals(definition.compose(values, context));
      check(hits.length <= 64, 'COMPOSITE_LIMIT', 'Canvas JSX hit region limit exceeded');
      const visualHits = hits.map(({ visualKey, hit }) => {
        const value = copyJson(hit);
        check(isJsonObject(value) && (value.action === 'select' || (value.action === 'edit' && textProperty !== undefined)),
          'INVALID_COMPOSITE', 'Invalid action for visual region ' + visualKey);
        const bounds = rectangle(value.bounds);
        check(bounds[2] > 0 && bounds[3] > 0, 'INVALID_COMPOSITE', 'Empty visual region ' + visualKey);
        return Object.freeze({ visualKey, bounds, action: value.action });
      });
      const prepared = normalizePrepared({ ...geometry, draw });
      const detail = Object.freeze({ ...prepared, visualKeys: Object.freeze(visualKeys),
        ...(visualHits.length ? { visualHits: Object.freeze(visualHits) } : {}) });
      if (cost) enforceCostEnvelope(detail, cost);
      return renderPolicy ? renderPolicy(detail, values, context) : detail;
    } catch (error) {
      if (error instanceof CanvasError && error.code === 'COST_ENVELOPE_EXCEEDED') throw error;
      throw new CanvasError('PREPARE_FAILED', type + ': ' + String(error));
    }
  };
  const defaults = copyJson(definition.defaults);
  validate(defaults);
  const inspector = normalizeCanvasInspector(definition.inspector, defaults);
  if (textProperty !== undefined) {
    id(textProperty, 'editable text property');
    check(isJsonObject(defaults) && typeof defaults[textProperty] === 'string',
      'INVALID_DEFINITION', 'Editable text property must be a string');
  }
  if (composite || pathControls || definition.renderPolicy?.lod || cost) runPrepare(defaults, Object.freeze({}));
  return {
    version, defaults, prepare: runPrepare, textProperty, textSpansProperty,
    ...(capabilities ? { capabilities } : {}),
    ...(renderMode ? { renderMode } : {}),
    ...(nativeMount ? { nativeMount } : {}),
    ...(exportPolicy ? { exportPolicy } : {}),
    ...(cost ? { cost } : {}),
    ...(inspector ? { inspector } : {}),
    ...(installRuntime && runtimeHit ? { runtimeHit } : {}),
    ...(nativeInput ? { nativeInput } : {}),
    migrate: migrate && ((old, from) => {
      try {
        return validate(copyJson(migrate(old, from)));
      } catch (error) {
        throw new CanvasError('MIGRATION_FAILED', type + ': ' + String(error));
      }
    }),
  };
}

export function endpoint(value: unknown): Endpoint {
  check(isObject(value), 'INVALID_CONNECTION', 'Expected an endpoint reference');
  if (Object.hasOwn(value, 'point')) {
    check(!Object.hasOwn(value, 'elementId') && !Object.hasOwn(value, 'portId'), 'INVALID_CONNECTION', 'Ambiguous endpoint');
    return Object.freeze({ point: point(value.point) });
  }
  const { elementId, portId } = value;
  id(elementId, 'endpoint element ID');
  id(portId, 'endpoint port ID');
  return Object.freeze({ elementId, portId });
}

type ConnectorProps = JsonObject & { source: Endpoint; target: Endpoint; route: ConnectorRoute };

const CONNECTOR_MARKERS = new Set<string>(['none', 'arrow', 'open-arrow', 'barbed-arrow', 'dot', 'open-dot', 'bar']);

export function connectorProps(props: JsonValue): {
  source: Endpoint; target: Endpoint; route: ConnectorRoute; style: ConnectorStyle; label?: string; routeControls?: readonly Point[];
} {
  check(isJsonObject(props), 'INVALID_CONNECTION', 'Expected connector props');
  const { route, style, label } = props;
  const custom = isCustomConnectorRouteKey(route);
  const bendableBuiltin = route === 'bezier' || route === 'smoothstep';
  check(route === 'straight' || route === 'bezier' || route === 'step' || route === 'smoothstep' || route === 'group-boundary' || custom,
    'INVALID_CONNECTION', 'Unsupported connector route');
  check(props.routeControls === undefined || custom || bendableBuiltin, 'INVALID_ROUTE_CONTROLS', 'Controls require a custom or bendable connector route');
  const routeControls = props.routeControls === undefined ? undefined : normalizeConnectorControls(props.routeControls);
  check(style === undefined || isJsonObject(style), 'INVALID_CONNECTION', 'Invalid connector style');
  check(label === undefined || (typeof label === 'string' && label.length <= 4096),
    'INVALID_CONNECTION', 'Invalid connector label');
  const arrowheads = style?.arrowheads;
  check(arrowheads === undefined || arrowheads === 'none' || arrowheads === 'source'
    || arrowheads === 'target' || arrowheads === 'both', 'INVALID_CONNECTION', 'Invalid connector arrowheads');
  const startMarker = style?.startMarker;
  check(startMarker === undefined || (typeof startMarker === 'string' && CONNECTOR_MARKERS.has(startMarker)),
    'INVALID_CONNECTION', 'Invalid connector startMarker');
  const endMarker = style?.endMarker;
  check(endMarker === undefined || (typeof endMarker === 'string' && CONNECTOR_MARKERS.has(endMarker)),
    'INVALID_CONNECTION', 'Invalid connector endMarker');
  let dash: readonly number[] | undefined;
  if (style?.dash !== undefined) {
    check(Array.isArray(style.dash) && style.dash.length >= 1 && style.dash.length <= 16
      && style.dash.every((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry) && entry > 0 && entry <= 1_000_000),
    'INVALID_CONNECTION', 'Invalid connector dash pattern');
    dash = Object.freeze([...style.dash]);
  }
  const cornerRadius = style?.cornerRadius === undefined ? 8 : style.cornerRadius;
  check(typeof cornerRadius === 'number' && Number.isFinite(cornerRadius) && cornerRadius >= 0 && cornerRadius <= 1_000_000,
    'INVALID_CONNECTION', 'Invalid connector corner radius');
  const stroke: ConnectorStyle = Object.freeze({
    color: style?.color === undefined ? '#617089' : color(style.color),
    width: style?.width === undefined ? 2 : positive(style.width, 'connector width'),
    cornerRadius,
    ...(arrowheads === undefined ? {} : { arrowheads }),
    ...(style?.arrowSize === undefined ? {} : { arrowSize: positive(style.arrowSize, 'connector arrow size') }),
    ...(dash === undefined ? {} : { dash }),
    ...(startMarker === undefined ? {} : { startMarker: startMarker as ConnectorStyle['startMarker'] }),
    ...(endMarker === undefined ? {} : { endMarker: endMarker as ConnectorStyle['endMarker'] }),
    ...(style?.labelBackground === undefined ? {} : { labelBackground: color(style.labelBackground) }),
    ...(style?.labelColor === undefined ? {} : { labelColor: color(style.labelColor) }),
  });
  return { source: endpoint(props.source), target: endpoint(props.target), route, style: stroke,
    ...(routeControls ? { routeControls } : {}),
    ...(label === undefined ? {} : { label }) };
}

type SizeProps = JsonObject & { width: number; height: number };
type TextProps = SizeProps & { label: string; color: string; size: number; spans?: readonly TextSpan[] };
type ImageProps = SizeProps & { assetId: string };
type VisualMediaProps = SizeProps & { assetId: string; posterAssetId?: string; label?: string };
type AudioProps = SizeProps & { assetId: string; label?: string };
const hasSize = (value: JsonValue): value is SizeProps => isJsonObject(value)
  && typeof value.width === 'number' && typeof value.height === 'number' && value.width > 0 && value.height > 0;
const bounds = ({ width, height }: SizeProps): Rect => [0, 0, width, height];
const noDraw: PreparedElement = Object.freeze({ bounds: null, draw: Object.freeze([]) });

function containerDefinition(type: 'frame' | 'box', clipsByDefault: boolean): Definition {
  return prepareDefinition<SizeProps>({
    type, version: 1, defaults: { width: 320, height: 200, fill: '#33475f' },
    schema: (props): props is SizeProps => hasSize(props)
      && (props.clipsChildren === undefined || typeof props.clipsChildren === 'boolean'),
    prepare: (props) => {
      const rect = bounds(props);
      const clipShape = props.clipPath === undefined ? undefined : shapeMask(props.clipPath, false);
      const clip = props.clipsChildren ?? (clipShape !== undefined || clipsByDefault);
      const draw: DrawInstruction[] = props.fill === undefined ? [] : [{ kind: 'rect', rect, fill: color(props.fill) }];
      const clipping = clipShape && clip ? { clipShape } : clip ? { clip: rect } : {};
      return { bounds: rect, draw, ...clipping, ...containerPaintFields(props), ...opacityField(props.opacity) };
    },
  });
}

const defaultFill = '#5371fe';
const defaultStroke: JsonObject = { color: '#5371fe', width: 2 };

function cornerRadii(value: unknown): readonly [number, number, number, number] {
  if (value === undefined) return [0, 0, 0, 0];
  const radius = (input: unknown) => {
    check(typeof input === 'number' && input >= 0 && input <= 1_000_000, 'INVALID_DEFINITION', 'Invalid corner radius');
    return input;
  };
  if (typeof value === 'number') {
    const r = radius(value);
    return [r, r, r, r];
  }
  check(Array.isArray(value) && value.length === 4, 'INVALID_DEFINITION', 'Expected four corner radii');
  return [radius(value[0]), radius(value[1]), radius(value[2]), radius(value[3])];
}

function shapeDefinition(type: string, defaults: JsonObject, defaultPaint: JsonObject,
  contours: (props: JsonObject) => unknown): Definition {
  return prepareDefinition<JsonObject>({
    type, version: 1, defaults, schema: isJsonObject,
    prepare: (props) => {
      const paint = props.fill === undefined && props.gradientFill === undefined && props.stroke === undefined
        && props.imageFill === undefined ? defaultPaint : props;
      const draw = normalizeShape({ contours: contours(props), fill: paint.fill, gradientFill: paint.gradientFill, imageFill: paint.imageFill,
        stroke: paint.stroke, fillRule: props.fillRule, mask: props.mask, effects: props.effects });
      return { bounds: shapeBounds(draw), draw: [draw], ...opacityField(props.opacity) };
    },
  });
}

function ellipticalContour(props: JsonObject, arc: boolean) {
  const width = positive(props.width, 'ellipse width');
  const height = positive(props.height, 'ellipse height');
  if (!arc) return ellipseContour(width, height, 0, 360, 'chord');
  const { startAngle = 0, sweepAngle, closure = 'open' } = props;
  check(typeof startAngle === 'number' && Math.abs(startAngle) <= 1_000_000
    && typeof sweepAngle === 'number' && Math.abs(sweepAngle) > 0 && Math.abs(sweepAngle) <= 360,
  'INVALID_DEFINITION', 'Invalid arc angles in degrees');
  check(closure === 'open' || closure === 'chord' || closure === 'pie', 'INVALID_DEFINITION', 'Invalid arc closure');
  return ellipseContour(width, height, startAngle, sweepAngle, closure);
}

function polygonContour(points: readonly unknown[]) {
  return { from: points[0], segments: points.slice(1).map((to) => ({ kind: 'line', to })), closed: true };
}

function starContour(props: JsonObject) {
  const width = positive(props.width, 'star width');
  const height = positive(props.height, 'star height');
  const { tips = 5, innerRatio = 0.45, rotation = -90 } = props;
  check(typeof tips === 'number' && Number.isInteger(tips) && tips >= 3 && tips <= 32,
    'INVALID_DEFINITION', 'A star needs 3–32 tips');
  check(typeof innerRatio === 'number' && innerRatio > 0 && innerRatio < 1, 'INVALID_DEFINITION', 'Invalid star inner ratio');
  check(typeof rotation === 'number' && Math.abs(rotation) <= 1_000_000, 'INVALID_DEFINITION', 'Invalid star rotation');
  return polygonContour(Array.from({ length: tips * 2 }, (_, index) => {
    const angle = rotation * Math.PI / 180 + index * Math.PI / tips;
    const radius = index % 2 ? innerRatio : 1;
    return [width * (1 + Math.cos(angle) * radius) / 2, height * (1 + Math.sin(angle) * radius) / 2];
  }));
}

function arrowContour(props: JsonObject) {
  const from = point(props.from), to = point(props.to);
  const { heads = 'target', shaftWidth = 8, headLength = 22, headWidth = 22 } = props;
  check(heads === 'none' || heads === 'source' || heads === 'target' || heads === 'both',
    'INVALID_DEFINITION', 'Invalid arrow heads');
  const shaft = positive(shaftWidth, 'arrow shaft width') / 2;
  const head = positive(headWidth, 'arrow head width') / 2;
  check(head >= shaft, 'INVALID_DEFINITION', 'Arrow head must be at least as wide as the shaft');
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  check(length > 0, 'INVALID_DEFINITION', 'Arrow endpoints must be distinct');
  const unitX = dx / length, unitY = dy / length;
  const inset = Math.min(positive(headLength, 'arrow head length'), length * (heads === 'both' ? 0.45 : 0.9));
  const at = (distance: number, side: number): Point => [from[0] + unitX * distance - unitY * side, from[1] + unitY * distance + unitX * side];
  const source = heads === 'source' || heads === 'both', target = heads === 'target' || heads === 'both';
  const start = source ? inset : 0, finish = target ? length - inset : length;
  return polygonContour([
    at(start, -shaft), at(finish, -shaft), ...(target ? [at(finish, -head), to, at(finish, head)] : []),
    at(finish, shaft), at(start, shaft), ...(source ? [at(start, head), from, at(start, -head)] : []),
  ]);
}

export function builtInDefinitions(): Map<string, Definition> {
  return new Map([
    ['group', prepareDefinition<JsonObject>({
      type: 'group', version: 1, defaults: {}, schema: isJsonObject,
      prepare: (props) => {
        const paint = containerPaintFields(props);
        const opacity = opacityField(props.opacity);
        return Object.keys(paint).length === 0 && Object.keys(opacity).length === 0
          ? noDraw
          : { ...noDraw, ...paint, ...opacity };
      },
    })],
    ['frame', containerDefinition('frame', true)],
    ['box', containerDefinition('box', false)],
    ['rect', prepareDefinition<SizeProps>({
      type: 'rect', version: 1, defaults: { width: 80, height: 60, fill: '#5371fe' },
      schema: (props): props is SizeProps => hasSize(props)
        && (typeof props.fill === 'string' || props.gradientFill !== undefined || props.stroke !== undefined || props.imageFill !== undefined),
      prepare: (props) => {
        const opacity = opacityField(props.opacity);
        const rect = bounds(props);
        if (props.cornerRadii === undefined && props.stroke === undefined && props.imageFill === undefined
          && props.gradientFill === undefined && props.mask === undefined && props.effects === undefined) {
          return { bounds: rect, draw: [{ kind: 'rect', rect, fill: color(props.fill) }], ...opacity };
        }
        const contour = roundedRectContour(rect[2], rect[3], cornerRadii(props.cornerRadii));
        const draw = normalizeShape({ contours: [contour], fill: props.fill, gradientFill: props.gradientFill, imageFill: props.imageFill,
          stroke: props.stroke, mask: props.mask, effects: props.effects });
        return { bounds: shapeBounds(draw), draw: [draw], ...opacity };
      },
    })],
    ['ellipse', shapeDefinition('ellipse', { width: 80, height: 60 }, { fill: defaultFill },
      (props) => [ellipticalContour(props, false)])],
    ['arc', shapeDefinition('arc', { width: 80, height: 60, sweepAngle: 120 }, { stroke: defaultStroke },
      (props) => [ellipticalContour(props, true)])],
    ['line', shapeDefinition('line', { from: [0, 0], to: [80, 0] }, { stroke: defaultStroke },
      ({ from, to, fill, gradientFill, imageFill }) => {
        check(fill === undefined && gradientFill === undefined && imageFill === undefined, 'INVALID_DEFINITION', 'A line supports stroke paint');
        return [{ from, segments: [{ kind: 'line', to }] }];
      })],
    ['path', shapeDefinition('path', { contours: [{ from: [0, 30], segments: [{ kind: 'quad', control: [40, -30], to: [80, 30] }] }] },
      { stroke: defaultStroke }, ({ contours }) => contours)],
    ['polygon', shapeDefinition('polygon', { points: [[0, 60], [40, 0], [80, 60]] }, { fill: defaultFill },
      ({ points }) => {
        check(Array.isArray(points) && points.length >= 3 && points.length <= 129,
          'INVALID_DEFINITION', 'A polygon needs 3–129 points');
        return [polygonContour(points)];
      })],
    ['star', shapeDefinition('star', { width: 96, height: 96 }, { fill: defaultFill }, (props) => [starContour(props)])],
    ['pen', prepareDefinition<JsonObject>({
      type: 'pen', version: 1, defaults: { points: [[0, 0], [24, 12]] }, schema: isJsonObject,
      prepare: ({ points, pressures, fill, gradientFill, imageFill, stroke = defaultStroke, fillRule, mask, effects, opacity,
        brushKind, brushOpacity, nibAngleDeg }) => {
        check(fill === undefined && gradientFill === undefined && imageFill === undefined, 'INVALID_DEFINITION', 'A pen supports stroke paint');
        check(Array.isArray(points) && points.length >= 2 && points.length <= MAX_PEN_DRAFT_POINTS,
          'INVALID_DEFINITION', 'A pen needs 2–512 points');
        check(brushKind === undefined || isPenBrushKind(brushKind), 'INVALID_DEFINITION', 'Invalid pen brush kind');
        check(brushOpacity === undefined || (typeof brushOpacity === 'number' && Number.isFinite(brushOpacity) && brushOpacity >= 0.05 && brushOpacity <= 1),
          'INVALID_DEFINITION', 'Invalid pen brush opacity');
        check(nibAngleDeg === undefined || (typeof nibAngleDeg === 'number' && Number.isFinite(nibAngleDeg)),
          'INVALID_DEFINITION', 'Invalid pen nib angle');
        const samples = points.map((value: unknown) => point(value, 'pen point'));
        const hasBrush = brushKind !== undefined || brushOpacity !== undefined || nibAngleDeg !== undefined;
        let draws: ShapeDraw[];
        if (!hasBrush && pressures === undefined) {
          const contours = penStrokeContours(samples, false);
          check(contours, 'INVALID_DEFINITION', 'A pen stroke must cover distinct points');
          draws = [normalizeShape({ contours, stroke, fillRule, mask, effects })];
        } else if (!hasBrush) {
          check(Array.isArray(pressures) && pressures.every((value): value is number => typeof value === 'number') && isObject(stroke),
            'INVALID_DEFINITION', 'A pressure pen needs a force sample per point and a width and color');
          const paint = shapeStroke(stroke);
          check(!paint.dash && !paint.alignment && !paint.join && !paint.cap,
            'INVALID_DEFINITION', 'A pressure pen uses the pressure outline for its stroke geometry');
          const shape = penPressureShape(samples, pressures, paint.width, paint.color);
          check(shape, 'INVALID_DEFINITION', 'Invalid pressure stroke geometry');
          draws = [normalizeShape({ ...shape, mask, effects })];
        } else {
          check(isObject(stroke), 'INVALID_DEFINITION', 'A brush pen needs stroke paint');
          const paint = shapeStroke(stroke);
          const validPressures = pressures === undefined ? undefined
            : (check(Array.isArray(pressures) && pressures.every((v): v is number => typeof v === 'number'),
              'INVALID_DEFINITION', 'Invalid pressure stroke geometry'), pressures);
          const normalizedFillRule = fillRule === undefined || fillRule === 'nonzero' || fillRule === 'evenodd' ? fillRule : undefined;
          const normalizedMask = mask === undefined ? undefined : shapeMask(mask, true);
          const normalizedEffects = effects === undefined ? undefined : normalizePaintEffects(effects);
          const rawDraws = buildPenBrushDraws({
            samples, pressures: validPressures, stroke: paint, brushKind: brushKind ?? 'pen',
            brushOpacity, nibAngleDeg, fillRule: normalizedFillRule, mask: normalizedMask, effects: normalizedEffects,
          });
          check(rawDraws && rawDraws.length > 0, 'INVALID_DEFINITION', 'A pen stroke must cover distinct points');
          draws = rawDraws.map((item) => normalizeShape({ ...item }));
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const item of draws) {
          const [bx, by, bw, bh] = shapeBounds(item);
          if (bx < minX) minX = bx;
          if (by < minY) minY = by;
          if (bx + bw > maxX) maxX = bx + bw;
          if (by + bh > maxY) maxY = by + bh;
        }
        const elementBlend = draws.length > 1
          ? (brushKind === 'watercolor' ? (isObject(effects) && isBlendMode(effects.blend) ? effects.blend : 'multiply')
            : isObject(effects) && isBlendMode(effects.blend) ? effects.blend : undefined)
          : undefined;
        return {
          bounds: [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)],
          draw: draws,
          ...(elementBlend ? { blend: elementBlend } : {}),
          ...opacityField(opacity),
        };
      },
    })],
    ['arrow', shapeDefinition('arrow', { from: [0, 0], to: [80, 0] }, { fill: defaultFill }, (props) => [arrowContour(props)])],
    ['text', prepareDefinition<TextProps>({
      type: 'text', version: 1, defaults: { width: 120, height: 24, label: '', color: '#111111', size: 16 },
      textProperty: 'label',
      textSpansProperty: 'spans',
      schema: (props): props is TextProps => hasSize(props) && typeof props.label === 'string'
        && typeof props.color === 'string' && typeof props.size === 'number',
      prepare: (props) => {
        const { paragraph, width, height, label, color, size, spans } = props;
        check(paragraph === undefined || isJsonObject(paragraph), 'INVALID_DEFINITION', 'Expected paragraph styles');
        return {
          bounds: bounds(props), draw: [{ kind: 'text', text: label, color, size,
            ...(paragraph === undefined && spans === undefined ? { at: [0, size] }
              : { at: [0, 0], paragraph: normalizeParagraph({ ...paragraph, width, height }) }),
            ...(spans?.length ? { spans } : {}) }],
          semantics: { label }, ...opacityField(props.opacity),
        };
      },
    })],
    ['image', prepareDefinition<ImageProps>({
      type: 'image', version: 1, defaults: { width: 96, height: 96, assetId: 'unassigned' },
      schema: (props): props is ImageProps => hasSize(props) && typeof props.assetId === 'string',
      prepare: (props) => ({ bounds: bounds(props), draw: [{ kind: 'image', rect: bounds(props), ...imagePaint(props) }],
        ...opacityField(props.opacity) }),
    })],
    ['animated-image', prepareDefinition<VisualMediaProps>({
      type: 'animated-image', version: 1, defaults: { width: 96, height: 96, assetId: 'unassigned', label: 'Animated image' },
      schema: (props): props is VisualMediaProps => hasSize(props) && typeof props.assetId === 'string'
        && (props.posterAssetId === undefined || typeof props.posterAssetId === 'string')
        && (props.label === undefined || typeof props.label === 'string'),
      prepare: (props) => ({
        bounds: bounds(props),
        draw: [{ kind: 'image', rect: bounds(props), ...imagePaint({ ...props, assetId: props.posterAssetId ?? props.assetId }) }],
        media: { kind: 'animated-image', assetId: props.assetId },
        semantics: { role: 'image', label: props.label ?? 'Animated image', actions: ['select'] },
        ...opacityField(props.opacity),
      }),
    })],
    ['video', prepareDefinition<VisualMediaProps>({
      type: 'video', version: 1, defaults: { width: 160, height: 90, assetId: 'unassigned', label: 'Video' },
      schema: (props): props is VisualMediaProps => hasSize(props) && typeof props.assetId === 'string'
        && (props.posterAssetId === undefined || typeof props.posterAssetId === 'string')
        && (props.label === undefined || typeof props.label === 'string'),
      prepare: (props) => {
        const rect = bounds(props);
        const placeholder = color(props.placeholder ?? '#233247');
        return {
          bounds: rect,
          draw: props.posterAssetId === undefined ? [{ kind: 'rect', rect, fill: placeholder }]
            : [{ kind: 'image', rect, assetId: props.posterAssetId, fit: 'contain', placeholder }],
          media: { kind: 'video', assetId: props.assetId },
          semantics: { role: 'image', label: props.label ?? 'Video', actions: ['select'] },
          ...opacityField(props.opacity),
        };
      },
    })],
    ['audio', prepareDefinition<AudioProps>({
      type: 'audio', version: 1, defaults: { width: 160, height: 64, assetId: 'unassigned', label: 'Audio' },
      schema: (props): props is AudioProps => hasSize(props) && typeof props.assetId === 'string'
        && (props.label === undefined || typeof props.label === 'string'),
      prepare: (props) => ({
        bounds: bounds(props),
        draw: [{ kind: 'rect', rect: bounds(props), fill: color(props.placeholder ?? '#233247') }],
        media: { kind: 'audio', assetId: props.assetId, waveformColor: color(props.waveformColor ?? '#65e2b5') },
        semantics: { label: props.label ?? 'Audio', actions: ['select'] },
        ...opacityField(props.opacity),
      }),
    })],
    ['connector', prepareDefinition<ConnectorProps>({
      type: 'connector', version: 1, defaults: { source: { point: [0, 0] }, target: { point: [1, 1] }, route: 'straight' },
      schema: (props): props is ConnectorProps => {
        connectorProps(props);
        return true;
      },
      prepare: () => noDraw,
    })],
  ]);
}
