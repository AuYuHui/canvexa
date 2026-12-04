import { describe, expect, it, vi } from 'vitest';
import type { CameraPose, Matrix2D, Point, StrokePath } from '@canvexa/core';

vi.mock('react-native-skia', () => ({
  Skia: {
    Color: (value: string) => value,
    XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h }),
    Paint: () => ({
      setAntiAlias: () => {},
      setColor: () => {},
      setStyle: () => {},
      setStrokeCap: () => {},
      setStrokeJoin: () => {},
      setStrokeWidth: () => {},
      setAlphaf: () => {},
      setBlendMode: () => {},
      copy: () => ({ setAntiAlias: () => {}, setColor: () => {}, setAlphaf: () => {} }),
    }),
    PathBuilder: {
      Make: () => {
        const ops: unknown[] = [];
        return {
          moveTo: (x: number, y: number) => ops.push(['M', Math.fround(x), Math.fround(y)]),
          lineTo: (x: number, y: number) => ops.push(['L', Math.fround(x), Math.fround(y)]),
          quadTo: (cx: number, cy: number, x: number, y: number) => ops.push(['Q', Math.fround(cx), Math.fround(cy), Math.fround(x), Math.fround(y)]),
          cubicTo: (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) =>
            ops.push(['C', Math.fround(c1x), Math.fround(c1y), Math.fround(c2x), Math.fround(c2y), Math.fround(x), Math.fround(y)]),
          close: () => ops.push(['Z']),
          setFillType: () => {},
          transform: () => {},
          detach: () => ({ ops, dispose: () => {} }),
          dispose: () => {},
        };
      },
    },
  },
  BlendMode: { Multiply: 0, Screen: 1 },
  ClipOp: { Intersect: 0, Difference: 1 },
  FilterMode: { Nearest: 0 },
  MipmapMode: { None: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  FillType: { Winding: 0, EvenOdd: 1 },
  TileMode: { Clamp: 0, Decal: 1 },
  FontSlant: { Upright: 0, Italic: 1 },
  TextAlign: { Left: 0, Right: 1, Center: 2, Start: 4, End: 5 },
  TextDecoration: { NoDecoration: 0, Underline: 1, LineThrough: 4 },
  TextDirection: { RTL: 0, LTR: 1 },
}));

vi.mock('react-native', () => ({
  PixelRatio: { get: () => 2 },
}));

import { computeFloatingOrigin, drawSdkScene, relocateStrokePath } from '../src/sdk-scene-draw.js';
import type { SdkRenderFrame } from '../src/sdk-scene-types.js';

/** Simulates Skia float32 camera + node affine projection into canvas dp space. */
function projectFloat32(camera: CameraPose, worldPoint: Point, origin: Point): Point {
  const camX = Math.fround(camera.x);
  const camY = Math.fround(camera.y);
  const zoom = Math.fround(camera.zoom);
  const rx = Math.fround(worldPoint[0] - origin[0]);
  const ry = Math.fround(worldPoint[1] - origin[1]);
  return [
    Math.fround(camX + Math.fround(zoom * rx)),
    Math.fround(camY + Math.fround(zoom * ry)),
  ];
}

