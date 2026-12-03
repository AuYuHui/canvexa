# P1 GIF 与动态 WebP

`animated-image` 图元通过 `assetId` 引用 GIF 或动态 WebP。图元接收与图像一致的 `width`、`height`、`fit`、`crop`、`placeholder` 和 `opacity`，可指定 `posterAssetId` 与 `label`。PNG、JPEG 和 WebP 静态导出使用作者封面或源图的静态帧。复制和离线资源包会保留动画原件及独立封面。

使用主画布的 `GraphiteCanvas` 时，宿主通过 `animatedImages.load(asset, maximumBytes, signal)` 提供已授权的字节。SDK 在专用 Worklet Runtime 上逐帧解码，保留编码文件的单帧时长和循环设置。画布帧协调器取样最新帧，使用现有的图元矩阵、裁剪、不透明度和层级。轮播完成后保留末帧。

单个画布同时保留至多四个在视口内的不同动画资源。每份编码输入上限为 8 MiB，解码图像像素上限为 1,048,576。超出资源范围、读取失败或初始解码失败时使用静态表示。暂停和 AppState 进入后台时停止推进计时。图元完全离开视口或裁剪包围盒、删除或换源时释放解码器并丢弃迟到帧。重新进入视口从原件首帧开始。

## 固定验收输入

在 Benchmark 选择 **Animated images**。左侧循环 GIF 处于裁剪容器内，右侧动态 WebP 保留透明像素，前景矩形覆盖 WebP 一角。**Pause**、**Pan offscreen**、**Missing GIF**、**Replace GIF**、**Undo** 和 **Reload** 用于验证播放时钟和资源生命周期。

| 资源 | 固定输入 | SHA-256 |
|---|---|---|
| `canvas-loop.gif` | 96 × 72，260／440／620 ms，无限循环 | `35b889948e0832b41dbb9b70124d0073ca253143620a83dc8948b3ec61690842` |
| `canvas-repeat.webp` | 96 × 72，600／800／1100 ms，编码循环数 2 | `993bb9a497210d4541e9eb3dfea1e826bb01674addcd8762562773c512c3b63c` |
| `canvas-gif-poster.png` | GIF 首帧封面 | `f63573aa22ab07c1c9400e85eb92b789e88c62aa8f8ceae3f48f12707bd1fed1` |
| `canvas-webp-poster.png` | WebP 首帧封面 | `976bf1c6b58ea120a50a452df0ee3828ff88dfd0fefd4ec71359993ed1c69c84` |

固定素材由 [生成脚本](../../apps/benchmark/tools/create-animated-fixtures.py) 创建。

## 双端 Release 模拟器验证

双端在同一 Graphite 画布捕获了 GIF 和动态 WebP 各三种帧颜色。画面保留 GIF 的祖先裁剪、WebP 的透明像素和前景遮挡。有限循环结束后，两端都保持 WebP 的橙色末帧。验证了继续播放、离屏、缺失原件的静态封面、撤销恢复、同源两图元共享帧、重载后从首帧开始，以及后台 5.65 s 后继续播放。

| 比较窗口 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 暂停后的全画布，间隔至少 800 ms | 0 | 0 |
| 播完后的 WebP 区域，间隔至少 850 ms | 0 | 0 |
| 原有音频画布单声道波形回归 | 0 | 0 |

Android 基准宿主将安装包中的 drawable 提取至缓存文件后读取原始字节。两份动画在 APK 中的 SHA-256 均与固定素材一致。工作区外的消费应用从发布归档导入 `GraphiteCanvas`、`CanvasAnimatedImageOptions` 和 `CanvasAnimatedImageStatus`，通过 TypeScript 检查。[iOS 验证记录](../wp/WP13/P1/evidence/ios-animated-images.json) · [Android 验证记录](../wp/WP13/P1/evidence/android-animated-images.json)

真机首帧、GPU 与内存峰值、长时播放和正式性能门槛待验收。
