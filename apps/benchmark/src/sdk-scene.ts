import {
  connectorBounds, connectorDecorations, connectorPath, hitAffineRect, hitConnector, sameEndpoint,
  type CanvasEngine, type ConnectorAnchor, type ConnectorDecorations, type ConnectorRoute, type ConnectorStyle,
  type DrawInstruction, type Endpoint, type Matrix2D, type Point, type Rect,
  type SceneStamp, type StrokePath, type TransformGuard,
} from '@canvexa/core';
import {
  ClipOp, PaintStyle, Skia, StrokeCap, StrokeJoin, type SkCanvas, type SkColor, type SkImage, type SkPaint, type SkPath, type SkPicture,
} from 'react-native-skia';
import type { ReconnectPort, ReconnectPreview } from './sdk-reconnect';

interface Connection {
  readonly route: ConnectorRoute;
  readonly anchors: readonly [ConnectorAnchor, ConnectorAnchor];
  readonly source: Endpoint;
  readonly target: Endpoint;
  readonly path: StrokePath;
  readonly decorations: ConnectorDecorations;
  readonly preparedPath: SkPath | null;
  readonly label?: string;
  readonly labelPicture: SkPicture | null;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  readonly color: SkColor;
  readonly style: ConnectorStyle;
}

interface Node {
  readonly id: string;
  readonly elementGeneration: number;
  readonly parentIndex: number;
  readonly matrix: Matrix2D;
  readonly bounds: Rect | null;
  readonly worldBounds: Rect | null;
  readonly picture: SkPicture | null;
  readonly ports: readonly Point[];
  readonly connection: Connection | null;
  readonly connectionIndices: readonly number[];
  readonly guard: TransformGuard | null;
  readonly textEditable: boolean;
}

export interface SdkScene {
  readonly stamp: SceneStamp;
  readonly nodes: readonly Node[];
  readonly reconnectPorts: readonly ReconnectPort[];
}

export interface SdkRenderFrame {
  readonly scene: SdkScene;
  readonly moved: readonly boolean[];
  readonly delta: Point;
  readonly dragActive: boolean;
  readonly selectedConnection: string | null;
  readonly reconnect: ReconnectPreview | null;
  readonly zoom: number;
  readonly revision: number;
  readonly topology?: {
    readonly movedNodes: number;
    readonly affectedRoutes: number;
    readonly dependencyMs: number;
    readonly inputAt: number | null;
    readonly validationMs: number;
  };
}

export interface SdkDrawCounts {
  readonly rebuiltRoutes: number;
  readonly reusedRoutes: number;
}

export interface MovedNodes {
  readonly mask: readonly boolean[];
  readonly indices: readonly number[];
  readonly connections: readonly number[];
}

export const noMovedNodes: MovedNodes = { mask: [], indices: [], connections: [] };

const portPaint = Skia.Paint();
portPaint.setAntiAlias(true);
portPaint.setColor(Skia.Color('#ffd166'));
const linePaint = Skia.Paint();
const selectedLineColor = Skia.Color('#8db7ff');
const validReconnectColor = Skia.Color('#59dfa2');
const invalidReconnectColor = Skia.Color('#ff856e');
const handlePaint = Skia.Paint();
handlePaint.setAntiAlias(true);
handlePaint.setStyle(PaintStyle.Stroke);
linePaint.setAntiAlias(true);
linePaint.setStyle(PaintStyle.Stroke);
linePaint.setStrokeCap(StrokeCap.Round);
linePaint.setStrokeJoin(StrokeJoin.Round);

function prepareStroke(stroke: StrokePath): SkPath {
  'worklet';
  const builder = Skia.PathBuilder.Make();
  try {
    builder.moveTo(...stroke.from);
    for (const segment of stroke.segments) {
      switch (segment.kind) {
        case 'line':
          builder.lineTo(...segment.to);
          break;
        case 'quad':
          builder.quadTo(...segment.control, ...segment.to);
          break;
        case 'cubic':
          builder.cubicTo(...segment.control1, ...segment.control2, ...segment.to);
          break;
      }
    }
    return builder.detach();
  } finally {
    builder.dispose();
  }
}

function drawStroke(canvas: SkCanvas, stroke: StrokePath, paint: SkPaint) {
  'worklet';
  const path = prepareStroke(stroke);
  try {
    canvas.drawPath(path, paint);
  } finally {
    path.dispose();
  }
}

