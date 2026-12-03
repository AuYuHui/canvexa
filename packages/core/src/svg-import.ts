import { SaxesParser } from 'saxes';

import { finishDocument, makeDraft, readRecord } from './document.js';
import type { CanvasEngine } from './engine.js';
import { identity, multiply, point, rectangle, transform } from './math.js';
import { contourBounds } from './shape.js';
import { mapSvgContour, svgGeometry, svgLength, svgMatrix, svgNumbers, svgShapeAttributes } from './svg-geometry.js';
import type { CanvasDocument, DuplicateResult, Matrix2D, Point, ShapeContour, ShapeGradient, ShapeMask, ShapeStroke } from './types.js';
import { CanvasError, check, dictionary } from './validation.js';

export const CANVAS_SVG_LIMITS = Object.freeze({ characters: 1_048_576, nodes: 2048, depth: 24, segments: 16_384 });
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const xmlNamespaceDeclaration = 'http://www.w3.org/2000/xmlns/';
const identifier = '[A-Za-z_][A-Za-z0-9_.:-]{0,95}';
const idPattern = new RegExp('^' + identifier + '$');
const localReference = new RegExp('^url\\(\\s*#(' + identifier + ')\\s*\\)$');

interface SvgNode {
  name: string;
  attrs: Record<string, string>;
  children: SvgNode[];
}

export interface CanvasSvgDocument {
  readonly document: CanvasDocument;
  readonly rootId: string;
  readonly viewport: Point;
}

const paintAttributes = [
  'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linejoin', 'stroke-linecap',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'color',
] as const;
type Paint = Partial<Record<typeof paintAttributes[number], string>>;
const presentationAttributes = new Set<string>([...paintAttributes, 'opacity', 'clip-path', 'clip-rule', 'stop-color', 'stop-opacity']);
const gradientAttributes = ['gradientUnits', 'gradientTransform', 'spreadMethod'];
const definitionsTypes = ['linearGradient', 'radialGradient', 'clipPath'];

