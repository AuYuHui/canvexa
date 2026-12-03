import svgPath from 'svgpath';

import { aroundPoint, identity, multiply, point, transform, transformPoint, WORLD_LIMIT } from './math.js';
import { ellipseContour } from './shape.js';
import type { Matrix2D, PathSegment, Point, ShapeContour } from './types.js';
import { CanvasError, check } from './validation.js';

const decimal = '[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:[eE][+-]?\\d+)?';
const lengthPattern = new RegExp('^(' + decimal + ')(?:px)?$');

export function svgLength(text: string): number {
  const value = Number(lengthPattern.exec(text.trim())?.[1]);
  check(Number.isFinite(value) && Math.abs(value) <= WORLD_LIMIT, 'INVALID_SVG', 'Invalid SVG length: ' + text);
  return value;
}

export function svgNumbers(text: string): number[] {
  const values: number[] = [];
  let end = 0;
  for (const match of text.matchAll(new RegExp(decimal, 'g'))) {
    const delimiter = text.slice(end, match.index);
    check(values.length ? /^(?:\s+|\s*,\s*)$/.test(delimiter) || (!delimiter && /^[+-]/.test(match[0])) : /^\s*$/.test(delimiter),
      'INVALID_SVG', 'Malformed SVG numbers');
    values.push(svgLength(match[0]));
    end = match.index + match[0].length;
  }
  check(/^\s*$/.test(text.slice(end)), 'INVALID_SVG', 'Malformed SVG numbers');
  return values;
}

function transformStep(name: string, args: number[]): Matrix2D {
  const [a, b, c] = args;
  switch (name) {
    case 'matrix':
      if (args.length === 6) return transform({ matrix: args }).matrix;
      break;
    case 'translate':
      if (args.length === 1 || args.length === 2) return [1, 0, 0, 1, a, b ?? 0];
      break;
    case 'scale':
      if (args.length === 1 || args.length === 2) return [a, 0, 0, b ?? a, 0, 0];
      break;
    case 'rotate':
      if (args.length === 1 || args.length === 3) {
        const radians = a * Math.PI / 180;
        const cos = Math.cos(radians), sin = Math.sin(radians);
        return aroundPoint([cos, sin, -sin, cos, 0, 0], [b ?? 0, c ?? 0]);
      }
      break;
    case 'skewX':
      if (args.length === 1) return [1, 0, Math.tan(a * Math.PI / 180), 1, 0, 0];
      break;
    case 'skewY':
      if (args.length === 1) return [1, Math.tan(a * Math.PI / 180), 0, 1, 0, 0];
      break;
  }
  throw new CanvasError('INVALID_SVG', 'Invalid SVG transform: ' + name);
}

export function svgMatrix(text = ''): Matrix2D {
  if (text === 'none') return identity;
  let matrix = identity;
  let end = 0;
  for (const match of text.matchAll(/([a-zA-Z]+)\s*\(([^()]*)\)/g)) {
    const gap = text.slice(end, match.index);
    check((end ? /^\s*,?\s*$/ : /^\s*$/).test(gap), 'INVALID_SVG', 'Malformed SVG transform list');
    matrix = multiply(matrix, transformStep(match[1], svgNumbers(match[2])));
    end = match.index + match[0].length;
  }
  check(/^\s*$/.test(text.slice(end)), 'INVALID_SVG', 'Malformed SVG transform list');
  return transform({ matrix }).matrix;
}

export function mapSvgContour(contour: ShapeContour, matrix: Matrix2D, closed = contour.closed): ShapeContour {
  const apply = (p: Point) => transformPoint(matrix, p);
  return { from: apply(contour.from), ...(closed === undefined ? {} : { closed }), segments: contour.segments.map((segment): PathSegment => {
    const to = apply(segment.to);
    if (segment.kind === 'line') return { kind: 'line', to };
    if (segment.kind === 'quad') return { kind: 'quad', control: apply(segment.control), to };
    return { kind: 'cubic', control1: apply(segment.control1), control2: apply(segment.control2), to };
  }) };
}

