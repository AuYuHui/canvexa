import { CanvasError, type CanvasEngine, type CanvasShaderProgram, type JsonValue, type PreparedShapeShader,
  type ShaderEffectDefinition, type ShaderInstallReceipt } from '@canvexa/core';
import { Skia, type SkRuntimeEffect, type SkShader } from 'react-native-skia';

const maximumPrograms = 16;
const cache = new Map<string, { readonly program: SkRuntimeEffect; readonly receipt: ShaderInstallReceipt }>();

function compileShader(definition: CanvasShaderProgram) {
  const { source, uniforms } = definition;
  const key = JSON.stringify([source, uniforms]);
  const retained = cache.get(key);
  if (retained) {
    cache.delete(key);
    cache.set(key, retained);
    return retained;
  }

  let program: SkRuntimeEffect | null;
  try { program = Skia.RuntimeEffect.Make(source); } catch (error) {
    throw new CanvasError('SHADER_COMPILATION_FAILED', error instanceof Error ? error.message : String(error));
  }
  if (!program) throw new CanvasError('SHADER_COMPILATION_FAILED', 'Skia could not compile the local shader');
  try {
    if (program.getUniformCount() !== uniforms.length) throw new CanvasError('SHADER_ABI_MISMATCH', 'Unexpected shader uniform count');
    let offset = 0;
    const installedUniforms = uniforms.map(({ name, size }, index) => {
      const uniform = program.getUniform(index);
      if (program.getUniformName(index) !== name || uniform.rows !== 1 || uniform.isInteger || uniform.columns !== size || uniform.slot !== offset) {
        throw new CanvasError('SHADER_ABI_MISMATCH', 'Unexpected Skia uniform declaration for ' + name);
      }
      offset += size;
      return Object.freeze({ name, size, slot: uniform.slot });
    });
    if (program.getUniformFloatCount() !== offset) throw new CanvasError('SHADER_ABI_MISMATCH', 'Unexpected Skia uniform storage size');
    const receipt: ShaderInstallReceipt = Object.freeze({ backend: 'skia.v3', source,
      uniformFloats: offset, uniforms: Object.freeze(installedUniforms) });
    const result = { program, receipt };
    cache.set(key, result);
    if (cache.size > maximumPrograms) {
      const oldest = cache.keys().next().value!;
      cache.get(oldest)?.program.dispose();
      cache.delete(oldest);
    }
    return result;
  } catch (error) {
    program.dispose();
    throw error;
  }
}

/** Compile and reflect the bundled SkSL before publishing any change to the Core registry. */
export function registerCanvasShaderEffect<P extends JsonValue>(engine: CanvasEngine, definition: ShaderEffectDefinition<P>): void {
  engine.registerShaderEffect(definition, (program) => compileShader(program).receipt);
}

/** Creates a native shader on the same author runtime that prepares pictures for rendering and export. */
export function createCanvasShapeShader(shader: PreparedShapeShader): SkShader {
  return compileShader(shader.program).program.makeShader([...shader.uniforms]);
}
