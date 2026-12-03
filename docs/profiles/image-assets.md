# 图片填充和加载

先通过 `tx.putAsset` 声明 `id`、`contentId`、`uri` 和 `version`，可选 `thumbnailUri`。Image 图元通过 `assetId` 绑定资产。Rect、Ellipse、Arc、Polygon 和 Path 可通过 `imageFill` 描述图片填充。两处均支持 `fit`（`stretch`、`contain`、`cover`）、归一化源图 `crop` 和占位颜色 `placeholder`。`contain` 的留白使用占位色。圆角、路径孔洞、父裁剪、描边和透明度沿用同一场景几何。占位、图片到达和解码失败均保持图元的边界与命中。

图像解析以文档代际、内容标识、版本和源 URI 为键，多个图元可共用一个结果。加载优先尝试缩略图，失败后尝试原图。解码在独立 Worklet 中进行，完成后更新同一 Graphite 场景的图像资源版本。删除、替换和重载使旧请求与当前图元脱离。资源到达沿用当前作者版本与拖动预览。JSON 保存资源描述和绘制属性。

当前 Benchmark 适配器解析应用内预置资产和 HTTPS URL。HTTPS 响应在读取时执行 4 MiB 编码字节限制和 10 秒超时。位图限制为单轴 4,096 和总计 4,194,304 像素。每个场景的加载缓存最多跟踪 128 个键，最多并发三个请求，发布的缓存图像按 64 MiB 估算预算管理。已提交帧保留所用图像引用，等待回收的帧及 GPU 内存另行测量。

## 复现

在 Release Benchmark 进入 **Image assets**。三种用法共用一张延迟 4.5 秒的有效 JPEG 缩略图，左下另有损坏的图片。可在占位时拖动左上图元。**Replace photo** 在原请求完成前替换内容，新的损坏缩略图会尝试原图。**Remove photo** 在一个事务内删除三个引用和资产声明。**Save & reload** 用新文档代际重新解析资源。

## 双端 Release 验证

| 环境 | 占位期间拖动后的坐标 | 初始占位与缩略图加载后 |
|---|---|---|
| Android API 36 ARM64 模拟器 | `(107, 113)` | [占位](../wp/WP04/P0/evidence/android-image-placeholder.png) · [缩略图](../wp/WP04/P0/evidence/android-image-thumbnail.png) |
| iPhone 18 Pro Max／iOS 27.0 模拟器 | `(107, 112)` | [占位](../wp/WP04/P0/evidence/ios-image-placeholder.png) · [缩略图](../wp/WP04/P0/evidence/ios-image-thumbnail.png) |

两端从 `0 ready · 1 loading · 1 unavailable` 进入 `1 ready · 0 loading · 1 unavailable`。同一张 128 × 96 JPEG 填入三个图元。路径孔洞、`contain` 留白和失败图片占位通过像素核对。重载先显示当前几何的占位，资源就绪后与重载前画布逐像素一致。替换时损坏缩略图回退到另一张有效 JPEG，删除后只保留失败图片的占位。两项操作均在旧请求原定截止后复拍，画布像素差为 0。测试另覆盖已取消请求晚到、同键重新加入及预算释放后重试。

Android APK SHA-256 为 `02e6764446fc96e0970f8b520f971c8008ac6048af26631856ef283ac71eab35`。iOS 内嵌 JS SHA-256 为 `90af2e7fb106657f98603af9a45139eca5662bf6ae12a2bc61f7539bb1392165`。HTTPS 真机传输和 B03 规模下的解码、纹理与峰值内存仍待验收。
