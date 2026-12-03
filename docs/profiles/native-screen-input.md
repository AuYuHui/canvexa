# 外部 Native adapter 的屏幕文本编辑

外部 Element 用 `nativeInput` 声明 `componentKey`、`inputAdapterKey`、`regionKey` 和 `screen` 模式。Core 在注册和定义更新时核对已登记的 manifest，并从准备后的 Scene 发布这些键。保存的 Document 继续包含元素及其作者属性。

React Native 宿主用 `NativeScreenInputHost.register` 绑定组件。第三方组件将宿主传入的 ref、受控草稿和回调接到真实 RN TextInput，并用 `regionKey` 标记该矩形原生区域。屏幕编辑器使用独立的原生 Modal。编辑期间，画布区域隐藏在无障碍树之外，Worklet 画布手势保持锁定。

原生布局后，编辑器仍等待真实焦点。Native change 通过原始 `eventCount` 去重，受控值来自 Core `TextEditSession`。按 Done 请求结束当前编辑，最终文本由原生 `onEndEditing` 提供。普通失焦保留草稿。取消和旧会话的回调无权提交。提交写入一次事务，屏幕宿主等待匹配路由的 Scene 在 UI Runtime 应用后再关闭 Modal。

## 复现

按[独立 Release 应用](release-consumer.md#生成并构建)生成双端工程。

1. 点选 Source card。用 **Reject native region** 验证未声明的矩形区域被拒绝，文档和画布保持现状。
2. 点 **Edit label** 打开第三方控件。初次布局时 Done 应不可用。点击输入框建立原生焦点，输入临时草稿，然后用 **Dismiss keyboard** 结束焦点。确认草稿仍在，取消后画布标题与版本保持原值。
3. 再次打开，输入 `Native card edit`，按 **Done**。检查实际结束事件、文档提交、匹配场景应用的顺序。撤销、重做、保存重载后核对画布。
4. 卸载外部类型，检查 Native 编辑入口关闭。重新注册后应能打开同一第三方原生控件，并读到已保存的作者属性。

## 双端 Release 模拟器结果

iOS 和 Android 均从 SDK 归档加载第三方 RN TextInput。错误区域被拒绝，文档仍为版本 1。打开编辑器后，画布退出当前无障碍树。布局事件之后，Done 保持禁用，直至真实点击输入框产生焦点。第一次输入后主动失焦，原生结束事件未触发提交，输入框保留草稿，取消后恢复原作者值。

第二次编辑使用实际 Native change 和 OnEndEditing 事件。两端均只提交一次，文档进入版本 2。原生日志顺序为最终输入、事务提交、匹配 Scene 应用。撤销和重做后分别达到版本 3 和 4。重载保留版本 4。重新注册外部类型恢复同一编辑入口，输入框读到已保存值。另复验卡片同时使用外部可执行命中和该 Native adapter。

| 比较画布 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 拒绝未知区域前后 | 0 | 0 |
| 取消编辑前后 | 0 | 0 |
| 提交文本前后 | 12,824 | 8,822 |
| 撤销与初始状态 | 0 | 0 |
| 重做或重载与提交状态 | 0 | 0 |

当前物理接线为原生 Modal 内单个矩形 RN TextInput。受限原位编辑的实际呈现交接、其他原生控件类型、真机及真实组合输入法仍需各自验收。[构建、路由及像素数据](../wp/WP16/P0/evidence/native-screen-input.json) · [iOS 原始事件](../wp/WP16/P0/evidence/ios-native-screen-events.jsonl) · [Android 原始事件](../wp/WP16/P0/evidence/android-native-screen-events.jsonl)