describe('camera-relative floating origin (§8.1, §10.2, FUNC-04, REV-19)', () => {
  it('maintains <= 0.5 dp float32 precision across ±1,000,000 world coordinates and zoom 1/64..32', () => {
    const viewport: readonly [number, number] = [1440, 900];
    const worldAnchors = [-1_000_000, -999_999.03, -750_000.375, -100_000.125, -2048.5, 0, 2048.5, 100_000.625, 750_000.375, 999_999.03, 1_000_000];
    const zooms = [1 / 64, 1 / 16, 1 / 4, 1, 2.5, 8, 16, 31.75, 32];
    const screenOffsets: readonly Point[] = [
      [0, 0],
      [720, 450],
      [1440, 900],
      [121, 811],
      [120.25, 811.75],
    ];

    let worstRelocatedError = 0;
    let worstRawError = 0;

    for (const wx of worldAnchors) {
      for (const wy of [-1_000_000, 0, 1_000_000]) {
        for (const zoom of zooms) {
          for (const [targetScreenX, targetScreenY] of screenOffsets) {
            const camera: CameraPose = {
              x: targetScreenX - wx * zoom,
              y: targetScreenY - wy * zoom,
              zoom,
            };

            const exactX = camera.x + wx * zoom;
            const exactY = camera.y + wy * zoom;

            const raw = projectFloat32(camera, [wx, wy], [0, 0]);
            const rawErr = Math.hypot(raw[0] - exactX, raw[1] - exactY);
            if (rawErr > worstRawError) worstRawError = rawErr;

            const relocated = computeFloatingOrigin(camera, viewport);
            const proj = projectFloat32(relocated.camera, [wx, wy], relocated.origin);
            const err = Math.hypot(proj[0] - exactX, proj[1] - exactY);
            if (err > worstRelocatedError) worstRelocatedError = err;

            expect(err).toBeLessThanOrEqual(0.5);
          }
        }
      }
    }

    // Without floating origin, raw float32 exceeds 0.5 dp at extreme coordinates & high zoom.
    expect(worstRawError).toBeGreaterThan(0.5);
    // With floating origin, precision stays vastly tighter than the 0.5 dp budget.
    expect(worstRelocatedError).toBeLessThan(0.05);
  });

  it('relocates node matrices, straight & curved connectors, clips, and ports without mutating scene data', () => {
    const nodePos: Point = [999_950.25, -999_920.75];
    const originalMatrix: Matrix2D = [1, 0, 0, 1, nodePos[0], nodePos[1]];
    const camera: CameraPose = {
      x: 500 - nodePos[0] * 32,
      y: 400 - nodePos[1] * 32,
      zoom: 32,
    };
    const relocated = computeFloatingOrigin(camera, [1000, 800]);
    expect(relocated.origin[0]).toBeGreaterThan(999_000);
    expect(relocated.origin[1]).toBeLessThan(-999_000);

    const concatCalls: number[][] = [];
    const lineCalls: number[][] = [];
    const circleCalls: number[][] = [];
    const clipRectCalls: unknown[] = [];

    const mockCanvas = {
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      concat: (m: number[]) => concatCalls.push(m.map((v) => Math.fround(v))),
      clipRect: (rect: unknown) => clipRectCalls.push(rect),
      clipPath: () => {},
      drawPicture: () => {},
      drawLine: (x1: number, y1: number, x2: number, y2: number) =>
        lineCalls.push([Math.fround(x1), Math.fround(y1), Math.fround(x2), Math.fround(y2)]),
      drawPath: () => {},
      drawCircle: (cx: number, cy: number, r: number) => circleCalls.push([Math.fround(cx), Math.fround(cy), r]),
      drawRect: () => {},
      saveLayer: () => {},
    };

    const connectorStroke: StrokePath = {
      from: [nodePos[0], nodePos[1]],
      segments: [{ kind: 'line', to: [nodePos[0] + 40, nodePos[1] + 20] }],
    };

    const frame = {
      scene: {
        stamp: { documentId: 'doc', documentGeneration: 1, documentRevision: 1, sceneRevision: 1, registryRevision: 1, metricsRevision: 0 },
        reconnectPorts: [],
        hasVisualRegions: false,
        nodes: [
          {
            id: 'clip-owner',
            elementGeneration: 1,
            group: true,
            parentIndex: -1,
            matrix: originalMatrix,
            bounds: [0, 0, 100, 80],
            worldBounds: [nodePos[0], nodePos[1], 100, 80],
            cullBounds: null,
            clipChain: [],
            opacity: 1,
            clip: {
              bounds: [0, 0, 100, 80],
              worldBounds: [nodePos[0], nodePos[1], 100, 80],
              path: { dispose: () => {} },
            },
            picture: { dispose: () => {} },
            imageParts: null,
            shape: null,
            ports: [[nodePos[0] + 10, nodePos[1] + 15]],
            connection: null,
            connectionIndices: [],
            guard: null,
            textEditable: false,
          },
          {
            id: 'conn-1',
            elementGeneration: 1,
            group: false,
            parentIndex: -1,
            matrix: [1, 0, 0, 1, 0, 0],
            bounds: null,
            worldBounds: null,
            cullBounds: null,
            clipChain: [0],
            opacity: 1,
            clip: null,
            picture: null,
            imageParts: null,
            shape: null,
            ports: [],
            connection: {
              route: 'straight',
              anchors: [{ position: [nodePos[0], nodePos[1]] }, { position: [nodePos[0] + 40, nodePos[1] + 20] }],
              source: { elementId: 'clip-owner', portId: 'out' },
              target: { point: [nodePos[0] + 40, nodePos[1] + 20] },
              path: connectorStroke,
              decorations: { arrows: [] },
              preparedPath: null,
              labelPicture: null,
              sourceIndex: 0,
              targetIndex: -1,
              visibleHandles: [true, true],
              color: '#ffffff',
              style: { width: 2, cornerRadius: 0 },
            },
            connectionIndices: [],
            guard: null,
            textEditable: false,
          },
        ],
      },
      moved: [false, false],
      movedIndices: [],
      delta: [0, 0] as Point,
      dragActive: false,
      selectedConnection: null,
      reconnect: null,
      zoom: camera.zoom,
      revision: 1,
    } as unknown as SdkRenderFrame;

    drawSdkScene(mockCanvas as never, frame, false, undefined, relocated.origin);

    // Scene/Document coordinates MUST NOT be mutated.
    expect(frame.scene.nodes[0].matrix).toEqual([1, 0, 0, 1, 999_950.25, -999_920.75]);
    expect(frame.scene.nodes[0].ports[0]).toEqual([999_960.25, -999_905.75]);

    // The node transform passed to Skia concat has small, floating-origin-relative translation.
    const nodeConcat = concatCalls[0];
    expect(Math.abs(nodeConcat[2])).toBeLessThan(100);
    expect(Math.abs(nodeConcat[5])).toBeLessThan(100);
    const screenX = Math.fround(relocated.camera.x) + Math.fround(relocated.camera.zoom) * nodeConcat[2];
    const screenY = Math.fround(relocated.camera.y) + Math.fround(relocated.camera.zoom) * nodeConcat[5];
    expect(Math.abs(screenX - 500)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(screenY - 400)).toBeLessThanOrEqual(0.5);

    // Clip rect applied in node-local space (not pre-baked world coordinates).
    expect(clipRectCalls).toHaveLength(1);
    expect(clipRectCalls[0]).toEqual({ x: 0, y: 0, width: 100, height: 80 });

    // Connector line and port circle also relocated accurately.
    expect(lineCalls).toHaveLength(1);
    expect(Math.abs(lineCalls[0][0] - (nodePos[0] - relocated.origin[0]))).toBeLessThan(0.01);
    expect(circleCalls).toHaveLength(1);
    expect(Math.abs(circleCalls[0][0] - (nodePos[0] + 10 - relocated.origin[0]))).toBeLessThan(0.01);

    // Cubic stroke relocation preserves exact float64 deltas.
    const cubic: StrokePath = {
      from: [1_000_000.25, -1_000_000.5],
      segments: [{
        kind: 'cubic',
        control1: [1_000_010.25, -1_000_000.5],
        control2: [1_000_020.25, -999_990.5],
        to: [1_000_030.25, -999_980.5],
      }],
    };
    const shifted = relocateStrokePath(cubic, 1_000_000, -1_000_000);
    expect(shifted).toEqual({
      from: [0.25, -0.5],
      segments: [{
        kind: 'cubic',
        control1: [10.25, -0.5],
        control2: [20.25, 9.5],
        to: [30.25, 19.5],
      }],
    });
  });
});
