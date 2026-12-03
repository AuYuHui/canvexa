# P0 画布元素语义

Registry 的 `semantics` 可描述标签、角色、状态、动作、阅读顺序和关联元素。公开的 `projectCanvasSemantics` 从当前 Scene 和 Document 派生只读节点。已有描述符可继续只提供 `label`，标准图元默认使用类型名称。连接线的关联元素来自绑定端点。实际选择状态来自画布交互，锁定或失效的元素没有编辑动作。

语义身份由文档代际、元素 ID 和元素代际组成。投影保留离开视口或被裁剪的可浏览节点。完全裁剪的节点会提示没有可见绘制区域。删除后浏览器选择原位置上的可用项。文档代际变化后，从新文档的第一项开始。语义动作进入同一选择和编辑入口，并重新校验当前 Scene 的版本、目标代际和动作资格。

## 双端 Release 验证

在 Benchmark 选择 **M1 SDK**，打开 **Canvas elements**。用 **Next** 找到 Source card，选择元素，再使用 **Edit text** 进入独立系统编辑界面。将标签改为 `Accessible source` 后按 **Done**，画布只提交一次并返回同一选中节点。编辑期间由系统输入框接管无障碍语义。关闭浏览器后，使用画布工具删除该元素，再打开浏览器检查回退位置。

浏览器只为当前元素挂载一个原生语义节点。Android 的 B03 固定 10,000 元素场景通过无障碍树检查了这个上限。Android 原生桥等待目标所在窗口可聚焦后请求系统无障碍焦点。iOS 通过 React Native 发送焦点请求。

| 环境 | 已验证 |
| --- | --- |
| Android API 36 Release 模拟器，TalkBack 16 | 平台无障碍 API 调用 Next、Select、Edit。编辑时代理消失，提交后同一身份恢复焦点。关闭面板后入口恢复焦点，删除后回退到 Image，重载后从新代际第一项继续。 |
| iOS 27.0 Release 模拟器 | 原生无障碍树可发现元素和已选状态。系统输入框获得键盘焦点，提交后原语义身份恢复，删除后显示 Image。日志记录了对应 UIKit 焦点请求。 |

[构建、原生动作与焦点数据](../wp/WP07/P0/evidence/canvas-semantics.json)

VoiceOver 真机朗读、TalkBack 真机交互、原位控件切换和对应回归仍待验收。

## P1 键盘与关联元素

Core 公开 `navigateCanvasSemanticCursor` 和 `getCanvasSemanticRelations`。浏览顺序沿用当前语义投影，到达边界时停在当前项。关联跳转先采用元素声明的出向关系，再查找指向该元素的入向关系。目标须存在于当前语义投影中，重复目标只出现一次。

Benchmark 的 **Canvas elements** 面板使用一套语义游标处理触摸按钮、键盘和平台无障碍动作。打开面板后，原生按键接收器获得焦点。进入文字编辑时，系统输入框接管按键，提交或取消后，从原元素继续浏览。关闭面板会把焦点请求送回入口。

| 按键 | 动作 |
| --- | --- |
| `↑` / `↓` | 浏览上一项／下一项 |
| `Home` / `End` | 浏览第一项／最后一项 |
| `Enter` | 选择当前元素 |
| `E` | 打开当前元素的文字编辑器（元素须允许编辑） |
| `R` / `Shift+R` | 跳到第一个／最后一个关联元素，同时提供相应的无障碍自定义动作 |
| `Esc` | 关闭元素浏览器 |

Android API 36 Release 模拟器在 **M1 SDK** 场景用原生按键验证导航、双向关系跳转、选择、文字编辑和退出。保存文字生成一次作者提交，焦点回到原元素。启用 TalkBack 后，通过平台无障碍 API 调用关联动作，并确认焦点依次落在 Source、连接线和 Target。独立应用从归档导入两个 Core API，通过类型检查并生成双端 Hermes bundle。[Android Release 证据](../wp/WP06/P1/evidence/android-keyboard-semantics.json) · [动作探针](../../apps/benchmark/scripts/android/SemanticActionProbe.java)

在 Android 模拟器打开 **M1 SDK** 的 **Canvas elements** 后，可依次发送以下按键。当前项会从 Depends on 到 Source card，再返回 Depends on 并跳至 Target card，随后选择 Target card。

```sh
adb -s "$CANVEXA_EMULATOR" shell input keyboard keyevent KEYCODE_DPAD_DOWN
adb -s "$CANVEXA_EMULATOR" shell input keyboard keyevent KEYCODE_MOVE_HOME
adb -s "$CANVEXA_EMULATOR" shell input keyboard keycombination KEYCODE_SHIFT_LEFT KEYCODE_R
adb -s "$CANVEXA_EMULATOR" shell input keyboard keyevent KEYCODE_ENTER
```

iOS 27.0 Release 模拟器确认原生接收器取得焦点，两个关联动作出现在无障碍树中，触摸进入编辑及取消后恢复浏览焦点。iOS 原始键事件、双端实物键盘和读屏器真机交互待验收。[iOS Release 证据](../wp/WP06/P1/evidence/ios-keyboard-semantics.json)
