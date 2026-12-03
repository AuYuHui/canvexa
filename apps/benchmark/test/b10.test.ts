import { hitTest } from '@canvexa/core';
import { stripeShader } from '@canvexa/example-card/shader';
import { expect, test } from 'vitest';
import { BASIC_FIXTURE, basicCells } from '../src/fixtures/basic';
import { applyB10FirstEffect, B10_CJK_FONT, B10_INPUT_TARGET, B10_LATIN_FONT, createB10Engine } from '../src/fixtures/b10';

test('B10 preserves B01 geometry and assets while exposing the SDK hit and port paths', () => {
  const engine = createB10Engine();
  const { elements, order } = engine.scene;
  expect(order).toHaveLength(104);
  expect(engine.document.assets.tile.uri).toBe('asset:fixture-tile');
  expect(hitTest(engine.scene, [BASIC_FIXTURE.x, BASIC_FIXTURE.y])).toBe(B10_INPUT_TARGET);

  for (const [index, { x, y, kind }] of basicCells.entries()) {
    const element = elements['cell-' + index];
    expect(element.worldMatrix).toEqual([1, 0, 0, 1, x, y]);
    expect(element.ports).toContainEqual({ id: 'center', position: [x, y], direction: 'both' });
    expect(element.draw).toHaveLength(1);
    const draw = element.draw[0];
    expect(draw.kind).toBe(kind);
    if (draw.kind === 'text') {
      expect(draw.paragraph?.fontFamilies).toEqual([index % 2 === 0 ? B10_CJK_FONT : B10_LATIN_FONT]);
    } else if (draw.kind === 'image') {
      expect(draw).toMatchObject({ assetId: 'tile', rect: [-12, -9, 24, 18], fit: 'stretch' });
    }
  }

  for (const [from, to] of BASIC_FIXTURE.connections) {
    const edge = 'edge-' + from;
    expect(engine.getConnections('cell-' + from, 'center')).toEqual([edge]);
    expect(engine.getConnections('cell-' + to, 'center')).toEqual([edge]);
    expect(elements[edge].connection).toMatchObject({
      route: 'straight', anchors: [{ position: [basicCells[from].x, basicCells[from].y] },
        { position: [basicCells[to].x, basicCells[to].y] }],
    });
  }
});

test('the first B10 stripe shader changes one cell and preserves its hit and bound route through undo', () => {
  const engine = createB10Engine();
  const before = engine.scene.elements[B10_INPUT_TARGET];
  const edge = engine.scene.elements['edge-0'].connection;
  engine.registerShaderEffect(stripeShader, ({ source, uniforms }) => {
    let floats = 0;
    const installedUniforms = uniforms.map((uniform) => {
      const slot = floats;
      floats += uniform.size;
      return { ...uniform, slot };
    });
    return { backend: 'skia.v3', source, uniforms: installedUniforms, uniformFloats: floats };
  });
  expect(engine.scene.elements[B10_INPUT_TARGET].draw[0].kind).toBe('rect');
  applyB10FirstEffect(engine);
  const striped = engine.scene.elements[B10_INPUT_TARGET];
  expect(striped.draw[0]).toMatchObject({ kind: 'shape', shaderFill: { program: { source: stripeShader.source },
    uniforms: [239 / 255, 105 / 255, 79 / 255, 245 / 255, 187 / 255, 71 / 255, 8] } });
  expect(striped.worldBounds).toEqual(before.worldBounds);
  expect(striped.elementGeneration).toBe(before.elementGeneration);
  expect(striped.ports).toEqual(before.ports);
  expect(engine.scene.elements['edge-0'].connection).toEqual(edge);
  expect(hitTest(engine.scene, [BASIC_FIXTURE.x, BASIC_FIXTURE.y])).toBe(B10_INPUT_TARGET);
  engine.undo();
  expect(engine.scene.elements[B10_INPUT_TARGET].draw).toEqual(before.draw);
});
