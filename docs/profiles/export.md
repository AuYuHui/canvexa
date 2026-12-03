# P0 PNG 和 JPEG 导出

公开 `CanvasExporter` 接收渲染适配器。`capture(engine, options)` 从同一文档与 SceneStamp 捕获不可变快照，包括裁剪、图元顺序、注册定义版本、字体配置、原始资产身份、世界区域和像素尺寸。`start(snapshot)` 返回带 `result` 与 `cancel()` 的作业。同一适配器可重复使用该快照，作业返回图片字节、MIME 类型及降级资产 ID。

```ts
const snapshot = exporter.capture(engine, {
  target: { elementIds: ['card'] },
  format: 'png',
  scale: 2,
});
const job = exporter.start(snapshot);
const result = await job.result;
```

`target.region` 截取指定世界区域，`target.elementIds` 包含所选元素及其后代，并保留祖先裁剪。PNG 以透明背景输出，JPEG 以白色背景输出。Skia 画布适配器只录制已提交内容，包含连线、文本、图片和裁剪。平台默认字体由适配器随快照声明。

默认等待原始资产最长 5 秒。`assetPolicy: 'placeholder'` 显式允许占位，结果返回降级资产 ID。`assetPolicy: 'fail'` 对尚未就绪的资产立即返回错误。超时、资源容量、不可导出的元素和取消各有结构化错误。单次上限为 4,096 像素边长、4,194,304 像素、2,048 个绘制及裁剪节点、32 份资产，每个导出适配器实例一次处理一个作业。

`@canvexa/react-native` 的 `createSkiaExportRenderer` 可与交互画布共用图片解码队列。作业持有快照资产键，场景中替换或删除资产后仍可完成旧版本。待解码作业接收取消，已进入原生编码的作业在完成资源释放后结束。离屏像素在独立 Worklet Runtime 上绘制和编码，Benchmark 将输出写入应用缓存。公共适配器的 WebP 用法和双端编码记录见 [SVG 与 WebP](svg-webp.md)。

## 双端 Release 模拟器结果

从 Benchmark 打开 **Export**。两端均验证 **Short wait** 超时、**Cancel export** 取消，以及以下文件。程序通过场景版本及资产版本标记对应作业，验收从应用缓存直接读取编码文件。

| 场景 | iOS 和 Android 结果 |
| --- | --- |
| 区域 PNG | 568 × 440，边角透明。等待期间替换资产，Revision 1 作业仍使用资产版本 1，后续 Revision 2 导出使用版本 2。变化的 32,476 个像素限于图片与 Frame 裁剪的交集。 |
| 删除期间导出 | 撤销替换后从 Revision 3 导出，在等待期间删除图片。两个平台各自的 Revision 1 与 3 PNG 字节完全一致。 |
| 元素 JPEG | 撤销删除后从 Revision 5 导出图片元素，230 × 152，保留 Frame 裁剪和白底。 |
| 占位 PNG | 160 × 61，返回降级资产 `broken`。 |

修正 Worklets 对默认画笔的参数求值顺序。交互画笔在函数体读取，离屏作业使用独立画笔。序列化回归测试调用实际编译的场景 Worklet，最终双端构建验证了导出操作后交互画布仍绘制 Frame。

- [构建摘要、导出记录和文件摘要](../wp/WP15/P0/evidence/export.json)
- iOS [区域 PNG](../wp/WP15/P0/evidence/ios-export-frozen.png) · [元素 JPEG](../wp/WP15/P0/evidence/ios-export-element.jpg) · [占位 PNG](../wp/WP15/P0/evidence/ios-export-placeholder.png)
- Android [区域 PNG](../wp/WP15/P0/evidence/android-export-frozen.png) · [元素 JPEG](../wp/WP15/P0/evidence/android-export-element.jpg) · [占位 PNG](../wp/WP15/P0/evidence/android-export-placeholder.png)

Native 类型的专用导出或 Skia fallback、真机资源峰值和完整生命周期账本仍待验收。
