# 自定义元素 Raster 缓存

Draw 和 Composite 定义可以声明 `renderPolicy: { cache: 'raster' }`。生产宿主通过 `GraphiteCanvas.rasterCache` 为评估过的负载开启位图缓存，其他宿主路径沿用该元素的局部 Picture。平台准入前由应用显式开启。

```tsx
import { GraphiteCanvas } from '@canvexa/react-native';
import { rasterCard } from '@canvexa/example-card/raster';

engine.register(rasterCard);

<GraphiteCanvas frame={frame} rasterCache={{ bytes: 2 * 1024 * 1024 }} onFault={onFault} />;
```

## 支持域和回退

- 缓存单位是单个元素的完整局部矢量画法。矩形、路径、线和有界普通矢量形状可参与。图片、文字、媒体、自定义 Shader 和与背板混合的节点由原有 Picture 或媒体通道绘制。低细节档和导出使用各自原有绘制记录。
- 采样目标按当前变换与 DPR 分配 sRGB RGBA8 预乘像素，四周预留 2 个物理像素。只有正轴向变换和物理像素对齐时使用位图。拖动、路径预览、分数像素、旋转、斜切和超预算都会显示当前完整 Picture。祖先裁剪、场景层级和命中始终由现有场景提供。
- 同一份局部 Picture 在相同采样尺度下可复用。Picture 身份覆盖定义、测量、绘制、透明度及文档代。局部像素缓存与画布尺寸无关，由 Graphite 负责当前设备上的纹理上传和回收。宿主重挂重新建立位图缓存。

## 调度和预算

工作线程在输入稳定 150 ms 后生成可视位图。全局同一时间只运行一批本地栅格化。每个宿主最多四条就绪记录，最多 4 MiB。每条最多 1 MiB，最长边 1,024 像素。候选批次另计并受同等字节限制，单个 Skia 临时画布最长保留到该条目结束。Graphite 提交队列排空后，宿主才安装候选结果并回收退休句柄。过期候选被释放，当前画面继续使用 Picture。

可以在 Benchmark 的 **Raster cache** 对照 Picture、Raster、单卡片预算和低预算回退。`onReport` 分别提供栅格准备的命中、字节和工作线程时间，以及实际帧中采用 Raster 的节点数。正式设备验收需要分别测量 CPU 位图峰值、GPU 上传及显存、Graphite 录制与真实呈现。[P1 发布清单](../releases/p1.md)

## Release 模拟器验证

| 项目 | iOS | Android |
| --- | ---: | ---: |
| 两张位图的像素字节 | 806,144 | 620,400 |
| 首次工作线程栅格化 | 2.17 ms | 1.44 ms |
| 位图与预热 Picture 的平均绝对 RGB 通道差，满量程 255 | 0.131 | 0.204 |
| 位图与预热 Picture 各通道最大差大于 16 的像素占比 | 0.134% | 0.344% |
| 低预算回退与预热 Picture 的不同像素数 | 0 | 0 |

夹在祖先裁剪与前景遮挡之间的两张卡片，平移后均复用位图。半像素偏移切回 Picture。单卡片预算保留一个位图，4 KiB 预算下两张均回退。改色只重栅格化受影响的一张，文档重载与宿主重挂重新准备两张。重载与重挂后的像素一致。iOS 初次截图与预热后直接重绘的基线每通道最多相差 1，最终对照采用预热基线。

独立消费项目从公开 SDK 归档完成类型检查并生成双端生产 Hermes bundle。上述工作线程时间用于说明准备成本，GPU 收益、端到端呈现和真机资源峰值仍待验收。[iOS 记录](../wp/WP04/P1/evidence/ios-custom-raster.json) · [Android 记录](../wp/WP04/P1/evidence/android-custom-raster.json)
