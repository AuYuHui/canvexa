import { prepareEffectRegistration, type EffectPluginKey, type RegisteredEffectPlugin } from './effect-plugin.js';
import type { JsonValue } from './types.js';
import { check, isObject } from './validation.js';

export const CANVAS_SHADER_LIMITS = Object.freeze({ sourceCharacters: 4096, uniformFloats: 32, uniformMagnitude: 10_000 });

export interface ShaderUniform {
  readonly name: string;
  readonly size: 1 | 2 | 3 | 4;
}

export interface CanvasShaderProgram {
  readonly domain: 'skia';
  readonly inputAbi: 'shape-local-float.v1';
  readonly outputAbi: 'premul-rgba.v1';
  readonly cost: 'local-fill';
  readonly resources: readonly [];
  readonly source: string;
  readonly uniforms: readonly ShaderUniform[];
}

export interface ShaderEffectDefinition<P extends JsonValue> {
  readonly key: EffectPluginKey;
  readonly version: number;
  readonly source: string;
  readonly uniforms: readonly ShaderUniform[];
  readonly schema: (value: JsonValue) => value is P;
  readonly prepare: (options: P) => readonly number[];
}

export interface ShaderInstallReceipt {
  readonly backend: 'skia.v3';
  readonly source: string;
  readonly uniformFloats: number;
  readonly uniforms: readonly (ShaderUniform & { readonly slot: number })[];
}

export type CanvasShaderInstaller = (program: CanvasShaderProgram) => ShaderInstallReceipt;

export interface PreparedShapeShader {
  readonly program: CanvasShaderProgram;
  readonly uniforms: readonly number[];
}

export function prepareShaderEffect<P extends JsonValue>(definition: ShaderEffectDefinition<P>, install: CanvasShaderInstaller): RegisteredEffectPlugin {
  const { source, uniforms } = definition;
  check(typeof source === 'string' && source.length > 0 && source.length <= CANVAS_SHADER_LIMITS.sourceCharacters,
    'INVALID_SHADER_PROGRAM', 'Expected bounded SkSL source');
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ');
  check(!/\b(?:shader|colorFilter|blender|for|while|do)\b|#/.test(code), 'INVALID_SHADER_PROGRAM',
    'Local shader fills support resource-free programs without loops or preprocessor directives');

  check(Array.isArray(uniforms) && uniforms.length <= CANVAS_SHADER_LIMITS.uniformFloats,
    'INVALID_SHADER_PROGRAM', 'Expected a bounded float uniform layout');
  const names = new Set<string>();
  let floats = 0;
  const layout = Object.freeze(Array.from(uniforms, (uniform: unknown): ShaderUniform => {
    check(isObject(uniform) && typeof uniform.name === 'string' && /^[a-zA-Z_]\w{0,47}$/.test(uniform.name)
      && !names.has(uniform.name) && (uniform.size === 1 || uniform.size === 2 || uniform.size === 3 || uniform.size === 4),
    'INVALID_SHADER_PROGRAM', 'Expected unique named float vectors');
    names.add(uniform.name);
    floats += uniform.size;
    return Object.freeze({ name: uniform.name, size: uniform.size });
  }));
  check(floats <= CANVAS_SHADER_LIMITS.uniformFloats, 'INVALID_SHADER_PROGRAM', 'Shader exceeds its uniform budget');
  const program: CanvasShaderProgram = Object.freeze({ domain: 'skia', inputAbi: 'shape-local-float.v1', outputAbi: 'premul-rgba.v1',
    cost: 'local-fill', resources: Object.freeze([] as const), source, uniforms: layout });
  const plugin = prepareEffectRegistration(definition, (value: unknown) => {
    check(Array.isArray(value) && value.length === floats, 'INVALID_SHADER_UNIFORMS', 'Shader data must match the installed uniform layout');
    const values: unknown[] = Array.from(value);
    check(values.every((entry): entry is number => typeof entry === 'number' && Math.abs(entry) <= CANVAS_SHADER_LIMITS.uniformMagnitude),
      'INVALID_SHADER_UNIFORMS', 'Shader uniforms must be finite and within range');
    return Object.freeze({ shader: Object.freeze({ program, uniforms: Object.freeze(values) }) });
  });
  check(typeof install === 'function', 'INVALID_SHADER_INSTALL', 'Expected a Skia shader installer');
  const receipt = install(program);
  check(receipt?.backend === 'skia.v3' && receipt.source === source && receipt.uniformFloats === floats
    && Array.isArray(receipt.uniforms) && receipt.uniforms.length === layout.length, 'INVALID_SHADER_INSTALL', 'Renderer acknowledged a different shader');
  let expectedSlot = 0;
  for (const [index, { name, size }] of layout.entries()) {
    const installed = receipt.uniforms[index];
    check(installed?.name === name && installed.size === size && installed.slot === expectedSlot,
      'INVALID_SHADER_INSTALL', 'Installed shader uniforms differ from the declared layout');
    expectedSlot += size;
  }
  return plugin;
}
