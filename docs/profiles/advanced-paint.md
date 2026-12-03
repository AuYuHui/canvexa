# 矢量绘制样式

标准矢量图元使用 `gradientFill` 定义线性或径向渐变。坐标相对图元原点，色标接收 2–16 个严格递增的 `offset` 和颜色。`stroke.alignment` 支持 `center`、`inside` 和 `outside`，内外描边用于闭合轮廓。填充、描边、虚线、命中和边界使用同一份轮廓。

```ts
tx.create({
  id: 'card',
  type: 'rect',
  props: {
    width: 160,
    height: 112,
    gradientFill: {
      kind: 'linear',
      from: [0, 0],
      to: [160, 0],
      stops: [{ offset: 0, color: '#f05a55' }, { offset: 1, color: '#518dff' }],
    },
    stroke: { color: '#71ead4', width: 12, alignment: 'inside' },
    effects: { shadow: { offset: [12, 16], sigma: 6, color: '#30456f' } },
  },
});
```

`mask` 使用闭合矢量轮廓和填充规则，可形成孔洞。`effects` 提供高斯模糊、投影、灰度和反相。阴影与模糊扩大绘制边界，命中沿用原本几何及遮罩。`multiply` 和 `screen` 为单个矢量图元提供混合，回放时与已绘制背景和图元透明度一起合成。滤镜的局部图层受边长、面积和效果半径约束。实时视口和快照导出共享同一套 Skia 绘制。

Benchmark 的 **Advanced paint** 提供固定样本，可切换内外描边，切换灰度与反相及混合模式，拖动描边并导出同一场景的 PNG。

## 2026-12-03 双端 Release 模拟器

iOS 27.0 和 Android API 36 的视口与 PNG 通过固定像素采样。渐变按方向和半径变化，矢量遮罩在 PNG 中保留透明孔洞。描边从内部切到外部后，可从填充以外的描边位置拖动图元。阴影和模糊在原轮廓外保留半透明像素。

| 验证点 | 两端视口 RGB | 对应 PNG |
| --- | --- | --- |
| Multiply 与透明度 | `69, 150, 64` | 同色且不透明 |
| Screen 与透明度 | `179, 221, 144` | 同色且不透明 |
| 灰度 | `104, 104, 104` | 同色且不透明 |
| 反相 | `27, 190, 128` | 同色且不透明 |

内外描边变更与拖动经过撤销、重做和重载后，视口逐像素一致。P0 圆角矩形回归通过，182 项自动测试通过。[视口、PNG、像素取样和构建摘要](../wp/WP04/P1/evidence/advanced-paint.json)

当前遮罩和局部滤镜适用于矢量填充与描边。位图遮罩、跨元素隔离、真机冷态和正式效果预算仍待验收。
