import { isJsonObject, type JsonObject, type ShaderEffectDefinition } from '@canvexa/core';

type StripeOptions = JsonObject & { readonly palette: 'warm' | 'cool'; readonly band: number };

const palettes = {
  warm: [239, 105, 79, 245, 187, 71],
  cool: [77, 190, 164, 69, 120, 235],
};

export const stripeShader: ShaderEffectDefinition<StripeOptions> = {
  key: 'example.stripe-fill', version: 1,
  uniforms: [{ name: 'firstColor', size: 3 }, { name: 'secondColor', size: 3 }, { name: 'band', size: 1 }],
  source: `uniform float3 firstColor;
uniform float3 secondColor;
uniform float band;
half4 main(float2 p) {
  float lane = step(band, mod(p.y, band * 2.0));
  return half4(half3(mix(firstColor, secondColor, lane)), 1.0);
}`,
  schema: (value): value is StripeOptions => isJsonObject(value) && (value.palette === 'warm' || value.palette === 'cool')
    && typeof value.band === 'number' && value.band >= 8 && value.band <= 64,
  prepare: ({ palette, band }) => [...palettes[palette].map((channel) => channel / 255), band],
};
