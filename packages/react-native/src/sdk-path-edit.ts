import {
  isJsonObject, localPoint,
  type CanvasEngine, type JsonObject, type Matrix2D, type PathSegment, type Point, type ShapeContour,
} from '@canvexa/core';
import { PaintStyle, Skia, type SkCanvas, type SkPaint } from 'react-native-skia';
import type { SdkScene } from './sdk-scene-types.js';

export interface PathVertexAddress {
  readonly contour: number;
  readonly vertex: number;
}

export interface PathTangentAddress {
  readonly contour: number;
  readonly segment: number;
  readonly part: 'control' | 'control1' | 'control2';
}

export interface PathEditTangentHandle {
  readonly address: PathTangentAddress;
  readonly local: Point;
  readonly world: Point;
}

export interface PathEditVertexInfo {
  readonly contour: number;
  readonly vertex: number;
  readonly local: Point;
  readonly world: Point;
  readonly smooth: boolean;
  readonly inTangent?: PathEditTangentHandle;
  readonly outTangent?: PathEditTangentHandle;
}

export type PathEditDragTarget =
  | { readonly kind: 'vertex'; readonly address: PathVertexAddress }
  | {
    readonly kind: 'tangent';
    readonly address: PathTangentAddress;
    readonly paired?: PathTangentAddress;
    readonly anchorLocal: Point;
  };

export interface PathEditEdgeHit {
  readonly contour: number;
  readonly segment: number;
  readonly t: number;
  readonly localPoint: Point;
  readonly closingEdge?: boolean;
}

export interface PathEditFrameState {
  readonly elementId: string;
  readonly index: number;
  readonly contours: readonly ShapeContour[];
  readonly selectedVertex: PathVertexAddress | null;
}

const MAX_EDIT_SEGMENTS = 128;
const pathRed = Skia.Color('#EF4444');
const pathWhite = Skia.Color('#FFFFFF');
const tangentGray = Skia.Color('#64748B');

function mapLocalToWorld([a, b, c, d, tx, ty]: Matrix2D, [x, y]: Point): Point {
  'worklet';
  return [a * x + c * y + tx, b * x + d * y + ty];
}

function samePoint(a: Point, b: Point): boolean {
  'worklet';
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-3;
}

function evalSegPoint(from: Point, seg: PathSegment, t: number): Point {
  'worklet';
  const u = 1 - t;
  if (seg.kind === 'line') {
    return [from[0] + (seg.to[0] - from[0]) * t, from[1] + (seg.to[1] - from[1]) * t];
  }
  if (seg.kind === 'quad') {
    const x = u * u * from[0] + 2 * u * t * seg.control[0] + t * t * seg.to[0];
    const y = u * u * from[1] + 2 * u * t * seg.control[1] + t * t * seg.to[1];
    return [x, y];
  }
  const u2 = u * u;
  const t2 = t * t;
  const x = u2 * u * from[0] + 3 * u2 * t * seg.control1[0] + 3 * u * t2 * seg.control2[0] + t2 * t * seg.to[0];
  const y = u2 * u * from[1] + 3 * u2 * t * seg.control1[1] + 3 * u * t2 * seg.control2[1] + t2 * t * seg.to[1];
  return [x, y];
}

function hasExplicitClosingSegment(contour: ShapeContour): boolean {
  'worklet';
  const n = contour.segments.length;
  return contour.closed === true && n > 0 && samePoint(contour.segments[n - 1].to, contour.from);
}

