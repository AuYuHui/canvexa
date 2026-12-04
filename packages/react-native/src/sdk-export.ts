import { CanvasError, type AssetRecord, type ExportRenderer, type ExportSignal, type ExportSnapshot } from '@canvexa/core';
import { ClipOp, ImageFormat, Skia, type SkImage, type SkSurface } from 'react-native-skia';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime } from 'react-native-worklets';

import { hasDistinctThumbnail, imageKey, originalImageKey, type ImagePin, type ImageRequest } from './sdk-image-cache.js';
import { createSdkPaints, drawSdkScene, prepareCanvasScene, type SdkRenderFrame, type SdkScene } from './sdk-scene.js';
import { FLOATING_ORIGIN_THRESHOLD } from './sdk-scene-draw.js';
import { disposeCanvasScene } from './sdk-scene-prepare.js';

let runtime: ReturnType<typeof createWorkletRuntime> | undefined;
let running = false;

type ExportImage = { id: string; request: ImageRequest };

function collectIsolationAncestors(snapshot: ExportSnapshot): Set<string> {
  const ancestors = new Set<string>();
  const { elements } = snapshot.scene;
  for (const id of snapshot.elementIds) {
    let parentId = elements[id]?.parentId ?? null;
    while (parentId !== null) {
      const parent = elements[parentId];
      if (!parent) break;
      if (parent.isolation === 'isolate' || (parent.blend !== undefined && parent.blend !== 'normal') || parent.mask !== undefined) {
        ancestors.add(parentId);
      }
      parentId = parent.parentId;
    }
  }
  return ancestors;
}

/** Collects all bitmap mask assets referenced by exported elements and their isolation ancestors. */
export function collectExportAssets(snapshot: ExportSnapshot): readonly AssetRecord[] {
  const byId = new Map<string, AssetRecord>();
  for (const asset of snapshot.assets) byId.set(asset.id, asset);
  const isolationAncestors = collectIsolationAncestors(snapshot);
  const inspected = new Set([...snapshot.elementIds, ...snapshot.clipIds, ...isolationAncestors]);
  for (const id of inspected) {
    const element = snapshot.scene.elements[id];
    if (!element) continue;
    if (element.mask?.kind === 'bitmap') {
      const asset = snapshot.document.assets[element.mask.assetId];
      if (asset && !byId.has(asset.id)) byId.set(asset.id, asset);
    }
    for (const draw of element.draw) {
      if (draw.kind === 'shape' && draw.mask?.kind === 'bitmap') {
        const asset = snapshot.document.assets[draw.mask.assetId];
        if (asset && !byId.has(asset.id)) byId.set(asset.id, asset);
      }
    }
  }
  return [...byId.values()];
}

function exportImages(snapshot: ExportSnapshot, requests: readonly ExportImage[], pin: ImagePin<SkImage>, signal: ExportSignal) {
  const inspect = () => {
    const images: Record<string, SkImage> = {};
    const pending: string[] = [];
    const failed: string[] = [];
    for (const { id, request } of requests) {
      const status = pin.get(request.key);
      if (status.status === 'ready') images[request.key] = status.image;
      else (status.status === 'pending' ? pending : failed).push(id);
    }
    return { images, pending, failed };
  };
  if (snapshot.assetPolicy !== 'wait') {
    const { images, pending, failed } = inspect();
    const missing = [...failed, ...pending];
    if (snapshot.assetPolicy === 'fail' && missing.length) {
      throw new CanvasError('EXPORT_ASSET_MISSING', 'Required images are unavailable: ' + missing.join(', '));
    }
    return Promise.resolve({ images, missing });
  }
  let stopWatching: (() => void) | undefined;
  let stopAbort: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<{ images: Record<string, SkImage>; missing: string[] }>((resolve, reject) => {
    const refresh = () => {
      const { images, pending, failed } = inspect();
      if (failed.length) reject(new CanvasError('EXPORT_ASSET_MISSING', 'Required images are unavailable: ' + failed.join(', ')));
      else if (!pending.length) resolve({ images, missing: [] });
    };
    stopAbort = signal.onAbort(() => reject(new CanvasError('EXPORT_CANCELLED', 'Export cancelled')));
    stopWatching = pin.subscribe(refresh);
    timer = setTimeout(() => {
      reject(new CanvasError('EXPORT_ASSET_TIMEOUT', 'Timed out loading images: ' + inspect().pending.join(', ')));
    }, snapshot.assetWaitMs);
    refresh();
  }).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
    stopWatching?.();
    stopAbort?.();
  });
}

export function prepareExportScene(snapshot: ExportSnapshot, bootstrapImage: SkiaExportRendererOptions['bootstrapImage']): SdkScene {
  const drawn = new Set(snapshot.elementIds);
  const isolationAncestors = collectIsolationAncestors(snapshot);
  const included = new Set([...drawn, ...snapshot.clipIds, ...isolationAncestors]);
  const elements = { ...snapshot.scene.elements };
  for (const id of included) {
    if (!drawn.has(id)) elements[id] = { ...elements[id], draw: [], ports: [] };
  }
  const scene = { ...snapshot.scene, elements, order: snapshot.scene.order.filter((id) => included.has(id)) };
  return prepareCanvasScene({ document: snapshot.document, scene }, { prepareLod: false, prepareRaster: false, bootstrapImage });
}

function disposeExportScene(scene: SdkScene): void {
  disposeCanvasScene(scene);
}

type RasterSettings = Pick<ExportSnapshot, 'width' | 'height' | 'region' | 'scale' | 'format' | 'jpegQuality' | 'webpQuality'>;

