import { isJsonObject, type EffectPluginDefinition, type JsonObject } from '@canvexa/core';

type ChannelSwapOptions = JsonObject & { readonly mix: number; readonly shadow: boolean };

export const channelSwapEffect: EffectPluginDefinition<ChannelSwapOptions> = {
  key: 'example.channel-swap', version: 1,
  schema: (value): value is ChannelSwapOptions => isJsonObject(value)
    && typeof value.mix === 'number' && value.mix >= 0 && value.mix <= 1 && typeof value.shadow === 'boolean',
  prepare: ({ mix, shadow }) => ({
    colorMatrix: [
      1 - mix, 0, mix, 0, 0,
      0, 1, 0, 0, 0,
      mix, 0, 1 - mix, 0, 0,
      0, 0, 0, 1, 0,
    ],
    ...(shadow ? { shadow: { offset: [22, 14], sigma: 4, color: '#4079df' } } : {}),
  }),
};
