# 外部 Tool、Command 与输入 Route

第三方包通过 `engine.registerCommand` 登记作者端同步命令及参数 Schema，通过 `registerInputRoute` 把已注册的元素类型和命令关联到一次 tap，再用 `registerTool` 登记可选工具。核心保存依赖和工具代际，拒绝注销仍被引用的命令或路由。工具激活、切换和注销均不写 Document。

应用把当前活动工具和扩展 Registry 版本投影到 UI。已有的 tap recognizer 在触摸开始时用就绪画布命中，保存 Scene、工具代际、扩展 Registry 版本、目标及世界点。手势取消或工具切换时丢弃候选。手势完成后，`dispatchToolTap` 校验版本及范围，再通过同一个事务分发器调用外部命令。工具栏使用 `dispatchCommand` 直接分发同一命令。

每次分发使用原有的命令来源、序列和回执上限。重复传递未确认的序列返回同一回执。消费后重放、旧工具代际、旧 Scene 或扩展 Registry、旧文档代际均拒绝。Schema 或处理器失败会回滚当次事务。外部处理器在作者端接收只读快照和事务，不随识别器跨 Runtime。

## 复现

按[独立 Release 应用](release-consumer.md#生成并构建)生成双端工程。第三方包的 `@canvexa/example-card/label-tool` 公开一个标记卡片标题的命令、一个 tap 入口和一个工具。

1. 点 **Use label tool**，点击空白，再点 Source card。空白点击应保持版本 1，点击卡片应提交一次。撤销和重做应恢复对应画面。
2. 工具激活时点 **Unload label tool**。点击卡片应恢复普通选择。点 **Register label tool** 后用 **Mark selection** 经工具栏调用同一命令。
3. 再次用工具编辑后重载 JSON。确认文档保留标签，旧工具和手势会话结束。
4. 安装 **Inset hit**，再启用标签工具。左侧超出实时命中区域的点击不提交，中心可以提交。拖动仍使用常规变换路径，第三方原生编辑器仍可读取作者值。

## 双端 Release 模拟器结果

iOS 和 Android 均通过仓库外归档加载工具、命令和输入路由。初次点击卡片只提交一次，文档从版本 1 变为 2。工具卸载和重新注册保留文档版本 4。工具栏和重新启用后的工具点击分别提交到 5 和 6。JSON 重载保留作者数据和版本 6，结束原来的活动工具。再次安装并使用带实时命中的工具只提交一次，带工具拖动随后走正常变换事务，最终文档版本为 8。第三方 Native 编辑器读到同一标签。

双端原生日志分别确认四个扩展命令回执。激活工具、撤销、重做和 JSON 重载的画布均与对应参考逐像素一致。初次标记卡片时，iOS 和 Android 的画布分别变化 15,126 和 10,072 像素，其中采样的连线区域分别变化 2,512 和 1,728 像素。自动测试另覆盖重复传递、旧场景和注册代际、依赖注销次序以及处理器失败回滚。[构建哈希、运行结果和像素数据](../wp/WP16/P0/evidence/tool-command-route.json) · [iOS 回执](../wp/WP16/P0/evidence/ios-tool-command-events.jsonl) · [Android 回执](../wp/WP16/P0/evidence/android-tool-command-events.jsonl)

当前公开输入路由支持指定已注册元素类型的一次 tap。复杂工具手势和双端真机另行验收。连接器路径注册和输入路由组合已在独立应用验证。[外部连接器路由](connector-route-extensions.md)
