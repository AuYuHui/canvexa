import { CanvasEngine } from '@canvexa/core';
import { importCanvasSvg } from '@canvexa/core/svg';
import { svgExporter, svgImporter } from '@canvexa/example-card/svg-codec';

export const SVG_REGION = [24, 32, 568, 440] as const;
export const SVG_OFFSET = [SVG_REGION[0], SVG_REGION[1]] as const;

const source = '<svg xmlns="http://www.w3.org/2000/svg" width="568" height="440" viewBox="0 0 568 440">'
  + '<defs><linearGradient id="card" gradientTransform="rotate(18 .5 .5)"><stop offset="0" stop-color="#43a9dc"/>'
  + '<stop offset="1" stop-color="#8b52bd"/></linearGradient>'
  + '<radialGradient id="ellipse"><stop offset="0" stop-color="#fff5b5"/><stop offset="1" stop-color="#e57348"/></radialGradient>'
  + '<clipPath id="window"><path clip-rule="evenodd" d="M36 32h292v216H36z M104 93h92v83h-92z"/></clipPath></defs>'
  + '<g transform="translate(22 42)" clip-path="url(#window)">'
  + '<rect x="16" y="12" width="350" height="253" rx="24" ry="18" fill="url(#card)"/>'
  + '<path d="M40 202 Q146 82 320 204" fill="none" stroke="#f0f6ff" stroke-width="6" stroke-linecap="round"/>'
  + '</g>'
  + '<ellipse cx="422" cy="230" rx="101" ry="55" fill="url(#ellipse)" opacity=".88" transform="rotate(-18 422 230)"/>'
  + '<path d="M125 355 A60 35 0 0 1 233 326 S294 325 333 371" fill="none" stroke="#64deb9" stroke-width="12" stroke-linejoin="bevel"/>'
  + '<polygon points="412,349 490,325 515,390 449,414" fill="#ecac4d" stroke="#faf6ef" stroke-width="4"/>'
  + '</svg>';

export function createSvgEngine(): CanvasEngine {
  const engine = new CanvasEngine('p1-svg');
  engine.registerImporter(svgImporter);
  engine.registerExporter(svgExporter);
  importCanvasSvg(engine, source, SVG_OFFSET);
  engine.replaceDocument(engine.save());
  return engine;
}
