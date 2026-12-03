import { CanvasEngine } from '@canvexa/core';
import { paintCanvasParagraph } from '@canvexa/react-native';
import { Skia, type SkFont, type SkTypeface } from 'react-native-skia';
import rows from './b11-rich-text.json';
import { WORLD_HEIGHT, WORLD_WIDTH, type Scene } from './scene';
import { TEXT_BOX } from './text';

const families = ['B11 Latin', 'B11 CJK', 'B11 Arabic', 'B11 Devanagari', 'B11 Emoji'] as const;
const fingerprintText = 'AZ09中英العभक👋🏽🌈';
const fingerprintSize = [...fingerprintText].length;
const paragraphTop = 3;
const paragraphWidth = TEXT_BOX.width - 2 * TEXT_BOX.inset;
const paragraphHeight = TEXT_BOX.height - paragraphTop;

type Family = typeof families[number];
type Sample = { readonly row: number; readonly size: number; readonly x: number; readonly y: number };
type Measurement = Sample & {
  readonly lines: number; readonly codePoints: number; readonly layoutMs: number; readonly paintMs: number;
  readonly inspectedMs: number; readonly glyphs: number; readonly missingGlyphs: number; readonly fontGlyphs: Readonly<Record<string, number>>;
  readonly inkBottom: number; readonly textEndIndex: number;
};

const samples = rows.flatMap((_, row) => [12, 16, 20].map((size, column): Sample => ({
  row, size, x: 20 + column * 204, y: 20 + row * 88,
})));

function createFixtureEngine() {
  const engine = new CanvasEngine('b11-rich-text');
  engine.transaction('Prepare the B11 P1 fixture', (tx) => {
    for (const [index, { row, size }] of samples.entries()) {
      const { text, direction, emphasis } = rows[row];
      const start = text.indexOf(emphasis);
      tx.create({ id: 'text-' + index, type: 'text', props: {
        width: paragraphWidth, height: paragraphHeight, label: text,
        color: '#e1ebf9', size, paragraph: { direction, align: 'start', fontFamilies: families, lineHeight: size * 1.15, maxLines: 3 },
        spans: [{ start, end: start + emphasis.length, style: { color: '#80dfff', size: size + 2, decoration: 'underline' } }],
      } });
    }
  });
  return engine;
}

function fontFingerprint(face: SkTypeface) {
  return face.getGlyphIDs(fingerprintText, fingerprintSize).join(',');
}

export function prepareB11RichTextScene(typefaces: readonly [SkFont, SkFont, SkFont, SkFont, SkFont]): {
  readonly scene: Scene;
  readonly report: { readonly paragraphs: readonly Measurement[]; readonly projectMs: number; readonly elapsedMs: number };
} {
  const start = performance.now();
  const engine = createFixtureEngine();
  const projectMs = performance.now() - start;
  const fonts = Skia.TypefaceFontProvider.Make();
  const fingerprints = new Map<string, Family>();
  const recorder = Skia.PictureRecorder();
  const fill = Skia.Paint();
  const paragraphs: Measurement[] = [];
  try {
    typefaces.forEach((font, index) => {
      const face = font.getTypeface();
      if (!face) throw new Error('Missing fixture typeface ' + families[index]);
      try {
        fonts.registerFont(face, families[index]);
        const fingerprint = fontFingerprint(face);
        if (fingerprints.has(fingerprint)) throw new Error('B11 fixture font fingerprints must differ');
        fingerprints.set(fingerprint, families[index]);
      } finally {
        face.dispose();
      }
    });
    const bounds = Skia.XYWHRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    const canvas = recorder.beginRecording(bounds);
    fill.setColor(Skia.Color('#233247'));
    canvas.drawRect(bounds, fill);
    fill.setColor(Skia.Color('#1a2533'));
    for (const [index, sample] of samples.entries()) {
      const element = engine.scene.elements['text-' + index];
      const draw = element.draw[0];
      if (draw.kind !== 'text') throw new Error('Missing B11 paragraph');
      const { x, y } = sample;
      canvas.drawRect(Skia.XYWHRect(x, y, TEXT_BOX.width, TEXT_BOX.height), fill);
      canvas.save();
      try {
        canvas.translate(x + TEXT_BOX.inset, y + paragraphTop);
        paintCanvasParagraph(canvas, draw, element.bounds, { fonts, onPainted: (paragraph, timing) => {
          const inspecting = performance.now();
          const fontGlyphs: Record<string, number> = {};
          let glyphs = 0;
          let missingGlyphs = 0;
          let inkBottom = 0;
          paragraph.extendedVisit((_, run) => {
            if (!run) return;
            const face = run.font.getTypeface();
            try {
              const family = (face && fingerprints.get(fontFingerprint(face))) ?? 'Unmatched';
              fontGlyphs[family] = (fontGlyphs[family] ?? 0) + run.glyphs.length;
              glyphs += run.glyphs.length;
              missingGlyphs += run.glyphs.filter((id) => id === 0).length;
              for (const [i, { y, width, height }] of run.bounds.entries()) {
                if (width > 0 && height > 0) inkBottom = Math.max(inkBottom, run.origin.y + run.positions[i].y + y + height);
              }
            } finally {
              face?.dispose();
              run.font.dispose();
            }
          });
          const lines = paragraph.getLineMetrics();
          const textEndIndex = lines.at(-1)?.endExcludingWhitespaces ?? 0;
          paragraphs.push({ ...sample, ...timing, lines: lines.length, codePoints: [...draw.text].length, glyphs,
            missingGlyphs, fontGlyphs, inkBottom, textEndIndex,
            inspectedMs: performance.now() - inspecting });
        } });
      } finally {
        canvas.restore();
      }
    }
    const content = recorder.finishRecordingAsPicture();
    return { scene: { content, connectors: [], inkEnabled: false }, report: { paragraphs, projectMs, elapsedMs: performance.now() - start } };
  } finally {
    fill.dispose();
    recorder.dispose();
    fonts.dispose();
  }
}
