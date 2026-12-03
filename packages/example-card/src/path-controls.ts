import { isJsonObject, shapeBounds, type ElementDefinition, type JsonObject, type JsonValue, type Point, type ShapeDraw } from '@canvexa/core';

type RibbonProps = JsonObject & { readonly crest: Point; readonly tail: Point };

function isPoint(value: JsonValue | undefined): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every((coordinate) => typeof coordinate === 'number');
}

export const ribbon: ElementDefinition<RibbonProps> = {
  type: 'example.ribbon', version: 1,
  defaults: { crest: [109, 40], tail: [220, 160] },
  schema: (props): props is RibbonProps => isJsonObject(props) && isPoint(props.crest) && isPoint(props.tail),
  pathControls: [
    { id: 'crest', property: 'crest', address: { contour: 0, segment: 0, part: 'control' }, axis: 'y', bounds: [80, -60, 60, 145], step: 10 },
    { id: 'tail', property: 'tail', address: { contour: 0, segment: 1, part: 'to' }, axis: 'x', bounds: [165, 120, 105, 80], step: 5 },
  ],
  prepare: ({ crest, tail }) => {
    const shape: ShapeDraw = { kind: 'shape', contours: [{ from: [0, 90], closed: true, segments: [
      { kind: 'quad', control: crest, to: [220, 90] },
      { kind: 'line', to: tail },
      { kind: 'line', to: [0, 160] },
    ] }], fillRule: 'nonzero', fill: '#57bcb7', stroke: { color: '#d4f6ee', width: 4, dash: [13, 8] } };
    return { bounds: shapeBounds(shape), draw: [shape], semantics: { label: 'Ribbon' } };
  },
};
