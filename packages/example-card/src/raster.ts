import { isJsonObject, type DrawInstruction, type ElementDefinition, type JsonObject, type Rect } from '@canvexa/core';

type RasterCardProps = JsonObject & { readonly accent: string };
const bounds: Rect = [0, 0, 124, 88];

// Local source-over strokes and fills give the two rendering paths the same compositing inputs.
export const rasterCard: ElementDefinition<RasterCardProps> = {
  type: 'example.raster-card', version: 1, defaults: { accent: '#62d9ad' },
  schema: (value): value is RasterCardProps => isJsonObject(value) && typeof value.accent === 'string' && /^#[0-9a-f]{6}$/i.test(value.accent),
  renderPolicy: { cache: 'raster' },
  prepare: ({ accent }) => {
    const draw: DrawInstruction[] = [{ kind: 'rect', rect: bounds, fill: '#2b486d' }];
    for (let row = 0; row < 9; row += 1) {
      const y = 10 + row * 7;
      draw.push({ kind: 'path', from: [10, y], width: 1.2, color: row % 2 ? '#8299be' : '#5274a1',
        segments: Array.from({ length: 24 }, (_, col) => ({ kind: 'quad', control: [12 + col * 4, y + (col % 2 ? 2 : -2)], to: [14 + col * 4, y] })) });
      for (let col = 0; col < 8; col += 1) {
        draw.push({ kind: 'rect', rect: [10 + col * 14, y + 2, 6, 3], fill: (col + row) % 3 ? '#7094bf' : accent });
      }
    }
    draw.push({ kind: 'rect', rect: [8, 76, 108, 4], fill: accent });
    return { bounds, draw, semantics: { label: 'Signal panel', role: 'button', actions: ['select'] } };
  },
};