function svgPathContours(source: string): ShapeContour[] {
  const parser = svgPath(source) as ReturnType<typeof svgPath> & { err: string };
  check(!parser.err, 'INVALID_SVG', 'Malformed SVG path: ' + parser.err);
  const contours: ShapeContour[] = [];
  let from: Point = [0, 0];
  let segments: PathSegment[] = [];
  let total = 0;
  const flush = (closed = false) => {
    if (segments.length) contours.push({ from, segments, closed });
    check(contours.length <= 16, 'SVG_LIMIT', 'SVG path exceeds the contour limit');
    segments = [];
  };
  parser.abs().unshort().unarc().iterate((command, _index, x, y) => {
    if (command[0] === 'M' || command[0] === 'Z') {
      flush(command[0] === 'Z');
      if (command[0] === 'M') from = point(command.slice(1));
      return;
    }
    if (!segments.length) from = point([x, y]);
    check(++total <= 512 && segments.length < 128, 'SVG_LIMIT', 'SVG path exceeds the segment limit');
    switch (command[0]) {
      case 'L': segments.push({ kind: 'line', to: point(command.slice(1)) }); break;
      case 'H': segments.push({ kind: 'line', to: point([command[1], y]) }); break;
      case 'V': segments.push({ kind: 'line', to: point([x, command[1]]) }); break;
      case 'Q': segments.push({ kind: 'quad', control: point(command.slice(1, 3)), to: point(command.slice(3)) }); break;
      case 'C': segments.push({ kind: 'cubic', control1: point(command.slice(1, 3)), control2: point(command.slice(3, 5)),
        to: point(command.slice(5)) }); break;
      default: throw new CanvasError('INVALID_SVG', 'Unexpected SVG path command: ' + command[0]);
    }
  });
  flush();
  return contours;
}

export const svgShapeAttributes: Readonly<Record<string, readonly string[]>> = Object.freeze({
  path: ['d'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polygon: ['points'], polyline: ['points'],
});

export function svgGeometry(kind: string, attrs: Record<string, string>): readonly ShapeContour[] {
  const read = (name: string, fallback = 0) => attrs[name] === undefined ? fallback : svgLength(attrs[name]);
  if (kind === 'path') return svgPathContours(attrs.d ?? '');
  if (kind === 'line') return [{ from: [read('x1'), read('y1')], segments: [{ kind: 'line', to: [read('x2'), read('y2')] }] }];
  if (kind === 'polyline' || kind === 'polygon') {
    const values = svgNumbers(attrs.points ?? '');
    check(values.length % 2 === 0, 'INVALID_SVG', 'Expected SVG coordinate pairs');
    check(values.length <= 258, 'SVG_LIMIT', 'SVG polygon exceeds the segment limit');
    if (values.length < 4) return [];
    const segments: PathSegment[] = [];
    for (let i = 2; i < values.length; i += 2) segments.push({ kind: 'line', to: [values[i], values[i + 1]] });
    return [{ from: [values[0], values[1]], segments, closed: kind === 'polygon' }];
  }
  if (kind === 'rect') {
    const x = read('x'), y = read('y'), width = read('width'), height = read('height');
    const rx = Math.min(read('rx', read('ry')), width / 2), ry = Math.min(read('ry', read('rx')), height / 2);
    check(Math.min(width, height, rx, ry) >= 0, 'INVALID_SVG', 'Negative SVG rectangle size');
    if (!width || !height) return [];
    if (!rx || !ry) return svgPathContours('M ' + x + ' ' + y + ' h ' + width + ' v ' + height + ' h ' + (-width) + ' Z');
    return svgPathContours([
      'M', x + rx, y, 'H', x + width - rx, 'A', rx, ry, 0, 0, 1, x + width, y + ry,
      'V', y + height - ry, 'A', rx, ry, 0, 0, 1, x + width - rx, y + height,
      'H', x + rx, 'A', rx, ry, 0, 0, 1, x, y + height - ry,
      'V', y + ry, 'A', rx, ry, 0, 0, 1, x + rx, y, 'Z',
    ].join(' '));
  }
  const rx = read(kind === 'circle' ? 'r' : 'rx'), ry = kind === 'circle' ? rx : read('ry');
  check(rx >= 0 && ry >= 0, 'INVALID_SVG', 'Negative SVG radius');
  if (!rx || !ry) return [];
  return [mapSvgContour(ellipseContour(2 * rx, 2 * ry, 0, 360, 'chord'), [1, 0, 0, 1, read('cx') - rx, read('cy') - ry])];
}
