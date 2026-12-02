const texts = [
  'Text 01 中英混排',
  'Text 02 文本绘图 Text 02 中英混排',
  'Text 03 原位文本\nText 03 画布缩放',
  'Text 04 中英混排 Text 04 文本绘图 Text 04 画布缩放',
  'Text 05 文本编排',
  'Text 06 文本绘图\nText 06 路径连线',
] as const;

export const TEXT_BOX = { width: 192, height: 78, inset: 10 } as const;

export const textBoxes = texts.flatMap((text, row) =>
  [12, 16, 20].map((size, column) => ({
    text,
    size,
    x: 20 + column * 204,
    y: 20 + row * 88,
  })),
);
