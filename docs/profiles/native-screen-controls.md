# 原生屏幕控件

`NativeScreenInputHost.registerPanel` 将声明 `inputKind: 'panel'` 的组件键和矩形区域绑定到 React Native 组件。现有的文本 adapter 继续使用默认 `text` 契约。应用通过 `openPanel` 请求屏幕面板。Host 检查当前元素、锁定状态、组件映射和区域，并绑定文档代际、元素代际与 Registry 版本。打开面板后，原生 Modal 接收触摸，画布手势锁定，画布从当前无障碍树隐藏。

独立消费应用把原生 ScrollView、Slider、TextInput 和 Button 放在同一个面板。Slider 将移动保留为草稿。Button 使用现有命令入口一次提交标签和色条数值。提交由原生文字结束事件和界面动作驱动。成功后等交付给 UI Runtime 的 Scene 回执再关闭。目标属性被覆盖、目标被锁定或文档代际改变时，旧回调失去提交资格。退出或系统取消不写作者属性。

Slider 固定为 `@react-native-community/slider@5.2.1`，仅由独立消费应用依赖。该版本是 Expo SDK 58 标明的版本，在 iOS 暴露 UIKit 控件，在 Android 暴露 SeekBar。验证需要原生拖动开始和结束信号。Expo UI SDK 58 的 Slider 替代组件尚未提供这两个回调。[Expo SDK 58 Slider](https://docs.expo.dev/versions/v58.0.0/sdk/slider/) · [Expo UI Slider 接口差异](https://docs.expo.dev/versions/v58.0.0/sdk/ui/drop-in-replacements/slider/#migrating-from-react-native-communityslider)

## 独立应用验证流程

1. 点选 Alternate card 并打开 **Open controls**。确认 Native 面板显示初始数值 25%，底层画布退出可操作树。
2. 水平拖动 Slider，再纵向滚动到输入框和 **Apply settings**。取消后验证画布与作者属性保持。
3. 再次打开面板，拖动 Slider 和编辑标签，通过 **Apply settings** 提交。核对原生完成事件、唯一事务与匹配 Scene 的顺序。
4. 撤销、重做、保存重载，检查数值、色条与卡片标签。

[生成并构建独立应用](release-consumer.md#生成并构建)

## 双端 Release 模拟器结果

iOS 27.0 和 Android API 36 的独立应用均记录到 Slider 的原生触摸起止、拖动开始与结束，以及 ScrollView 的纵向滚动。Slider 首次拖动只修改草稿。iOS 按面板取消，Android 使用系统返回，两端回到文档版本 1。第二次进入后，TextInput 获得真实焦点。Button 收到触摸后请求结束输入，实际 `onEndEditing` 到达后提交一次，并等待同一命令的 Scene 版本被 UI Runtime 应用。

提交、撤销和重做分别产生版本 2、3、4。重载保留版本 4 以及更新后的标签和色条。取消、撤销、重做和重载画面与相应参考帧均为 0 像素差。关闭面板后，两端均恢复画布拖动并进入版本 5。

另一次打开面板时，两端都在 Slider 日志录得两个接触点。按下启用的 Button 后移出，ScrollView 接到滚动且 Button 未提交。再次取消保留版本 5。测试覆盖了模拟器上的同时两指、移出和屏幕面板取消。实际真机、先后加入第二指、更多应用生命周期情形以及原位能力仍待验证。[构建、原始触摸及像素数据](../wp/WP07/P0/evidence/native-screen-controls.json) · [iOS 原始事件](../wp/WP07/P0/evidence/ios-native-controls-events.jsonl) · [Android 原始事件](../wp/WP07/P0/evidence/android-native-controls-events.jsonl)
