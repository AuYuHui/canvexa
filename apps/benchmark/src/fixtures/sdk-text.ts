import { CanvasEngine, type TextParagraphStyle } from '@canvexa/core';

const mixed = 'Canvexa 中文\nA short second line';
const weighted = 'Canvexa 0123\nCanvexa 0123';
const samples: ReadonlyArray<{ label: string; style: TextParagraphStyle }> = [
  { label: mixed, style: { align: 'left', lineHeight: 32 } },
  { label: mixed, style: { align: 'center', lineHeight: 32 } },
  { label: mixed, style: { align: 'right', lineHeight: 32 } },
  { label: weighted, style: { fontFamilies: ['Helvetica', 'sans-serif'], fontWeight: 400, lineHeight: 32 } },
  { label: weighted, style: { fontFamilies: ['Helvetica', 'sans-serif'], fontWeight: 700, lineHeight: 32 } },
  { label: weighted, style: { fontFamilies: ['Menlo', 'monospace'], fontWeight: 400, lineHeight: 32 } },
  { label: mixed, style: { lineHeight: 24 } },
  { label: mixed, style: { lineHeight: 48 } },
  { label: 'Canvexa 中文 wraps into the next line and clips at the configured line limit.',
    style: { lineHeight: 26, maxLines: 2 } },
];

export function createSdkTextEngine(): CanvasEngine {
  const engine = new CanvasEngine('sdk-paragraphs');
  engine.transaction('Seed text layout fixture', (tx) => {
    samples.forEach(({ label, style }, index) => {
      const frame = 'text-box-' + index;
      tx.create({ id: frame, type: 'frame', transform: { matrix: [1, 0, 0, 1, 16 + index % 3 * 208, 26 + Math.floor(index / 3) * 166] },
        props: { fill: '#152a39', width: 192, height: 138 } });
      tx.create({ id: index === 0 ? 'source' : 'text-' + index, parentId: frame, type: 'text',
        transform: { matrix: [1, 0, 0, 1, 8, 12] },
        props: { label, size: 18, color: '#eef5ff', width: 176, height: 114, paragraph: { ...style } } });
    });
  });
  engine.replaceDocument(engine.save());
  return engine;
}
