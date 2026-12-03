# 画布控件、工具栏与浮层

`@canvexa/react-native` 公开 `CanvasControls`、`CanvasToolbar` 和 `CanvasPortal`。Controls 提供放大、缩小、适配全图、适配选区四个动作。Toolbar 将按钮和禁用状态映射到应用的命令入口。独立消费应用将相机控制、文档撤销和原生标签编辑交给同一个入口。适配使用已投影边界，应用前检查 UI 当前场景与选区。相机变更使用 Graphite 绘制与画布命中共享的 UI 相机。

在画布视口内，将 Portal 放在画布手势层之后。屏幕浮层以视口左上角为原点，位置以 dp 表示。世界浮层通过同一个相机将世界锚点转换为视口 dp。锚点可以是固定点或 UI Shared Value。两种浮层的内容都保持原生尺寸，浮层空白处允许画布接收触摸。

## 独立应用验证流程

1. 通过 **Show overlays** 显示浮层，点选 Source card。比较缩放前后 Source card 上方 **Edit label** 按钮的位置和尺寸，以及画布左下角 **Fit all** 的位置。
2. 使用世界浮层的 **Edit label** 进入原生编辑器，再取消。使用上方 **Fit selection** 和屏幕浮层的 **Fit all** 检查相机变化。核对文档版本与历史按钮状态。
3. 在新相机位置拖动 Source card，验证卡片、连线和世界锚点一起变化。用公共工具栏撤销和重做，核对画面和文档版本。
4. 适配 Source card 后，通过 **Stall JS 7 s** 阻塞作者线程，再拖动卡片。各取一张阻塞期间和提交后的画布截图，核对世界浮层及场景。

[生成并构建独立应用](release-consumer.md#生成并构建)

## 双端 Release 模拟器结果

iPhone 18 Pro Max（iOS 27.0）和 Android API 36 arm64 各自从三个 SDK 归档启动独立 Release 应用。放大、缩小和适配选区均保持文档版本 1。放大时世界按钮移动，宽高在原生像素舍入范围内保持，屏幕按钮的位置及尺寸相同。点击世界按钮打开 Source card 的系统输入框，取消后仍是版本 1。Android 的读数区改为可滚动，状态首行在最终构建中可见。

拖动、撤销、重做分别产生版本 2、3、4。两端撤销、重做画布与相应参考帧均为 0 像素差。屏幕浮层和 Controls 的 **Fit all** 得到相同相机姿态和画面，保留版本 4 和当前选区。Android 缩放往返和取消编辑各有 370 个像素变化，均局限于世界按钮区域。

双端均在日志确认的 JS 阻塞窗口内截到世界浮层和画布随拖动变化。预览与版本 5 的提交画面逐像素一致。已通过工作区 149 项测试、双端 Benchmark 打包和独立应用的 TypeScript 检查。真实设备、其他屏幕尺寸及系统辅助功能的正式验收仍待补齐。[时间窗口、坐标、构建哈希和逐帧比较](../wp/WP10/P0/evidence/canvas-widgets.json) · [iOS 原始日志](../wp/WP10/P0/evidence/ios-widget-events.jsonl) · [Android 原始日志](../wp/WP10/P0/evidence/android-widget-events.jsonl)

## P1 节点与边工具栏

公开组件 `CanvasSelectionToolbar` 读取与 Graphite 渲染共享的 UI 帧。节点锚在有效世界包围盒。选中连线时，锚点使用当前路径的半程点，沿用相同的路由和预览计算。原生按钮以 dp 布局，实际测量尺寸用于决定工具栏放在图元上方还是下方。工具栏约束在视口内，目标离开可见范围或失效时隐藏并退出触摸和辅助功能树。

独立消费应用通过 **Show overlays** 显示上下文工具栏。节点栏提供 **Fit**、适用的 **Edit label** 或 **Settings**、**Duplicate** 和 **Delete**。边栏提供 **Fit**、**Route**、**Path** 和 **Delete**。进入路径编辑后，边栏收起，让控制点接收触摸。点击 **Done editing path** 恢复边栏。工具栏将目标的文档和元素身份交给应用已有的命令入口，提交前核对当前场景。

双端独立 Release 应用验证了节点栏随拖动、视口外隐藏、返回后恢复、打开并取消标签编辑、适配选区、复制和删除。JS 阻塞 7 秒内截取的节点与工具栏画面，和作者提交后逐像素一致。节点拖动撤销后恢复原画面。

边栏在切换折线路由及调整路径后按实际半程点重新定位。双端验证删除边、撤销、复选和适配。恢复后的画布与删除前逐像素一致。缩放前后，iOS 测到按钮为 44 × 44 dp。Android 测到 116 × 116 物理像素，换算约 44 dp。

真机呈现、系统读屏与正式图编辑性能预算待验收。

- [独立构建、命令记录、按钮坐标和像素统计](../wp/WP10/P1/evidence/graph-toolbars.json)
- iOS [节点拖动预览](../wp/WP10/P1/evidence/ios-graph-toolbar-node-preview.png) · [编辑后的边工具栏](../wp/WP10/P1/evidence/ios-graph-toolbar-edge-edited.png)
- Android [节点拖动预览](../wp/WP10/P1/evidence/android-graph-toolbar-node-preview.png) · [编辑后的边工具栏](../wp/WP10/P1/evidence/android-graph-toolbar-edge-edited.png)
