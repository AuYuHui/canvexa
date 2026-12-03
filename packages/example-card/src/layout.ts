import { isJsonObject, type JsonObject, type LayoutPluginDefinition, type Point } from '@canvexa/core';

type MasonryOptions = JsonObject & { readonly padding: number; readonly gap: number };

function spacing(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 64;
}

export const masonryLayout: LayoutPluginDefinition<MasonryOptions> = {
  key: 'example.masonry', version: 1,
  schema: (value): value is MasonryOptions => isJsonObject(value) && spacing(value.padding) && spacing(value.gap),
  layout: ({ options: { padding, gap }, baseSize: [width], items }) => {
    const laneWidth = (width - padding * 2 - gap) / 2;
    const twoLanes = items.every(({ bounds }) => bounds[2] <= laneWidth);
    const heights = [padding, padding];
    const positions = items.map(({ bounds }): Point => {
      const lane = twoLanes && heights[1] < heights[0] ? 1 : 0;
      const y = heights[lane];
      heights[lane] += bounds[3] + gap;
      return [padding + lane * (laneWidth + gap), y];
    });
    return { positions, size: [width, Math.max(...heights) + padding - (items.length ? gap : 0)] };
  },
};
