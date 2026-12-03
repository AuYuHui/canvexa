# SVG 交换与 WebP 导出

## SVG

从 `@canvexa/core/svg` 使用 `decodeCanvasSvg(source)` 取得可保存的 CanvasDocument、根节点和视口尺寸。`importCanvasSvg(engine, source, offset?)` 将文档放在指定世界坐标，返回新增根节点和 ID 映射。整个导入占用一次历史事务，撤销和重做覆盖完整图层树。

`exportCanvasSvg(engine, target)` 使用与位图导出一致的世界区域或元素子树选择，返回 SVG 源文本、MIME 类型、区域和 SceneStamp。支持的矢量内容保留绘制顺序、祖先裁剪和矩阵。调用方通过宿主文件接口保存或读取文本。

```ts
import { exportCanvasSvg, importCanvasSvg } from '@canvexa/core/svg';

const { source } = exportCanvasSvg(engine, { elementIds: ['artwork'] });
const { roots } = importCanvasSvg(otherEngine, source, [120, 80]);
```

导入支持组、ViewBox、仿射变换、矩形、圆、椭圆、多边形、折线和路径，包含 SVG 椭圆弧到贝塞尔曲线的转换。绘制支持纯色、奇偶与非零填充、线性与同心径向渐变、局部渐变矩阵、描边端点及连接样式和虚线。支持用户坐标下的单形状本地裁剪定义，可嵌套使用。导出支持纯矢量图元、连线、矢量遮罩和内描边。

导入限制为 1,048,576 个输入字符、2,048 个节点、24 层 XML 深度及 16,384 个展开段。DTD、处理指令、事件属性、外部引用、脚本、嵌入媒体、需要隔离合成的多形状透明组和复杂样式返回结构化错误。遇到文字、位图、外描边或需要滤镜和混合的绘制，SVG 导出会返回 `UNSUPPORTED_SVG_EXPORT`。位图导出支持这些画布内容。

## WebP

`@canvexa/react-native` 的 `createSkiaExportRenderer` 接受宿主共享的图片 pin 接口，并可读取宿主预加载资产。通过 `CanvasExporter` 统一捕获 PNG、JPEG、WebP。WebP 取值范围为整数 0–100，默认 90。Skia 在 100 时选择无损编码，较低的取值使用有损编码。返回 `image/webp` 前校验 RIFF/WEBP 容器头。

```ts
import { CanvasExporter } from '@canvexa/core';
import { createSkiaExportRenderer } from '@canvexa/react-native';

const exporter = new CanvasExporter(createSkiaExportRenderer({ pinImages }));
const snapshot = exporter.capture(engine, {
  target: { region: [0, 0, 640, 480] },
  format: 'webp',
  webpQuality: 100,
});
const { bytes } = await exporter.start(snapshot).result;
```

在 Benchmark 的 **SVG exchange** 中，先保存 PNG、无损和有损 WebP，再用 **Save SVG** 写入矢量文件。清空测试场景后点 **Import saved SVG**，比较重新导出的 PNG，并用 **Undo**、**Redo** 验证导入事务。

## 双端 Release 模拟器结果

iOS 27.0 与 Android API 36 均从应用缓存读取实际写入的 SVG 和 568 × 440 图像。SVG 轮廓和渐变各自在导入前后逐像素一致。变换后线性渐变的三个取样点也和独立计算值一致。撤销导入得到透明画布，重做恢复全部内容。拖动导入后的椭圆各提交一次，随后撤销恢复原图。两端 SVG 的命令和属性一致，坐标的最大浮点差为 5.7 × 10⁻¹⁴。

| 与初始 PNG 比较 | iOS 变化像素 | Android 变化像素 |
| --- | ---: | ---: |
| SVG 保存、清空、重新导入 | 0 | 0 |
| 重做导入 | 0 | 0 |
| 移动导入图元 | 26,944 | 27,035 |
| 撤销移动 | 0 | 0 |
| 无损 WebP 的 RGBA | 0 | 0 |
| 有损 WebP 的 RGBA | 98,212 | 98,212 |
| 有损 WebP 的 Alpha | 0 | 0 |

无损文件含 `VP8L`，有损文件含 `VP8` 和 `ALPH`。两端还复验公共适配器的元素 JPEG 与占位 PNG。独立 Node 工程从 Core 归档安装后通过 `@canvexa/core/svg` 完成一次导入导出。

- [构建摘要、文件哈希和逐像素比较](../wp/WP15/P1/evidence/svg-webp.json)
- iOS [SVG](../wp/WP15/P1/evidence/svg-webp/ios-vector.svg) · [无损 WebP](../wp/WP15/P1/evidence/svg-webp/ios-raster.webp) · [有损 WebP](../wp/WP15/P1/evidence/svg-webp/ios-raster-lossy.webp)
- Android [SVG](../wp/WP15/P1/evidence/svg-webp/android-vector.svg) · [无损 WebP](../wp/WP15/P1/evidence/svg-webp/android-raster.webp) · [有损 WebP](../wp/WP15/P1/evidence/svg-webp/android-raster-lossy.webp)

P1 发布仍需通过真机、极限资源与完整生命周期账本验收。
