# 自定义矢量 LOD 与 Picture 缓存

Draw 和 Composite 定义可以在 `renderPolicy` 中为同一个元素声明近景和远景画法。`prepare` 或 `compose` 生成完整细节。`lod[].prepare` 在作者 JS 中根据同一组 props 和 measurement 生成简化的矢量指令。`GraphiteCanvas` 使用这些指令预录制的 Picture，在 UI 帧循环中选择显示档位。

```ts
import { CanvasEngine } from '@canvexa/core';
import { detailCard } from '@canvexa/example-card/lod';
import { prepareCanvasScene } from '@canvexa/react-native';

const engine = new CanvasEngine('example');
engine.register(detailCard);
engine.transaction('Create detail card', (tx) => tx.create({ id: 'card', type: detailCard.type }));
const scene = prepareCanvasScene(engine, { indexViewport: true });
```

## 档位切换

- 按元素变换后两条局部轴中较短的一条计算屏幕尺寸，单位为 dp。缩小到 `enterBelowDp` 进入低一级，放大到 `exitAboveDp` 恢复细节。维持目标档位满 160 ms 后切换，停下缩放后照常结算。
- 每个元素最多三档简化画法，按阈值从大到小排列。每档可用 1–16 条局部矢量指令及最多 128 个路径段，绘制范围须落在声明的 `bounds` 内。紧凑档支持矩形、线、路径和无图片、无效果的形状。
- 命中、端口和无障碍语义始终取自完整元素。选中和移动时立即显示完整细节，PNG 和 SVG 导出使用完整细节。当前支持整元素交互的矢量定义。原生输入、编辑文本、自定义运行时命中、路径控件、媒体以及独立视觉命中区域各有自己的交互约束，注册或准备时会拒绝这些 LOD 组合。

## 缓存策略

| `cache` | 录制行为 |
| --- | --- |
| `auto` | 沿用视口索引和 Composite 视觉分片的缓存行为。 |
| `none` | 每次准备新场景时重新录制。平移、缩放等帧内更新继续使用当前场景的 Picture。 |
| `picture` | 在同一个场景源上复用本地坐标 Picture。也可将一个 `SdkPreparationCache` 显式传给同一会话的多次准备。 |

`picture` 按元素实例、定义版本、场景作用域、绘制内容和档位核对复用，最多保留上次准备的 2,048 条显式缓存记录。平移元素不改画法，可复用其各档 Picture。修改填充会重录受影响的档位。重载文档会为新一代文档重录。

## Release 模拟器验证

在 Benchmark 打开 **Custom LOD**，依次选择 **Near**、**Between**、**Far**、**Between** 和 **Tiny**。两端在 `0.68×` 保留进入滞回区前的档位，在 `0.5×` 和 `0.25×` 分别显示两个简化档。最远档中点选卡片会立即恢复完整细节，取消选择后回到简化档。**Export detail** 导出 `108 × 80` PNG，对应像素与近景完整细节相同。

两端在初始准备时共录制 6 张 Picture。**Move card** 后显式缓存卡片复用 3 张，另一张卡片重新录制 3 张。**Recolor** 和 **Reload** 均重录 6 张。两端导出的 PNG 字节一致。同一构建通过了 M1 卡片拖动及撤销回归。独立消费项目从公开 SDK 归档导入 LOD 定义及宿主 API 并通过类型检查。[iOS 记录](../wp/WP04/P1/evidence/ios-custom-lod.json) · [Android 记录](../wp/WP04/P1/evidence/android-custom-lod.json)

剩余准入项包括 Raster 缓存、真机帧耗时及资源回收预算。[P1 发布清单](../releases/p1.md)
