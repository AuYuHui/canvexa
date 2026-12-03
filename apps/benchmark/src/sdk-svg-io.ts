import { CanvasError, type CanvasEngine } from '@canvexa/core';
import { CANVAS_SVG_LIMITS, exportCanvasSvg, importCanvasSvg } from '@canvexa/core/svg';
import { File, Paths } from 'expo-file-system';

import { SVG_OFFSET, SVG_REGION } from './fixtures/svg';

export type SvgAction = 'save-svg' | 'clear-svg' | 'open-svg';

export async function runSvgAction(engine: CanvasEngine, action: SvgAction) {
  const fileName = 'canvexa-export-vector.svg';
  if (action === 'clear-svg') {
    const roots = Object.values(engine.document.elements).filter(({ parentId }) => parentId === null).map(({ id }) => id);
    if (roots.length) engine.transaction('Clear SVG fixture', (tx) => tx.removeMany(roots));
    console.info('[Canvexa SVG]', JSON.stringify({ event: 'cleared', revision: engine.document.documentRevision }));
    return { status: 'Cleared SVG canvas', changed: true };
  }
  const file = new File(Paths.cache, fileName);
  if (action === 'save-svg') {
    const { source, stamp } = exportCanvasSvg(engine, { region: SVG_REGION });
    if (!file.exists) file.create();
    await file.write(source);
    console.info('[Canvexa SVG]', JSON.stringify({ event: 'saved', fileName, revision: stamp.documentRevision, characters: source.length }));
    return { status: 'Saved SVG · Revision ' + stamp.documentRevision, changed: false };
  }
  if (!file.exists || file.size > CANVAS_SVG_LIMITS.characters) throw new CanvasError('INVALID_SVG', 'SVG file is missing or exceeds its size limit');
  const result = importCanvasSvg(engine, await file.text(), SVG_OFFSET);
  const revision = engine.document.documentRevision;
  console.info('[Canvexa SVG]', JSON.stringify({ event: 'imported', fileName, revision, roots: result.roots,
    editablePaths: Object.values(result.ids).filter((id) => engine.document.elements[id].type === 'path').length }));
  return { status: 'Imported SVG · Revision ' + revision, changed: true };
}
