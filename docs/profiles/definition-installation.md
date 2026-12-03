# P0 定义热更新

`CanvasEngine.stageDefinitionUpdate(definition, definitionHash)` 为已注册的外部类型准备候选。调用方提供定义制品的 SHA-256。候选包含独立的 Document 和 Scene 视图，以及安装序号、类型、Schema 版本、ABI 和预期 Registry 版本。候选视图可在作者端生成渲染数据。宿主只向 UI Worklet 传递清单和已准备的场景。

Benchmark 逐次校验当前基线、预期 Registry 版本与 UI ABI，并在独立槽位暂存候选场景。UI 回传匹配的安装确认后，`activateDefinitionUpdate` 激活新 Registry。当前画面随后整批替换为已安装候选。同一时刻保留一个候选。回执不匹配、基线变化或安装超时会释放候选，继续使用上一版本。替换会撤销受影响图元、后代和关联连线的旧代际，并清除依赖这些定义的测量。

同一 Schema 的替换保留文档版本与作者历史。较高 Schema 在同一候选内迁移活动文档、撤销栈和重做栈，激活后增加一个文档版本。历史仍按用户原来的编辑动作撤销和重做。迁移错误会保留旧版本和两栈。自动测试覆盖旧回执、旧拖动和旧编辑路由，以及历史记录迁移失败。

## 双端 Release 模拟器

在 **M1 SDK** 中先点 **Reject card definition**，注入不匹配的 UI ABI。接着用 **Swap card definition** 切换到较宽的外部卡片，再次注入错误并确认画面仍停留在较宽版本。两次拒绝的画布像素差均为 0，Registry 版本分别保持在 2 和 3。

正常确认后，源卡片宽度由 128 变为 180，出端口的世界坐标由 `204, 183` 移到 `256, 183`，连接线随端口更新。扩展区域可以命中。拖动产生一次作者事务，撤销后恢复较宽版本的原画面。再次切回原定义后，扩展区域已无法选中，画布与初始画面逐像素一致。两次成功切换都先记录 UI 确认，再发布场景。

[双端构建、安装回执和画布像素差](../wp/WP03/P0/evidence/definition-installation.json)

预编译定义的 UI 安装确认已进入公共 React Native 包。[独立 React Native Release 应用](release-consumer.md#独立应用的定义热替换)双端复验同一 ABI 拒绝、回执后发布、命中范围和连线更新，还验证了切回、重载与重新注册。外部可执行命中也已接入同一确认流程，屏幕文本 adapter 已验证组件和区域解析。其他可执行 ABI、原位 Native adapter 和双端真机呈现仍待验收。[UI Worklet 命中程序](runtime-hit.md) · [外部 Native adapter](native-screen-input.md)
