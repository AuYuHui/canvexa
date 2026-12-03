# 容器流式布局

Frame 和 Box 通过 `layout.flow` 声明子元素的排版。Flex 支持单行或单列、交叉轴对齐和主轴剩余空间分配。Wrap 按作者尺寸确定每行或列的容量。Grid 以兄弟顺序填入固定列数的网格，轨道以内在尺寸为基准分配空间。三种模式共享 Padding、Gap 和按轴自动尺寸。

```ts
engine.transaction('Wrap cards', (tx) => {
  tx.setLayout('workspace', {
    flow: { mode: 'wrap', direction: 'row', padding: 16, gap: [12, 8], autoSize: 'height' },
  });
});
```

子元素按未施加作者矩阵的度量参加排版。显式锚点和 `placement: 'absolute'` 仍可用于同一父级。计算结果统一供渲染、裁剪、命中和连接端口读取，度量通过 `applyMeasurements` 更新 Scene 版本。默认拖动写作者偏移，`drag: 'fixed'` 可关闭流内普通拖动。同父级调用 `reparent` 并提供新顺序键即可重排。

跨父级移动、复制、分组和解组按候选布局重新计算作者矩阵。对容器调用 `applyLayout` 会把当前尺寸和直接子项的布局矩阵写进同一可撤销事务。引擎以既有未知类型占位处理新版本容器，保留其作者属性。树深度、布局尺寸和无界的流成员均有确定的拒绝边界。

## Benchmark 验证

通过 **Flow layout** 打开包含 Wrap、嵌套 Grid 和连接器的样本。**Measure text** 将当前 Skia 段落的实际内在尺寸提交为版本化度量。**Cycle flow** 在 Wrap、Grid 和 Flex 之间切换。验证拖拽偏移后，用 **Apply flow**、撤销、重做和重载观察画布。重载会建立新的度量基线，再次测量得到同样的字形几何。[Release 构建流程](../wp/WP01/P0/reproduction.md)

2026-12-03，iOS 27.0 和 Android API 36 的 Release 模拟器通过同一流程。迟到字体度量使 Wrap 的网格换行，容器高度由 149 变为 155，文档版本保持 1。作者 JS 阻塞八秒期间，iOS 记录 6 次、Android 记录 35 次 UI 拖拽预览提交，解除阻塞后各接受一次拖拽事务。各端预览与提交、应用布局、撤销、重做和重载后重新测量的视口逐像素一致。P0 锚点布局的尺寸调整和应用布局亦通过双端复验。[原始事件、视口截图和构建哈希](../wp/WP12/P1/evidence/flow-layout.json)

真机、整组 FUNC-10／REV-04／REV-19 及 WP17.P1 验收仍待完成。