async function rasterize(api: typeof Skia, frame: SdkRenderFrame, settings: RasterSettings,
  onComplete: (bytes: Uint8Array | null, failure?: string) => void) {
  'worklet';
  const { width, height, region, scale, format, jpegQuality, webpQuality } = settings;
  let surface: SkSurface | null = null;
  let image: SkImage | undefined;
  let bytes: Uint8Array | null = null;
  let failure: string | undefined;
  let paints: ReturnType<typeof createSdkPaints> | undefined;
  try {
    surface = api.Surface.MakeRaster(width, height);
    if (!surface) throw new Error('Unable to allocate the raster surface');
    paints = createSdkPaints(api);
    const canvas = surface.getCanvas();
    canvas.clear(api.Color(format === 'jpeg' ? '#ffffff' : '#00000000'));
    const relocate = Math.abs(region[0]) >= FLOATING_ORIGIN_THRESHOLD || Math.abs(region[1]) >= FLOATING_ORIGIN_THRESHOLD;
    const ox = relocate ? Math.round(region[0]) : 0;
    const oy = relocate ? Math.round(region[1]) : 0;
    const relRegionX = region[0] - ox;
    const relRegionY = region[1] - oy;
    canvas.scale(scale, scale);
    canvas.translate(-relRegionX, -relRegionY);
    canvas.clipRect(api.XYWHRect(relRegionX, relRegionY, region[2], region[3]), ClipOp.Intersect, false);
    drawSdkScene(canvas, frame, false, paints, relocate ? [ox, oy] : undefined);
    image = surface.makeImageSnapshot();
    const imageFormats = { png: ImageFormat.PNG, jpeg: ImageFormat.JPEG, webp: ImageFormat.WEBP };
    bytes = await image.encodeToBytes(imageFormats[format], format === 'webp' ? webpQuality : jpegQuality);
  } catch (error) {
    failure = String(error);
  } finally {
    image?.dispose();
    if (paints) for (const paint of Object.values(paints)) paint.dispose();
    surface?.dispose();
  }
  scheduleOnRN(onComplete, bytes, failure);
}

export interface SkiaExportRendererOptions {
  readonly pinImages: (requests: readonly ImageRequest[]) => ImagePin<SkImage> | null;
  readonly bootstrapImage?: (asset: AssetRecord) => SkImage | null;
  readonly resourceLedger?: import('./resource-ledger.js').CanvasResourceLedger;
}

/** Creates a shared-budget Skia raster export worker for PNG, JPEG and WebP. */
export function createSkiaExportRenderer({ pinImages, bootstrapImage, resourceLedger }: SkiaExportRendererOptions): ExportRenderer {
  return {
    id: 'skia-v3-raster', fonts: ['Skia platform default'], formats: ['png', 'jpeg', 'webp'],
    async render(snapshot, signal) {
      if (running) throw new CanvasError('EXPORT_BUSY', 'The Skia export worker is busy');
      running = true;
      let pin: ImagePin<SkImage> | null = null;
      let scene: SdkScene | undefined;
      const { documentGeneration } = snapshot.stamp;
      const lease = resourceLedger?.retain(snapshot, { kind: 'export', owner: 'rn', size: null, documentGeneration },
        { runtime: 'export', stage: 'pending', purpose: 'frozen export snapshot', documentGeneration });
      try {
        const assets = collectExportAssets(snapshot);
        const embedded = new Map<string, SkImage>();
        for (const asset of assets) {
          const image = bootstrapImage?.(asset);
          if (image) embedded.set(asset.id, image);
        }
        const requests = assets.filter(({ id }) => !embedded.has(id)).map((asset): ExportImage => {
          const key = imageKey(snapshot.stamp, asset);
          const distinct = hasDistinctThumbnail(asset);
          return { id: asset.id, request: distinct
            ? { key: originalImageKey(key), asset: { ...asset, thumbnailUri: undefined }, documentGeneration }
            : { key, asset, documentGeneration } };
        });
        let images: Record<string, SkImage> = {};
        let missing: string[] = [];
        if (requests.length) {
          pin = pinImages(requests.map(({ request }) => request));
          if (!pin) throw new CanvasError('EXPORT_RESOURCE_LIMIT', 'Live and export assets exceed the shared budget');
          ({ images, missing } = await exportImages(snapshot, requests, pin, signal));
        }
        signal.throwIfAborted();
        scene = prepareExportScene(snapshot, ({ id }) => embedded.get(id) ?? null);
        const frame: SdkRenderFrame = { scene, moved: [], movedIndices: [], delta: [0, 0], dragActive: false,
          selectedConnection: null, reconnect: null, zoom: snapshot.scale, revision: 0, contentOnly: true,
          imageAtlas: { images, thumbnails: {}, revision: 0, pending: 0, failed: missing.length, residentBytes: 0,
            peakInFlight: 0, elapsedMs: 0, maxDecodeMs: 0 } };
        const { width, height, region, scale, format, jpegQuality, webpQuality } = snapshot;
        lease?.move({ runtime: 'export', stage: 'in-flight', purpose: 'frozen export snapshot', documentGeneration });
        const worker = runtime ??= createWorkletRuntime({ name: 'Canvexa export', enableEventLoop: true, enableNetworking: false });
        const bytes = await new Promise<Uint8Array>((resolve, reject) => {
          scheduleOnRuntime(worker, rasterize, Skia, frame, { width, height, region, scale, format, jpegQuality, webpQuality }, (data, failure) => {
            if (data) resolve(data);
            else reject(new CanvasError('EXPORT_RENDER_FAILED', failure ?? 'Image encoding failed'));
          });
        });
        signal.throwIfAborted();
        return { bytes, placeholderAssetIds: missing };
      } finally {
        try {
          if (scene) disposeExportScene(scene);
        } finally {
          try { pin?.release(); } finally {
            lease?.release('export job ended');
            running = false;
          }
        }
      }
    },
  };
}
