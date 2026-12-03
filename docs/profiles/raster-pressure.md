# 图像解码预算

`ImageCache` 在画布与导出作业间共享资源键、加载并发、编码数据暂存和 CPU 位图预算。React Native SDK 的 `decodeCanvasImage` 先在 Worklet Runtime 上读取延迟解码图像的尺寸和颜色类型，再通过缓存提供的 `admit` 请求位图额度。调用方负责下载、文件读取和缩略图回退。

```ts
const cache = new ImageCache<SkImage>(async (asset, signal, admit, stageEncoded) => {
  const loaded = await stageEncoded(stagingBytesFor(asset), async () => {
    const encoded = await loadEncodedImage(asset.uri, signal);
    return decodeCanvasImage(decodeRuntime, encoded, admit, signal);
  });
  if (!loaded) throw new Error('Image unavailable');
  return loaded;
}, publishSnapshot);
```

默认最多跟踪 128 个资源键、并发加载 3 张图片，缓存位图和已准入解码共享 64 MiB 额度。其他解码临时占用额度时，等待中的任务保留在同一并发池。若已驻留的位图使请求超额，分配会被拒绝，回收驻留资源后可重试。取消会立即移除等待中的请求，已经进入原生解码的任务在返回后释放额度并丢弃过期结果。旧版本的导出请求在同一预算内保留其资源。

该额度按位图像素格式估算 CPU 字节。原生编解码器内部暂存、GPU 纹理、录制持有的旧资源及离屏导出目标由各自的生命周期管理与验收覆盖。

编码数据的默认为每缓存 32 MiB，暂存额度最长等待 10 秒。`stageEncoded` 在读取前按估算值预留，额度不足时按进入顺序等待。等待取消或超时后不会读取文件、发起下载或安排解码。已准入任务在返回时释放额度，包括停止请求后仍在执行的原生任务。快照记录占用、等待、峰值、最长等待、最长持有及超时数。

Benchmark 对 HTTPS 文件保留 4 MiB 单文件上限，并为响应分块、合并数据、Worklet 输入及延迟解码数据预留四倍上限。资源包从内容寻址目录通过有界文件句柄读取，按三份二进制数据估算。内置 Base64 图像按两份 UTF-16 字符串和一份原生编码数据估算。这些估算计入暂存额度，网络原生缓冲、编解码器内部空间和 GPU 纹理分别归属各阶段。

## Benchmark

打开 **B07 Raster pressure**，等待 `100 ready`，再运行 **Run LOD check**。使用 B03 的 10,000 元素和 100 张本地缩略图，在 16 MiB 位图额度下运行同一相机路径。高倍率申请原图，降低倍率后释放原图额度。标准 **B03 Images** 使用 64 MiB 默认额度作为对照。日志记录每次需求量、实际绘制的原图数、占位数和驻留加已准入解码的峰值。[B03 固定资源](b03.md) · [B03 LOD 路径](b03-lod.md)

2026-12-03，双端 Release 模拟器在两轮 LOD 切换中均绘制最多 8 张原图。iOS 每轮请求 16 张，Android 请求 12 张，超额请求继续使用缩略图，两端均为 0 张占位。已驻留与预留位图字节的合计峰值为 16,588,800 B，恢复为 14,745,600 B，画布 Scene 版本保持不变。双端另复验标准 B03 和导出超时、取消、元素 JPEG 及区域 PNG。[原始日志和构建摘要](../wp/WP11/P0/evidence/raster-pressure.json)

场景消费暂停和录制节流已有双端模拟器样本。真实 GPU 压力、真机恢复与 30 分钟长稳实验仍待验收。[场景交接与录制压力](projection-pressure.md)

### 编码数据暂存复测

双端 Release 模拟器先运行默认 B03，再用 B07 的相同 10,000 元素、100 张图像和 16 MiB 位图额度，另设 96 KiB 编码数据额度。两端在 B07 实际发生等待，等待队列峰值均为 2。恢复后编码额度全部释放，位图驻留回到 14,745,600 B。

| Release 模拟器 | 编码暂存峰值 | 最长等待 | 位图峰值 |
| --- | ---: | ---: | ---: |
| iOS 27.0 iPhone 18 Pro Max | 97,375 B | 26.3 ms | 16,588,800 B |
| Android API 36 ARM64 | 97,375 B | 15.1 ms | 16,588,800 B |

两端相机路径持续绘制图像，最多绘制 8 张原图，各自为 0 张占位。导出照常返回超时和取消，替换图片时冻结作业生成 Revision 1 的 JPEG，下一份 PNG 来自 Revision 2。另用内容寻址文件句柄打开资源包，目标文档恢复 1 张本地图像。215 项自动测试通过，包含等待超时与取消以后仍在运行的暂存任务。HTTPS 原生缓冲、实际解码分配、GPU 纹理和真机长稳仍需独立验收。[双端日志、文件和构建摘要](../wp/WP11/P0/evidence/image-staging-budget.json)
