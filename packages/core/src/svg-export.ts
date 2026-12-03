import type { CanvasEngine } from './engine.js';
import { collectExportElements, resolveExportTarget, type ExportOptions, type ExportScope } from './export.js';
import { identity } from './math.js';
import { CANVAS_SVG_LIMITS, SVG_NAMESPACE } from './svg-import.js';
import type { DrawInstruction, Matrix2D, Rect, SceneStamp, ShapeContour, ShapeGradient, ShapeMask, ShapeStroke } from './types.js';
import { check } from './validation.js';

export interface CanvasSvgExport {
  readonly source: string;
  readonly mimeType: 'image/svg+xml';
  readonly region: Rect;
  readonly stamp: SceneStamp;
}

function matrixAttribute(matrix: Matrix2D, key = 'transform') {
  return matrix.every((value, index) => value === identity[index]) ? '' : ' ' + key + '="matrix(' + matrix.join(' ') + ')"';
}

function colorAttribute(attribute: 'fill' | 'stroke' | 'stop', color: string) {
  const key = attribute === 'stop' ? 'stop-color' : attribute;
  const alpha = color.length === 9 ? ' ' + attribute + '-opacity="' + Number.parseInt(color.slice(7), 16) / 255 + '"' : '';
  return ' ' + key + '="' + color.slice(0, 7) + '"' + alpha;
}

function rectSvg([x, y, width, height]: Rect, attributes = '') {
  return '<rect x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '"' + attributes + '/>';
}

function strokeSvg(stroke: ShapeStroke, roundDefault = true) {
  const cap = stroke.cap ?? (roundDefault ? 'round' : 'butt');
  const join = stroke.join ?? (roundDefault ? 'round' : 'miter');
  const dash = stroke.dash ? ' stroke-dasharray="' + stroke.dash.join(' ') + '" stroke-dashoffset="' + (stroke.dashOffset ?? 0) + '"' : '';
  const miter = join === 'miter' && stroke.miterLimit !== undefined ? ' stroke-miterlimit="' + stroke.miterLimit + '"' : '';
  return colorAttribute('stroke', stroke.color) + ' stroke-width="' + stroke.width + '" stroke-linecap="' + cap
    + '" stroke-linejoin="' + join + '"' + miter + dash;
}

function gradientSvg(id: string, paint: ShapeGradient) {
  const [kind, geometry] = paint.kind === 'linear'
    ? ['linearGradient', ' x1="' + paint.from[0] + '" y1="' + paint.from[1] + '" x2="' + paint.to[0] + '" y2="' + paint.to[1] + '"']
    : ['radialGradient', ' cx="' + paint.center[0] + '" cy="' + paint.center[1] + '" r="' + paint.radius + '"'];
  const matrix = paint.matrix ? matrixAttribute(paint.matrix, 'gradientTransform') : '';
  const stops = paint.stops.map(({ offset, color }) => '<stop offset="' + offset + '"' + colorAttribute('stop', color) + '/>').join('');
  return '<' + kind + ' id="' + id + '" gradientUnits="userSpaceOnUse"' + geometry + matrix + '>' + stops + '</' + kind + '>';
}

/** Serializes committed vector draws, in scene order, inside a world region or selected subtrees. */
export function exportCanvasSvg({ scene }: CanvasEngine, target: ExportOptions['target']): CanvasSvgExport {
  const { region, roots } = resolveExportTarget(scene, target);
  const { elementIds } = collectExportElements(scene, region, roots);
  return encodeCanvasSvg({ scene, elementIds, region });
}