/** Extracts all editable vertices with sharp/smooth classification and attached Bezier tangents. */
export function collectPathEditVertices(
  contours: readonly ShapeContour[],
  matrix: Matrix2D,
): readonly PathEditVertexInfo[] {
  'worklet';
  const out: PathEditVertexInfo[] = [];
  for (let c = 0; c < contours.length; c += 1) {
    const contour = contours[c];
    const segs = contour.segments;
    const explicitClose = hasExplicitClosingSegment(contour);
    const vertexCount = explicitClose ? segs.length : segs.length + 1;
    for (let v = 0; v < vertexCount; v += 1) {
      const local: Point = v === 0 ? contour.from : segs[v - 1].to;
      const inSegIdx = v > 0 ? v - 1 : (explicitClose ? segs.length - 1 : -1);
      const outSegIdx = v < segs.length ? v : -1;
      const inSeg = inSegIdx >= 0 ? segs[inSegIdx] : undefined;
      const outSeg = outSegIdx >= 0 ? segs[outSegIdx] : undefined;

      let inTangent: PathEditTangentHandle | undefined;
      if (inSeg && inSeg.kind === 'cubic') {
        inTangent = {
          address: { contour: c, segment: inSegIdx, part: 'control2' },
          local: inSeg.control2,
          world: mapLocalToWorld(matrix, inSeg.control2),
        };
      } else if (inSeg && inSeg.kind === 'quad') {
        inTangent = {
          address: { contour: c, segment: inSegIdx, part: 'control' },
          local: inSeg.control,
          world: mapLocalToWorld(matrix, inSeg.control),
        };
      }

      let outTangent: PathEditTangentHandle | undefined;
      if (outSeg && outSeg.kind === 'cubic') {
        outTangent = {
          address: { contour: c, segment: outSegIdx, part: 'control1' },
          local: outSeg.control1,
          world: mapLocalToWorld(matrix, outSeg.control1),
        };
      } else if (outSeg && outSeg.kind === 'quad') {
        outTangent = {
          address: { contour: c, segment: outSegIdx, part: 'control' },
          local: outSeg.control,
          world: mapLocalToWorld(matrix, outSeg.control),
        };
      }

      const smooth = Boolean(inTangent || outTangent);
      out.push({
        contour: c,
        vertex: v,
        local,
        world: mapLocalToWorld(matrix, local),
        smooth,
        ...(inTangent ? { inTangent } : {}),
        ...(outTangent ? { outTangent } : {}),
      });
    }
  }
  return out;
}

/** Hit-tests the active vertex's Bezier tangent handles first (`16dp` radius). */
export function hitPathEditTangent(
  vertices: readonly PathEditVertexInfo[],
  selected: PathVertexAddress | null,
  world: Point,
  zoom: number,
): PathEditDragTarget | null {
  'worklet';
  if (!selected) return null;
  const radius = 16 / Math.max(1e-6, zoom);
  for (let i = 0; i < vertices.length; i += 1) {
    const v = vertices[i];
    if (v.contour !== selected.contour || v.vertex !== selected.vertex) continue;
    let best: PathEditDragTarget | null = null;
    let bestDist = radius;
    if (v.inTangent) {
      const d = Math.hypot(world[0] - v.inTangent.world[0], world[1] - v.inTangent.world[1]);
      if (d <= bestDist) {
        bestDist = d;
        best = {
          kind: 'tangent',
          address: v.inTangent.address,
          ...(v.outTangent ? { paired: v.outTangent.address } : {}),
          anchorLocal: v.local,
        };
      }
    }
    if (v.outTangent) {
      const d = Math.hypot(world[0] - v.outTangent.world[0], world[1] - v.outTangent.world[1]);
      if (d < bestDist) {
        best = {
          kind: 'tangent',
          address: v.outTangent.address,
          ...(v.inTangent ? { paired: v.inTangent.address } : {}),
          anchorLocal: v.local,
        };
      }
    }
    return best;
  }
  return null;
}

