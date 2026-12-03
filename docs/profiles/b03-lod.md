# B03 图片 LOD

沿用 10,000 个文档元素和 100 张 256 × 144 缩略图。每张缩略图绑定同一视频时间点的 320 × 180 原图。原图文件 SHA-256 为 `60dc9c55615dd3a00f60c1d4dada342ec89720aee4f78a0fe4157cd64d77c64b`。 [原图资产](../../apps/benchmark/assets/media/b03-originals.json) · [基础 B03](b03.md)

策略按图像实际源裁剪区和目标绘制区计算物理像素比例，计入元素仿射缩放、相机缩放和 DPR。缩略图投影像素比例达到 1.10 并稳定至少 240 ms 后，请求原图。比例低于 0.82 或图片离开绘制候选并稳定 240 ms 后，释放原图缓存引用。滞回区间内保留当前档。原图和缩略图使用同一元素与同一裁剪参数，原图到达前继续绘制已就绪的缩略图。

缓存优先保留基础资产，共用 128 个资源条目、64 MiB CPU 位图预算和最多 3 个解码任务。原图请求上限为 28，受基础资产占用进一步限制。原图版本与当前文档代际和资产版本关联，过期解码结果按既有缓存规则丢弃。切换只更新图像资源，作者内容、边界及命中保持一致。若基础加载已回退原图，则直接使用该图像。

在 **B03 Images** 等待 `100 ready` 后运行 **Run LOD check**。相机从适配视口进入 1.26，依次停在 1.01、0.90、1.04、0.89，再降到 0.70。第二轮再次跨越阈值，最后恢复适配视口。记录 `[Canvexa B03 LOD]` 的相机步骤、原图请求数和录制所用图像档位。

## 双端 Release 样本

| 指标 | Android API 36 ARM64 模拟器 | iPhone 18 Pro Max／iOS 27.0 模拟器 |
|---|---:|---:|
| 两轮放大／缩小的原图请求数 | 12 → 0 → 12 → 0 | 16 → 0 → 16 → 0 |
| 最高同次录制原图数 | 12 | 16 |
| 缓存 CPU 位图估算峰值 | 16.70 MiB | 17.58 MiB |
| 提交数／背压跳过 | 15 / 0 | 15 / 0 |
| 录制占位峰值／场景版本变化 | 0 / 0 | 0 / 0 |
| 恢复适配视口后的画布像素差 | 0 | 0 |

两端在四个滞回区间停留点均保持原图请求，录制在两轮中依次切至原图并恢复缩略图。回到初始相机后原图缓存引用归零，文档和场景版本保持 `1`。GPU 纹理峰值、真机实际呈现和长时间运行待验收。 [Android 录制日志](../wp/WP04/P0/evidence/android-b03-lod.jsonl) · [iOS 录制日志](../wp/WP04/P0/evidence/ios-b03-lod.jsonl)

归档文档解压后的 SHA-256 为 `8ccacad21a5d18602f5f23aada149a21af806fe2d26a85b14cc7a9bbfc3cc0b6`。Android APK SHA-256 为 `6994b1cd50b9e5ba012f0617c15426a071300cc983308fa924c36f0def964bd7`，iOS 内嵌 JS SHA-256 为 `3da289405a753c6cf431936e8b4d265f6aeac508947670ea745af882adbb1feb`。 [文档](../wp/WP04/P0/evidence/b03-lod-document.json.gz) · [Android 放大](../wp/WP04/P0/evidence/android-b03-lod-original.png) · [Android 恢复](../wp/WP04/P0/evidence/android-b03-lod-restored.png) · [iOS 放大](../wp/WP04/P0/evidence/ios-b03-lod-original.png) · [iOS 恢复](../wp/WP04/P0/evidence/ios-b03-lod-restored.png)
