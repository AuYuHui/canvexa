import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Point, ShapeContour } from '@canvexa/core';

export interface ShapeContourIconProps {
  readonly contours: readonly ShapeContour[];
  readonly viewBoxWidth?: number;
  readonly viewBoxHeight?: number;
  readonly size?: number;
  readonly color?: string;
  readonly strokeWidth?: number;
}

interface LineSegment {
  readonly cx: number;
  readonly cy: number;
  readonly length: number;
  readonly angleRad: number;
}

function sampleQuad(p0: Point, cp: Point, p1: Point, steps: number, out: Point[]): void {
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * cp[0] + t * t * p1[0],
      mt * mt * p0[1] + 2 * mt * t * cp[1] + t * t * p1[1],
    ]);
  }
}

function sampleCubic(p0: Point, cp1: Point, cp2: Point, p1: Point, steps: number, out: Point[]): void {
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    out.push([
      mt * mt * mt * p0[0] + 3 * mt * mt * t * cp1[0] + 3 * mt * t * t * cp2[0] + t * t * t * p1[0],
      mt * mt * mt * p0[1] + 3 * mt * mt * t * cp1[1] + 3 * mt * t * t * cp2[1] + t * t * t * p1[1],
    ]);
  }
}

function flattenContourPoints(contour: ShapeContour): readonly Point[] {
  const pts: Point[] = [contour.from];
  let cur: Point = contour.from;
  for (const seg of contour.segments) {
    if (seg.kind === 'line') {
      pts.push(seg.to);
      cur = seg.to;
    } else if (seg.kind === 'quad') {
      sampleQuad(cur, seg.control, seg.to, 3, pts);
      cur = seg.to;
    } else {
      sampleCubic(cur, seg.control1, seg.control2, seg.to, 4, pts);
      cur = seg.to;
    }
  }
  if (contour.closed && pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.25) {
      pts.push(first);
    }
  }
  return pts;
}

/**
 * Pure React Native vector contour preview icon.
 * Renders any `@canvexa/core` `ShapeContour[]` as crisp scaled polyline segments with zero SVG dependency.
 */
export function ShapeContourIcon({
  contours,
  viewBoxWidth = 100,
  viewBoxHeight = 100,
  size = 26,
  color = '#007AFF',
  strokeWidth = 1.7,
}: ShapeContourIconProps) {
  const segments = useMemo<readonly LineSegment[]>(() => {
    if (contours.length === 0 || viewBoxWidth <= 0 || viewBoxHeight <= 0) return [];
    const pad = 2.5;
    const avail = Math.max(4, size - pad * 2);
    const scale = Math.min(avail / viewBoxWidth, avail / viewBoxHeight);
    const offsetX = (size - viewBoxWidth * scale) * 0.5;
    const offsetY = (size - viewBoxHeight * scale) * 0.5;

    const out: LineSegment[] = [];
    for (const contour of contours) {
      const pts = flattenContourPoints(contour);
      for (let i = 1; i < pts.length; i += 1) {
        const x1 = offsetX + pts[i - 1][0] * scale;
        const y1 = offsetY + pts[i - 1][1] * scale;
        const x2 = offsetX + pts[i][0] * scale;
        const y2 = offsetY + pts[i][1] * scale;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const length = Math.hypot(dx, dy);
        if (length < 0.35) continue;
        out.push({
          cx: (x1 + x2) * 0.5,
          cy: (y1 + y2) * 0.5,
          length: length + strokeWidth * 0.45,
          angleRad: Math.atan2(dy, dx),
        });
      }
    }
    return out;
  }, [contours, size, strokeWidth, viewBoxHeight, viewBoxWidth]);

  return (
    <View style={[styles.box, { width: size, height: size }]} pointerEvents="none">
      {segments.map((seg, idx) => (
        <View
          key={idx}
          style={{
            position: 'absolute',
            left: seg.cx - seg.length * 0.5,
            top: seg.cy - strokeWidth * 0.5,
            width: seg.length,
            height: strokeWidth,
            borderRadius: strokeWidth * 0.5,
            backgroundColor: color,
            transform: [{ rotate: `${seg.angleRad}rad` }],
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    position: 'relative',
    overflow: 'visible',
  },
});
