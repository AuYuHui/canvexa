# 自定义路径控制点

第三方 Draw 定义可通过 `ElementDefinition.pathControls` 为单个矢量形状声明最多 16 个手柄。每个手柄有稳定 ID、一个保存 `[x, y]` 的作者属性和一个路径地址。注册器核对作者坐标与准备后的路径点，检查 ID、属性和地址的唯一性。手柄可限制在本地 X 或 Y 轴，可声明本地矩形边界及步长。步长以本地坐标原点为基准，结果受声明边界约束。

宿主通过 `pathControlHandles` 和 React Native 的 `hitCanvasPathControl` 使用已发布的手柄。预览与作者提交调用同一个 `solvePathControl`。提交携带场景版本、元素代际、手柄 ID 和路径地址。Core 在单次事务发布前验证扩展重建的形状、边界、端口和子级位置与预览契约一致。候选分歧时整笔拒绝，历史保持原值。

示例 `@canvexa/example-card/path-controls` 使用公开 Core 入口定义 Ribbon。进程外验证从工作区外解包生成的归档，注册 Ribbon 并通过公开命令把 `crest` 提交到 `[109, 20]`。[示例定义](../../packages/example-card/src/path-controls.ts)

## 双端 Release 模拟器验证

在 Benchmark 打开 **Custom control points**，点击 Ribbon，再点 **Edit custom controls**。在作者 JS 阻塞 8 秒期间拖动上方曲线手柄，然后拖动右下方端点。两端的 `crest` 坐标从 `[109, 40]` 吸附到 `[109, -10]`，`tail` 从 `[220, 160]` 吸附到 `[185, 160]`。两次操作各写入一笔历史。

撤销、重做后点击 **Unload controls** 进入未知类型占位。此时执行 **Save & reload**，再点击 **Register controls** 并重新选择 Ribbon。两端作者坐标维持 Revision 7 的状态，恢复后的画布与最后一次提交逐像素一致。

| 平台 | JS 阻塞期间预览提交 | 预览与对应提交的像素差 | 重做与重新注册后的画布像素差 |
| --- | ---: | ---: | ---: |
| iOS 27.0 | 30 | 0 | 0 |
| Android API 36 | 36 | 0 | 0 |

Android 另验证系统取消使已变化的预览恢复到初始画面，文档保持 Revision 1。双端真机输入、呈现和正式性能预算待验收。

- [构建摘要、手柄事件和像素统计](../wp/WP08/P1/evidence/custom-control-points.json)
- iOS [JS 阻塞期间预览](../wp/WP08/P1/evidence/ios-path-extension-crest-preview.png) · [重新注册后](../wp/WP08/P1/evidence/ios-path-extension-registered.png)
- Android [JS 阻塞期间预览](../wp/WP08/P1/evidence/android-path-extension-crest-preview.png) · [重新注册后](../wp/WP08/P1/evidence/android-path-extension-registered.png)
