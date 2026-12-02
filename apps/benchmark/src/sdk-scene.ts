import {
  hitAffineRect, hitLine,
  type CanvasEngine, type Matrix2D, type Point, type Rect, type SceneElement, type SceneStamp, type TransformGuard,
} from '@canvexa/core';
import { Skia, type SkCanvas, type SkColor, type SkFont, type SkImage, type SkPicture } from 'react-native-skia';

interface Line {
  readonly from: Point;
  readonly to: Point;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  readonly color: SkColor;
  readonly width: number;
}

interface Node {
  readonly id: string;
  readonly parentIndex: number;
  readonly matrix: Matrix2D;
  readonly bounds: Rect | null;
  readonly worldBounds: Rect | null;
  readonly picture: SkPicture | null;
  readonly ports: readonly Point[];
  readonly line: Line | null;
  readonly guard: TransformGuard | null;
}

export interface SdkScene {
  readonly stamp: SceneStamp;
  readonly nodes: readonly Node[];
}

export interface SdkRenderFrame {
  readonly scene: SdkScene;
  readonly moved: readonly boolean[];
  readonly delta: Point;
  readonly dragActive: boolean;
  readonly revision: number;
}

const portPaint = Skia.Paint();
portPaint.setAntiAlias(true);
portPaint.setColor(Skia.Color('#ffd166'));
const linePaint = Skia.Paint();
linePaint.setAntiAlias(true);

function preparePicture(element: SceneElement, font: SkFont, tile: SkImage): SkPicture | null {
  if (!element.draw.length || element.connection) return null;
  const recorder = Skia.PictureRecorder();
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(-1_000_000, -1_000_000, 2_000_000, 2_000_000));
    for (const item of element.draw) {
      switch (item.kind) {
        case 'rect':
          paint.setColor(Skia.Color(item.fill));
          canvas.drawRect(Skia.XYWHRect(...item.rect), paint);
          break;
        case 'line':
          paint.setColor(Skia.Color(item.color));
          paint.setStrokeWidth(item.width);
          canvas.drawLine(...item.from, ...item.to, paint);
          break;
        case 'text':
          paint.setColor(Skia.Color(item.color));
          font.setSize(item.size);
          canvas.drawText(item.text, ...item.at, paint, font);
          break;
        case 'image':
          if (item.assetId === 'tile') {
            paint.setColor(Skia.Color('#ffffff'));
            canvas.drawImageRect(tile, Skia.XYWHRect(0, 0, tile.width(), tile.height()), Skia.XYWHRect(...item.rect), paint);
          }
          break;
      }
    }
    return recorder.finishRecordingAsPicture();
  } finally {
    paint.dispose();
    recorder.dispose();
  }
}

export function prepareSdkScene(engine: CanvasEngine, font: SkFont, tile: SkImage): SdkScene {
  const { order, elements, stamp } = engine.scene;
  const indices = new Map(order.map((id, index) => [id, index]));
  const nodes = order.map((id): Node => {
    const element = elements[id];
    const item = element.draw[0];
    const connection = element.connection;
    return {
      id,
      parentIndex: element.parentId === null ? -1 : indices.get(element.parentId) ?? -1,
      matrix: element.worldMatrix,
      bounds: element.bounds,
      worldBounds: element.worldBounds,
      picture: preparePicture(element, font, tile),
      ports: element.ports.map(({ position }) => position),
      line: connection && item?.kind === 'line' ? {
        from: item.from, to: item.to, color: Skia.Color(item.color), width: item.width,
        sourceIndex: 'elementId' in connection.source ? indices.get(connection.source.elementId) ?? -1 : -1,
        targetIndex: 'elementId' in connection.target ? indices.get(connection.target.elementId) ?? -1 : -1,
      } : null,
      guard: !connection && element.status === 'ready' ? engine.captureTransform(id) : null,
    };
  });
  return { stamp, nodes };
}

export function movedNodes(scene: SdkScene, targetId: string | undefined): readonly boolean[] {
  'worklet';
  if (targetId === undefined) return [];
  const moved: boolean[] = [];
  for (const { id, parentIndex } of scene.nodes) {
    moved.push(id === targetId || (parentIndex >= 0 && moved[parentIndex]));
  }
  return moved;
}

function position(point: Point, moved: boolean | undefined, delta: Point): Point {
  'worklet';
  return moved ? [point[0] + delta[0], point[1] + delta[1]] : point;
}

export function canPreview(scene: SdkScene, moved: readonly boolean[], [x, y]: Point): boolean {
  'worklet';
  const limit = 1_000_000;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return false;
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const node = scene.nodes[index];
    if (moved[index]) {
      if (Math.abs(node.matrix[4] + x) > limit || Math.abs(node.matrix[5] + y) > limit) return false;
      if (node.worldBounds) {
        const [left, top, width, height] = node.worldBounds;
        if (left + x < -limit || top + y < -limit || left + x + width > limit || top + y + height > limit) return false;
      }
      for (const [px, py] of node.ports) {
        if (Math.abs(px + x) > limit || Math.abs(py + y) > limit) return false;
      }
    }
    if (node.line && moved[node.line.sourceIndex] !== moved[node.line.targetIndex]) {
      const from = position(node.line.from, moved[node.line.sourceIndex], [x, y]);
      const to = position(node.line.to, moved[node.line.targetIndex], [x, y]);
      if (Math.abs(to[0] - from[0]) > limit || Math.abs(to[1] - from[1]) > limit) return false;
    }
  }
  return true;
}

export function hitSdkScene({ scene, moved, delta }: SdkRenderFrame, [x, y]: Point): Node | null {
  'worklet';
  for (let index = scene.nodes.length - 1; index >= 0; index -= 1) {
    const node = scene.nodes[index];
    const line = node.line;
    if (line) {
      const from = position(line.from, moved[line.sourceIndex], delta);
      const to = position(line.to, moved[line.targetIndex], delta);
      if (hitLine(from, to, line.width, x, y)) return node;
    } else if (node.bounds && node.worldBounds) {
      const dx = moved[index] ? delta[0] : 0;
      const dy = moved[index] ? delta[1] : 0;
      if (hitAffineRect(node.bounds, node.worldBounds, node.matrix, x - dx, y - dy)) return node;
    }
  }
  return null;
}

export function drawSdkScene(canvas: SkCanvas, { scene, moved, delta }: SdkRenderFrame): void {
  'worklet';
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const node = scene.nodes[index];
    if (node.line) {
      const { from, to, sourceIndex, targetIndex, color, width } = node.line;
      const [ax, ay] = position(from, moved[sourceIndex], delta);
      const [bx, by] = position(to, moved[targetIndex], delta);
      linePaint.setColor(color);
      linePaint.setStrokeWidth(width);
      canvas.drawLine(ax, ay, bx, by, linePaint);
    }
    if (node.picture) {
      const [a, b, c, d, x, y] = node.matrix;
      const [tx, ty] = position([x, y], moved[index], delta);
      canvas.save();
      canvas.concat([a, c, tx, b, d, ty, 0, 0, 1]);
      canvas.drawPicture(node.picture);
      canvas.restore();
    }
    for (const port of node.ports) {
      const [x, y] = position(port, moved[index], delta);
      canvas.drawCircle(x, y, 5, portPaint);
    }
  }
}
