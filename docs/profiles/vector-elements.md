# Star、Pen 和 Arrow

Core Registry 内置 `star`、`pen` 和 `arrow`。三种图元使用现有轮廓驱动绘制、局部与世界边界、几何命中和裁剪。`create`、`setProps`、选区变换、撤销重做和 JSON 使用原有事务入口。

| 图元 | 作者属性 |
| --- | --- |
| Star | `width`、`height` 定义外接椭圆。`tips` 为 3–32，`innerRatio` 为 0 与 1 之间的倍率，`rotation` 使用角度。可设填充、图案或描边。 |
| Pen | `points` 接收 2–128 个局部二维坐标。采用圆头描边和二次曲线中心线。至少两个采样位置要不同。 |
| Arrow | `from`、`to` 给出局部起点和终点。`shaftWidth`、`headLength`、`headWidth` 控制轮廓，`heads` 可设 `source`、`target`、`both` 或 `none`。箭头太短时保留可见箭杆。 |

`beginPenDraft` 和 `appendPenSample` 可在 UI Worklet 中处理世界坐标。采样点以按下位置为原点保存。超过容量时降低采样密度并继续采集，保留原点和抬手位置。`penStroke` 同时服务预览和 Registry。抬手前笔迹留在当前会话，抬手后通过一个事务创建可编辑的 Pen，Scene 生效时撤下预览。当前样本采用固定描边宽度。

在 Benchmark 打开 **Vector elements** 可改变星形尖角数、反转箭头、绘制 Pen 和检查历史。绘制后可切到 **Select**，直接命中和移动笔迹。

## 2026-12-03 双端 Release 模拟器

iOS 27.0 和 Android API 36 通过尖角数修改、箭头反向、点击不创建笔迹、几何命中和移动。8 秒 JS 阻塞期间分别记录 10 次、45 次 Pen 预览提交。抬手发生在阻塞窗口内，解除阻塞后各写入一次事务。两端预览与提交逐像素一致，撤销、重做和 JSON 重载复验通过。179 项自动测试通过。[原始事件、构建摘要和画布截图](../wp/WP04/P1/evidence/vector-elements.json)

Android 另在绘制第二笔时返回系统主屏幕，再恢复同一应用。未完成笔迹从视口消失，恢复后的视口逐像素一致，文档保留原版本和一条已提交笔迹。

真机、正式帧预算与系统触摸取消矩阵仍待验收。压感及悬停由 P1 输入能力追踪。