function preparePicture(draw: readonly DrawInstruction[], bounds: Rect | null, tile: SkImage, origin?: Point): SkPicture | null {
  if (!draw.length) return null;
  const recorder = Skia.PictureRecorder();
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(-1_000_000, -1_000_000, 2_000_000, 2_000_000));
    if (origin && bounds) {
      canvas.translate(-origin[0], -origin[1]);
      canvas.clipRect(Skia.XYWHRect(...bounds), ClipOp.Intersect, true);
    }
    for (const item of draw) {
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
        case 'path':
          paint.setStyle(PaintStyle.Stroke);
          paint.setColor(Skia.Color(item.color));
          paint.setStrokeWidth(item.width);
          drawStroke(canvas, item, paint);
          paint.setStyle(PaintStyle.Fill);
          break;
        case 'text': {
          const builder = Skia.ParagraphBuilder.Make({ maxLines: 1, ellipsis: '…' });
          try {
            builder.pushStyle({ color: Skia.Color(item.color), fontSize: item.size }).addText(item.text);
            const paragraph = builder.build();
            try {
              paragraph.layout(item.maxWidth ?? Math.max(1, (bounds?.[2] ?? 1) - 2 * item.at[0]));
              paragraph.paint(canvas, item.at[0], item.at[1] - (paragraph.getLineMetrics()[0]?.baseline ?? 0));
            } finally {
              paragraph.dispose();
            }
          } finally {
            builder.reset();
          }
          break;
        }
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

export function prepareSdkScene(engine: CanvasEngine, tile: SkImage): SdkScene {
  const { order, elements, stamp } = engine.scene;
  const indices = new Map(order.map((id, index) => [id, index]));
  const nodes = order.map((id): Node => {
    const element = elements[id];
    const item = element.draw[0];
    const connection = element.connection;
    const labelBounds = connection?.decorations?.labelBounds;
    return {
      id,
      elementGeneration: element.elementGeneration,
      parentIndex: element.parentId === null ? -1 : indices.get(element.parentId) ?? -1,
      matrix: element.worldMatrix,
      bounds: element.bounds,
      worldBounds: element.worldBounds,
      picture: connection ? null : preparePicture(element.draw, element.bounds, tile),
      ports: element.ports.map(({ position }) => position),
      connectionIndices: engine.getConnections(id).map((connectionId) => indices.get(connectionId))
        .filter((index) => index !== undefined),
      connection: connection?.anchors && connection.decorations && (item?.kind === 'line' || item?.kind === 'path') ? {
        route: connection.route, anchors: connection.anchors, style: connection.style,
        source: connection.source, target: connection.target,
        color: Skia.Color(item.color), decorations: connection.decorations, label: connection.label,
        path: item.kind === 'path' ? item : { from: item.from, segments: [{ kind: 'line', to: item.to }] },
        preparedPath: item.kind === 'path' ? prepareStroke(item) : null,
        labelPicture: labelBounds ? preparePicture(element.draw.slice(-2), labelBounds, tile, [labelBounds[0], labelBounds[1]]) : null,
        sourceIndex: 'elementId' in connection.source ? indices.get(connection.source.elementId) ?? -1 : -1,
        targetIndex: 'elementId' in connection.target ? indices.get(connection.target.elementId) ?? -1 : -1,
      } : null,
      guard: !connection && element.status === 'ready' ? engine.captureTransform(id) : null,
      textEditable: element.textEditable,
    };
  });
  const reconnectPorts = order.flatMap((id) => {
    const element = elements[id];
    if (element.status !== 'ready') return [];
    return element.ports.map((port): ReconnectPort => {
      const endpoint = { elementId: id, portId: port.id };
      let occupied = 0;
      for (const connectionId of engine.getConnections(id, port.id)) {
        const connection = elements[connectionId].connection;
        if (connection && sameEndpoint(connection.source, endpoint)) occupied += 1;
        if (connection && sameEndpoint(connection.target, endpoint)) occupied += 1;
      }
      return { endpoint, anchor: port, direction: port.direction, maxConnections: port.maxConnections, occupied };
    });
  }).sort((a, b) => a.anchor.position[0] - b.anchor.position[0]);
  return { stamp, nodes, reconnectPorts };
}

export function movedNodes(scene: SdkScene, targetId: string | undefined): MovedNodes {
  'worklet';
  if (targetId === undefined) return noMovedNodes;
  const mask: boolean[] = [];
  const indices: number[] = [];
  const connections = new Set<number>();
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const { id, parentIndex, connectionIndices } = scene.nodes[index];
    const moved = id === targetId || (parentIndex >= 0 && mask[parentIndex]);
    mask.push(moved);
    if (!moved) continue;
    indices.push(index);
    for (const connectionIndex of connectionIndices) connections.add(connectionIndex);
  }
  return { mask, indices, connections: [...connections] };
}

function position(point: Point, moved: boolean | undefined, delta: Point): Point {
  'worklet';
  return moved ? [point[0] + delta[0], point[1] + delta[1]] : point;
}

function effectiveConnectorPath(
  connection: Connection, moved: readonly boolean[], delta: Point, reconnect?: ReconnectPreview | null,
): StrokePath {
  'worklet';
  const sourceMoved = moved[connection.sourceIndex];
  const targetMoved = moved[connection.targetIndex];
  const [source, target] = connection.anchors;
  if (reconnect) {
    return connectorPath(connection.route, reconnect.side === 'source' ? reconnect.anchor : source,
      reconnect.side === 'target' ? reconnect.anchor : target, connection.style.cornerRadius);
  }
  if ((!sourceMoved && !targetMoved) || (delta[0] === 0 && delta[1] === 0)) return connection.path;
  return connectorPath(connection.route, { ...source, position: position(source.position, sourceMoved, delta) },
    { ...target, position: position(target.position, targetMoved, delta) }, connection.style.cornerRadius);
}

