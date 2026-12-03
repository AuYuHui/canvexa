# 元素变换时间线

通过 `tx.setAnimation` 给元素保存可重放的时间线，也可以在创建时传入 `animation`。保存、复制和历史保留作者配置。`prepareTransformTimeline` 校验并编译为可在 UI Runtime 采样的轨道，`sampleTransformTimeline` 按毫秒返回相对变换矩阵。播放进度和采样矩阵属于会话状态。

```ts
engine.transaction('Animate card', (tx) => {
  tx.setAnimation('card', {
    kind: 'parallel',
    children: [
      { kind: 'tween', durationMs: 600, to: { translation: [64, 24] }, easing: 'ease-in-out' },
      { kind: 'spring', durationMs: 600, frequencyHz: 3, dampingRatio: 0.9, to: { scale: [1.1, 1.1] } },
    ],
  });
});

const timeline = prepareTransformTimeline(engine.document.elements.card.animation!);
const halfway = sampleTransformTimeline(timeline, timeline.durationMs / 2);
```

平移和路径点以本轮开始时的相对世界坐标表示。旋转采用弧度，缩放采用正数倍率。Path 支持直线、二次和三次 Bézier，各段平分声明时长。Keyframe 的时间递增，同一组关键帧使用相同分量。Sequence 延续上一段的结果，Parallel 允许同时驱动平移、旋转和缩放的不同分量。Spring 按声明时长到达精确终点。编译限制深度、节点、轨道片段和总时长，应用时校验当前元素的坐标域。

Benchmark 的 **Transform timeline** 使用普通变换槽驱动连线端口与绘制。Seek 会停在指定采样位置，Resume 继续到终点并提交一次事务。Cancel 丢弃会话采样。手势从可见矩阵接管，完成时通过同一编辑事务写入最终位置。系统减少动态效果时，播放直接应用终点，手动 Seek 仍可查看指定位置。

## 2026-12-03 双端 Release 模拟器

iOS 27.0 和 Android API 36 使用同一条 2,600 ms 时间线。两端在 1,300 ms 采样时保持原文档版本，手势从同一可见矩阵接管。重复 Seek、重载后 Seek、撤销及重做的对应视口逐像素一致。修正样本 Frame 遮住连线的绘制顺序后，在卡片之外的连线区域观察到 Seek 更新带来的像素变化。

8 秒 JS 阻塞期间，iOS 记录 79 次动画预览提交，Android 记录 106 次。两端都在阻塞窗口内到达作者终点，恢复后只提交一次事务。手动暂停、取消和 P0 选区过渡通过双端回归。173 项自动测试通过。[事件日志、构建摘要和画布截图](../wp/WP14/P1/evidence/transform-timeline.json)

真机实际呈现、复杂负载下的帧预算、减少动态效果与前后台切换仍待纳入该时间线的正式验收。