/** Hit-tests any path vertex (`16dp` radius). */
export function hitPathEditVertex(
  vertices: readonly PathEditVertexInfo[],
  world: Point,
  zoom: number,
): PathEditVertexInfo | null {
  'worklet';
  const radius = 16 / Math.max(1e-6, zoom);
  let best: PathEditVertexInfo | null = null;
  let bestDist = radius;
  for (let i = 0; i < vertices.length; i += 1) {
    const v = vertices[i];
    const d = Math.hypot(world[0] - v.world[0], world[1] - v.world[1]);
    if (d <= bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best;
}

/** Hit-tests path contour edges (`10dp` radius) for tap-to-insert vertex editing. */
export function hitPathEditEdge(
  contours: readonly ShapeContour[],
  matrix: Matrix2D,
  world: Point,
  zoom: number,
): PathEditEdgeHit | null {
  'worklet';
  const maxDist = 10 / Math.max(1e-6, zoom);
  let best: PathEditEdgeHit | null = null;
  let bestDist = maxDist;

  for (let c = 0; c < contours.length; c += 1) {
    const contour = contours[c];
    let from = contour.from;
    for (let s = 0; s < contour.segments.length; s += 1) {
      const seg = contour.segments[s];
      const steps = seg.kind === 'line' ? 1 : 16;
      let prevLocal = from;
      let prevWorld = mapLocalToWorld(matrix, prevLocal);
      for (let step = 1; step <= steps; step += 1) {
        const t1 = step / steps;
        const t0 = (step - 1) / steps;
        const curLocal = evalSegPoint(from, seg, t1);
        const curWorld = mapLocalToWorld(matrix, curLocal);
        const dx = curWorld[0] - prevWorld[0];
        const dy = curWorld[1] - prevWorld[1];
        const lenSq = dx * dx + dy * dy;
        const subT = lenSq > 1e-9
          ? Math.max(0, Math.min(1, ((world[0] - prevWorld[0]) * dx + (world[1] - prevWorld[1]) * dy) / lenSq))
          : 0;
        const px = prevWorld[0] + dx * subT;
        const py = prevWorld[1] + dy * subT;
        const dist = Math.hypot(world[0] - px, world[1] - py);
        if (dist <= bestDist) {
          const hitT = t0 + (t1 - t0) * subT;
          if (hitT > 0.04 && hitT < 0.96) {
            bestDist = dist;
            best = { contour: c, segment: s, t: hitT, localPoint: evalSegPoint(from, seg, hitT) };
          }
        }
        prevLocal = curLocal;
        prevWorld = curWorld;
      }
      from = seg.to;
    }

    // Check implicit closing edge on closed contours without an explicit final segment back to `from`.
    if (contour.closed && contour.segments.length > 0 && !samePoint(from, contour.from)) {
      const wA = mapLocalToWorld(matrix, from);
      const wB = mapLocalToWorld(matrix, contour.from);
      const dx = wB[0] - wA[0];
      const dy = wB[1] - wA[1];
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 1e-9
        ? Math.max(0, Math.min(1, ((world[0] - wA[0]) * dx + (world[1] - wA[1]) * dy) / lenSq))
        : 0;
      const dist = Math.hypot(world[0] - (wA[0] + dx * t), world[1] - (wA[1] + dy * t));
      if (dist <= bestDist && t > 0.04 && t < 0.96) {
        bestDist = dist;
        best = {
          contour: c,
          segment: contour.segments.length,
          t,
          localPoint: [from[0] + (contour.from[0] - from[0]) * t, from[1] + (contour.from[1] - from[1]) * t],
          closingEdge: true,
        };
      }
    }
  }
  return best;
}

/** Moves a path vertex in local coordinates while translating its attached Bezier tangents by the same delta. */
export function movePathEditVertex(
  contours: readonly ShapeContour[],
  address: PathVertexAddress,
  nextLocal: Point,
): ShapeContour[] {
  'worklet';
  return contours.map((contour, cIdx) => {
    if (cIdx !== address.contour) return contour;
    const explicitClose = hasExplicitClosingSegment(contour);
    const v = address.vertex;
    const prevLocal: Point = v === 0 ? contour.from : contour.segments[v - 1].to;
    const dx = nextLocal[0] - prevLocal[0];
    const dy = nextLocal[1] - prevLocal[1];
    const inSegIdx = v > 0 ? v - 1 : (explicitClose ? contour.segments.length - 1 : -1);
    const outSegIdx = v < contour.segments.length ? v : -1;

    const nextFrom: Point = v === 0 ? [nextLocal[0], nextLocal[1]] : contour.from;
    const nextSegments = contour.segments.map((seg, sIdx): PathSegment => {
      if (sIdx !== inSegIdx && sIdx !== outSegIdx) return seg;
      if (seg.kind === 'line') {
        return sIdx === inSegIdx ? { kind: 'line', to: [nextLocal[0], nextLocal[1]] } : seg;
      }
      if (seg.kind === 'quad') {
        const movedControl: Point = [seg.control[0] + dx * 0.5, seg.control[1] + dy * 0.5];
        return sIdx === inSegIdx
          ? { kind: 'quad', control: movedControl, to: [nextLocal[0], nextLocal[1]] }
          : { kind: 'quad', control: movedControl, to: seg.to };
      }
      const c1: Point = sIdx === outSegIdx ? [seg.control1[0] + dx, seg.control1[1] + dy] : seg.control1;
      const c2: Point = sIdx === inSegIdx ? [seg.control2[0] + dx, seg.control2[1] + dy] : seg.control2;
      const to: Point = sIdx === inSegIdx ? [nextLocal[0], nextLocal[1]] : seg.to;
      return { kind: 'cubic', control1: c1, control2: c2, to };
    });
    return { ...contour, from: nextFrom, segments: nextSegments };
  });
}

/** Updates a Bezier tangent handle (and mirrors its paired opposite handle for smooth continuity). */
export function movePathEditTangent(
  contours: readonly ShapeContour[],
  target: Extract<PathEditDragTarget, { readonly kind: 'tangent' }>,
  nextLocal: Point,
): ShapeContour[] {
  'worklet';
  const { address, paired, anchorLocal } = target;
  const mirrorLocal: Point | undefined = paired
    ? [anchorLocal[0] * 2 - nextLocal[0], anchorLocal[1] * 2 - nextLocal[1]]
    : undefined;

  return contours.map((contour, cIdx) => {
    if (cIdx !== address.contour) return contour;
    const nextSegments = contour.segments.map((seg, sIdx): PathSegment => {
      let updated = seg;
      if (sIdx === address.segment) {
        if (updated.kind === 'quad' && address.part === 'control') {
          updated = { ...updated, control: [nextLocal[0], nextLocal[1]] };
        } else if (updated.kind === 'cubic' && address.part === 'control1') {
          updated = { ...updated, control1: [nextLocal[0], nextLocal[1]] };
        } else if (updated.kind === 'cubic' && address.part === 'control2') {
          updated = { ...updated, control2: [nextLocal[0], nextLocal[1]] };
        }
      }
      if (paired && mirrorLocal && sIdx === paired.segment && paired.contour === cIdx) {
        if (updated.kind === 'quad' && paired.part === 'control') {
          updated = { ...updated, control: mirrorLocal };
        } else if (updated.kind === 'cubic' && paired.part === 'control1') {
          updated = { ...updated, control1: mirrorLocal };
        } else if (updated.kind === 'cubic' && paired.part === 'control2') {
          updated = { ...updated, control2: mirrorLocal };
        }
      }
      return updated;
    });
    return { ...contour, segments: nextSegments };
  });
}

/** Toggles a vertex between sharp corner (`□`, straight `line`) and smooth Bezier (`○`, symmetric `cubic`). */
export function togglePathEditVertexSmooth(
  contours: readonly ShapeContour[],
  address: PathVertexAddress,
): ShapeContour[] {
  'worklet';
  return contours.map((contour, cIdx) => {
    if (cIdx !== address.contour) return contour;
    // Materialize implicit closing edge first if closed so vertex 0 and last vertex share two real segments.
    let baseSegs = contour.segments;
    if (contour.closed && baseSegs.length > 0 && !samePoint(baseSegs[baseSegs.length - 1].to, contour.from)
      && baseSegs.length < MAX_EDIT_SEGMENTS) {
      baseSegs = [...baseSegs, { kind: 'line', to: [contour.from[0], contour.from[1]] }];
    }
    const explicitClose = contour.closed === true && baseSegs.length > 0 && samePoint(baseSegs[baseSegs.length - 1].to, contour.from);
    const v = address.vertex;
    const inSegIdx = v > 0 ? v - 1 : (explicitClose ? baseSegs.length - 1 : -1);
    const outSegIdx = v < baseSegs.length ? v : -1;
    const inSeg = inSegIdx >= 0 ? baseSegs[inSegIdx] : undefined;
    const outSeg = outSegIdx >= 0 ? baseSegs[outSegIdx] : undefined;
    const currentlySmooth = Boolean((inSeg && inSeg.kind !== 'line') || (outSeg && outSeg.kind !== 'line'));

    const curPt: Point = v === 0 ? contour.from : baseSegs[v - 1].to;
    const prevPt: Point = inSegIdx >= 0
      ? (inSegIdx === 0 ? contour.from : baseSegs[inSegIdx - 1].to)
      : curPt;
    const nextPt: Point = outSeg ? outSeg.to : curPt;

    const tx = nextPt[0] - prevPt[0];
    const ty = nextPt[1] - prevPt[1];
    const tLen = Math.hypot(tx, ty);
    const dirX = tLen > 1e-6 ? tx / tLen : 1;
    const dirY = tLen > 1e-6 ? ty / tLen : 0;
    const inDist = Math.hypot(curPt[0] - prevPt[0], curPt[1] - prevPt[1]) / 3;
    const outDist = Math.hypot(nextPt[0] - curPt[0], nextPt[1] - curPt[1]) / 3;

    const nextSegments = baseSegs.map((seg, sIdx): PathSegment => {
      if (sIdx !== inSegIdx && sIdx !== outSegIdx) return seg;
      if (currentlySmooth) {
        return { kind: 'line', to: seg.to };
      }
      const segStart: Point = sIdx === 0 ? contour.from : baseSegs[sIdx - 1].to;
      const segEnd: Point = seg.to;
      const defaultC1: Point = seg.kind === 'cubic'
        ? seg.control1
        : [segStart[0] + (segEnd[0] - segStart[0]) / 3, segStart[1] + (segEnd[1] - segStart[1]) / 3];
      const defaultC2: Point = seg.kind === 'cubic'
        ? seg.control2
        : [segStart[0] + ((segEnd[0] - segStart[0]) * 2) / 3, segStart[1] + ((segEnd[1] - segStart[1]) * 2) / 3];
      if (sIdx === inSegIdx) {
        const c2: Point = [curPt[0] - dirX * inDist, curPt[1] - dirY * inDist];
        return { kind: 'cubic', control1: defaultC1, control2: c2, to: segEnd };
      }
      const c1: Point = [curPt[0] + dirX * outDist, curPt[1] + dirY * outDist];
      return { kind: 'cubic', control1: c1, control2: defaultC2, to: segEnd };
    });

    return { ...contour, segments: nextSegments };
  });
}

/** Inserts a new vertex on a tapped path edge (exact de Casteljau subdivision for curves). */
export function insertPathEditVertex(
  contours: readonly ShapeContour[],
  hit: PathEditEdgeHit,
): { readonly contours: ShapeContour[]; readonly inserted: PathVertexAddress } | null {
  'worklet';
  const target = contours[hit.contour];
  if (!target || target.segments.length >= MAX_EDIT_SEGMENTS) return null;

  const nextContours = contours.map((contour, cIdx) => {
    if (cIdx !== hit.contour) return contour;
    if (hit.closingEdge) {
      return {
        ...contour,
        segments: [
          ...contour.segments,
          { kind: 'line' as const, to: [hit.localPoint[0], hit.localPoint[1]] as Point },
        ],
      };
    }
    const seg = contour.segments[hit.segment];
    const from: Point = hit.segment === 0 ? contour.from : contour.segments[hit.segment - 1].to;
    const t = hit.t;
    let split: readonly [PathSegment, PathSegment];
    if (seg.kind === 'line') {
      split = [
        { kind: 'line', to: [hit.localPoint[0], hit.localPoint[1]] },
        { kind: 'line', to: seg.to },
      ];
    } else if (seg.kind === 'quad') {
      const q0: Point = [from[0] + (seg.control[0] - from[0]) * t, from[1] + (seg.control[1] - from[1]) * t];
      const q1: Point = [seg.control[0] + (seg.to[0] - seg.control[0]) * t, seg.control[1] + (seg.to[1] - seg.control[1]) * t];
      const mid: Point = [q0[0] + (q1[0] - q0[0]) * t, q0[1] + (q1[1] - q0[1]) * t];
      split = [
        { kind: 'quad', control: q0, to: mid },
        { kind: 'quad', control: q1, to: seg.to },
      ];
    } else {
      const p01: Point = [from[0] + (seg.control1[0] - from[0]) * t, from[1] + (seg.control1[1] - from[1]) * t];
      const p12: Point = [seg.control1[0] + (seg.control2[0] - seg.control1[0]) * t, seg.control1[1] + (seg.control2[1] - seg.control1[1]) * t];
      const p23: Point = [seg.control2[0] + (seg.to[0] - seg.control2[0]) * t, seg.control2[1] + (seg.to[1] - seg.control2[1]) * t];
      const q0: Point = [p01[0] + (p12[0] - p01[0]) * t, p01[1] + (p12[1] - p01[1]) * t];
      const q1: Point = [p12[0] + (p23[0] - p12[0]) * t, p12[1] + (p23[1] - p12[1]) * t];
      const mid: Point = [q0[0] + (q1[0] - q0[0]) * t, q0[1] + (q1[1] - q0[1]) * t];
      split = [
        { kind: 'cubic', control1: p01, control2: q0, to: mid },
        { kind: 'cubic', control1: q1, control2: p23, to: seg.to },
      ];
    }
    const nextSegments = [
      ...contour.segments.slice(0, hit.segment),
      split[0],
      split[1],
      ...contour.segments.slice(hit.segment + 1),
    ];
    return { ...contour, segments: nextSegments };
  });

  return {
    contours: nextContours,
    inserted: { contour: hit.contour, vertex: hit.segment + 1 },
  };
}

/** Converts world point to element local point using a scene node's affine matrix. */
export function worldToNodeLocal(scene: SdkScene, elementId: string, world: Point): Point {
  'worklet';
  for (let i = 0; i < scene.nodes.length; i += 1) {
    const node = scene.nodes[i];
    if (node.id === elementId) {
      return localPoint(node.matrix, world[0], world[1]);
    }
  }
  return world;
}

/** Renders Freeform 5.1 Make Editable red hairline contour, □ sharp / ○ smooth vertices, and dual Bezier tangents. */
export function drawFreeformPathEditChrome(
  canvas: SkCanvas,
  scene: SdkScene,
  state: PathEditFrameState,
  zoom: number,
  paint: SkPaint,
  ox = 0,
  oy = 0,
): void {
  'worklet';
  const node = scene.nodes[state.index];
  if (!node) return;
  const invZoom = 1 / Math.max(1e-6, zoom);

  // 1. Red hairline contour (#EF4444, 1.2dp)
  const builder = Skia.PathBuilder.Make();
  let skPath: ReturnType<typeof builder.detach> | null = null;
  try {
    for (let c = 0; c < state.contours.length; c += 1) {
      const contour = state.contours[c];
      const wFrom = mapLocalToWorld(node.matrix, contour.from);
      builder.moveTo(wFrom[0] - ox, wFrom[1] - oy);
      for (let s = 0; s < contour.segments.length; s += 1) {
        const seg = contour.segments[s];
        const wTo = mapLocalToWorld(node.matrix, seg.to);
        if (seg.kind === 'line') {
          builder.lineTo(wTo[0] - ox, wTo[1] - oy);
        } else if (seg.kind === 'quad') {
          const wCtrl = mapLocalToWorld(node.matrix, seg.control);
          builder.quadTo(wCtrl[0] - ox, wCtrl[1] - oy, wTo[0] - ox, wTo[1] - oy);
        } else {
          const wC1 = mapLocalToWorld(node.matrix, seg.control1);
          const wC2 = mapLocalToWorld(node.matrix, seg.control2);
          builder.cubicTo(wC1[0] - ox, wC1[1] - oy, wC2[0] - ox, wC2[1] - oy, wTo[0] - ox, wTo[1] - oy);
        }
      }
      if (contour.closed) builder.close();
    }
    skPath = builder.detach();
    paint.setStyle(PaintStyle.Stroke);
    paint.setColor(pathRed);
    paint.setStrokeWidth(1.2 * invZoom);
    canvas.drawPath(skPath, paint);
  } finally {
    skPath?.dispose();
    builder.dispose();
  }

  const vertices = collectPathEditVertices(state.contours, node.matrix);

  // 2. Dual Bezier tangent arms & handles for the selected vertex
  if (state.selectedVertex) {
    for (let i = 0; i < vertices.length; i += 1) {
      const v = vertices[i];
      if (v.contour !== state.selectedVertex.contour || v.vertex !== state.selectedVertex.vertex) continue;
      const vx = v.world[0] - ox;
      const vy = v.world[1] - oy;
      const drawTangent = (tangent: PathEditTangentHandle) => {
        const tx = tangent.world[0] - ox;
        const ty = tangent.world[1] - oy;
        paint.setStyle(PaintStyle.Stroke);
        paint.setColor(tangentGray);
        paint.setStrokeWidth(1 * invZoom);
        canvas.drawLine(vx, vy, tx, ty, paint);
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(pathWhite);
        canvas.drawCircle(tx, ty, 3.5 * invZoom, paint);
        paint.setStyle(PaintStyle.Stroke);
        paint.setColor(pathRed);
        paint.setStrokeWidth(1.4 * invZoom);
        canvas.drawCircle(tx, ty, 3.5 * invZoom, paint);
      };
      if (v.inTangent) drawTangent(v.inTangent);
      if (v.outTangent) drawTangent(v.outTangent);
      break;
    }
  }

  // 3. Vertices: white-filled red-stroked □ (sharp) & ○ (smooth); selected highlighted solid red
  const sqHalf = 3.5 * invZoom;
  const circR = 4 * invZoom;
  for (let i = 0; i < vertices.length; i += 1) {
    const v = vertices[i];
    const x = v.world[0] - ox;
    const y = v.world[1] - oy;
    const isSel = state.selectedVertex !== null
      && state.selectedVertex.contour === v.contour
      && state.selectedVertex.vertex === v.vertex;
    if (v.smooth) {
      if (isSel) {
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(pathWhite);
        canvas.drawCircle(x, y, 5.5 * invZoom, paint);
      }
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(isSel ? pathRed : pathWhite);
      canvas.drawCircle(x, y, circR, paint);
      paint.setStyle(PaintStyle.Stroke);
      paint.setColor(pathRed);
      paint.setStrokeWidth(1.5 * invZoom);
      canvas.drawCircle(x, y, circR, paint);
    } else {
      const rect = Skia.XYWHRect(x - sqHalf, y - sqHalf, sqHalf * 2, sqHalf * 2);
      if (isSel) {
        const halo = Skia.XYWHRect(x - sqHalf - 1.5 * invZoom, y - sqHalf - 1.5 * invZoom, (sqHalf + 1.5 * invZoom) * 2, (sqHalf + 1.5 * invZoom) * 2);
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(pathWhite);
        canvas.drawRect(halo, paint);
      }
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(isSel ? pathRed : pathWhite);
      canvas.drawRect(rect, paint);
      paint.setStyle(PaintStyle.Stroke);
      paint.setColor(pathRed);
      paint.setStrokeWidth(1.5 * invZoom);
      canvas.drawRect(rect, paint);
    }
  }
  paint.setStyle(PaintStyle.Stroke);
}

/** Direct atomic Undo commit helper when editing a built-in `'path'` element's contours in CanvasEngine. */
export function commitPathContoursToEngine(
  engine: CanvasEngine,
  elementId: string,
  contours: readonly ShapeContour[],
): boolean {
  const record = engine.document.elements[elementId];
  if (!record || record.type !== 'path' || record.locked) return false;
  const currentProps = record.props;
  if (!isJsonObject(currentProps)) return false;
  const serialized: JsonObject[] = contours.map((c): JsonObject => ({
    from: [c.from[0], c.from[1]],
    ...(c.closed ? { closed: true } : {}),
    segments: c.segments.map((seg): JsonObject => {
      if (seg.kind === 'line') return { kind: 'line', to: [seg.to[0], seg.to[1]] };
      if (seg.kind === 'quad') return { kind: 'quad', control: [seg.control[0], seg.control[1]], to: [seg.to[0], seg.to[1]] };
      return {
        kind: 'cubic',
        control1: [seg.control1[0], seg.control1[1]],
        control2: [seg.control2[0], seg.control2[1]],
        to: [seg.to[0], seg.to[1]],
      };
    }),
  }));
  const commit = engine.transaction('Edit path', (tx) => {
    tx.setProps(elementId, { ...currentProps, contours: serialized });
  });
  return commit !== null;
}
