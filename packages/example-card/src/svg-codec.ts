import { CanvasError, type CanvasExporterPlugin, type CanvasImporterPlugin } from '@canvexa/core';
import { CANVAS_SVG_LIMITS, decodeCanvasSvg, encodeCanvasSvg } from '@canvexa/core/svg';

const key = 'example.vector-svg';

export const svgImporter: CanvasImporterPlugin = {
  key, version: 1, maxInputSize: CANVAS_SVG_LIMITS.characters,
  decode(input, signal) {
    signal.throwIfAborted();
    if (typeof input !== 'string') throw new CanvasError('INVALID_SVG', 'SVG requires text input');
    const { document, rootId } = decodeCanvasSvg(input);
    return { document: JSON.stringify(document), roots: [rootId] };
  },
};

export const svgExporter: CanvasExporterPlugin = {
  key, version: 1, mimeType: 'image/svg+xml', maxOutputSize: CANVAS_SVG_LIMITS.characters,
  encode(snapshot, signal) {
    signal.throwIfAborted();
    return { data: encodeCanvasSvg(snapshot).source };
  },
};
