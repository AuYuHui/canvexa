import { CanvasError, type CanvasEngine } from '@canvexa/core';
import { CANVAS_SVG_LIMITS, exportCanvasSvg, importCanvasSvg } from '@canvexa/core/svg';
import { svgExporter, svgImporter } from '@canvexa/example-card/svg-codec';
import { File, Paths } from 'expo-file-system';

import { SVG_OFFSET, SVG_REGION } from './fixtures/svg';

export type SvgAction = 'save-svg' | 'clear-svg' | 'open-svg' | 'save-svg-plugin' | 'open-svg-plugin';

export async function runSvgAction(engine: CanvasEngine, action: SvgAction) {
  if (action === 'clear-svg') {
    const roots = Object.values(engine.document.elements).filter(({ parentId }) => parentId === null).map(({ id }) => id);
    if (roots.length) engine.transaction('Clear SVG fixture', (tx) => tx.removeMany(roots));
    console.info('[Canvexa SVG]', JSON.stringify({ event: 'cleared', revision: engine.document.documentRevision }));
    return { status: 'Cleared SVG canvas', changed: true };
  }
  const plugin = action === 'save-svg-plugin' || action === 'open-svg-plugin';
  const fileName = plugin ? 'canvexa-export-plugin.svg' : 'canvexa-export-vector.svg';
  const label = plugin ? 'SVG via plugin' : 'SVG';
  const file = new File(Paths.cache, fileName);
  if (action === 'save-svg' || action === 'save-svg-plugin') {
    const { source, stamp } = plugin ? await exportWithPlugin(engine) : exportCanvasSvg(engine, { region: SVG_REGION });
    if (!file.exists) file.create();
    await file.write(source);
    console.info('[Canvexa SVG]', JSON.stringify({ event: 'saved', fileName, revision: stamp.documentRevision, characters: source.length, plugin }));
    return { status: `Saved ${label} · Revision ${stamp.documentRevision}`, changed: false };
  }
  if (!file.exists || file.size > CANVAS_SVG_LIMITS.characters) throw new CanvasError('INVALID_SVG', 'SVG file is missing or exceeds its size limit');
  const source = await file.text();
  const result = plugin ? await engine.startImport(svgImporter.key, source, SVG_OFFSET).result : importCanvasSvg(engine, source, SVG_OFFSET);
  const revision = engine.document.documentRevision;
  console.info('[Canvexa SVG]', JSON.stringify({ event: 'imported', fileName, revision, roots: result.roots, plugin,
    editablePaths: Object.values(result.ids).filter((id) => engine.document.elements[id].type === 'path').length }));
  return { status: `Imported ${label} · Revision ${revision}`, changed: true };
}

async function exportWithPlugin(engine: CanvasEngine) {
  const snapshot = engine.capturePluginExport(svgExporter.key, { target: { region: SVG_REGION } });
  const { data, mimeType } = await engine.startPluginExport(snapshot).result;
  if (typeof data !== 'string' || mimeType !== 'image/svg+xml') throw new CanvasError('INVALID_SVG', 'SVG exporter must return text');
  return { source: data, stamp: snapshot.stamp };
}
