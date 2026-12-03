# 画布触摸会话

独立 Release 应用以一个 RNGH Manual recognizer 接收画布原始触摸。SDK 的 `advanceCanvasTouch` 为同一序列维护一个逻辑会话，按原生指针 ID 处理拖动、结束、取消和两指接管。按下时记录目标元素、代际、祖先路径，以及屏幕、视口、世界和元素局部坐标。触摸时间取 UI Runtime 单调时钟。[RNGH Manual gesture](https://docs.swmansion.com/react-native-gesture-handler/docs/gestures/use-manual-gesture/)

单指越过 4 dp 后开始拖动。已捕获的卡片或连线手柄在触点移出视口时仍接收当前会话。第二指到达时，取消未交付的拖动或重接预览，由两指控制镜头。两指缩放结束后，剩余触点须离开才可开启新会话。系统取消清理预览和捕获。未越过距离的按压在抬手识别，500 ms 起判定为长按。

扩展可注册 `tap` 或 `long-press` 路由，两者使用同一个文档命令入口。独立应用的 **Use label tool** 和 **Use hold tool** 分别绑定这两种手势。两者复用卡片标记命令，并在提交前校验触摸捕获、已激活工具和场景版本。

[构建独立 Release 应用](release-consumer.md#生成并构建)

## 双端 Release 模拟器结果

iOS 27.0 和 Android API 36 均由同一公开触摸会话处理点击、长按、重接、拖动、双指缩放和背景平移。Android 的首个原始 down 可能先于指针类型更新。消费应用保留该触点，待 recognizer 的 `onBegin` 提供设备类型后授权会话。复测使用带明确触屏来源的 Android 系统输入。[RNGH 状态管理](https://docs.swmansion.com/react-native-gesture-handler/docs/gestures/state-manager/)

常规短按无法触发长按工具。长按与随后使用独立 tap 工具各产生一次事务，文档从版本 1 到 3。由连线目标手柄重接到 Alternate card 后，撤销恢复旧端口。卡片触点在移出画布视口后仍驱动原捕获对象，抬手提交一次。撤销后与原画布逐像素一致。

双端缩放及平移改变相机和画面，文档保持版本 7。Android 额外执行单指拖动过程中加入第二指，再抬起其中一指并移动余下触点。日志记录由 `motion` 接管为两指缩放，同一会话没有拖动提交。另一轮 Android 系统取消后，画布与原状态为 0 像素差。注入测试通过系统的触屏 MotionEvent 路径。[Android 系统输入事件实现](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-16.0.0_r1/services/core/java/com/android/server/input/InputShellCommand.java)

两端在实测 JS 阻塞窗口内捕获拖动预览，预览与版本 8 的提交画面均为 0 像素差。随后打开原生文本面板时画布离开当前可操作树，取消保持版本 8。152 项既有测试和 4 项新增测试通过。iOS 先后加入第二指和系统取消、具名真机的混合输入矩阵及 Benchmark 接入公共触摸会话仍待验证。[构建、原始触点和截图数据](../wp/WP06/P0/evidence/canvas-touch.json) · [iOS 事件](../wp/WP06/P0/evidence/ios-canvas-touch-events.jsonl) · [Android 事件](../wp/WP06/P0/evidence/android-canvas-touch-events.jsonl)
