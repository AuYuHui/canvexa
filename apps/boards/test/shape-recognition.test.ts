import type { Point } from '@canvexa/core';
import { describe, expect, test } from 'vitest';

import { recognizeDrawnShape } from '../src/elements/index';

function samplePolygon(vertices: readonly Point[], stepsPerEdge = 12, jitter = 0): Point[] {
  const out: Point[] = [];
  for (let edge = 0; edge < vertices.length; edge += 1) {
    const a = vertices[edge];
    const b = vertices[(edge + 1) % vertices.length];
    for (let s = 0; s < stepsPerEdge; s += 1) {
      const t = s / stepsPerEdge;
      const wobble = jitter === 0 ? 0 : Math.sin((edge * stepsPerEdge + s) * 1.7) * jitter;
      out.push([a[0] + (b[0] - a[0]) * t + wobble, a[1] + (b[1] - a[1]) * t - wobble * 0.6]);
    }
  }
  out.push(vertices[0]);
  return out;
}

function sampleEllipse(cx: number, cy: number, rx: number, ry: number, steps = 48, jitter = 0): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const wobble = jitter === 0 ? 0 : Math.sin(i * 2.3) * jitter;
    out.push([cx + (rx + wobble) * Math.cos(angle), cy + (ry - wobble * 0.7) * Math.sin(angle)]);
  }
  return out;
}

describe('recognizeDrawnShape — geometric stroke recognition', () => {
  test('recognizes straight horizontal, vertical, and diagonal hand-drawn lines with origin offset', () => {
    const pts: Point[] = Array.from({ length: 16 }, (_, i) => {
      const t = i / 15;
      return [t * 160, t * 80 + Math.sin(i * 1.1) * 2.5];
    });

    const result = recognizeDrawnShape(pts, [100, 50]);
    expect(result).toEqual({
      kind: 'line',
      from: [100, 50],
      to: [260, 130 + Math.sin(15 * 1.1) * 2.5],
    });

    // Two-point straight line also recognized.
    expect(recognizeDrawnShape([[0, 0], [120, 0]], [10, 20])).toEqual({
      kind: 'line',
      from: [10, 20],
      to: [130, 20],
    });
  });

  test('recognizes hand-drawn circles as circle and ovals as ellipse', () => {
    const circle = sampleEllipse(70, 70, 60, 60, 48, 2.2);
    const circleRes = recognizeDrawnShape(circle, [40, 30]);
    expect(circleRes).toMatchObject({
      kind: 'shape',
      shapeKind: 'circle',
    });
    if (circleRes?.kind === 'shape') {
      expect(circleRes.x).toBeGreaterThan(45);
      expect(circleRes.width).toBeGreaterThan(110);
      expect(circleRes.height).toBeGreaterThan(110);
    }

    const oval = sampleEllipse(100, 60, 90, 45, 48, 1.5);
    const ovalRes = recognizeDrawnShape(oval, [0, 0]);
    expect(ovalRes).toMatchObject({
      kind: 'shape',
      shapeKind: 'ellipse',
    });
  });

  test('recognizes hand-drawn square and rectangle as rounded-rect', () => {
    const square = samplePolygon(
      [[0, 0], [140, 0], [140, 140], [0, 140]],
      12,
      1.8,
    );
    const squareRes = recognizeDrawnShape(square, [20, 40]);
    expect(squareRes).toMatchObject({
      kind: 'shape',
      shapeKind: 'rounded-rect',
    });

    const wideRect = samplePolygon(
      [[0, 0], [220, 0], [220, 110], [0, 110]],
      14,
      2.0,
    );
    const rectRes = recognizeDrawnShape(wideRect, [0, 0]);
    expect(rectRes).toMatchObject({
      kind: 'shape',
      shapeKind: 'rounded-rect',
    });
  });

  test('recognizes hand-drawn diamond', () => {
    const diamond = samplePolygon(
      [[80, 0], [160, 65], [80, 130], [0, 65]],
      12,
      1.5,
    );
    const res = recognizeDrawnShape(diamond, [10, 10]);
    expect(res).toMatchObject({
      kind: 'shape',
      shapeKind: 'diamond',
    });
  });

  test('recognizes hand-drawn triangle', () => {
    const triangle = samplePolygon(
      [[75, 0], [150, 130], [0, 130]],
      14,
      1.6,
    );
    const res = recognizeDrawnShape(triangle, [5, 15]);
    expect(res).toMatchObject({
      kind: 'shape',
      shapeKind: 'triangle',
    });
  });

  test('rejects tiny strokes, open curves, figure-8s, and random squiggles as null', () => {
    // Too small (< 24dp).
    expect(recognizeDrawnShape([[0, 0], [10, 4], [12, 12]], [0, 0])).toBeNull();

    // Open wavy squiggle.
    const squiggle: Point[] = Array.from({ length: 32 }, (_, i) => [
      i * 8,
      Math.sin(i * 0.85) * 45,
    ]);
    expect(recognizeDrawnShape(squiggle, [0, 0])).toBeNull();

    // Closed figure-8 (self-intersecting, signed area cancels out).
    const figureEight: Point[] = Array.from({ length: 65 }, (_, i) => {
      const t = (i / 64) * Math.PI * 2;
      return [80 + Math.sin(t) * 70, 80 + Math.sin(2 * t) * 55];
    });
    expect(recognizeDrawnShape(figureEight, [0, 0])).toBeNull();

    // Multi-loop spiral scribble.
    const spiral: Point[] = Array.from({ length: 90 }, (_, i) => {
      const t = (i / 18) * Math.PI * 2;
      const r = 10 + i * 0.9;
      return [100 + Math.cos(t) * r, 100 + Math.sin(t) * r];
    });
    expect(recognizeDrawnShape(spiral, [0, 0])).toBeNull();
  });
});
