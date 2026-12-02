import { Asset } from 'expo-asset';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { Skia, type SkImage } from 'react-native-skia';
import { createTestVideoPlayer, GPUTextureUsage, importDevice, type NativeBuffer, type VideoPlayer } from 'react-native-webgpu';

import clip1 from '../../assets/media/clip-1.mp4';
import clip2 from '../../assets/media/clip-2.mp4';
import clip3 from '../../assets/media/clip-3.mp4';
import clip4 from '../../assets/media/clip-4.mp4';

const clips = [clip1, clip2, clip3, clip4];

interface Stream {
  player: VideoPlayer;
  texture: GPUTexture | null;
  image: SkImage | null;
  frames: number;
  failure: string | null;
  rawHandle: boolean;
}

export interface VideoFrames {
  revision: number;
  images: (SkImage | null)[];
}

export interface VideoStatus {
  copies: number[];
  errors: string[];
}

export function useVideoTextures(
  count: number,
  output: SharedValue<VideoFrames>,
  onStatus: (status: VideoStatus) => void,
) {
  useEffect(() => {
    if (!count) return;
    const streams: Stream[] = [];
    let cancelled = false;
    let frameRequest = 0;
    let revision = 0;
    let lastStatus = 0;

    const initialize = async () => {
      const assets = await Asset.loadAsync(clips.slice(0, count));
      if (cancelled) return;

      const device = importDevice(Skia.getNativeDevice());
      for (const [index, asset] of assets.entries()) {
        if (!asset.localUri) throw new Error(`Clip ${index + 1} has no local URI`);
        const player = createTestVideoPlayer(asset.localUri);
        player.loop = true;
        player.volume = 0;
        streams.push({
          player, texture: null, image: null, frames: 0, failure: null, rawHandle: index % 2 === 1,
        });
        if (AppState.currentState === 'active') player.play();
      }

      const update = (now: number) => {
        let changed = false;
        for (const stream of streams) {
          if (stream.failure) continue;
          let frame: NativeBuffer | null = null;
          try {
            frame = stream.player.copyLatestFrame();
            if (!frame) continue;
            const rotation = stream.player.rotation;
            const transposed = rotation === 90 || rotation === 270;
            const width = transposed ? frame.height : frame.width;
            const height = transposed ? frame.width : frame.height;
            if (!stream.texture) {
              stream.texture = device.createTexture({
                size: [width, height],
                format: 'rgba8unorm',
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
              });
            }
            if (stream.texture.width !== width || stream.texture.height !== height) {
              throw new Error('Fixture video changed dimensions');
            }

            device.queue.copyExternalImageToTexture({ source: frame, rotation }, { texture: stream.texture }, [width, height]);
            if (!stream.image) {
              const source = stream.rawHandle ? stream.texture.nativePointer : stream.texture;
              stream.image = Skia.Image.MakeFromGPUTexture(source);
            }
            stream.frames += 1;
            changed = true;
          } catch (error) {
            stream.failure = String(error);
            stream.player.pause();
          } finally {
            frame?.release();
          }
        }

        if (changed) {
          revision += 1;
          output.set({ revision, images: streams.map((stream) => stream.image) });
        }
        if (now - lastStatus >= 1000) {
          lastStatus = now;
          onStatus({
            copies: streams.map((stream) => stream.frames),
            errors: streams.flatMap((stream, index) => stream.failure ? [`Video ${index + 1} · ${stream.failure}`] : []),
          });
        }
        frameRequest = requestAnimationFrame(update);
      };

      frameRequest = requestAnimationFrame(update);
    };

    void initialize().catch((error: unknown) => {
      for (const stream of streams) stream.player.release();
      streams.length = 0;
      if (!cancelled) onStatus({ copies: [], errors: [String(error)] });
    });

    const lifecycle = AppState.addEventListener('change', (state) => {
      for (const stream of streams) {
        if (!stream.failure) {
          if (state === 'active') stream.player.play();
          else stream.player.pause();
        }
      }
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameRequest);
      lifecycle.remove();
      output.set({ revision: revision + 1, images: [] });
      for (const stream of streams) stream.player.release();
      // SkImage and previously queued recordings hold Dawn references.
      // Dropping our references lets the native owners retire them in order.
      streams.length = 0;
    };
  }, [count, onStatus, output]);
}

export async function probeTextureHandles() {
  const device = importDevice(Skia.getNativeDevice());
  const texture = device.createTexture({
    size: [8, 8],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  const expected = [46, 178, 46, 255];
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let i = 0; i < rgba.length; i += expected.length) rgba.set(expected, i);
  device.queue.writeTexture({ texture }, rgba, { bytesPerRow: 32 }, [8, 8]);

  let typed: SkImage | undefined;
  let raw: SkImage | undefined;
  try {
    typed = Skia.Image.MakeFromGPUTexture(texture);
    raw = Skia.Image.MakeFromGPUTexture(texture.nativePointer);
    const typedPixels = await typed.readPixels();
    const rawPixels = await raw.readPixels();
    if (!typedPixels || !rawPixels ||
        !expected.every((channel, index) => typedPixels[index] === channel && rawPixels[index] === channel)) {
      throw new Error('Typed and raw imports did not read back the expected pixel');
    }
  } finally {
    raw?.dispose();
    typed?.dispose();
    texture.destroy();
  }
}
