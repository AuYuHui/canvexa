import { expect, test, vi } from 'vitest';
import { CanvasEngine, CanvasExporter, getEditableCanvasPath, hitTest, solvePathControl } from '../dist/index.js';
import { exportCanvasSvg } from '../dist/svg.js';

const key = 'test.shader';
const source = 'uniform float3 value;\n' + 'half4 main(float2 p) { return half4(half3(value), 1.0); }';
const program = {
  key, version: 1, source, uniforms: [{ name: 'value', size: 3 }],
  schema: (options) => Array.isArray(options), prepare: (options) => options,
};
const reference = { key, version: 1, options: [0.8, 0.4, 0.5] };
const installer = (program) => ({ backend: 'skia.v3', source: program.source, uniformFloats: 3, uniforms: [{ name: 'value', size: 3, slot: 0 }] });

function seed() {
  const engine = new CanvasEngine('shader');
  engine.transaction('Seed shader path', (tx) => tx.create({ id: 'path', type: 'path', effect: reference,
    props: { fill: '#385479', effects: { blur: 2 }, contours: [{ from: [1, 2], closed: true, segments: [
      { kind: 'line', to: [43, 2] }, { kind: 'line', to: [43, 36] }, { kind: 'line', to: [1, 36] },
    ] }] } }));
  return engine;
}

test('requires Skia acknowledgement and excludes resource and nonlocal programs before installation', () => {
  const engine = seed();
  const state = engine.scene;
  const validate = vi.fn(installer);
  expect(() => engine.registerShaderEffect({ ...program, source: 'uniform shader u;\n' + source }, validate)).toThrow(/resource-free/i);
  expect(() => engine.registerShaderEffect({ ...program, source: source + '\nvoid f() { for (;;) {} }' }, validate)).toThrow(/without loops/i);
  expect(validate).not.toHaveBeenCalled();
  expect(() => engine.registerShaderEffect(program, (resolved) => ({ ...installer(resolved), source: 'changed' })))
    .toThrow(expect.objectContaining({ code: 'INVALID_SHADER_INSTALL' }));
  expect(() => engine.registerShaderEffect(program, (resolved) => ({ ...installer(resolved), uniforms: [{ name: 'value', size: 3, slot: 1 }] })))
    .toThrow(expect.objectContaining({ code: 'INVALID_SHADER_INSTALL' }));
  expect(engine.scene).toBe(state);
  engine.registerShaderEffect(program, validate);
  expect(validate).toHaveBeenCalledOnce();
  expect(validate.mock.calls[0][0]).toMatchObject({ domain: 'skia', inputAbi: 'shape-local-float.v1', outputAbi: 'premul-rgba.v1', resources: [] });
});

test('uses immutable uniforms without changing fallback paint, hit geometry or a frozen export', async () => {
  const engine = seed();
  const original = engine.scene.elements.path;
  const saved = engine.save();
  engine.registerShaderEffect(program, installer);
  const painted = engine.scene.elements.path;
  expect(painted.bounds).toEqual(original.bounds);
  expect(painted.draw[0].effects).toEqual({ blur: 2 });
  expect(painted.draw[0].shaderFill.uniforms).toEqual(reference.options);
  expect(Object.isFrozen(painted.draw[0].shaderFill.uniforms)).toBe(true);
  expect(hitTest(engine.scene, [20, 20])).toBe('path');
  expect(hitTest(engine.scene, [-3, 20])).toBeNull();
  expect(engine.save()).toBe(saved);
  expect(saved).not.toContain('uniform float3');
  expect(() => exportCanvasSvg(engine, { elementIds: ['path'] })).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_SVG_EXPORT' }));
  const exporter = new CanvasExporter({ id: 'shader-snapshot', fonts: [],
    render: async (snapshot) => ({ bytes: Uint8Array.of(Math.round(snapshot.scene.elements.path.draw[0].shaderFill.uniforms[0] * 100)) }) });
  const held = exporter.capture(engine, { format: 'png', target: { elementIds: ['path'] } });
  engine.transaction('Change shader color', (tx) => tx.setEffect('path', { ...reference, options: [0.1, 0.65, 0.2] }));
  expect(engine.scene.elements.path.draw[0].shaderFill.uniforms).toEqual([0.1, 0.65, 0.2]);
  engine.unregisterEffectPlugin(key);
  expect(engine.scene.elements.path.draw[0]).toEqual(original.draw[0]);
  await expect(exporter.start(held).result).resolves.toMatchObject({ bytes: Uint8Array.of(80) });
});

test('rejects invalid author bindings and preserves the same prepared shader through path preview and commit', () => {
  const engine = seed();
  const prepare = vi.fn((options) => options);
  engine.registerShaderEffect({ ...program, prepare }, installer);
  expect(() => engine.transaction('Invalid layout', (tx) => tx.setEffect('path', { ...reference, options: [0.8, 0.3] })))
    .toThrow(expect.objectContaining({ code: 'INVALID_SHADER_UNIFORMS' }));
  expect(() => engine.transaction('Inject shader source', (tx) => tx.setEffect('path', { ...reference, source })))
    .toThrow(expect.objectContaining({ code: 'INVALID_EFFECT_PLUGIN' }));
  const before = getEditableCanvasPath(engine, 'path');
  const { worldMatrix, elementGeneration } = engine.scene.elements.path;
  const address = { contour: 0, segment: 0, part: 'to' };
  const world = [54, 2];
  const preview = solvePathControl(before, worldMatrix, address, world);
  const calls = prepare.mock.calls.length;
  expect(preview.shape.shaderFill).toBe(before.shaderFill);
  expect(engine.commitPathControl({ id: 'path', base: engine.scene.stamp, elementGeneration, address, world })).not.toBeNull();
  expect(prepare).toHaveBeenCalledTimes(calls);
  expect(engine.scene.elements.path.draw[0].shaderFill).toBe(before.shaderFill);
  expect(engine.scene.elements.path.bounds).toEqual(preview.bounds);
});