function effectiveDecorations(connection: Connection, path: StrokePath): ConnectorDecorations {
  'worklet';
  return path === connection.path ? connection.decorations : connectorDecorations(path, connection.style, connection.label);
}

export function canPreview(scene: SdkScene, moved: MovedNodes, [x, y]: Point): boolean {
  'worklet';
  const limit = 1_000_000;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return false;
  for (const index of moved.indices) {
    const node = scene.nodes[index];
    if (Math.abs(node.matrix[4] + x) > limit || Math.abs(node.matrix[5] + y) > limit) return false;
    if (node.worldBounds) {
      const [left, top, width, height] = node.worldBounds;
      if (left + x < -limit || top + y < -limit || left + x + width > limit || top + y + height > limit) return false;
    }
    for (const [px, py] of node.ports) {
      if (Math.abs(px + x) > limit || Math.abs(py + y) > limit) return false;
    }
  }
  for (const index of moved.connections) {
    const connection = scene.nodes[index].connection;
    if (!connection) continue;
    const path = effectiveConnectorPath(connection, moved.mask, [x, y]);
    const [left, top, width, height] = connectorBounds(path, effectiveDecorations(connection, path));
    if (left < -limit || top < -limit || left + width > limit || top + height > limit
      || width > limit || height > limit) return false;
  }
  return true;
}

export function hitSdkScene({ scene, moved, delta }: SdkRenderFrame, [x, y]: Point): Node | null {
  'worklet';
  for (let index = scene.nodes.length - 1; index >= 0; index -= 1) {
    const node = scene.nodes[index];
    const connection = node.connection;
    if (connection) {
      const path = effectiveConnectorPath(connection, moved, delta);
      if (hitConnector(path, effectiveDecorations(connection, path), connection.style.width, x, y)) return node;
    } else if (node.bounds && node.worldBounds) {
      const dx = moved[index] ? delta[0] : 0;
      const dy = moved[index] ? delta[1] : 0;
      if (hitAffineRect(node.bounds, node.worldBounds, node.matrix, x - dx, y - dy)) return node;
    }
  }
  return null;
}

export function drawSdkScene(
  canvas: SkCanvas, { scene, moved, delta, selectedConnection, reconnect, zoom }: SdkRenderFrame, countRoutes: boolean,
): SdkDrawCounts | null {
  'worklet';
  let handles: readonly [Point, Point] | null = null;
  let rebuiltRoutes = 0;
  let reusedRoutes = 0;
  for (let index = 0; index < scene.nodes.length; index += 1) {
    const node = scene.nodes[index];
    if (node.connection) {
      const { route, color, style, labelPicture } = node.connection;
      const selected = selectedConnection === node.id;
      const movingEnd = reconnect?.connectorId === node.id ? reconnect : null;
      const stroke = effectiveConnectorPath(node.connection, moved, delta, movingEnd);
      if (countRoutes) {
        if (stroke === node.connection.path) reusedRoutes += 1;
        else rebuiltRoutes += 1;
      }
      const { arrows, labelBounds } = effectiveDecorations(node.connection, stroke);
      linePaint.setColor(movingEnd?.candidate ? (movingEnd.valid ? validReconnectColor : invalidReconnectColor)
        : (selected ? selectedLineColor : color));
      if (selected) handles = [stroke.from, stroke.segments[stroke.segments.length - 1].to];
      linePaint.setStrokeWidth(style.width);
      if (route === 'straight') canvas.drawLine(...stroke.from, ...stroke.segments[0].to, linePaint);
      else if (stroke === node.connection.path && node.connection.preparedPath) canvas.drawPath(node.connection.preparedPath, linePaint);
      else drawStroke(canvas, stroke, linePaint);
      for (const [left, tip, right] of arrows) {
        canvas.drawLine(...left, ...tip, linePaint);
        canvas.drawLine(...tip, ...right, linePaint);
      }
      if (labelPicture && labelBounds) {
        canvas.save();
        canvas.translate(labelBounds[0], labelBounds[1]);
        canvas.drawPicture(labelPicture);
        canvas.restore();
        if (selected) canvas.drawRect(Skia.XYWHRect(...labelBounds), linePaint);
      }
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
  if (handles) {
    handlePaint.setColor(reconnect?.candidate ? (reconnect.valid ? validReconnectColor : invalidReconnectColor) : selectedLineColor);
    handlePaint.setStrokeWidth(2 / zoom);
    for (const [x, y] of handles) canvas.drawCircle(x, y, 8 / zoom, handlePaint);
  }
  return countRoutes ? { rebuiltRoutes, reusedRoutes } : null;
}
