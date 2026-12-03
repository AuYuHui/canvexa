import { isJsonObject, type CanvasPictureCachePolicy, type ElementDefinition, type JsonObject, type Rect } from '@canvexa/core';

type DetailCardProps = JsonObject & { readonly accent: string };
const bounds: Rect = [0, 0, 108, 80];

function card(type: string, cache: CanvasPictureCachePolicy): ElementDefinition<DetailCardProps> {
  return {
    type, version: 1,
    defaults: { accent: '#63e7af' },
    schema: (value): value is DetailCardProps => isJsonObject(value) && typeof value.accent === 'string' && /^#[0-9a-f]{6}$/i.test(value.accent),
    renderPolicy: {
      cache,
      lod: [
        { enterBelowDp: 48, exitAboveDp: 64, prepare: ({ accent }) => [
          { kind: 'rect', rect: bounds, fill: '#b27c23' },
          { kind: 'rect', rect: [8, 8, 92, 8], fill: accent },
        ] },
        { enterBelowDp: 22, exitAboveDp: 32, prepare: ({ accent }) => [
          { kind: 'rect', rect: [4, 4, 100, 72], fill: '#8464c9' },
          { kind: 'rect', rect: [42, 28, 24, 24], fill: accent },
        ] },
      ],
    },
    prepare: ({ accent }) => ({
      bounds,
      draw: [
        { kind: 'rect', rect: bounds, fill: '#28578e' },
        { kind: 'rect', rect: [8, 8, 92, 16], fill: accent },
        { kind: 'rect', rect: [8, 34, 56, 4], fill: '#e6f4ff' },
        { kind: 'rect', rect: [8, 46, 82, 4], fill: '#e6f4ff' },
        { kind: 'rect', rect: [8, 58, 42, 4], fill: '#e6f4ff' },
      ],
      ports: [{ id: 'out', position: [108, 40], direction: 'output' }],
      semantics: { label: 'Detail card', role: 'button', actions: ['select'] },
    }),
  };
}

export const detailCard = card('example.detail-card', 'picture');
export const uncachedDetailCard = card('example.uncached-detail-card', 'none');
