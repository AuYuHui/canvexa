import {
  ClipOp,
  PaintStyle,
  Skia,
  type SkFont,
  type SkImage,
  type SkPicture,
} from 'react-native-skia';

import { BASIC_FIXTURE, BASIC_WORLD_COLOR, basicCells } from './basic';

export type Fixture = 'basic' | 'mixed' | 'text' | 'vector-2000' | 'vector-5000';

export const WORLD_WIDTH = 640;
export const WORLD_HEIGHT = 560;
export const EDITOR = { x: 172, y: 12, width: 296, height: 52 };
export const CONNECTOR_STEPS = 32;
export const INK_COLOR = '#effd85';
export const INK_WIDTH = 3.5;
export const BACKGROUND = '#101722';

export interface Scene {
  content: SkPicture;
  connectors: readonly SkPicture[];
  inkEnabled: boolean;
}

function createRandom() {
  let seed = 20261202;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

export function prepareScene(
  fixture: Fixture,
  latin: SkFont,
  chinese: SkFont,
  tile: SkImage,
): Scene {
  const recorder = Skia.PictureRecorder();
  const bounds = Skia.XYWHRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  const paint = Skia.Paint();
  try {
    const canvas = recorder.beginRecording(bounds);
    paint.setAntiAlias(true);
    const random = createRandom();
    const colors = ['#6794db', '#8bb991', '#d1a366'];

    paint.setColor(Skia.Color(BASIC_WORLD_COLOR));
    canvas.drawRect(bounds, paint);
    if (fixture === 'basic') {
      paint.setColor(Skia.Color('#91e0bf'));
      paint.setStrokeWidth(2);
      for (const [from, to] of BASIC_FIXTURE.connections) {
        const start = basicCells[from];
        const end = basicCells[to];
        canvas.drawLine(start.x, start.y, end.x, end.y, paint);
      }

      const source = Skia.XYWHRect(0, 0, tile.width(), tile.height());
      for (const [index, { kind, x, y }] of basicCells.entries()) {
        if (kind === 'rect') {
          paint.setColor(Skia.Color(colors[index % colors.length]));
          canvas.drawRect(Skia.XYWHRect(x - 16, y - 10, 32, 20), paint);
        } else if (kind === 'text') {
          paint.setColor(Skia.Color('#e1ebf9'));
          if (index % 2 === 0) canvas.drawText('中英混排', x - 20, y + 3, paint, chinese);
          else canvas.drawText('Node ' + (index + 1), x - 20, y + 3, paint, latin);
        } else {
          paint.setColor(Skia.Color('#ffffff'));
          canvas.drawImageRect(tile, source, Skia.XYWHRect(x - 12, y - 9, 24, 18), paint);
        }
      }
      const content = recorder.finishRecordingAsPicture();
      return { content, connectors: [], inkEnabled: false };
    }

    const shapeCount = fixture === 'vector-2000' ? 2000 : fixture === 'vector-5000' ? 5000 : 0;
    if (shapeCount) {
      for (let index = 0; index < shapeCount; index += 1) {
        const x = 10 + random() * (WORLD_WIDTH - 20);
        const y = 10 + random() * (WORLD_HEIGHT - 20);
        const radius = 1 + 5 * random();
        paint.setColor(Skia.Color(colors[index % colors.length]));
        if (index % 3 === 0) {
          canvas.drawCircle(x, y, radius, paint);
        } else {
          const rect = Skia.XYWHRect(x, y, 2 * radius, radius * 1.5);
          canvas.drawRRect(Skia.RRectXY(rect, 1.5, 1.5), paint);
        }
      }
      const content = recorder.finishRecordingAsPicture();
      return { content, connectors: [], inkEnabled: true };
    }

    const rows = fixture === 'mixed' ? 10 : 16;
    const rowHeight = 448 / rows;
    const cellWidth = 60;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const x = 22 + col * cellWidth;
        const y = 83 + row * rowHeight;
        const color = colors[Math.floor(random() * colors.length)];
        const card = Skia.XYWHRect(x, y, cellWidth - 5, rowHeight - 4);
        canvas.save();
        canvas.clipRect(card, ClipOp.Intersect, true);
        paint.setColor(Skia.Color('#1a2533'));
        canvas.drawRRect(Skia.RRectXY(card, 5, 5), paint);
        paint.setColor(Skia.Color(color));
        canvas.drawCircle(x + 8, y + 8, 3, paint);
        paint.setColor(Skia.Color('#e1ebf9'));
        canvas.drawText(`Node ${row * 10 + col + 1}`, x + 14, y + 12, paint, latin);
        canvas.drawText('中英混排', x + 5, y + 24, paint, chinese);
        if (fixture === 'mixed') {
          paint.setColor(Skia.Color('#ffffff'));
          canvas.drawImageRect(
            tile,
            Skia.XYWHRect(0, 0, tile.width(), tile.height()),
            Skia.XYWHRect(x + 4, y + 29, 20, 12),
            paint,
          );
        }
        canvas.restore();
      }
    }

    paint.setColor(Skia.Color('#dce8f6'));
    canvas.drawRRect(
      Skia.RRectXY(Skia.XYWHRect(EDITOR.x, EDITOR.y, EDITOR.width, EDITOR.height), 6, 6),
      paint,
    );
    paint.setColor(Skia.Color('#253447'));
    canvas.drawText('Native TextInput', EDITOR.x + 14, EDITOR.y + 29, paint, latin);
    const content = recorder.finishRecordingAsPicture();

    const connectors = Array.from({ length: CONNECTOR_STEPS }, (_, step) => {
      const targetX = 555 + 38 * Math.sin((step * Math.PI * 2) / CONNECTOR_STEPS);
      const current = recorder.beginRecording(bounds);
      const path = Skia.Path.MakeFromSVGString(`M 38 190 C 220 100 415 381 ${targetX} 287`);
      if (path) {
        try {
          paint.setColor(Skia.Color('#91e0bf'));
          paint.setStyle(PaintStyle.Stroke);
          paint.setStrokeWidth(3);
          current.drawPath(path, paint);
          paint.setStyle(PaintStyle.Fill);
          current.drawCircle(targetX, 287, 5, paint);
        } finally {
          path.dispose();
        }
      }
      return recorder.finishRecordingAsPicture();
    });
    return { content, connectors, inkEnabled: false };
  } finally {
    paint.dispose();
    recorder.dispose();
  }
}

export function disposeScene(scene: Scene | null | undefined): void {
  if (!scene) return;
  try {
    scene.content.dispose();
  } catch {
    // Ignore double dispose.
  }
  for (const connector of scene.connectors) {
    try {
      connector.dispose();
    } catch {
      // Ignore double dispose.
    }
  }
}
