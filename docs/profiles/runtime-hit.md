# 外部 UI Worklet 命中程序

外部 Element 定义可声明 `runtimeHit`。当前 ABI 在 UI Runtime 接收元素局部点与元素 bounds，返回布尔值。Worklet 在普通几何和祖先裁剪通过后运行，可以缩小交互区域。SDK 先复制输入数组，资源清单要求为空。Document JSON 保留原有作者数据。

初次注册提供预编译命中。切换到可执行命中时，作者端用 `prepareUiHitProgram` 校验 Worklets 编译标记、空捕获列表、ABI、制品 SHA-256 和声明预算，再随候选 Scene 请求安装。UI 用一个有界输入试运行，核对程序标识、制品、ABI 和候选版本，返回对应安装回执。在 UI 发布时，场景与程序引用一起替换。注册表卸载该描述符时，后续 Scene 释放命中程序引用。

每次命中最多尝试 4 个程序。单个程序可声明 0.1–4 ms 预算。可捕获异常、非法返回或返回后测得超时会禁用该程序，并用预编译命中继续本次交互。此能力面向随应用构建的可信 Worklet，执行超时在函数返回后检测。

## 复现

按[独立 Release 应用](release-consumer.md#生成并构建)打包和启动。扩展包在构建时为 `dist/ui-hit.js` 生成 SHA-256，独立应用的 Expo Babel 再编译导入的 Worklet。

1. 在初始卡片的左侧点击，确认预编译几何接受命中。点击 **Reject capture**，验证携带普通 JS 捕获的 Worklet 被拒绝。
2. 点击 **Inset hit**。Source card 的世界坐标 `(89, 137)` 应落在缩小后的命中区之外，`(128, 137)` 应选中源卡片。重载 JSON 后重复。
3. 清除选中状态，点击 **Stall JS 7 s**。在阻塞窗口内依次点击上述两点，分别截取画布，核对中心点显示的选框。对齐原生日志中阻塞的开始和结束时间，等待作者端恢复后检查选择状态。
4. 点击 **Faulting hit**，在左侧触发异常并观察预编译命中。重复点击应复用回退。切到 **Slow hit** 后，同一输入应触发时间预算回退。
5. 卸载并重新注册扩展，确认恢复预编译命中，JSON 作者数据保持一致。

## 双端 Release 模拟器结果

iOS 和 Android 各记录三次程序安装，顺序均为准备、UI 确认、发布。普通闭包在安装前拒绝，Registry 保持版本 2。预编译命中初始接受左侧点击。安装 Inset Worklet 后，左侧点击无选中效果，中心点击选中源卡片，JSON 重载保留同一命中规则。

原生日志显示两端的作者 JS 都持续阻塞 7,000 ms。阻塞期间，左侧点击前后画布均为 0 像素差，中心点击后 iOS 和 Android 分别变化 4,872 和 3,396 像素。该选框与作者 JS 恢复后的画布逐像素一致。两个平台均以截图开始和结束时间核对阻塞区间，Android 使用模拟器自身的时钟。

异常和耗时超过声明预算各触发一次回退，之后使用预编译规则。卸载和重新注册后，卡片作者数据和文档版本 1 得以保留。双端也复验了预编译定义的 ABI 拒绝、切换、拖动、撤销重做和重载。[构建哈希、时间窗口和像素数据](../wp/WP16/P0/evidence/runtime-hit.json) · [iOS 原始事件](../wp/WP16/P0/evidence/ios-runtime-hit-events.jsonl) · [Android 原始事件](../wp/WP16/P0/evidence/android-runtime-hit-events.jsonl)

独立应用后续已验证同一外部定义同时启用可执行命中和屏幕文本 adapter。可执行几何和绘制的其他 ABI、原位 Native adapter、双端真机及程序引用退休的资源测量仍待验收。[外部 Native adapter](native-screen-input.md)
