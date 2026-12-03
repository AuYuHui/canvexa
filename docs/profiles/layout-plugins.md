# P1 布局插件

`CanvasEngine.registerLayoutPlugin` 接受应用打包时引入的同步布局实现。Frame 或 Box 在 `layout.flow` 保存插件的命名空间键、版本、JSON 选项，以及一个内置 Flex、Wrap 或 Grid 回退。卸载插件或加载缺少匹配版本的文档时，容器采用回退排版。场景通过 `layoutPluginUnavailable` 标出该容器，作者规则可无损保存和重载。

```ts
import { masonryLayout } from '@canvexa/example-card/layout';

engine.registerLayoutPlugin(masonryLayout);
engine.transaction('Arrange cards into lanes', (tx) => {
  tx.setLayout('workspace', {
    flow: {
      mode: 'plugin', key: masonryLayout.key, version: masonryLayout.version,
      options: { padding: 14, gap: 10 }, autoSize: 'height',
      fallback: { mode: 'flex', direction: 'column', padding: 16, gap: 12 },
    },
  });
});
```

插件读取当前容器基准尺寸、冻结的选项和按兄弟顺序排列的直接流内子项。每项使用作者矩阵前的当前内在度量。插件返回自然尺寸和每项的左上角位置，Core 校验坐标，并将同一份投影用于渲染、裁剪、命中、端口和事务坐标转换。锚点和绝对定位仍由现有规则处理，`autoSize` 和 `drag` 同时适用于插件和回退。

一个容器最多向插件传入 256 个子项，选项的 JSON 字符数上限为 4,096。注册失败或插件计算给出无效结果时保留上一套文档、Registry 和场景。注册和卸载更新 `registryRevision`，旧场景签发的拖动守卫随之失效。`applyLayout` 在插件可用时把当前尺寸及子项坐标写入一个可撤销事务。

## 验证方法

在 Benchmark 的 **Flow layout** 中选择 **Use masonry layout**。**Measure text** 会发布 Skia 测得的内在宽度，将双列重排为单列。使用 **Unload layout plugin**、**Save & reload** 和 **Register layout plugin** 观察回退与恢复，随后用 **Apply flow**、**Undo** 和拖动观察事务和画布。**Cycle flow** 可复验内置 Wrap、Grid、Flex。

双端 Release 模拟器均从 `300 × 120` 的双列切换为 `300 × 197` 的单列，文档版本保持 5。卸载后采用声明的 Flex 回退，再注册恢复测量后的画面。缺少插件时保存和重载仍保留回退规则，注册后从原始度量重建布局。双端分别以以下窗口比较画布像素。

| 比较窗口 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 内置 Wrap 旧 Release 基线与当前视口的重叠区域 | 0 | 0 |
| Wrap、Grid、Flex 循环后回到 Wrap | 0 | 0 |
| 已测量的插件布局与卸载后再注册 | 0 | 0 |
| 缺少插件时重载，再注册并重新度量 | 0 | 0 |
| 应用布局前后、撤销应用前后 | 0 | 0 |
| 插件布局下拖动源卡片 | 31,862 | 26,226 |

拖动各提交一个作者事务，Grid 的世界坐标保持 `(72, 144)`。工作区外的消费应用安装 Core 与示例插件归档，通过类型检查和公开配置的注册、回退与恢复测试。[iOS Release 证据](../wp/WP12/P1/evidence/ios-layout-plugin.json) · [Android Release 证据](../wp/WP12/P1/evidence/android-layout-plugin.json)

布局插件的真机和完整 M3 验收仍待完成。其他扩展的进度见 [P1 Release Manifest](../releases/p1.md)。