/** Encodes the captured draw order and clipping closure of an export job. */
export function encodeCanvasSvg({ scene, elementIds, region, width = region[2], height = region[3] }:
  Pick<ExportScope, 'scene' | 'elementIds' | 'region'> & Partial<Pick<ExportScope, 'width' | 'height'>>): CanvasSvgExport {
  const definitions: string[] = [];
  const body: string[] = [];
  const clipIds = new Map<string, string>();
  let segments = 0, characters = 0;
  const bounded = (markup: string) => {
    characters += markup.length;
    check(characters <= CANVAS_SVG_LIMITS.characters, 'SVG_LIMIT', 'SVG output exceeds the size limit');
    return markup;
  };
  const define = (markup: (id: string) => string) => {
    const id = 'canvexa-' + (definitions.length + 1);
    definitions.push(bounded(markup(id)));
    return id;
  };
  const path = (contours: readonly ShapeContour[]) => contours.map(({ from, segments: items, closed }) => {
    segments += items.length;
    check(segments <= CANVAS_SVG_LIMITS.segments, 'SVG_LIMIT', 'SVG output exceeds the segment limit');
    const commands = items.map((item) => {
      if (item.kind === 'line') return 'L' + item.to.join(' ');
      if (item.kind === 'quad') return 'Q' + [...item.control, ...item.to].join(' ');
      return 'C' + [...item.control1, ...item.control2, ...item.to].join(' ');
    });
    return 'M' + from.join(' ') + ' ' + commands.join(' ') + (closed ? ' Z' : '');
  }).join(' ');
  const vectorClip = (mask: ShapeMask, matrix = identity) =>
    '<path d="' + path(mask.contours) + '" clip-rule="' + mask.fillRule + '"' + matrixAttribute(matrix) + '/>';
  const defineClip = (child: string) => define((id) => '<clipPath id="' + id + '">' + child + '</clipPath>');
  const openClip = (id: string) => '<g clip-path="url(#' + id + ')">';

  const drawable = (draw: DrawInstruction, id: string) => {
    const connection = !!scene.elements[id].connection;
    switch (draw.kind) {
      case 'rect': return rectSvg(draw.rect, colorAttribute('fill', draw.fill));
      case 'line':
      case 'path': {
        const contour: ShapeContour = draw.kind === 'path' ? draw : { from: draw.from, segments: [{ kind: 'line', to: draw.to }] };
        return '<path d="' + path([contour]) + '" fill="none"' + strokeSvg(draw, connection) + '/>';
      }
      case 'shape': {
        check(!draw.imageFill && !draw.shaderFill && (!draw.effects || !Object.keys(draw.effects).length),
          'UNSUPPORTED_SVG_EXPORT', 'SVG cannot export this image paint or paint effect on ' + id);
        check(draw.stroke?.alignment !== 'outside', 'UNSUPPORTED_SVG_EXPORT', 'SVG cannot export an outside stroke on ' + id);
        const d = path(draw.contours);
        const fill = draw.gradientFill ? ' fill="url(#' + define((name) => gradientSvg(name, draw.gradientFill!)) + ')"'
          : draw.fill ? colorAttribute('fill', draw.fill) : ' fill="none"';
        const attributes = ' d="' + d + '" fill-rule="' + draw.fillRule + '"';
        const stroke = draw.stroke;
        let result = '<path' + attributes + fill + (stroke && stroke.alignment !== 'inside' ? strokeSvg(stroke) : '') + '/>';
        if (stroke?.alignment === 'inside') {
          const inside = defineClip('<path d="' + d + '" clip-rule="' + draw.fillRule + '"/>');
          result += openClip(inside) + '<path' + attributes + ' fill="none"' + strokeSvg({ ...stroke, width: stroke.width * 2 }) + '/></g>';
        }
        return draw.mask ? openClip(defineClip(vectorClip(draw.mask))) + result + '</g>' : result;
      }
      default: {
        check(false, 'UNSUPPORTED_SVG_EXPORT', 'SVG cannot export ' + draw.kind + ' on ' + id);
      }
    }
  };

  let chain: readonly string[] = [];
  for (const id of elementIds) {
    const element = scene.elements[id];
    const next = element.clipChain ?? [];
    let shared = 0;
    while (shared < chain.length && chain[shared] === next[shared]) shared++;
    if (chain.length > shared) body.push(bounded('</g>'.repeat(chain.length - shared)));
    for (const ownerId of next.slice(shared)) {
      let clipId = clipIds.get(ownerId);
      if (!clipId) {
        const { clip, clipShape, worldMatrix } = scene.elements[ownerId];
        check(clip || clipShape, 'INVALID_EXPORT', 'Missing canvas clip geometry');
        clipId = defineClip(clipShape ? vectorClip(clipShape, worldMatrix) : rectSvg(clip!, matrixAttribute(worldMatrix)));
        clipIds.set(ownerId, clipId);
      }
      body.push(bounded(openClip(clipId)));
    }
    chain = next;
    const opacity = element.effectiveOpacity ?? 1;
    const matrix = matrixAttribute(element.worldMatrix);
    const group = matrix || opacity < 1;
    if (group) body.push(bounded('<g' + matrix + (opacity < 1 ? ' opacity="' + opacity + '"' : '') + '>'));
    for (const draw of element.draw) body.push(bounded(drawable(draw, id)));
    if (group) body.push(bounded('</g>'));
  }
  const source = '<svg xmlns="' + SVG_NAMESPACE + '" width="' + width + '" height="' + height
    + '" viewBox="' + region.join(' ') + '">' + (definitions.length ? '<defs>' + definitions.join('') + '</defs>' : '')
    + body.join('') + '</g>'.repeat(chain.length) + '</svg>';
  check(source.length <= CANVAS_SVG_LIMITS.characters, 'SVG_LIMIT', 'SVG output exceeds the size limit');
  return Object.freeze({ source, mimeType: 'image/svg+xml', region, stamp: scene.stamp });
}
