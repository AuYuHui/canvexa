import { CanvasError, CanvasExporter, type CanvasEngine, type ExportJob, type ExportOptions } from '@canvexa/core';
import { createSkiaExportRenderer, type SkiaExportRendererOptions } from '@canvexa/react-native';
import { File, Paths } from 'expo-file-system';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SkImage } from 'react-native-skia';

import { preloadedTile } from './sdk-images';

const options = {
  region: { format: 'png', target: { region: [24, 32, 568, 440] } },
  webp: { format: 'webp', target: { region: [24, 32, 568, 440] }, webpQuality: 100 },
  'webp-lossy': { format: 'webp', target: { region: [24, 32, 568, 440] }, webpQuality: 72 },
  element: { format: 'jpeg', target: { elementIds: ['source'] } },
  placeholder: { format: 'png', target: { elementIds: ['broken'] }, assetPolicy: 'placeholder' },
  deadline: { format: 'png', target: { elementIds: ['source'] }, assetWaitMs: 100 },
} as const satisfies Record<string, ExportOptions>;

export function useSdkExports(
  engine: CanvasEngine, tile: SkImage, pinImages: SkiaExportRendererOptions['pinImages'], enabled: boolean,
  resourceLedger: SkiaExportRendererOptions['resourceLedger'],
) {
  const exporter = useMemo(() => enabled ? new CanvasExporter(createSkiaExportRenderer({
    pinImages, resourceLedger, bootstrapImage: (asset) => preloadedTile(asset) ? tile : null,
  })) : null, [enabled, pinImages, resourceLedger, tile]);
  const active = useRef<ExportJob | null>(null);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => () => {
    active.current?.cancel();
    active.current = null;
  }, [exporter]);

  const start = (kind: keyof typeof options) => {
    if (!exporter || active.current) return;
    try {
      const snapshot = exporter.capture(engine, options[kind]);
      const job = exporter.start(snapshot);
      active.current = job;
      setPending(true);
      setStatus('Exporting Revision ' + snapshot.stamp.documentRevision);
      void job.result.then(async ({ bytes, placeholderAssetIds }) => {
        if (active.current !== job) return;
        const { format, width, height, stamp, assets } = snapshot;
        const fileName = `canvexa-export-${kind}.${format === 'jpeg' ? 'jpg' : format}`;
        const file = new File(Paths.cache, fileName);
        if (!file.exists) file.create();
        await file.write(bytes);
        if (active.current !== job) return;
        setStatus(`Saved ${format.toUpperCase()} · Revision ${stamp.documentRevision} · ${width} × ${height}`
          + (placeholderAssetIds.length ? ` · Placeholder ${placeholderAssetIds.join(', ')}` : ''));
        console.info('[Canvexa export]', JSON.stringify({ event: 'saved', kind, fileName, format, width, height,
          ...(format === 'webp' ? { webpQuality: snapshot.webpQuality } : {}),
          documentRevision: stamp.documentRevision, sceneRevision: stamp.sceneRevision, byteLength: bytes.byteLength,
          assets: assets.map(({ id, version }) => ({ id, version })), placeholderAssetIds }));
      }).catch((error: unknown) => {
        if (active.current !== job) return;
        const code = error instanceof CanvasError ? error.code : 'EXPORT_WRITE_FAILED';
        setStatus(`${code} · ${error instanceof Error ? error.message : String(error)}`);
        console.info('[Canvexa export]', JSON.stringify({ event: 'failed', kind, code, documentRevision: snapshot.stamp.documentRevision }));
      }).finally(() => {
        if (active.current !== job) return;
        active.current = null;
        setPending(false);
      });
    } catch (error) {
      setStatus(`${error instanceof CanvasError ? error.code : 'EXPORT_FAILED'} · ${String(error)}`);
    }
  };
  return { pending, status, start, cancel: () => active.current?.cancel() };
}
