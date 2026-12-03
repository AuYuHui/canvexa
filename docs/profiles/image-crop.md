# 图像和图片填充裁剪

在 Benchmark 打开 **Image cropping**，选中 Frame 中的图像或右下角的圆角图片填充，再点 **Crop image**。编辑视图按图元局部矩形显示源图，并压暗取景框外部。拖动边缘或角点可调整裁剪范围，拖动框内可平移取景框。点 **Done cropping** 后，画布按原有的 `contain`、`cover` 或 `stretch` 方式应用新的裁剪范围。

裁剪以归一化源图坐标保存。拖动使用图元的逆仿射矩阵，沿用父级裁剪和图元的图片填充轮廓。缩放取景框时固定对边，各轴的裁剪宽高最小为源图的 2%。历史文档中更窄的裁剪可保留并继续编辑。每次有效释放形成一次可撤销事务，图元的尺寸、位置、适配方式和资产引用保持原值。

Core 公开 `getEditableCanvasImageCrop`、`solveImageCrop` 和 `commitCanvasImageCrop`。React Native 使用同一求解器预览和提交。提交校验场景及元素代际，并拒绝起点被祖先裁剪的手势。导出从作者快照读取已提交的裁剪范围。

## 双端 Release 模拟器验证

在作者 JS 阻塞 8 秒时，拖动 Frame 内图像的左上角手柄。预览与提交后的编辑视图逐像素一致。随后裁剪圆角矩形的图片填充，再平移取景框。三次手势各产生一笔事务。撤销、重做与 JSON 重载的画布均与对应的参考画面逐像素一致。

双端分别导出初始和重载后的 568 × 440 PNG，画面变化只落在图像与图片填充区域，资产版本保持 1。Android 另注入系统取消，已经变化的预览恢复到原画面，文档保持 Revision 1。

| 平台 | JS 阻塞期间预览提交 | 预览与提交像素差 | 导出图像区域变化像素 | 导出图片填充区域变化像素 |
| --- | ---: | ---: | ---: | ---: |
| iOS 27.0 | 29 | 0 | 26,920 | 31,650 |
| Android API 36 | 34 | 0 | 26,906 | 31,601 |

真机输入、呈现和正式性能预算仍待验收。

- [构建摘要、手势坐标和像素统计](../wp/WP08/P1/evidence/image-cropping.json)
- iOS [JS 阻塞期间取景框](../wp/WP08/P1/evidence/ios-image-crop-source-preview.png) · [重载后导出](../wp/WP08/P1/evidence/ios-image-crop-export-final.png)
- Android [JS 阻塞期间取景框](../wp/WP08/P1/evidence/android-image-crop-source-preview.png) · [重载后导出](../wp/WP08/P1/evidence/android-image-crop-export-final.png)
