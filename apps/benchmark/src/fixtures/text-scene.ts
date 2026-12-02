import { Skia, type SkFont } from 'react-native-skia';

import { WORLD_HEIGHT, WORLD_WIDTH, type Scene } from './scene';
import { TEXT_BOX, textBoxes } from './text';

export function prepareTextScene(latin: SkFont, chinese: SkFont): Scene {
  const latinFace = latin.getTypeface();
  const chineseFace = chinese.getTypeface();
  if (!latinFace || !chineseFace) throw new Error('B11 requires both fixture typefaces');

  const fonts = Skia.TypefaceFontProvider.Make();
  const recorder = Skia.PictureRecorder();
  const fill = Skia.Paint();
  try {
    fonts.registerFont(latinFace, 'B11 Latin');
    fonts.registerFont(chineseFace, 'B11 CJK');

    const bounds = Skia.XYWHRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    const canvas = recorder.beginRecording(bounds);
    fill.setColor(Skia.Color('#233247'));
    canvas.drawRect(bounds, fill);
    fill.setColor(Skia.Color('#1a2533'));
    const color = Skia.Color('#e1ebf9');

    const builder = Skia.ParagraphBuilder.Make({}, fonts);
    for (const { text, size: fontSize, x, y } of textBoxes) {
      canvas.drawRect(Skia.XYWHRect(x, y, TEXT_BOX.width, TEXT_BOX.height), fill);
      builder.reset();
      builder.pushStyle({
        fontFamilies: ['B11 Latin', 'B11 CJK'],
        fontSize,
        color,
        heightMultiplier: 1.15,
        halfLeading: true,
      }).addText(text).pop();
      const paragraph = builder.build();
      try {
        paragraph.layout(TEXT_BOX.width - 2 * TEXT_BOX.inset);
        paragraph.paint(canvas, x + TEXT_BOX.inset, y + 6);
      } finally {
        paragraph.dispose();
      }
    }
    return { content: recorder.finishRecordingAsPicture(), connectors: [], inkEnabled: false };
  } finally {
    fill.dispose();
    recorder.dispose();
    fonts.dispose();
  }
}
