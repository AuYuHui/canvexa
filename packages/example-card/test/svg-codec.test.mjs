import { expect, test } from 'vitest';
import { CanvasEngine } from '@canvexa/core';
import { exportCanvasSvg } from '@canvexa/core/svg';
import { svgExporter, svgImporter } from '../dist/svg-codec.js';

test('external SVG codecs reuse editable geometry and honor the captured export scale', async () => {
  const engine = new CanvasEngine('external-svg');
  engine.registerImporter(svgImporter);
  engine.registerExporter(svgExporter);
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect x="18" y="12" width="30" height="20" fill="#123456"/></svg>';
  const { ids } = await engine.startImport(svgImporter.key, source, [12, 8]).result;
  const pathId = Object.values(ids).find((id) => engine.document.elements[id].type === 'path');
  expect(engine.scene.elements[pathId].worldBounds).toEqual([30, 20, 30, 20]);
  const target = { region: [10, 5, 90, 70] };
  const regular = engine.capturePluginExport(svgExporter.key, { target });
  const result = await engine.startPluginExport(regular).result;
  expect(result.data).toBe(exportCanvasSvg(engine, target).source);
  const scaled = engine.capturePluginExport(svgExporter.key, { target, scale: 2 });
  await expect(engine.startPluginExport(scaled).result).resolves.toMatchObject({
    mimeType: 'image/svg+xml', data: expect.stringContaining('width="180" height="140" viewBox="10 5 90 70"'),
  });
  await expect(engine.startImport(svgImporter.key, Uint8Array.of(1)).result).rejects.toMatchObject({ code: 'INVALID_SVG' });
});