function parseXml(source: string): SvgNode {
  check(typeof source === 'string' && source.length <= CANVAS_SVG_LIMITS.characters, 'SVG_LIMIT', 'SVG exceeds the size limit');
  const stack: SvgNode[] = [];
  let root: SvgNode | undefined;
  let count = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', () => { throw new CanvasError('INVALID_SVG', 'Malformed SVG XML'); });
  const forbidMarkup = () => { throw new CanvasError('UNSUPPORTED_SVG', 'SVG DTDs and processing instructions are unsupported'); };
  parser.on('doctype', forbidMarkup);
  parser.on('processinginstruction', forbidMarkup);
  const text = (value: string) => {
    const name = stack.at(-1)?.name;
    check(name === 'title' || name === 'desc' || !value.trim(), 'UNSUPPORTED_SVG', 'SVG text content is unsupported');
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('opentag', ({ uri, local, attributes }) => {
    check((!uri || uri === SVG_NAMESPACE), 'UNSUPPORTED_SVG', 'Unsupported SVG namespace');
    check(++count <= CANVAS_SVG_LIMITS.nodes && stack.length < CANVAS_SVG_LIMITS.depth, 'SVG_LIMIT', 'SVG structure exceeds the limit');
    const attrs = dictionary<string>();
    for (const { uri: namespace, local: key, name, value } of Object.values(attributes)) {
      if (namespace === xmlNamespaceDeclaration) continue;
      check(!namespace, 'UNSUPPORTED_SVG', 'Unsupported SVG attribute: ' + name);
      attrs[key] = value.trim();
    }
    const node: SvgNode = { name: local, attrs, children: [] };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else root = node;
    stack.push(node);
  });
  parser.on('closetag', () => { stack.pop(); });
  parser.write(source).close();
  check(root?.name === 'svg', 'INVALID_SVG', 'Expected an SVG root');
  return root;
}

function attributes(node: SvgNode, allowed: readonly string[], styled = false): Record<string, string> {
  const attrs = dictionary(node.attrs);
  for (const key of Object.keys(attrs)) check(key === 'id' || allowed.includes(key) || (styled && key === 'style'),
    'UNSUPPORTED_SVG', 'Unsupported SVG attribute on ' + node.name + ': ' + key);
  if (styled && attrs.style !== undefined) {
    for (const property of attrs.style.split(';')) {
      if (!property.trim()) continue;
      const colon = property.indexOf(':');
      const key = property.slice(0, colon).trim();
      check(colon > 0 && allowed.includes(key) && presentationAttributes.has(key), 'UNSUPPORTED_SVG', 'Unsupported SVG style property');
      attrs[key] = property.slice(colon + 1).trim();
    }
    delete attrs.style;
  }
  return attrs;
}

function inheritedPaint(parent: Paint, attrs: Record<string, string>): Paint {
  const paint = { ...parent };
  for (const key of paintAttributes) {
    if (attrs[key] !== undefined && attrs[key] !== 'inherit') paint[key] = attrs[key];
  }
  return paint;
}

function ratio(value = '1'): number {
  const percent = value.endsWith('%');
  const number = svgLength(percent ? value.slice(0, -1) : value) / (percent ? 100 : 1);
  check(number >= 0 && number <= 1 && !value.includes('px'), 'INVALID_SVG', 'Invalid SVG opacity or gradient offset');
  return number;
}

const colors: Readonly<Record<string, string>> = Object.freeze({
  black: '#000000', white: '#ffffff', red: '#ff0000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff',
  aqua: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff', silver: '#c0c0c0', gray: '#808080', grey: '#808080',
  maroon: '#800000', purple: '#800080', green: '#008000', olive: '#808000', navy: '#000080', teal: '#008080',
  orange: '#ffa500', rebeccapurple: '#663399', transparent: '#00000000',
});
const hex = (byte: number) => Math.round(byte).toString(16).padStart(2, '0');

function svgColor(value: string, opacity = 1): string {
  let color = value.toLowerCase();
  if (Object.hasOwn(colors, color)) color = colors[color];
  if (/^#[0-9a-f]{3,4}$/.test(color)) color = '#' + Array.from(color.slice(1), (digit) => digit + digit).join('');
  const rgb = /^rgba?\(([^()]*)\)$/.exec(color);
  if (rgb) {
    const channels = rgb[1].trim().split(/\s*[,/]\s*|\s+/);
    check(channels.length === 3 || channels.length === 4, 'INVALID_SVG', 'Invalid SVG RGB color');
    const values = channels.slice(0, 3).map((channel) => {
      const value = channel.endsWith('%') ? ratio(channel) * 255 : svgLength(channel);
      check(value >= 0 && value <= 255 && !channel.includes('px'), 'INVALID_SVG', 'Invalid SVG RGB channel');
      return hex(value);
    });
    color = '#' + values.join('') + (channels.length === 4 ? hex(ratio(channels[3]) * 255) : '');
  }
  check(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(color), 'UNSUPPORTED_SVG', 'Unsupported SVG color');
  const alpha = Math.round((color.length === 9 ? Number.parseInt(color.slice(7), 16) : 255) * opacity);
  return color.slice(0, 7) + (alpha === 255 ? '' : hex(alpha));
}

function fillRule(value = 'nonzero'): ShapeMask['fillRule'] {
  check(value === 'nonzero' || value === 'evenodd', 'INVALID_SVG', 'Invalid SVG winding rule');
  return value;
}

function viewportOf(attrs: Record<string, string>) {
  const view = attrs.viewBox === undefined ? undefined : rectangle(svgNumbers(attrs.viewBox));
  check(!view || (view[2] > 0 && view[3] > 0), 'INVALID_SVG', 'SVG viewBox must have positive dimensions');
  const width = attrs.width === undefined ? (view?.[2] ?? 300) : svgLength(attrs.width);
  const height = attrs.height === undefined ? (view?.[3] ?? 150) : svgLength(attrs.height);
  check(width > 0 && height > 0, 'INVALID_SVG', 'SVG viewport must have positive dimensions');
  const viewport: Point = [width, height];
  const aspect = attrs.preserveAspectRatio ?? 'xMidYMid meet';
  const align = /^(xMin|xMid|xMax)(YMin|YMid|YMax)(?:\s+(meet|slice))?$/.exec(aspect);
  check(aspect === 'none' || align, 'INVALID_SVG', 'Invalid SVG preserveAspectRatio');
  if (!view) return { viewport, userSize: viewport, matrix: identity };
  const [x, y, w, h] = view;
  const sx = width / w, sy = height / h;
  if (!align) return { viewport, userSize: [w, h] as Point, matrix: transform({ matrix: [sx, 0, 0, sy, -x * sx, -y * sy] }).matrix };
  const scale = align[3] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
  const fraction = (axis: string) => axis.endsWith('Min') ? 0 : axis.endsWith('Mid') ? 0.5 : 1;
  const matrix = transform({ matrix: [scale, 0, 0, scale, (width - w * scale) * fraction(align[1]) - x * scale,
    (height - h * scale) * fraction(align[2]) - y * scale] }).matrix;
  return { viewport, userSize: [w, h] as Point, matrix };
}

function resolveLocal(value: string, definitions: ReadonlyMap<string, SvgNode>, usage: string): SvgNode {
  const reference = localReference.exec(value)?.[1];
  check(reference, 'UNSUPPORTED_SVG', 'Only local SVG ' + usage + ' references are supported');
  const node = definitions.get(reference);
  check(node, 'INVALID_SVG', 'Missing SVG definition: ' + reference);
  return node;
}

function readGradient(node: SvgNode, contours: readonly ShapeContour[], userSize: Point, opacity: number): ShapeGradient {
  const linear = node.name === 'linearGradient';
  check(linear || node.name === 'radialGradient', 'INVALID_SVG', 'Expected an SVG gradient definition');
  const attrs = attributes(node, [...gradientAttributes, ...(linear ? ['x1', 'y1', 'x2', 'y2'] : ['cx', 'cy', 'r', 'fx', 'fy', 'fr'])]);
  const units = attrs.gradientUnits ?? 'objectBoundingBox';
  check(units === 'userSpaceOnUse' || units === 'objectBoundingBox', 'INVALID_SVG', 'Invalid SVG gradient units');
  check(attrs.spreadMethod === undefined || attrs.spreadMethod === 'pad', 'UNSUPPORTED_SVG', 'SVG gradient spread must be pad');
  const box = units === 'objectBoundingBox';
  const [x, y, w, h] = contourBounds(contours);
  check(!box || (w > 0 && h > 0), 'UNSUPPORTED_SVG', 'Gradient requires nonempty shape bounds');
  const local = svgMatrix(attrs.gradientTransform);
  const matrix = transform({ matrix: box ? multiply([w, 0, 0, h, x, y], local) : local }).matrix;
  const length = (value: string, dimension: number) => value.endsWith('%')
    ? svgLength(value.slice(0, -1)) / 100 * (box ? 1 : dimension) : svgLength(value);
  const stops = node.children.map((child) => {
    check(child.name === 'stop' && !child.children.length, 'UNSUPPORTED_SVG', 'SVG gradient accepts only stops');
    const { offset = '0', 'stop-color': color = '#000000', 'stop-opacity': alpha } = attributes(child, ['offset', 'stop-color', 'stop-opacity'], true);
    return { offset: ratio(offset), color: svgColor(color, ratio(alpha) * opacity) };
  });
  check(stops.length >= 2 && stops.length <= 16 && stops.every(({ offset }, index) => !index || stops[index - 1].offset < offset),
    'UNSUPPORTED_SVG', 'SVG gradient requires 2–16 strictly increasing stops');
  const paint = { stops, ...(matrix.every((value, index) => value === identity[index]) ? {} : { matrix }) };
  const coordinate = (attr: string, fallback: string, axis: 0 | 1) => length(attrs[attr] ?? fallback, userSize[axis]);
  if (linear) {
    const from = point([coordinate('x1', '0%', 0), coordinate('y1', '0%', 1)]);
    const to = point([coordinate('x2', '100%', 0), coordinate('y2', '0%', 1)]);
    check(from[0] !== to[0] || from[1] !== to[1], 'UNSUPPORTED_SVG', 'SVG gradient endpoints must be distinct');
    return { kind: 'linear', from, to, ...paint };
  }
  const center = point([coordinate('cx', '50%', 0), coordinate('cy', '50%', 1)]);
  check((attrs.fx === undefined || coordinate('fx', '50%', 0) === center[0]) && (attrs.fy === undefined || coordinate('fy', '50%', 1) === center[1])
    && (attrs.fr === undefined || length(attrs.fr, 1) === 0), 'UNSUPPORTED_SVG', 'SVG radial gradient requires a centered focus');
  const radius = length(attrs.r ?? '50%', Math.hypot(...userSize) / Math.SQRT2);
  check(radius > 0 && radius <= 1_000_000, 'UNSUPPORTED_SVG', 'SVG gradient radius is outside the supported range');
  return { kind: 'radial', center, radius, ...paint };
}

function readClip(node: SvgNode, geometry: (node: SvgNode, attrs: Record<string, string>) => readonly ShapeContour[]): ShapeMask {
  check(node.name === 'clipPath', 'INVALID_SVG', 'Expected an SVG clip definition');
  const attrs = attributes(node, ['clipPathUnits', 'transform', 'clip-rule'], true);
  check(attrs.clipPathUnits === undefined || attrs.clipPathUnits === 'userSpaceOnUse', 'UNSUPPORTED_SVG', 'SVG clip path requires user-space coordinates');
  const [child] = node.children;
  check(node.children.length === 1 && child && Object.hasOwn(svgShapeAttributes, child.name) && !child.children.length,
    'UNSUPPORTED_SVG', 'SVG clip path requires a single vector shape');
  const shape = attributes(child, [...svgShapeAttributes[child.name], 'transform', 'clip-rule', 'fill-rule'], true);
  const matrix = multiply(svgMatrix(attrs.transform), svgMatrix(shape.transform));
  const contours = geometry(child, shape).map((contour) => mapSvgContour(contour, matrix, true));
  check(contours.length, 'UNSUPPORTED_SVG', 'SVG clip path must have visible geometry');
  return { contours, fillRule: fillRule(shape['clip-rule'] ?? shape['fill-rule'] ?? attrs['clip-rule']) };
}

function readStroke(paint: Paint, currentColor: string): ShapeStroke | undefined {
  const color = paint.stroke ?? 'none';
  if (color === 'none') return undefined;
  const width = svgLength(paint['stroke-width'] ?? '1');
  check(width >= 0, 'INVALID_SVG', 'SVG stroke width must be nonnegative');
  if (!width) return undefined;
  const cap = paint['stroke-linecap'] ?? 'butt', join = paint['stroke-linejoin'] ?? 'miter';
  const miterLimit = svgLength(paint['stroke-miterlimit'] ?? '4');
  check(cap === 'butt' || cap === 'round' || cap === 'square', 'UNSUPPORTED_SVG', 'Unsupported SVG stroke cap');
  check(join === 'miter' || join === 'round' || join === 'bevel', 'UNSUPPORTED_SVG', 'Unsupported SVG stroke join');
  check(miterLimit >= 1 && miterLimit <= 32, 'UNSUPPORTED_SVG', 'SVG stroke miter limit must be 1–32');
  const pattern = paint['stroke-dasharray'];
  const dash = pattern && pattern !== 'none' ? svgNumbers(pattern) : undefined;
  check(!dash || (dash.length > 0 && dash.length <= 32 && dash.every((interval) => interval >= 0.01)),
    'UNSUPPORTED_SVG', 'SVG stroke requires 1–32 positive dash intervals');
  return { color: svgColor(color === 'currentColor' ? currentColor : color, ratio(paint['stroke-opacity'])), width, cap, join, miterLimit,
    ...(dash ? { dash, dashOffset: svgLength(paint['stroke-dashoffset'] ?? '0') } : {}) };
}

/** Parses a bounded, self-contained SVG into editable author geometry. */
export function decodeCanvasSvg(source: string): CanvasSvgDocument {
  const root = parseXml(source);
  const common = [...paintAttributes, 'transform', 'clip-path', 'opacity'];
  const rootAttrs = attributes(root, [...common, 'viewBox', 'width', 'height', 'preserveAspectRatio', 'version'], true);
  const { viewport, userSize, matrix: viewBox } = viewportOf(rootAttrs);
  const definitions = new Map<string, SvgNode>();
  const ids = new Set<string>();
  const scan = (node: SvgNode, parent?: string) => {
    check(['svg', 'g', 'defs', 'title', 'desc', 'stop', ...definitionsTypes].includes(node.name)
      || Object.hasOwn(svgShapeAttributes, node.name), 'UNSUPPORTED_SVG', 'Unsupported SVG element: ' + node.name);
    check(node.name !== 'svg' || parent === undefined, 'UNSUPPORTED_SVG', 'Nested SVG viewports are unsupported');
    const id = node.attrs.id;
    if (id !== undefined) {
      check(idPattern.test(id) && !ids.has(id), 'INVALID_SVG', 'Invalid or duplicate SVG ID');
      ids.add(id);
    }
    if (node.name === 'defs') {
      check(parent === 'svg', 'UNSUPPORTED_SVG', 'SVG defs must be on the root');
      attributes(node, []);
    }
    if (parent === 'defs') {
      check(id && definitionsTypes.includes(node.name), 'UNSUPPORTED_SVG', 'Unsupported SVG definition');
      definitions.set(id, node);
    }
    if (definitionsTypes.includes(node.name)) {
      check(parent === 'defs', 'UNSUPPORTED_SVG', 'SVG definitions must be in defs');
    }
    if (node.name === 'stop') {
      check((parent === 'linearGradient' || parent === 'radialGradient') && !node.children.length,
        'UNSUPPORTED_SVG', 'SVG stops must belong to a gradient');
    }
    for (const key of Object.keys(node.attrs)) {
      check(!key.startsWith('on') && key !== 'href', 'UNSUPPORTED_SVG', 'SVG links and event handlers are unsupported');
    }
    for (const child of node.children) scan(child, node.name);
  };
  scan(root);

  const draft = makeDraft();
  let count = 0, segments = 0;
  const add = (type: string, parentId: string | null, matrix: Matrix2D, props: unknown) => {
    check(++count <= CANVAS_SVG_LIMITS.nodes, 'SVG_LIMIT', 'SVG expands beyond the element limit');
    const id = 'svg-' + count;
    draft.elements[id] = readRecord({ id, type, version: 1, parentId, transform: { matrix }, props, order: String(count).padStart(5, '0') });
    return id;
  };
  const geometry = (node: SvgNode, attrs: Record<string, string>) => {
    const contours = svgGeometry(node.name, attrs);
    for (const contour of contours) segments += contour.segments.length;
    check(segments <= CANVAS_SVG_LIMITS.segments, 'SVG_LIMIT', 'SVG expands beyond the segment limit');
    return contours;
  };
  const clipSize = { width: viewport[0], height: viewport[1] };
  const rootId = add('frame', null, svgMatrix(rootAttrs.transform), clipSize);
  let visible = 0;
  const visit = (node: SvgNode, parentId: string, parentPaint: Paint, parentOpacity: number) => {
    if (node.name === 'defs') return;
    if (node.name === 'title' || node.name === 'desc') {
      attributes(node, []);
      check(!node.children.length, 'UNSUPPORTED_SVG', 'Nested SVG metadata is unsupported');
      return;
    }
    const group = node.name === 'svg' || node.name === 'g';
    const shapeAttributes = Object.hasOwn(svgShapeAttributes, node.name) ? svgShapeAttributes[node.name] : undefined;
    check(group || shapeAttributes, 'UNSUPPORTED_SVG', 'Unsupported SVG element: ' + node.name);
    check(group || !node.children.length, 'UNSUPPORTED_SVG', 'Nested SVG shape content is unsupported');
    const attrs = node === root ? rootAttrs : attributes(node, [...common, ...(shapeAttributes ?? [])], true);
    const matrix = node === root ? viewBox : svgMatrix(attrs.transform);
    const paint = inheritedPaint(parentPaint, attrs);
    const opacity = ratio(attrs.opacity);
    const clip = attrs['clip-path'];
    const localClip = clip && clip !== 'none' ? readClip(resolveLocal(clip, definitions, 'clip'), geometry) : undefined;
    if (group || localClip) {
      parentId = add(localClip ? 'box' : 'group', parentId, matrix, localClip ? { ...clipSize, clipPath: localClip } : {});
    }
    if (group) {
      const start = visible;
      for (const child of node.children) visit(child, parentId, paint, parentOpacity * opacity);
      check(opacity === 0 || opacity === 1 || visible - start <= 1, 'UNSUPPORTED_SVG', 'SVG group opacity on multiple shapes is unsupported');
      return;
    }
    const contours = geometry(node, attrs);
    if (!contours.length) return;
    const currentColor = paint.color ?? '#000000';
    const fill = node.name === 'line' ? 'none' : (paint.fill ?? '#000000');
    const fillOpacity = ratio(paint['fill-opacity']);
    const solid = fill === 'none' || fill.startsWith('url(') ? undefined : svgColor(fill === 'currentColor' ? currentColor : fill, fillOpacity);
    const gradientFill = fill.startsWith('url(') ? readGradient(resolveLocal(fill, definitions, 'paint'), contours, userSize, fillOpacity) : undefined;
    const stroke = readStroke(paint, currentColor);
    if (solid === undefined && !gradientFill && !stroke) return;
    visible++;
    add('path', parentId, localClip ? identity : matrix, { contours, fillRule: fillRule(paint['fill-rule']), opacity: opacity * parentOpacity,
      ...(solid === undefined ? {} : { fill: solid }), ...(gradientFill ? { gradientFill } : {}), ...(stroke ? { stroke } : {}) });
  };
  visit(root, rootId, {}, 1);
  return Object.freeze({ document: finishDocument('svg-import', 0, draft), rootId, viewport: point(viewport) });
}

/** Inserts the SVG and its viewport as one undoable author transaction. */
export function importCanvasSvg(engine: CanvasEngine, source: string, offset: Point = [0, 0]): DuplicateResult {
  const { document, rootId } = decodeCanvasSvg(source);
  return engine.pasteDocument(JSON.stringify(document), [rootId], offset);
}
